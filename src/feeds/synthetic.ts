import type { Logger } from "pino";

import type { TradingEventBus } from "../core/events.js";
import type { Candle, CandleInterval } from "../core/types.js";

export interface SyntheticKlineFeedOptions {
  eventBus: TradingEventBus;
  logger: Logger;
  symbol: string;
  interval: CandleInterval;
  tickIntervalMs?: number;
}

const pricePattern = [
  100, 99, 98, 97, 96, 95, 94, 93, 92, 91, 90, 89, 88, 87, 86, 85, 84, 83, 82, 81,
  82, 84, 87, 91, 96, 102, 108, 112, 109, 104, 98, 92, 86, 82,
];

const intervalDurationMs: Record<CandleInterval, number> = {
  "1m": 60_000,
  "1h": 3_600_000,
  "4h": 14_400_000,
  "1d": 86_400_000,
  "1w": 604_800_000,
};

/** Fast deterministic market data for demonstrations and automated checks. */
export class SyntheticKlineFeed {
  private readonly tickIntervalMs: number;
  private timer?: NodeJS.Timeout;
  private patternIndex = 0;
  private previousClose = pricePattern[0]!;
  private nextTimestamp: number;

  constructor(private readonly options: SyntheticKlineFeedOptions) {
    this.tickIntervalMs = options.tickIntervalMs ?? 250;
    const duration = intervalDurationMs[options.interval];
    this.nextTimestamp = Math.floor(Date.now() / duration) * duration;
  }

  start(): void {
    if (this.timer) return;
    this.options.eventBus.emit("feed:connected", "synthetic");
    this.emitNextCandle();
    this.timer = setInterval(() => this.emitNextCandle(), this.tickIntervalMs);
  }

  stop(): void {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = undefined;
    this.options.eventBus.emit("feed:disconnected", "synthetic", 1000, "Test feed stopped");
  }

  private emitNextCandle(): void {
    const close = pricePattern[this.patternIndex % pricePattern.length]!;
    const open = this.previousClose;
    const candle: Candle = {
      exchange: "synthetic",
      symbol: this.options.symbol.toUpperCase(),
      interval: this.options.interval,
      timestamp: this.nextTimestamp,
      open,
      high: Math.max(open, close) * 1.001,
      low: Math.min(open, close) * 0.999,
      close,
      volume: 10 + this.patternIndex,
      isClosed: true,
    };

    this.previousClose = close;
    this.nextTimestamp += intervalDurationMs[this.options.interval];
    this.patternIndex += 1;
    this.options.eventBus.emit("candle:update", candle);
    this.options.eventBus.emit("candle:closed", candle);
  }
}
