import type { Candle, CandleInterval } from "../core/types.js";
import type { PaperBroker } from "../engine/paper-broker.js";
import type { TradingStrategy } from "./base.strategy.js";

export interface MovingAverageStrategyOptions {
  interval: CandleInterval;
  fastPeriod?: number;
  slowPeriod?: number;
  orderQuantity: number;
  stopLossPercent?: number;
  takeProfitPercent?: number;
}

function average(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/** Minimal example strategy proving that candle:closed drives virtual orders. */
export class MovingAverageCrossStrategy implements TradingStrategy {
  readonly name = "moving-average-cross";
  private readonly fastPeriod: number;
  private readonly slowPeriod: number;
  private readonly closesBySymbol = new Map<string, number[]>();
  private readonly previousRelation = new Map<string, number>();

  constructor(
    private readonly broker: PaperBroker,
    private readonly options: MovingAverageStrategyOptions,
  ) {
    this.fastPeriod = options.fastPeriod ?? 5;
    this.slowPeriod = options.slowPeriod ?? 20;
    if (this.fastPeriod <= 0 || this.slowPeriod <= this.fastPeriod) {
      throw new Error("Periods must satisfy 0 < fastPeriod < slowPeriod");
    }
  }

  onCandle(candle: Candle): void {
    if (candle.interval !== this.options.interval) return;

    const closes = this.closesBySymbol.get(candle.symbol) ?? [];
    closes.push(candle.close);
    if (closes.length > this.slowPeriod) closes.shift();
    this.closesBySymbol.set(candle.symbol, closes);
    if (closes.length < this.slowPeriod) return;

    const fast = average(closes.slice(-this.fastPeriod));
    const slow = average(closes);
    const relation = Math.sign(fast - slow);
    const previous = this.previousRelation.get(candle.symbol);
    this.previousRelation.set(candle.symbol, relation);
    if (previous === undefined || relation === 0 || relation === previous) return;

    const position = this.broker.getPosition(candle.symbol);
    if (previous <= 0 && relation > 0 && !position) {
      this.broker.placeMarketOrder({
        symbol: candle.symbol,
        side: "BUY",
        quantity: this.options.orderQuantity,
        stopLoss: candle.close * (1 - (this.options.stopLossPercent ?? 0.02)),
        takeProfit: candle.close * (1 + (this.options.takeProfitPercent ?? 0.04)),
      });
    } else if (previous >= 0 && relation < 0 && position) {
      this.broker.placeMarketOrder({
        symbol: candle.symbol,
        side: "SELL",
        quantity: position.quantity,
      });
    }
  }
}

