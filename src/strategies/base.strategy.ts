import type { Candle, StrategyEvaluation } from "../core/types.js";

export interface StrategyContext {
  allowTrading: boolean;
  source: "history" | "stream";
}

export interface TradingStrategy {
  readonly name: string;
  onCandle(
    candle: Candle,
    context: StrategyContext,
  ): StrategyEvaluation | undefined | Promise<StrategyEvaluation | undefined>;
}
