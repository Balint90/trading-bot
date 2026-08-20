import type { Candle } from "../core/types.js";

export interface TradingStrategy {
  readonly name: string;
  onCandle(candle: Candle): void | Promise<void>;
}

