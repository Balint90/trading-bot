import assert from "node:assert/strict";
import test from "node:test";

import { TradingEventBus } from "../src/core/events.js";
import type { Candle, StrategyEvaluation } from "../src/core/types.js";
import { PaperBroker } from "../src/engine/paper-broker.js";
import { MovingAverageCrossStrategy } from "../src/strategies/moving-average.strategy.js";
import { StrategyRunner } from "../src/strategies/strategy-runner.js";

function candle(close: number, timestamp: number): Candle {
  return {
    exchange: "synthetic",
    symbol: "BTCUSDT",
    interval: "1m",
    timestamp,
    open: close,
    high: close,
    low: close,
    close,
    volume: 1,
    isClosed: true,
  };
}

test("history primes indicators without trading and a later live crossover can trade", async () => {
  const eventBus = new TradingEventBus();
  const broker = new PaperBroker({ initialBalance: 100, feeRate: 0, eventBus });
  const strategy = new MovingAverageCrossStrategy(broker, {
    interval: "1m",
    fastPeriod: 2,
    slowPeriod: 3,
    orderQuantity: 1,
  });
  const runner = new StrategyRunner(eventBus, strategy);
  const evaluations: StrategyEvaluation[] = [];
  eventBus.on("strategy:evaluated", (evaluation) => evaluations.push(evaluation));

  await runner.prime([candle(3, 1), candle(2, 2), candle(1, 3), candle(4, 4)]);
  assert.equal(broker.getOrders().length, 0);
  assert.equal(broker.getPosition("BTCUSDT"), undefined);

  broker.start();
  runner.start();
  eventBus.emit("candle:closed", candle(1, 5));
  eventBus.emit("candle:closed", candle(0.5, 6));
  eventBus.emit("candle:closed", candle(4, 7));
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(broker.getPosition("BTCUSDT")?.quantity, 1);
  assert.equal(evaluations.at(-1)?.source, "stream");
  assert.equal(evaluations.at(-1)?.signal, "BUY");
});
