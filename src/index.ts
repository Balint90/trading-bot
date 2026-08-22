import { randomUUID } from "node:crypto";

import { DashboardServer } from "./api/dashboard-server.js";
import { BacktestEngine } from "./backtest/backtest-engine.js";
import { parseCliOptions } from "./config/cli.js";
import { config } from "./config/env.js";
import { logger } from "./config/logger.js";
import { portfolioDefinitions } from "./config/portfolios.js";
import { TradingEventBus } from "./core/events.js";
import type { Candle, CandleInterval, DcaPolicy, MarketDataSource } from "./core/types.js";
import { TradingEventRecorder } from "./database/event-recorder.js";
import { PortfolioStore } from "./database/portfolio-store.js";
import { TradingStore } from "./database/trading-store.js";
import { PortfolioManager } from "./engine/portfolio-manager.js";
import { AlpacaEquityFeed } from "./feeds/alpaca-equity.js";
import { KlineHistoryClient } from "./feeds/history.js";
import { SyntheticKlineFeed } from "./feeds/synthetic.js";
import { KlineWebSocketClient } from "./feeds/websocket.js";
import { createInstrumentRegistry } from "./instruments/registry.js";
import { FxRateService } from "./services/fx-rate-service.js";
import { DcaStrategy } from "./strategies/dca.strategy.js";
import { MovingAverageCrossStrategy } from "./strategies/moving-average.strategy.js";
import { StrategyRunner } from "./strategies/strategy-runner.js";

interface MarketDataFeed { start(): void; stop(): void }

function toError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}

async function main(): Promise<void> {
  const cli = parseCliOptions(process.argv.slice(2));
  if (cli.execution === "live") {
    throw new Error(
      "Live order execution is intentionally unavailable. Select a regulated broker, add its private adapter and complete paper/backtest validation first. Use --execution=paper.",
    );
  }

  const sessionId = randomUUID();
  const startedAt = Date.now();
  const marketSource: MarketDataSource = cli.market === "synthetic" ? "synthetic" : config.EXCHANGE;
  const activeIntervals = cli.mode === "test" ? [config.STRATEGY_INTERVAL] : config.INTERVALS;
  const eventBus = new TradingEventBus();
  const store = new TradingStore({
    path: config.DATABASE_PATH,
    candleRetentionDays1m: config.CANDLE_RETENTION_DAYS_1M,
    candleRetentionDays1h: config.CANDLE_RETENTION_DAYS_1H,
    strategyRetentionDays: config.STRATEGY_RETENTION_DAYS,
    equityRetentionDays: config.EQUITY_RETENTION_DAYS,
    eventRetentionDays: config.EVENT_RETENTION_DAYS,
    tradeRetentionDays: config.TRADE_RETENTION_DAYS,
  });
  const portfolioStore = new PortfolioStore({ path: config.DATABASE_PATH });
  store.prune();
  portfolioStore.recoverInterruptedRuntimeSessions(startedAt);
  portfolioStore.ensurePortfolios(portfolioDefinitions, config.INITIAL_BALANCE_USDT, startedAt);
  const recovery = portfolioStore.recoverPortfolios(portfolioDefinitions);
  portfolioStore.beginRuntimeSession(sessionId, startedAt);

  store.startSession(sessionId, cli.mode, marketSource, {
    market: cli.market,
    execution: cli.execution,
    symbols: config.SYMBOLS,
    intervals: activeIntervals,
    initialCapitalUsd: config.INITIAL_BALANCE_USDT,
    portfolios: portfolioDefinitions,
  });

  const portfolios = new PortfolioManager({
    definitions: portfolioDefinitions,
    initialCapital: config.INITIAL_BALANCE_USDT,
    eventBus,
    recovery,
    brokerDefaults: {
      feeRate: config.FEE_BPS / 10_000,
      slippageRate: config.SLIPPAGE_BPS / 10_000,
    },
  });

  const intradayStrategy = new MovingAverageCrossStrategy(portfolios.getBroker("intraday"), {
    interval: config.STRATEGY_INTERVAL,
    fastPeriod: config.FAST_SMA_PERIOD,
    slowPeriod: config.SLOW_SMA_PERIOD,
    orderCashPercent: config.INTRADAY_ORDER_BUDGET_PERCENT,
    stopLossPercent: config.STOP_LOSS_PERCENT / 100,
    takeProfitPercent: config.TAKE_PROFIT_PERCENT / 100,
    portfolioId: "intraday",
    strategyId: "intraday-sma",
  });
  const runners: Array<{ runner: StrategyRunner; interval: CandleInterval }> = [
    { runner: new StrategyRunner(eventBus, intradayStrategy), interval: config.STRATEGY_INTERVAL },
  ];
  if (config.SWING_ENABLED) {
    const swingStrategy = new MovingAverageCrossStrategy(portfolios.getBroker("swing"), {
      interval: config.SWING_INTERVAL,
      fastPeriod: config.SWING_FAST_SMA_PERIOD,
      slowPeriod: config.SWING_SLOW_SMA_PERIOD,
      orderCashPercent: config.SWING_ORDER_BUDGET_PERCENT,
      stopLossPercent: config.STOP_LOSS_PERCENT / 100,
      takeProfitPercent: config.TAKE_PROFIT_PERCENT / 100,
      portfolioId: "swing",
      strategyId: "swing-sma",
    });
    runners.push({ runner: new StrategyRunner(eventBus, swingStrategy), interval: config.SWING_INTERVAL });
  }

  const dcaPolicy: DcaPolicy = {
    enabled: config.DCA_ENABLED,
    portfolioId: "dca",
    symbol: config.DCA_SYMBOL,
    scheduleDay: config.DCA_SCHEDULE_DAY,
    monthlyBudgetPercent: config.DCA_MONTHLY_BUDGET_PERCENT,
    maxAssetAllocationPercent: config.DCA_MAX_ASSET_PERCENT,
    reserveFloorPercent: config.DCA_RESERVE_FLOOR_PERCENT,
    dipLookbackCandles: config.DCA_DIP_LOOKBACK_CANDLES,
    dipThresholdPercent: config.DCA_DIP_THRESHOLD_PERCENT,
    dipMultiplier: config.DCA_DIP_MULTIPLIER,
    maxDipBuysPerMonth: config.DCA_MAX_DIP_BUYS_PER_MONTH,
    minimumOrderNotional: config.DCA_MIN_ORDER_USD,
    targetProfitPercent: config.DCA_TARGET_PROFIT_PERCENT,
  };
  const dcaInitialCapital = config.INITIAL_BALANCE_USDT *
    (portfolioDefinitions.find((item) => item.id === "dca")?.allocationPercent ?? 0) / 100;
  const dca = new DcaStrategy({
    eventBus,
    broker: portfolios.getBroker("dca"),
    store: portfolioStore,
    policy: dcaPolicy,
    interval: config.DCA_INTERVAL,
    mode: cli.mode,
    testFrequencyCandles: config.DCA_TEST_FREQUENCY_CANDLES,
    initialCapital: dcaInitialCapital,
    feeRate: config.FEE_BPS / 10_000,
  });

  const recorder = new TradingEventRecorder({
    eventBus,
    broker: portfolios,
    store,
    portfolioStore,
    sessionId,
    marketSource,
  });
  recorder.start();
  recorder.captureSnapshot(startedAt);

  const fxRates = new FxRateService({
    store: portfolioStore,
    logger,
    fallbackUsdEur: config.FX_FALLBACK_USD_EUR,
    fallbackUsdHuf: config.FX_FALLBACK_USD_HUF,
    refreshHours: config.FX_REFRESH_HOURS,
  });
  const instruments = createInstrumentRegistry(config.SYMBOLS, config.EQUITY_SYMBOLS);
  const dashboard = new DashboardServer({
    host: config.DASHBOARD_HOST,
    port: config.DASHBOARD_PORT,
    eventBus,
    broker: portfolios,
    store,
    portfolioStore,
    backtest: new BacktestEngine(),
    logger,
    sessionId,
    mode: cli.mode,
    execution: cli.execution,
    marketSource,
    symbols: instruments.map((item) => item.symbol),
    intervals: [...new Set([...activeIntervals, ...(config.EQUITY_SYMBOLS.length ? ["1d" as const] : [])])],
    strategyInterval: config.STRATEGY_INTERVAL,
    instruments,
    dcaPolicy,
    getFxRates: () => fxRates.getRates(),
    getRuntimeSummary: () => portfolioStore.getRuntimeSummary(sessionId, startedAt),
  });

  const feeds: MarketDataFeed[] = cli.mode === "test"
    ? config.SYMBOLS.map((symbol) => new SyntheticKlineFeed({
        eventBus,
        logger,
        symbol,
        interval: config.STRATEGY_INTERVAL,
        tickIntervalMs: config.TEST_TICK_MS,
      }))
    : [new KlineWebSocketClient({
        exchange: config.EXCHANGE,
        symbols: config.SYMBOLS,
        intervals: config.INTERVALS,
        eventBus,
        logger,
      })];
  if (cli.mode === "live" && config.EQUITY_SYMBOLS.length > 0 &&
      config.ALPACA_API_KEY && config.ALPACA_SECRET_KEY) {
    feeds.push(new AlpacaEquityFeed({
      symbols: config.EQUITY_SYMBOLS,
      apiKey: config.ALPACA_API_KEY,
      secretKey: config.ALPACA_SECRET_KEY,
      pollMinutes: config.EQUITY_POLL_MINUTES,
      eventBus,
      logger,
    }));
  } else if (config.EQUITY_SYMBOLS.length > 0) {
    logger.warn("EQUITY_SYMBOLS is configured but Alpaca read-only keys are missing; equity feed is disabled");
  }

  attachLogging(eventBus, portfolios, cli.mode);
  logger.info({
    mode: cli.mode,
    market: cli.market,
    execution: cli.execution,
    marketSource,
    instruments: instruments.map((item) => item.symbol),
    intervals: activeIntervals,
    initialCapitalUsd: config.INITIAL_BALANCE_USDT,
    portfolios: portfolioDefinitions,
    dca: dcaPolicy,
  }, cli.mode === "test"
    ? "Starting accelerated multi-portfolio paper-trading test"
    : "Starting live-market multi-portfolio paper-trading session");

  await dashboard.start();
  fxRates.start();
  if (cli.mode === "live") {
    for (const item of runners) await primeFromHistory(item.runner, item.interval, store);
  }
  portfolios.start();
  for (const item of runners) item.runner.start();
  dca.start();
  for (const feed of feeds) feed.start();

  const heartbeatMs = Math.min(config.STATUS_INTERVAL_SECONDS * 1_000, 60_000);
  const statusTimer = setInterval(() => {
    portfolioStore.heartbeat(sessionId);
    recorder.captureSnapshot();
    dashboard.publishAccountSnapshot();
    logger.info({
      mode: cli.mode,
      runtime: portfolioStore.getRuntimeSummary(sessionId, startedAt, 7),
      snapshot: portfolios.getSnapshot(),
    }, "Periodic paper account status");
  }, heartbeatMs);
  statusTimer.unref();

  const retentionTimer = setInterval(() => store.prune(), 24 * 60 * 60_000);
  retentionTimer.unref();
  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    clearInterval(statusTimer);
    clearInterval(retentionTimer);
    for (const feed of feeds) feed.stop();
    dca.stop();
    for (const item of runners) item.runner.stop();
    portfolios.stop();
    fxRates.stop();
    portfolioStore.heartbeat(sessionId);
    recorder.captureSnapshot();
    portfolioStore.stopRuntimeSession(sessionId);
    store.stopSession(sessionId);
    logger.info({ signal, snapshot: portfolios.getSnapshot() }, "Paper trading session stopped");
    await dashboard.stop();
    portfolioStore.close();
    store.close();
  };
  process.once("SIGINT", () => void shutdown("SIGINT"));
  process.once("SIGTERM", () => void shutdown("SIGTERM"));
}

function attachLogging(eventBus: TradingEventBus, portfolios: PortfolioManager, mode: string): void {
  eventBus.on("feed:connected", (source) => logger.info({ source, mode }, "Market data connected"));
  eventBus.on("feed:disconnected", (source, code, reason) => {
    const details = { source, code, reason, mode };
    if (code === 1000) logger.info(details, "Market data disconnected");
    else logger.warn(details, "Market data disconnected");
  });
  eventBus.on("feed:error", (error) => logger.warn({ err: error }, "Market data issue"));
  eventBus.on("candle:closed", (candle) => logger.info({ candle }, "Closed candle received"));
  eventBus.on("strategy:evaluated", (evaluation) => {
    if (evaluation.source === "history") logger.debug({ evaluation }, "Strategy priming step");
    else logger.info({ evaluation }, "Strategy evaluated");
  });
  eventBus.on("strategy:error", (strategyName, error) => logger.error({ err: error, strategy: strategyName }, "Strategy evaluation failed"));
  eventBus.on("order:created", (order) => logger.info({ order }, "Paper order created"));
  eventBus.on("order:filled", (order) => logger.info({ order, snapshot: portfolios.getSnapshot() }, "Paper order filled"));
  eventBus.on("order:rejected", (order, reason) => logger.warn({ orderId: order.id, reason }, "Paper order rejected"));
  eventBus.on("position:opened", (position) => logger.info({ position }, "Paper position opened"));
  eventBus.on("position:closed", (position) => logger.info({ position }, "Paper position closed"));
}

async function primeFromHistory(
  runner: StrategyRunner,
  interval: CandleInterval,
  store: TradingStore,
): Promise<void> {
  const history = new KlineHistoryClient({ exchange: config.EXCHANGE });
  for (const symbol of config.SYMBOLS) {
    try {
      const required = interval === config.SWING_INTERVAL
        ? Math.max(config.HISTORY_CANDLES, config.SWING_SLOW_SMA_PERIOD)
        : config.HISTORY_CANDLES;
      const candles: Candle[] = await history.fetchClosedCandles(symbol, interval, required);
      store.saveCandles(candles);
      await runner.prime(candles);
      logger.info({ symbol, interval, candlesLoaded: candles.length }, "Strategy history warm-up completed");
    } catch (error) {
      logger.warn({ err: toError(error), symbol, interval }, "Historical warm-up failed; continuing cold");
    }
  }
}

void main().catch((error: unknown) => {
  logger.fatal({ err: toError(error) }, "Paper trading bot failed to start");
  process.exitCode = 1;
});
