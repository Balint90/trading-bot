import type { TradingEventBus } from "../core/events.js";
import type { Candle } from "../core/types.js";
import type { StrategyContext, TradingStrategy } from "./base.strategy.js";

function toError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}

export class StrategyRunner {
  private attached = false;
  private readonly candleListener = (candle: Candle): void => {
    void this.evaluate(candle, { allowTrading: true, source: "stream" });
  };

  constructor(
    private readonly eventBus: TradingEventBus,
    private readonly strategy: TradingStrategy,
  ) {}

  start(): void {
    if (this.attached) return;
    this.eventBus.on("candle:closed", this.candleListener);
    this.attached = true;
  }

  stop(): void {
    if (!this.attached) return;
    this.eventBus.off("candle:closed", this.candleListener);
    this.attached = false;
  }

  async prime(candles: Candle[]): Promise<void> {
    const sorted = [...candles].sort((left, right) => left.timestamp - right.timestamp);
    for (const candle of sorted) {
      await this.evaluate(candle, { allowTrading: false, source: "history" });
    }
  }

  private async evaluate(candle: Candle, context: StrategyContext): Promise<void> {
    try {
      const evaluation = await this.strategy.onCandle(candle, context);
      if (evaluation) this.eventBus.emit("strategy:evaluated", evaluation);
    } catch (error) {
      this.eventBus.emit("strategy:error", this.strategy.name, toError(error));
    }
  }
}
