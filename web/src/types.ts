export type CandleInterval = "1m" | "1h" | "4h" | "1d" | "1w";
export type AppMode = "live" | "test";

export interface Candle {
  exchange: "bybit" | "binance" | "synthetic" | "alpaca";
  symbol: string;
  interval: CandleInterval;
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  isClosed: boolean;
}

export interface StrategyEvaluation {
  strategyName: string;
  strategyId?: string;
  portfolioId?: string;
  source: "history" | "stream";
  symbol: string;
  interval: CandleInterval;
  timestamp: number;
  close: number;
  fastAverage?: number;
  slowAverage?: number;
  samplesCollected: number;
  samplesRequired: number;
  phase: "WARMING_UP" | "NEUTRAL" | "BULLISH" | "BEARISH";
  signal: "HOLD" | "BUY" | "SELL";
}

export interface Order {
  id: string;
  symbol: string;
  side: "BUY" | "SELL";
  type: "MARKET" | "LIMIT";
  quantity: number;
  limitPrice?: number;
  stopLoss?: number;
  takeProfit?: number;
  status: "OPEN" | "FILLED" | "CANCELED" | "REJECTED";
  createdAt: number;
  updatedAt: number;
  filledAt?: number;
  fillPrice?: number;
  fee?: number;
  rejectionReason?: string;
  portfolioId?: string;
  strategyId?: string;
}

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

export interface BrokerSnapshot {
  balance: number;
  availableBalance: number;
  equity: number;
  openOrders: Order[];
  positions: Position[];
}

export interface PortfolioSnapshot extends BrokerSnapshot {
  portfolioId: string;
  name: string;
  allocationPercent: number;
  kind: "INTRADAY" | "SWING" | "DCA" | "RESERVE";
  initialCapital: number;
  realizedPnl: number;
}

export interface RuntimeSummary {
  startedAt: number;
  currentUptimeMs: number;
  todayRuntimeMs: number;
  totalRuntimeMs: number;
  history: Array<{
    date: string;
    runtimeMs: number;
    sessions: number;
    openingEquity?: number;
    closingEquity?: number;
    netPnl?: number;
  }>;
}

export interface FxRates {
  base: "USD";
  asOf: string;
  source: "ECB" | "fallback";
  rates: { USD: number; EUR: number; HUF: number };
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

export interface Instrument {
  id: string;
  symbol: string;
  displayName: string;
  assetClass: "CRYPTO" | "STOCK" | "ETF" | "INDEX";
  quoteCurrency: "USD" | "EUR" | "HUF" | "USDT";
}

export interface BacktestResult {
  symbol: string;
  interval: CandleInterval;
  strategy: BacktestMetrics;
  benchmark: BacktestMetrics;
}

export interface BacktestMetrics {
  endingEquity: number;
  totalReturnPercent: number;
  maxDrawdownPercent: number;
  investedCapital: number;
  trades: number;
}

export interface RuntimeState {
  sessionId: string;
  mode: AppMode;
  execution: "paper-only";
  executionMode: "paper" | "live";
  marketSource: Candle["exchange"];
  feedConnected: boolean;
  symbols: string[];
  intervals: CandleInterval[];
  strategyInterval: CandleInterval;
  startedAt: number;
  account: BrokerSnapshot;
  portfolios: PortfolioSnapshot[];
  runtimeSummary: RuntimeSummary;
  fx: FxRates;
  dcaPolicy: DcaPolicy;
  instruments: Instrument[];
}

export interface EquityPoint { timestamp: number; balance: number; availableBalance: number; equity: number }
export interface StoredEvent { id: number; timestamp: number; level: string; eventType: string; payload: unknown }
export interface RealtimeMessage { type: string; payload: unknown; sentAt?: number }
