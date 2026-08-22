import type {
  Candle,
  CandleInterval,
  StrategyEvaluation,
  StrategyPhase,
  StrategySignal,
} from "../core/types.js";
import type { PaperBroker } from "../engine/paper-broker.js";
import type { StrategyContext, TradingStrategy } from "./base.strategy.js";

export interface MovingAverageStrategyOptions {
  interval: CandleInterval;
  fastPeriod?: number;
  slowPeriod?: number;
  orderQuantity?: number;
  orderCashPercent?: number;
  stopLossPercent?: number;
  takeProfitPercent?: number;
  portfolioId?: string;
  strategyId?: string;
}

function average(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/** Minimal example strategy proving that candle:closed drives virtual orders. */
export class MovingAverageCrossStrategy implements TradingStrategy {
  readonly name = "moving-average-cross";
  private readonly fastPeriod: number;
  private readonly slowPeriod: number;
  private readonly closesBySymbol = new Map<string, number[]>();
  private readonly previousRelation = new Map<string, number>();

  constructor(
    private readonly broker: PaperBroker,
    private readonly options: MovingAverageStrategyOptions,
  ) {
    this.fastPeriod = options.fastPeriod ?? 5;
    this.slowPeriod = options.slowPeriod ?? 20;
    if (this.fastPeriod <= 0 || this.slowPeriod <= this.fastPeriod) {
      throw new Error("Periods must satisfy 0 < fastPeriod < slowPeriod");
    }
    if (
      options.orderQuantity === undefined &&
      (options.orderCashPercent === undefined || options.orderCashPercent <= 0)
    ) {
      throw new Error("orderQuantity or a positive orderCashPercent is required");
    }
  }

  onCandle(candle: Candle, context: StrategyContext): StrategyEvaluation | undefined {
    if (candle.interval !== this.options.interval) return undefined;

    const closes = this.closesBySymbol.get(candle.symbol) ?? [];
    closes.push(candle.close);
    if (closes.length > this.slowPeriod) closes.shift();
    this.closesBySymbol.set(candle.symbol, closes);
    if (closes.length < this.slowPeriod) {
      return this.evaluation(candle, context, {
        samplesCollected: closes.length,
        phase: "WARMING_UP",
        signal: "HOLD",
      });
    }

    const fast = average(closes.slice(-this.fastPeriod));
    const slow = average(closes);
    const relation = Math.sign(fast - slow);
    const previous = this.previousRelation.get(candle.symbol);
    this.previousRelation.set(candle.symbol, relation);
    const phase: StrategyPhase = relation > 0 ? "BULLISH" : relation < 0 ? "BEARISH" : "NEUTRAL";
    let signal: StrategySignal = "HOLD";

    const position = this.broker.getPosition(candle.symbol);
    if (context.allowTrading && previous !== undefined && previous <= 0 && relation > 0 && !position) {
      const quantity = this.options.orderQuantity ??
        this.broker.getAvailableBalance() * (this.options.orderCashPercent! / 100) / candle.close;
      this.broker.placeMarketOrder({
        symbol: candle.symbol,
        side: "BUY",
        quantity,
        stopLoss: candle.close * (1 - (this.options.stopLossPercent ?? 0.02)),
        takeProfit: candle.close * (1 + (this.options.takeProfitPercent ?? 0.04)),
        strategyId: this.options.strategyId,
      });
      signal = "BUY";
    } else if (
      context.allowTrading &&
      previous !== undefined &&
      previous >= 0 &&
      relation < 0 &&
      position
    ) {
      this.broker.placeMarketOrder({
        symbol: candle.symbol,
        side: "SELL",
        quantity: position.quantity,
        strategyId: this.options.strategyId,
      });
      signal = "SELL";
    }

    return this.evaluation(candle, context, {
      fastAverage: fast,
      slowAverage: slow,
      samplesCollected: closes.length,
      phase,
      signal,
    });
  }

  private evaluation(
    candle: Candle,
    context: StrategyContext,
    values: Pick<
      StrategyEvaluation,
      "samplesCollected" | "phase" | "signal"
    > & Partial<Pick<StrategyEvaluation, "fastAverage" | "slowAverage">>,
  ): StrategyEvaluation {
    return {
      strategyName: this.name,
      source: context.source,
      symbol: candle.symbol,
      interval: candle.interval,
      timestamp: candle.timestamp,
      close: candle.close,
      ...(values.fastAverage !== undefined ? { fastAverage: values.fastAverage } : {}),
      ...(values.slowAverage !== undefined ? { slowAverage: values.slowAverage } : {}),
      samplesCollected: values.samplesCollected,
      samplesRequired: this.slowPeriod,
      phase: values.phase,
      signal: values.signal,
      portfolioId: this.options.portfolioId,
      strategyId: this.options.strategyId,
    };
  }
}
