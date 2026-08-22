import { z } from "zod";

import type { Candle, CandleInterval, Exchange } from "../core/types.js";

export interface KlineHistoryClientOptions {
  exchange: Exchange;
  bybitBaseUrl?: string;
  binanceBaseUrl?: string;
  requestTimeoutMs?: number;
}

const bybitResponseSchema = z.object({
  retCode: z.number(),
  retMsg: z.string(),
  result: z.object({
    list: z.array(z.array(z.union([z.string(), z.number()])).min(6)),
  }),
});

const binanceResponseSchema = z.array(
  z.array(z.union([z.string(), z.number()])).min(7),
);

const intervalDurationMs: Record<CandleInterval, number> = {
  "1m": 60_000,
  "1h": 3_600_000,
  "4h": 14_400_000,
  "1d": 86_400_000,
  "1w": 604_800_000,
};

const bybitInterval: Record<CandleInterval, string> = {
  "1m": "1",
  "1h": "60",
  "4h": "240",
  "1d": "D",
  "1w": "W",
};

function numberAt(row: Array<string | number>, index: number, fieldName: string): number {
  const value = Number(row[index]);
  if (!Number.isFinite(value)) {
    throw new Error(`Invalid ${fieldName} in historical kline row`);
  }
  return value;
}

export function parseHistoricalKlines(
  exchange: Exchange,
  symbol: string,
  interval: CandleInterval,
  payload: unknown,
  now = Date.now(),
): Candle[] {
  const rows =
    exchange === "bybit"
      ? (() => {
          const response = bybitResponseSchema.parse(payload);
          if (response.retCode !== 0) {
            throw new Error(`Bybit history request failed: ${response.retMsg}`);
          }
          return response.result.list;
        })()
      : binanceResponseSchema.parse(payload);

  return rows
    .map((row) => {
      const timestamp = numberAt(row, 0, "timestamp");
      return {
        exchange,
        symbol: symbol.toUpperCase(),
        interval,
        timestamp,
        open: numberAt(row, 1, "open"),
        high: numberAt(row, 2, "high"),
        low: numberAt(row, 3, "low"),
        close: numberAt(row, 4, "close"),
        volume: numberAt(row, 5, "volume"),
        isClosed:
          exchange === "binance"
            ? numberAt(row, 6, "close time") < now
            : timestamp + intervalDurationMs[interval] <= now,
      } satisfies Candle;
    })
    .filter((candle) => candle.isClosed)
    .sort((left, right) => left.timestamp - right.timestamp);
}

export class KlineHistoryClient {
  private readonly bybitBaseUrl: string;
  private readonly binanceBaseUrl: string;
  private readonly requestTimeoutMs: number;

  constructor(private readonly options: KlineHistoryClientOptions) {
    this.bybitBaseUrl = options.bybitBaseUrl ?? "https://api.bybit.com";
    this.binanceBaseUrl = options.binanceBaseUrl ?? "https://data-api.binance.vision";
    this.requestTimeoutMs = options.requestTimeoutMs ?? 10_000;
  }

  async fetchClosedCandles(
    symbol: string,
    interval: CandleInterval,
    limit: number,
  ): Promise<Candle[]> {
    const normalizedLimit = Math.min(1_000, Math.max(1, Math.trunc(limit)));
    // Both exchanges may include the currently open candle in the REST response.
    const requestLimit = Math.min(1_000, normalizedLimit + 1);
    const url =
      this.options.exchange === "bybit"
        ? this.bybitUrl(symbol, interval, requestLimit)
        : this.binanceUrl(symbol, interval, requestLimit);
    const response = await fetch(url, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(this.requestTimeoutMs),
    });

    if (!response.ok) {
      throw new Error(
        `${this.options.exchange} history request returned HTTP ${response.status}`,
      );
    }

    const payload: unknown = await response.json();
    return parseHistoricalKlines(
      this.options.exchange,
      symbol,
      interval,
      payload,
    ).slice(-normalizedLimit);
  }

  private bybitUrl(symbol: string, interval: CandleInterval, limit: number): URL {
    const url = new URL("/v5/market/kline", this.bybitBaseUrl);
    url.search = new URLSearchParams({
      category: "linear",
      symbol: symbol.toUpperCase(),
      interval: bybitInterval[interval],
      limit: String(limit),
    }).toString();
    return url;
  }

  private binanceUrl(symbol: string, interval: CandleInterval, limit: number): URL {
    const url = new URL("/api/v3/klines", this.binanceBaseUrl);
    url.search = new URLSearchParams({
      symbol: symbol.toUpperCase(),
      interval,
      limit: String(limit),
    }).toString();
    return url;
  }
}
