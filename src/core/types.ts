export const candleIntervals = ["1m", "1h"] as const;

export type CandleInterval = (typeof candleIntervals)[number];
export type Exchange = "bybit" | "binance";

export interface Candle {
  exchange: Exchange;
  symbol: string;
  interval: CandleInterval;
  /** Candle opening time in Unix milliseconds. */
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  isClosed: boolean;
}

export type OrderSide = "BUY" | "SELL";
export type OrderType = "MARKET" | "LIMIT";
export type OrderStatus = "OPEN" | "FILLED" | "CANCELED" | "REJECTED";

interface BaseOrderRequest {
  symbol: string;
  side: OrderSide;
  quantity: number;
  /** Entry protection levels. Supported for BUY orders. */
  stopLoss?: number;
  takeProfit?: number;
}

export interface MarketOrderRequest extends BaseOrderRequest {
  type: "MARKET";
}

export interface LimitOrderRequest extends BaseOrderRequest {
  type: "LIMIT";
  limitPrice: number;
}

export type PlaceOrderRequest = MarketOrderRequest | LimitOrderRequest;

export interface Order {
  id: string;
  symbol: string;
  side: OrderSide;
  type: OrderType;
  quantity: number;
  limitPrice?: number;
  stopLoss?: number;
  takeProfit?: number;
  status: OrderStatus;
  createdAt: number;
  updatedAt: number;
  filledAt?: number;
  fillPrice?: number;
  fee?: number;
  rejectionReason?: string;
}

/** A spot-style, long-only position. */
export interface Position {
  symbol: string;
  quantity: number;
  averageEntryPrice: number;
  marketPrice: number;
  stopLoss?: number;
  takeProfit?: number;
  unrealizedPnl: number;
  openedAt: number;
  updatedAt: number;
}

export interface ClosedPosition extends Position {
  exitPrice: number;
  realizedPnl: number;
  closedAt: number;
}

export interface BrokerSnapshot {
  balance: number;
  availableBalance: number;
  equity: number;
  openOrders: Order[];
  positions: Position[];
}

