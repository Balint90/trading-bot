import { randomUUID } from "node:crypto";

import type { TradingEventBus } from "../core/events.js";
import type {
  BrokerSnapshot,
  Candle,
  ClosedPosition,
  Currency,
  LimitOrderRequest,
  MarketOrderRequest,
  Order,
  OrderSide,
  PlaceOrderRequest,
  Position,
} from "../core/types.js";

export interface PaperBrokerOptions {
  initialBalance: number;
  eventBus: TradingEventBus;
  /** Fraction of notional, e.g. 0.001 is 10 bps. */
  feeRate?: number;
  /** Fraction applied adversely to market orders, e.g. 0.0002 is 2 bps. */
  slippageRate?: number;
  portfolioId?: string;
  baseCurrency?: Currency;
  defaultStrategyId?: string;
  initialPositions?: Position[];
  initialOrders?: Order[];
}

const EPSILON = 1e-12;

function cloneOrder(order: Order): Order {
  return { ...order };
}

function clonePosition(position: Position): Position {
  return { ...position };
}

export class PaperBroker {
  private balance: number;
  private readonly feeRate: number;
  private readonly slippageRate: number;
  private readonly orders = new Map<string, Order>();
  private readonly positions = new Map<string, Position>();
  private readonly latestPrices = new Map<string, number>();
  private attached = false;
  private readonly candleListener = (candle: Candle): void => this.handleCandle(candle);

  constructor(private readonly options: PaperBrokerOptions) {
    if (!Number.isFinite(options.initialBalance) || options.initialBalance < 0) {
      throw new Error("initialBalance must be a non-negative finite number");
    }
    this.feeRate = options.feeRate ?? 0.001;
    this.slippageRate = options.slippageRate ?? 0;
    if (this.feeRate < 0 || this.slippageRate < 0) {
      throw new Error("feeRate and slippageRate cannot be negative");
    }
    this.balance = options.initialBalance;
    for (const order of options.initialOrders ?? []) this.orders.set(order.id, cloneOrder(order));
    for (const position of options.initialPositions ?? []) {
      const symbol = position.symbol.toUpperCase();
      this.positions.set(symbol, clonePosition(position));
      this.latestPrices.set(symbol, position.marketPrice);
    }
  }

  start(): void {
    if (this.attached) return;
    this.options.eventBus.on("candle:closed", this.candleListener);
    this.attached = true;
  }

  stop(): void {
    if (!this.attached) return;
    this.options.eventBus.off("candle:closed", this.candleListener);
    this.attached = false;
  }

  placeOrder(request: PlaceOrderRequest): Order {
    const normalizedRequest = { ...request, symbol: request.symbol.toUpperCase() };
    const referencePrice =
      normalizedRequest.type === "LIMIT"
        ? normalizedRequest.limitPrice
        : this.latestPrices.get(normalizedRequest.symbol);
    const executionPrice =
      referencePrice === undefined
        ? undefined
        : normalizedRequest.type === "MARKET"
          ? this.withSlippage(referencePrice, normalizedRequest.side)
          : referencePrice;
    const order = this.createOrder(normalizedRequest);
    const rejectionReason = this.validateRequest(normalizedRequest, executionPrice);
    this.orders.set(order.id, order);
    this.options.eventBus.emit("order:created", cloneOrder(order));

    if (rejectionReason) return this.rejectOrder(order, rejectionReason);

    if (normalizedRequest.type === "MARKET" && executionPrice !== undefined) {
      this.fillOrder(order, executionPrice);
    }

    return cloneOrder(order);
  }

  placeMarketOrder(request: Omit<MarketOrderRequest, "type">): Order {
    return this.placeOrder({ ...request, type: "MARKET" });
  }

  placeLimitOrder(request: Omit<LimitOrderRequest, "type">): Order {
    return this.placeOrder({ ...request, type: "LIMIT" });
  }

  cancelOrder(orderId: string): Order | undefined {
    const order = this.orders.get(orderId);
    if (!order || order.status !== "OPEN") return undefined;
    order.status = "CANCELED";
    order.updatedAt = Date.now();
    const snapshot = cloneOrder(order);
    this.options.eventBus.emit("order:canceled", snapshot);
    return snapshot;
  }

  getBalance(): number {
    return this.balance;
  }

  getAvailableBalance(): number {
    const reserved = this.getOpenOrders()
      .filter((order) => order.side === "BUY" && order.limitPrice !== undefined)
      .reduce(
        (total, order) => total + order.quantity * order.limitPrice! * (1 + this.feeRate),
        0,
      );
    return Math.max(0, this.balance - reserved);
  }

  getOpenOrders(): Order[] {
    return [...this.orders.values()].filter((order) => order.status === "OPEN").map(cloneOrder);
  }

  getOrders(): Order[] {
    return [...this.orders.values()].map(cloneOrder);
  }

  getPosition(symbol: string): Position | undefined {
    const position = this.positions.get(symbol.toUpperCase());
    return position ? clonePosition(position) : undefined;
  }

  getPositions(): Position[] {
    return [...this.positions.values()].map(clonePosition);
  }

  getSnapshot(): BrokerSnapshot {
    const positions = this.getPositions();
    const marketValue = positions.reduce(
      (total, position) => total + position.quantity * position.marketPrice,
      0,
    );
    return {
      balance: this.balance,
      availableBalance: this.getAvailableBalance(),
      equity: this.balance + marketValue,
      openOrders: this.getOpenOrders(),
      positions,
      portfolioId: this.options.portfolioId ?? "default",
      baseCurrency: this.options.baseCurrency ?? "USD",
    };
  }

  private handleCandle(candle: Candle): void {
    const symbol = candle.symbol.toUpperCase();
    this.latestPrices.set(symbol, candle.close);
    this.markPosition(symbol, candle.close, candle.timestamp);

    const position = this.positions.get(symbol);
    if (position) {
      const stopHit = position.stopLoss !== undefined && candle.low <= position.stopLoss;
      const targetHit = position.takeProfit !== undefined && candle.high >= position.takeProfit;
      // OHLCV data does not reveal intrabar ordering. A stop is chosen conservatively if both trigger.
      if (stopHit) this.executeRiskExit(position, position.stopLoss!);
      else if (targetHit) this.executeRiskExit(position, position.takeProfit!);
    }

    for (const order of this.orders.values()) {
      if (order.status !== "OPEN" || order.symbol !== symbol || order.limitPrice === undefined) {
        continue;
      }
      const touched = order.side === "BUY" ? candle.low <= order.limitPrice : candle.high >= order.limitPrice;
      if (touched) this.fillOrder(order, order.limitPrice);
    }

    this.markPosition(symbol, candle.close, candle.timestamp);
  }

  private validateRequest(request: PlaceOrderRequest, executionPrice: number | undefined): string | undefined {
    if (!request.symbol || !Number.isFinite(request.quantity) || request.quantity <= 0) {
      return "symbol and a positive finite quantity are required";
    }
    if (executionPrice === undefined) return "no market price is available for the symbol";
    if (!Number.isFinite(executionPrice) || executionPrice <= 0) return "price must be positive and finite";
    if (request.side === "SELL" && (request.stopLoss !== undefined || request.takeProfit !== undefined)) {
      return "stopLoss and takeProfit are only supported for BUY entries";
    }
    if (request.side === "BUY") {
      if (request.stopLoss !== undefined && request.stopLoss >= executionPrice) {
        return "stopLoss must be below the entry price";
      }
      if (request.takeProfit !== undefined && request.takeProfit <= executionPrice) {
        return "takeProfit must be above the entry price";
      }
      const required = request.quantity * executionPrice * (1 + this.feeRate);
      if (required > this.getAvailableBalance() + EPSILON) return "insufficient available USDT balance";
      return undefined;
    }

    const position = this.positions.get(request.symbol);
    if (!position) return "no open position to sell";
    const reservedForOtherSells = this.getOpenOrders()
      .filter((order) => order.symbol === request.symbol && order.side === "SELL")
      .reduce((total, order) => total + order.quantity, 0);
    if (request.quantity > position.quantity - reservedForOtherSells + EPSILON) {
      return "sell quantity exceeds the unreserved position quantity";
    }
    return undefined;
  }

  private createOrder(request: PlaceOrderRequest): Order {
    const now = Date.now();
    return {
      id: randomUUID(),
      symbol: request.symbol,
      side: request.side,
      type: request.type,
      quantity: request.quantity,
      ...(request.type === "LIMIT" ? { limitPrice: request.limitPrice } : {}),
      ...(request.stopLoss !== undefined ? { stopLoss: request.stopLoss } : {}),
      ...(request.takeProfit !== undefined ? { takeProfit: request.takeProfit } : {}),
      status: "OPEN",
      createdAt: now,
      updatedAt: now,
      portfolioId: this.options.portfolioId ?? "default",
      strategyId: request.strategyId ?? this.options.defaultStrategyId ?? "manual",
    };
  }

  private rejectOrder(order: Order, reason: string): Order {
    order.status = "REJECTED";
    order.rejectionReason = reason;
    order.updatedAt = Date.now();
    const snapshot = cloneOrder(order);
    this.options.eventBus.emit("order:rejected", snapshot, reason);
    return snapshot;
  }

  private fillOrder(order: Order, price: number): void {
    if (order.status !== "OPEN") return;
    const notional = order.quantity * price;
    const fee = notional * this.feeRate;

    order.status = "FILLED";
    order.fillPrice = price;
    order.fee = fee;
    order.filledAt = Date.now();
    order.updatedAt = order.filledAt;

    if (order.side === "BUY") this.applyBuy(order, price, fee);
    else this.applySell(order, price, fee);

    this.options.eventBus.emit("order:filled", cloneOrder(order));
  }

  private applyBuy(order: Order, price: number, fee: number): void {
    this.balance -= order.quantity * price + fee;
    const current = this.positions.get(order.symbol);
    const now = order.filledAt ?? Date.now();

    if (!current) {
      const position: Position = {
        symbol: order.symbol,
        quantity: order.quantity,
        averageEntryPrice: price,
        marketPrice: price,
        ...(order.stopLoss !== undefined ? { stopLoss: order.stopLoss } : {}),
        ...(order.takeProfit !== undefined ? { takeProfit: order.takeProfit } : {}),
        unrealizedPnl: 0,
        openedAt: now,
        updatedAt: now,
        portfolioId: this.options.portfolioId ?? "default",
        strategyId: order.strategyId,
      };
      this.positions.set(order.symbol, position);
      this.options.eventBus.emit("position:opened", clonePosition(position));
      return;
    }

    const newQuantity = current.quantity + order.quantity;
    current.averageEntryPrice =
      (current.averageEntryPrice * current.quantity + price * order.quantity) / newQuantity;
    current.quantity = newQuantity;
    current.marketPrice = price;
    current.unrealizedPnl = (price - current.averageEntryPrice) * current.quantity;
    if (order.stopLoss !== undefined) current.stopLoss = order.stopLoss;
    if (order.takeProfit !== undefined) current.takeProfit = order.takeProfit;
    current.updatedAt = now;
    this.options.eventBus.emit("position:updated", clonePosition(current));
  }

  private applySell(order: Order, price: number, fee: number): void {
    const position = this.positions.get(order.symbol);
    if (!position) throw new Error(`Invariant violation: no ${order.symbol} position to sell`);

    this.balance += order.quantity * price - fee;
    const realizedPnl = (price - position.averageEntryPrice) * order.quantity - fee;
    const remaining = position.quantity - order.quantity;
    const now = order.filledAt ?? Date.now();

    if (remaining <= EPSILON) {
      const closed: ClosedPosition = {
        ...clonePosition(position),
        quantity: order.quantity,
        marketPrice: price,
        unrealizedPnl: 0,
        exitPrice: price,
        realizedPnl,
        closedAt: now,
        updatedAt: now,
      };
      this.positions.delete(order.symbol);
      this.options.eventBus.emit("position:closed", closed);
      return;
    }

    position.quantity = remaining;
    position.marketPrice = price;
    position.unrealizedPnl = (price - position.averageEntryPrice) * remaining;
    position.updatedAt = now;
    this.options.eventBus.emit("position:updated", clonePosition(position));
  }

  private markPosition(symbol: string, marketPrice: number, timestamp: number): void {
    const position = this.positions.get(symbol);
    if (!position) return;
    position.marketPrice = marketPrice;
    position.unrealizedPnl = (marketPrice - position.averageEntryPrice) * position.quantity;
    position.updatedAt = timestamp;
    this.options.eventBus.emit("position:updated", clonePosition(position));
  }

  private executeRiskExit(position: Position, triggerPrice: number): void {
    for (const order of this.orders.values()) {
      if (order.status === "OPEN" && order.symbol === position.symbol) this.cancelOrder(order.id);
    }

    const request: MarketOrderRequest = {
      type: "MARKET",
      symbol: position.symbol,
      side: "SELL",
      quantity: position.quantity,
      strategyId: position.strategyId,
    };
    const order = this.createOrder(request);
    this.orders.set(order.id, order);
    this.options.eventBus.emit("order:created", cloneOrder(order));
    this.fillOrder(order, this.withSlippage(triggerPrice, "SELL"));
  }

  private withSlippage(price: number, side: OrderSide): number {
    return side === "BUY" ? price * (1 + this.slippageRate) : price * (1 - this.slippageRate);
  }
}
