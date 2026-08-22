import { EventEmitter } from "node:events";

import type {
  Candle,
  ClosedPosition,
  MarketDataSource,
  Order,
  Position,
  StrategyEvaluation,
} from "./types.js";

export interface TradingEventMap {
  "candle:update": [candle: Candle];
  "candle:closed": [candle: Candle];
  "feed:connected": [source: MarketDataSource];
  "feed:disconnected": [source: MarketDataSource, code: number, reason: string];
  "feed:error": [error: Error];
  "order:created": [order: Order];
  "order:filled": [order: Order];
  "order:canceled": [order: Order];
  "order:rejected": [order: Order, reason: string];
  "position:opened": [position: Position];
  "position:updated": [position: Position];
  "position:closed": [position: ClosedPosition];
  "strategy:evaluated": [evaluation: StrategyEvaluation];
  "strategy:error": [strategyName: string, error: Error];
}

type TradingEventName = keyof TradingEventMap;

/** A small, strictly typed facade over Node's EventEmitter. */
export class TradingEventBus {
  private readonly emitter = new EventEmitter();

  on<K extends TradingEventName>(
    eventName: K,
    listener: (...args: TradingEventMap[K]) => void,
  ): this {
    this.emitter.on(eventName, listener);
    return this;
  }

  once<K extends TradingEventName>(
    eventName: K,
    listener: (...args: TradingEventMap[K]) => void,
  ): this {
    this.emitter.once(eventName, listener);
    return this;
  }

  off<K extends TradingEventName>(
    eventName: K,
    listener: (...args: TradingEventMap[K]) => void,
  ): this {
    this.emitter.off(eventName, listener);
    return this;
  }

  emit<K extends TradingEventName>(eventName: K, ...args: TradingEventMap[K]): boolean {
    return this.emitter.emit(eventName, ...args);
  }
}
