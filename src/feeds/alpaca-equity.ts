import type { Logger } from "pino";

import type { TradingEventBus } from "../core/events.js";
import type { Candle } from "../core/types.js";

interface AlpacaBar {
  t: string;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

export interface AlpacaEquityFeedOptions {
  symbols: string[];
  apiKey: string;
  secretKey: string;
  pollMinutes: number;
  eventBus: TradingEventBus;
  logger: Logger;
}

/** Optional read-only US stock/ETF daily data adapter. Orders still go only to PaperBroker. */
export class AlpacaEquityFeed {
  private timer?: NodeJS.Timeout;
  private lastTimestampBySymbol = new Map<string, number>();

  constructor(private readonly options: AlpacaEquityFeedOptions) {}

  start(): void {
    void this.poll();
    this.timer = setInterval(() => void this.poll(), this.options.pollMinutes * 60_000);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async poll(): Promise<void> {
    const end = new Date();
    const start = new Date(end.getTime() - 10 * 24 * 60 * 60_000);
    const query = new URLSearchParams({
      symbols: this.options.symbols.join(","),
      timeframe: "1Day",
      start: start.toISOString(),
      end: end.toISOString(),
      adjustment: "all",
      feed: "iex",
      limit: "1000",
    });
    try {
      const response = await fetch(`https://data.alpaca.markets/v2/stocks/bars?${query}`, {
        headers: {
          "APCA-API-KEY-ID": this.options.apiKey,
          "APCA-API-SECRET-KEY": this.options.secretKey,
        },
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) throw new Error(`Alpaca returned HTTP ${response.status}`);
      const payload = await response.json() as { bars?: Record<string, AlpacaBar[]> };
      for (const symbol of this.options.symbols) {
        const bars = payload.bars?.[symbol] ?? [];
        const bar = bars.filter((item) => Date.parse(item.t) + 24 * 60 * 60_000 <= Date.now()).at(-1);
        if (!bar) continue;
        const candle = this.normalize(symbol, bar);
        if (this.lastTimestampBySymbol.get(symbol) === candle.timestamp) continue;
        this.lastTimestampBySymbol.set(symbol, candle.timestamp);
        this.options.eventBus.emit("candle:closed", candle);
      }
      this.options.eventBus.emit("feed:connected", "alpaca");
    } catch (error) {
      const normalized = error instanceof Error ? error : new Error(String(error));
      this.options.logger.warn({ err: normalized }, "Alpaca equity data poll failed");
      this.options.eventBus.emit("feed:error", normalized);
    }
  }

  private normalize(symbol: string, bar: AlpacaBar): Candle {
    return {
      exchange: "alpaca",
      symbol,
      interval: "1d",
      timestamp: Date.parse(bar.t),
      open: bar.o,
      high: bar.h,
      low: bar.l,
      close: bar.c,
      volume: bar.v,
      isClosed: true,
    };
  }
}
