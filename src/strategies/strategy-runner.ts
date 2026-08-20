import type { TradingEventBus } from "../core/events.js";
import type { Candle } from "../core/types.js";
import type { TradingStrategy } from "./base.strategy.js";

function toError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}

export class StrategyRunner {
  private attached = false;
  private readonly candleListener = (candle: Candle): void => {
    try {
      const evaluation = this.strategy.onCandle(candle);
      void Promise.resolve(evaluation).catch((error: unknown) => {
        this.eventBus.emit("strategy:error", this.strategy.name, toError(error));
      });
    } catch (error) {
      this.eventBus.emit("strategy:error", this.strategy.name, toError(error));
    }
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
}
