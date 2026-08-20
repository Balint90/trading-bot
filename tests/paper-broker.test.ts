import assert from "node:assert/strict";
import test from "node:test";

import { TradingEventBus } from "../src/core/events.js";
import type { Candle } from "../src/core/types.js";
import { PaperBroker } from "../src/engine/paper-broker.js";

function candle(overrides: Partial<Candle> = {}): Candle {
  return {
    exchange: "bybit",
    symbol: "BTCUSDT",
    interval: "1m",
    timestamp: Date.now(),
    open: 100,
    high: 101,
    low: 99,
    close: 100,
    volume: 1,
    isClosed: true,
    ...overrides,
  };
}

test("fills a market entry and closes it at take-profit", () => {
  const eventBus = new TradingEventBus();
  const broker = new PaperBroker({ initialBalance: 1_000, feeRate: 0, eventBus });
  broker.start();
  eventBus.emit("candle:closed", candle());

  const entry = broker.placeMarketOrder({
    symbol: "BTCUSDT",
    side: "BUY",
    quantity: 2,
    stopLoss: 90,
    takeProfit: 110,
  });
  assert.equal(entry.status, "FILLED");
  assert.equal(broker.getBalance(), 800);
  assert.equal(broker.getPosition("BTCUSDT")?.quantity, 2);

  eventBus.emit("candle:closed", candle({ high: 111, low: 95, close: 109 }));
  assert.equal(broker.getPosition("BTCUSDT"), undefined);
  assert.equal(broker.getBalance(), 1_020);
});

test("reserves funds and fills a touched BUY limit", () => {
  const eventBus = new TradingEventBus();
  const broker = new PaperBroker({ initialBalance: 1_000, feeRate: 0, eventBus });
  broker.start();
  eventBus.emit("candle:closed", candle());

  const order = broker.placeLimitOrder({
    symbol: "BTCUSDT",
    side: "BUY",
    quantity: 2,
    limitPrice: 95,
  });
  assert.equal(order.status, "OPEN");
  assert.equal(broker.getAvailableBalance(), 810);

  eventBus.emit("candle:closed", candle({ low: 94, close: 96 }));
  assert.equal(broker.getOpenOrders().length, 0);
  assert.equal(broker.getPosition("BTCUSDT")?.averageEntryPrice, 95);
  assert.equal(broker.getBalance(), 810);
});

test("allows a limit order to reserve most of the available balance", () => {
  const eventBus = new TradingEventBus();
  const broker = new PaperBroker({ initialBalance: 1_000, feeRate: 0, eventBus });
  broker.start();
  eventBus.emit("candle:closed", candle());

  const order = broker.placeLimitOrder({
    symbol: "BTCUSDT",
    side: "BUY",
    quantity: 8,
    limitPrice: 100,
  });

  assert.equal(order.status, "OPEN");
  assert.equal(broker.getAvailableBalance(), 200);
});

test("fills a market SELL against an existing position", () => {
  const eventBus = new TradingEventBus();
  const broker = new PaperBroker({ initialBalance: 1_000, feeRate: 0, eventBus });
  broker.start();
  eventBus.emit("candle:closed", candle());
  broker.placeMarketOrder({ symbol: "BTCUSDT", side: "BUY", quantity: 2 });

  const exit = broker.placeMarketOrder({ symbol: "BTCUSDT", side: "SELL", quantity: 2 });

  assert.equal(exit.status, "FILLED");
  assert.equal(broker.getPosition("BTCUSDT"), undefined);
  assert.equal(broker.getBalance(), 1_000);
});
