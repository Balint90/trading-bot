import "dotenv/config";

import { z } from "zod";

import { candleIntervals } from "../core/types.js";

const commaSeparated = z.string().transform((value) =>
  value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean),
);

const envSchema = z.object({
  EXCHANGE: z.enum(["bybit", "binance"]).default("bybit"),
  SYMBOLS: commaSeparated
    .pipe(z.array(z.string().regex(/^[A-Z0-9]+$/)).nonempty())
    .default(["BTCUSDT"]),
  INTERVALS: commaSeparated
    .pipe(z.array(z.enum(candleIntervals)).nonempty())
    .default(["1m", "1h"]),
  INITIAL_BALANCE_USDT: z.coerce.number().positive().default(10_000),
  ORDER_QUANTITY: z.coerce.number().positive().default(0.001),
  FEE_BPS: z.coerce.number().nonnegative().default(10),
  SLIPPAGE_BPS: z.coerce.number().nonnegative().default(2),
  LOG_LEVEL: z
    .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
    .default("info"),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  throw new Error(`Invalid environment configuration: ${z.prettifyError(parsed.error)}`);
}

export const config = parsed.data;

