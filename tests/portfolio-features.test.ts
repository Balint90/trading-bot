import assert from "node:assert/strict";
import test from "node:test";

import { BacktestEngine } from "../src/backtest/backtest-engine.js";
import { TradingEventBus } from "../src/core/events.js";
import type { Candle, DcaPolicy, Order, PortfolioDefinition } from "../src/core/types.js";
import { PortfolioStore } from "../src/database/portfolio-store.js";
import { PortfolioManager } from "../src/engine/portfolio-manager.js";
import { DcaStrategy } from "../src/strategies/dca.strategy.js";

const definitions: PortfolioDefinition[] = [
  { id: "intraday", name: "Napon belüli", kind: "INTRADAY", allocationPercent: 25, baseCurrency: "USD", enabled: true },
  { id: "dca", name: "DCA", kind: "DCA", allocationPercent: 50, baseCurrency: "USD", enabled: true },
  { id: "reserve", name: "Tartalék", kind: "RESERVE", allocationPercent: 25, baseCurrency: "USD", enabled: true },
];

function candle(index: number, close = 100): Candle {
  return {
    exchange: "synthetic",
    symbol: "BTCUSDT",
    interval: "1m",
    timestamp: Date.UTC(2026, 0, 1, 0, index),
    open: close,
    high: close,
    low: close,
    close,
    volume: 1,
    isClosed: true,
  };
}

test("isolates capital between strategy portfolios", () => {
  const eventBus = new TradingEventBus();
  const manager = new PortfolioManager({
    definitions,
    initialCapital: 100,
    eventBus,
    brokerDefaults: { feeRate: 0, slippageRate: 0 },
  });
  manager.start();
  eventBus.emit("candle:closed", candle(0));
  manager.getBroker("intraday").placeMarketOrder({ symbol: "BTCUSDT", side: "BUY", quantity: 0.1 });
  assert.equal(manager.getBroker("intraday").getBalance(), 15);
  assert.equal(manager.getBroker("dca").getBalance(), 50);
  assert.equal(manager.getBroker("reserve").getBalance(), 25);
  assert.equal(manager.getSnapshot().equity, 100);
});

test("persists FIFO lots, cash and runtime summaries", () => {
  const store = new PortfolioStore({ path: ":memory:", timezone: "UTC" });
  store.ensurePortfolios(definitions, 100, 1);
  const buy: Order = {
    id: "buy-1", symbol: "BTCUSDT", side: "BUY", type: "MARKET", quantity: 0.1,
    status: "FILLED", createdAt: 10, updatedAt: 10, filledAt: 10, fillPrice: 100,
    fee: 0.01, portfolioId: "dca", strategyId: "dca-time-based",
  };
  store.recordFilledOrder(buy);
  const recovered = store.recoverPortfolios(definitions).get("dca")!;
  assert.equal(recovered.initialBalance, 39.99);
  assert.equal(recovered.initialPositions[0]?.averageEntryPrice, 100);
  assert.equal(store.getLots("dca").length, 1);

  store.beginRuntimeSession("session", 1_000);
  store.heartbeat("session", 61_000, 120_000);
  assert.equal(store.recoverInterruptedRuntimeSessions(91_000), 1);
  store.beginRuntimeSession("session-2", 61_000);
  store.stopRuntimeSession("session-2", 91_000);
  const runtime = store.getRuntimeSummary("session", 1_000);
  assert.equal(runtime.currentUptimeMs >= 90_000, true);
  assert.equal(runtime.totalRuntimeMs, 90_000);
  store.close();
});

test("time-based DCA respects its cash reserve", () => {
  const eventBus = new TradingEventBus();
  const store = new PortfolioStore({ path: ":memory:", timezone: "UTC" });
  store.ensurePortfolios(definitions, 100, 1);
  const manager = new PortfolioManager({
    definitions,
    initialCapital: 100,
    eventBus,
    brokerDefaults: { feeRate: 0, slippageRate: 0 },
  });
  const policy: DcaPolicy = {
    enabled: true, portfolioId: "dca", symbol: "BTCUSDT", scheduleDay: 10,
    monthlyBudgetPercent: 20, maxAssetAllocationPercent: 80, reserveFloorPercent: 20,
    dipLookbackCandles: 2, dipThresholdPercent: 15, dipMultiplier: 0.5,
    maxDipBuysPerMonth: 0, minimumOrderNotional: 5, targetProfitPercent: 15,
  };
  const strategy = new DcaStrategy({
    eventBus, broker: manager.getBroker("dca"), store, policy, interval: "1d", mode: "test",
    testFrequencyCandles: 2, initialCapital: 50, feeRate: 0,
  });
  manager.start();
  strategy.start();
  for (let index = 0; index < 10; index += 1) eventBus.emit("candle:closed", candle(index));
  assert.equal(Math.abs(manager.getBroker("dca").getBalance() - 10) < 1e-9, true);
  assert.equal(manager.getBroker("reserve").getBalance(), 25);
  store.close();
});

test("backtest compares DCA with buy-and-hold and reports drawdown", () => {
  const candles = [100, 80, 90, 120].map((close, index) => candle(index, close));
  const result = new BacktestEngine().run(candles, {
    initialCapital: 100,
    contribution: 25,
    frequencyBars: 1,
    feeRate: 0,
    slippageRate: 0,
  });
  assert.equal(result.strategy.trades, 4);
  assert.equal(result.benchmark.trades, 1);
  assert.equal(result.strategy.maxDrawdownPercent > 0, true);
  assert.equal(result.benchmark.endingEquity, 120);
});
