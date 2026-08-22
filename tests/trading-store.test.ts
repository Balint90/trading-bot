import assert from "node:assert/strict";
import { test } from "node:test";

import type { BrokerSnapshot, Candle, Order, StrategyEvaluation } from "../src/core/types.js";
import { TradingStore } from "../src/database/trading-store.js";

const DAY_MS = 86_400_000;

function store(): TradingStore {
  return new TradingStore({
    path: ":memory:",
    candleRetentionDays1m: 1,
    candleRetentionDays1h: 10,
    strategyRetentionDays: 1,
    equityRetentionDays: 1,
    eventRetentionDays: 1,
    tradeRetentionDays: 1,
  });
}

function candle(timestamp: number, interval: Candle["interval"] = "1m"): Candle {
  return {
    exchange: "synthetic",
    symbol: "BTCUSDT",
    interval,
    timestamp,
    open: 100,
    high: 102,
    low: 99,
    close: 101,
    volume: 12,
    isClosed: true,
  };
}

test("TradingStore persists dashboard history in chronological order", () => {
  const database = store();
  database.startSession("session-1", "test", "synthetic", { strategy: "sma" }, 1_000);
  database.saveCandles([candle(3_000), candle(1_000), candle(2_000)]);

  const evaluation: StrategyEvaluation = {
    strategyName: "moving-average-cross",
    source: "stream",
    symbol: "BTCUSDT",
    interval: "1m",
    timestamp: 3_000,
    close: 101,
    fastAverage: 100.5,
    slowAverage: 100,
    samplesCollected: 20,
    samplesRequired: 20,
    phase: "BULLISH",
    signal: "BUY",
  };
  database.saveStrategyEvaluation("session-1", "synthetic", evaluation);

  const order: Order = {
    id: "order-1",
    symbol: "BTCUSDT",
    side: "BUY",
    type: "MARKET",
    quantity: 0.001,
    status: "FILLED",
    createdAt: 3_000,
    updatedAt: 3_001,
    filledAt: 3_001,
    fillPrice: 101,
    fee: 0.000101,
  };
  database.saveOrder("session-1", "synthetic", order);

  const snapshot: BrokerSnapshot = {
    balance: 9_999.89,
    availableBalance: 9_999.89,
    equity: 10_000,
    openOrders: [],
    positions: [],
  };
  database.saveEquitySnapshot("session-1", snapshot, 4_000);
  database.saveEvent("session-1", "info", "order:filled", order, 4_000);

  assert.deepEqual(database.getCandles("synthetic", "BTCUSDT", "1m", 10).map((item) => item.timestamp), [1_000, 2_000, 3_000]);
  assert.deepEqual(database.getStrategyEvaluations("session-1", "BTCUSDT", "1m", 10), [evaluation]);
  assert.equal(database.getOrders("session-1", 10)[0]?.status, "FILLED");
  assert.equal(database.getEquity("session-1", 10)[0]?.equity, 10_000);
  assert.equal(database.getEvents("session-1", 10)[0]?.eventType, "order:filled");
  database.close();
});

test("TradingStore prunes each history class by its configured retention", () => {
  const database = store();
  const now = 20 * DAY_MS;
  const old = now - 2 * DAY_MS;
  const fresh = now - 12 * 60 * 60 * 1_000;
  database.startSession("session-2", "test", "synthetic", {}, old);
  database.saveCandles([candle(old, "1m"), candle(fresh, "1m"), candle(old, "1h")]);
  database.saveStrategyEvaluation("session-2", "synthetic", {
    strategyName: "moving-average-cross",
    source: "stream",
    symbol: "BTCUSDT",
    interval: "1m",
    timestamp: old,
    close: 100,
    samplesCollected: 1,
    samplesRequired: 20,
    phase: "WARMING_UP",
    signal: "HOLD",
  });
  database.saveEquitySnapshot("session-2", {
    balance: 10_000,
    availableBalance: 10_000,
    equity: 10_000,
    openOrders: [],
    positions: [],
  }, old);
  database.saveEvent("session-2", "info", "old:event", {}, old);

  database.prune(now);

  assert.deepEqual(database.getCandles("synthetic", "BTCUSDT", "1m", 10).map((item) => item.timestamp), [fresh]);
  assert.deepEqual(database.getCandles("synthetic", "BTCUSDT", "1h", 10).map((item) => item.timestamp), [old]);
  assert.equal(database.getStrategyEvaluations("session-2", "BTCUSDT", "1m", 10).length, 0);
  assert.equal(database.getEquity("session-2", 10).length, 0);
  assert.equal(database.getEvents("session-2", 10).length, 0);
  database.close();
});
