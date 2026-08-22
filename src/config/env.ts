import "dotenv/config";

import { z } from "zod";

import { candleIntervals } from "../core/types.js";

const commaSeparated = z.string().transform((value) =>
  value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean),
);

const emptyCommaSeparated = z.string().default("").transform((value) =>
  value.split(",").map((item) => item.trim()).filter(Boolean),
);

const booleanString = z.enum(["true", "false"]).transform((value) => value === "true");

export interface PortfolioAllocationConfig {
  id: string;
  percent: number;
}

export function parsePortfolioAllocations(value: string): PortfolioAllocationConfig[] {
  const allocations = value.split(",").map((item) => {
    const [id, percentText] = item.trim().split(":", 2);
    const percent = Number(percentText);
    if (!id || !Number.isFinite(percent) || percent < 0) {
      throw new Error(`Invalid portfolio allocation: ${item}`);
    }
    return { id, percent };
  });
  const total = allocations.reduce((sum, item) => sum + item.percent, 0);
  if (Math.abs(total - 100) > 1e-9) {
    throw new Error(`PORTFOLIO_ALLOCATIONS must total 100, got ${total}`);
  }
  return allocations;
}

const envSchema = z.object({
  EXCHANGE: z.enum(["bybit", "binance"]).default("bybit"),
  SYMBOLS: commaSeparated
    .pipe(z.array(z.string().regex(/^[A-Z0-9]+$/)).nonempty())
    .default(["BTCUSDT"]),
  INTERVALS: commaSeparated
    .pipe(z.array(z.enum(candleIntervals)).nonempty())
    .default(["1m", "1h", "1d"]),
  INITIAL_BALANCE_USDT: z.coerce.number().positive().default(100),
  PORTFOLIO_ALLOCATIONS: z.string().default("intraday:10,swing:15,dca:50,reserve:25"),
  ORDER_QUANTITY: z.coerce.number().positive().default(0.001),
  INTRADAY_ORDER_BUDGET_PERCENT: z.coerce.number().positive().max(100).default(20),
  SWING_ENABLED: booleanString.default(true),
  SWING_INTERVAL: z.enum(candleIntervals).default("1h"),
  SWING_FAST_SMA_PERIOD: z.coerce.number().int().positive().default(10),
  SWING_SLOW_SMA_PERIOD: z.coerce.number().int().positive().default(30),
  SWING_ORDER_BUDGET_PERCENT: z.coerce.number().positive().max(100).default(25),
  FEE_BPS: z.coerce.number().nonnegative().default(10),
  SLIPPAGE_BPS: z.coerce.number().nonnegative().default(2),
  STRATEGY_INTERVAL: z.enum(candleIntervals).default("1m"),
  FAST_SMA_PERIOD: z.coerce.number().int().positive().default(5),
  SLOW_SMA_PERIOD: z.coerce.number().int().positive().default(20),
  STOP_LOSS_PERCENT: z.coerce.number().positive().max(100).default(2),
  TAKE_PROFIT_PERCENT: z.coerce.number().positive().default(4),
  HISTORY_CANDLES: z.coerce.number().int().min(1).max(1_000).default(100),
  STATUS_INTERVAL_SECONDS: z.coerce.number().int().positive().default(60),
  TEST_TICK_MS: z.coerce.number().int().min(50).default(250),
  DCA_ENABLED: booleanString.default(true),
  DCA_SYMBOL: z.string().regex(/^[A-Z0-9]+$/).default("BTCUSDT"),
  DCA_INTERVAL: z.enum(candleIntervals).default("1d"),
  DCA_SCHEDULE_DAY: z.coerce.number().int().min(1).max(28).default(10),
  DCA_MONTHLY_BUDGET_PERCENT: z.coerce.number().positive().max(100).default(10),
  DCA_MAX_ASSET_PERCENT: z.coerce.number().positive().max(100).default(80),
  DCA_RESERVE_FLOOR_PERCENT: z.coerce.number().min(0).max(100).default(20),
  DCA_DIP_LOOKBACK_CANDLES: z.coerce.number().int().min(2).default(90),
  DCA_DIP_THRESHOLD_PERCENT: z.coerce.number().positive().max(100).default(15),
  DCA_DIP_MULTIPLIER: z.coerce.number().min(0).max(3).default(0.5),
  DCA_MAX_DIP_BUYS_PER_MONTH: z.coerce.number().int().min(0).max(10).default(1),
  DCA_MIN_ORDER_USD: z.coerce.number().positive().default(5),
  DCA_TARGET_PROFIT_PERCENT: z.coerce.number().positive().default(15),
  DCA_TEST_FREQUENCY_CANDLES: z.coerce.number().int().min(2).default(20),
  DISPLAY_CURRENCIES: commaSeparated.default(["USD", "EUR", "HUF"]),
  FX_FALLBACK_USD_EUR: z.coerce.number().positive().default(0.86),
  FX_FALLBACK_USD_HUF: z.coerce.number().positive().default(340),
  FX_REFRESH_HOURS: z.coerce.number().positive().default(12),
  EQUITY_SYMBOLS: emptyCommaSeparated,
  ALPACA_API_KEY: z.string().optional(),
  ALPACA_SECRET_KEY: z.string().optional(),
  EQUITY_POLL_MINUTES: z.coerce.number().int().positive().default(15),
  DASHBOARD_HOST: z.string().min(1).default("127.0.0.1"),
  DASHBOARD_PORT: z.coerce.number().int().min(1).max(65_535).default(3_000),
  DATABASE_PATH: z.string().min(1).default("data/trading.db"),
  CANDLE_RETENTION_DAYS_1M: z.coerce.number().int().positive().default(180),
  CANDLE_RETENTION_DAYS_1H: z.coerce.number().int().positive().default(1_095),
  STRATEGY_RETENTION_DAYS: z.coerce.number().int().positive().default(90),
  EQUITY_RETENTION_DAYS: z.coerce.number().int().positive().default(365),
  EVENT_RETENTION_DAYS: z.coerce.number().int().positive().default(30),
  TRADE_RETENTION_DAYS: z.coerce.number().int().positive().default(365),
  LOG_DIRECTORY: z.string().min(1).default("logs"),
  LOG_RETENTION_DAYS: z.coerce.number().int().positive().default(14),
  LOG_MAX_TOTAL_MB: z.coerce.number().positive().default(200),
  LOG_MAX_FILE_MB: z.coerce.number().positive().default(25),
  LOG_LEVEL: z
    .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
    .default("info"),
}).superRefine((value, context) => {
  try {
    parsePortfolioAllocations(value.PORTFOLIO_ALLOCATIONS);
  } catch (error) {
    context.addIssue({
      code: "custom",
      path: ["PORTFOLIO_ALLOCATIONS"],
      message: error instanceof Error ? error.message : String(error),
    });
  }
  if (value.FAST_SMA_PERIOD >= value.SLOW_SMA_PERIOD) {
    context.addIssue({
      code: "custom",
      path: ["SLOW_SMA_PERIOD"],
      message: "SLOW_SMA_PERIOD must be greater than FAST_SMA_PERIOD",
    });
  }
  if (value.HISTORY_CANDLES < value.SLOW_SMA_PERIOD) {
    context.addIssue({
      code: "custom",
      path: ["HISTORY_CANDLES"],
      message: "HISTORY_CANDLES must be at least SLOW_SMA_PERIOD",
    });
  }
  if (!value.INTERVALS.includes(value.STRATEGY_INTERVAL)) {
    context.addIssue({
      code: "custom",
      path: ["STRATEGY_INTERVAL"],
      message: "STRATEGY_INTERVAL must also be present in INTERVALS",
    });
  }
  if (value.SWING_ENABLED && !value.INTERVALS.includes(value.SWING_INTERVAL)) {
    context.addIssue({
      code: "custom",
      path: ["SWING_INTERVAL"],
      message: "SWING_INTERVAL must also be present in INTERVALS",
    });
  }
  if (value.DCA_ENABLED && !value.INTERVALS.includes(value.DCA_INTERVAL)) {
    context.addIssue({
      code: "custom",
      path: ["DCA_INTERVAL"],
      message: "DCA_INTERVAL must also be present in INTERVALS",
    });
  }
  if (value.SWING_FAST_SMA_PERIOD >= value.SWING_SLOW_SMA_PERIOD) {
    context.addIssue({
      code: "custom",
      path: ["SWING_SLOW_SMA_PERIOD"],
      message: "SWING_SLOW_SMA_PERIOD must be greater than SWING_FAST_SMA_PERIOD",
    });
  }
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  throw new Error(`Invalid environment configuration: ${z.prettifyError(parsed.error)}`);
}

export const config = parsed.data;
export const portfolioAllocations = parsePortfolioAllocations(config.PORTFOLIO_ALLOCATIONS);
