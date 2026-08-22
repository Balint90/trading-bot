import type { TradingEventBus } from "../core/events.js";
import type { MarketDataSource } from "../core/types.js";
import type { PortfolioManager } from "../engine/portfolio-manager.js";
import type { PortfolioStore } from "./portfolio-store.js";
import type { TradingStore } from "./trading-store.js";

export interface TradingEventRecorderOptions {
  eventBus: TradingEventBus;
  broker: PortfolioManager;
  store: TradingStore;
  portfolioStore: PortfolioStore;
  sessionId: string;
  marketSource: MarketDataSource;
}

export class TradingEventRecorder {
  private started = false;

  constructor(private readonly options: TradingEventRecorderOptions) {}

  start(): void {
    if (this.started) return;
    this.started = true;
    const { eventBus, store, sessionId, marketSource } = this.options;

    eventBus.on("candle:closed", (candle) => store.saveCandles([candle]));
    eventBus.on("strategy:evaluated", (evaluation) =>
      store.saveStrategyEvaluation(sessionId, marketSource, evaluation),
    );
    eventBus.on("feed:connected", (source) =>
      store.saveEvent(sessionId, "info", "feed:connected", { source }),
    );
    eventBus.on("feed:disconnected", (source, code, reason) =>
      store.saveEvent(sessionId, code === 1000 ? "info" : "warn", "feed:disconnected", {
        source,
        code,
        reason,
      }),
    );
    eventBus.on("feed:error", (error) =>
      store.saveEvent(sessionId, "error", "feed:error", { message: error.message }),
    );
    eventBus.on("strategy:error", (strategyName, error) =>
      store.saveEvent(sessionId, "error", "strategy:error", {
        strategyName,
        message: error.message,
      }),
    );
    eventBus.on("order:created", (order) => {
      store.saveOrder(sessionId, marketSource, order);
      store.saveEvent(sessionId, "info", "order:created", order);
    });
    eventBus.on("order:filled", (order) => {
      store.saveOrder(sessionId, marketSource, order);
      this.options.portfolioStore.recordFilledOrder(order);
      store.saveEvent(sessionId, "info", "order:filled", order);
      this.captureSnapshot();
    });
    eventBus.on("order:canceled", (order) => {
      store.saveOrder(sessionId, marketSource, order);
      store.saveEvent(sessionId, "info", "order:canceled", order);
    });
    eventBus.on("order:rejected", (order, reason) => {
      store.saveOrder(sessionId, marketSource, order);
      store.saveEvent(sessionId, "warn", "order:rejected", { order, reason });
    });
    eventBus.on("position:opened", (position) => {
      store.savePositionEvent(sessionId, "OPENED", position);
      store.saveEvent(sessionId, "info", "position:opened", position);
    });
    eventBus.on("position:closed", (position) => {
      store.savePositionEvent(sessionId, "CLOSED", position);
      store.saveEvent(sessionId, "info", "position:closed", position);
    });
  }

  captureSnapshot(timestamp = Date.now()): void {
    const aggregate = this.options.broker.getSnapshot();
    this.options.store.saveEquitySnapshot(
      this.options.sessionId,
      aggregate,
      timestamp,
    );
    for (const portfolio of this.options.broker.getPortfolioSnapshots()) {
      this.options.portfolioStore.savePortfolioEquity(
        this.options.sessionId,
        portfolio.portfolioId,
        portfolio.balance,
        portfolio.equity,
        timestamp,
      );
    }
  }
}
