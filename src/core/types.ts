export const candleIntervals = ["1m", "1h", "4h", "1d", "1w"] as const;

export type CandleInterval = (typeof candleIntervals)[number];
export type Exchange = "bybit" | "binance";
export type MarketDataSource = Exchange | "synthetic" | "alpaca";
export type AssetClass = "CRYPTO" | "STOCK" | "ETF" | "INDEX";
export type Currency = "USD" | "EUR" | "HUF" | "USDT";
export type ExecutionMode = "paper" | "live";
export type MarketMode = "synthetic" | "live";

export interface Instrument {
  id: string;
  symbol: string;
  displayName: string;
  assetClass: AssetClass;
  venue: string;
  quoteCurrency: Currency;
  timezone: string;
  priceTick: number;
  quantityStep: number;
  tradable: boolean;
}

export interface Candle {
  exchange: MarketDataSource;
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

export type StrategyPhase = "WARMING_UP" | "NEUTRAL" | "BULLISH" | "BEARISH";
export type StrategySignal = "HOLD" | "BUY" | "SELL";

export interface StrategyEvaluation {
  strategyName: string;
  source: "history" | "stream";
  symbol: string;
  interval: CandleInterval;
  timestamp: number;
  close: number;
  fastAverage?: number;
  slowAverage?: number;
  samplesCollected: number;
  samplesRequired: number;
  phase: StrategyPhase;
  signal: StrategySignal;
  portfolioId?: string;
  strategyId?: string;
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
  strategyId?: string;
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
  portfolioId?: string;
  strategyId?: string;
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
  portfolioId?: string;
  strategyId?: string;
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
  portfolioId?: string;
  baseCurrency?: Currency;
}

export interface PortfolioDefinition {
  id: string;
  name: string;
  allocationPercent: number;
  baseCurrency: Currency;
  kind: "INTRADAY" | "SWING" | "DCA" | "RESERVE";
  enabled: boolean;
}

export interface PortfolioSnapshot extends BrokerSnapshot {
  portfolioId: string;
  name: string;
  allocationPercent: number;
  kind: PortfolioDefinition["kind"];
  initialCapital: number;
  realizedPnl: number;
}

export interface DcaPolicy {
  enabled: boolean;
  portfolioId: string;
  symbol: string;
  scheduleDay: number;
  monthlyBudgetPercent: number;
  maxAssetAllocationPercent: number;
  reserveFloorPercent: number;
  dipLookbackCandles: number;
  dipThresholdPercent: number;
  dipMultiplier: number;
  maxDipBuysPerMonth: number;
  minimumOrderNotional: number;
  targetProfitPercent: number;
}

export interface DailyRuntime {
  date: string;
  runtimeMs: number;
  sessions: number;
  openingEquity?: number;
  closingEquity?: number;
  netPnl?: number;
}

export interface RuntimeSummary {
  startedAt: number;
  currentUptimeMs: number;
  todayRuntimeMs: number;
  totalRuntimeMs: number;
  history: DailyRuntime[];
}

export interface FxRates {
  base: "USD";
  asOf: string;
  source: "ECB" | "fallback";
  rates: Record<"USD" | "EUR" | "HUF", number>;
}

export interface BacktestMetrics {
  endingEquity: number;
  totalReturnPercent: number;
  maxDrawdownPercent: number;
  investedCapital: number;
  trades: number;
}

export interface BacktestResult {
  symbol: string;
  interval: CandleInterval;
  startedAt: number;
  endedAt: number;
  strategy: BacktestMetrics;
  benchmark: BacktestMetrics;
  assumptions: {
    initialCapital: number;
    contribution: number;
    frequencyBars: number;
    feeRate: number;
    slippageRate: number;
  };
}
