import { config } from "./config/env.js";
import { logger } from "./config/logger.js";
import { TradingEventBus } from "./core/events.js";
import { PaperBroker } from "./engine/paper-broker.js";
import { KlineWebSocketClient } from "./feeds/websocket.js";
import { MovingAverageCrossStrategy } from "./strategies/moving-average.strategy.js";
import { StrategyRunner } from "./strategies/strategy-runner.js";

const eventBus = new TradingEventBus();
const broker = new PaperBroker({
  initialBalance: config.INITIAL_BALANCE_USDT,
  feeRate: config.FEE_BPS / 10_000,
  slippageRate: config.SLIPPAGE_BPS / 10_000,
  eventBus,
});
const strategy = new MovingAverageCrossStrategy(broker, {
  interval: "1m",
  orderQuantity: config.ORDER_QUANTITY,
});
const strategyRunner = new StrategyRunner(eventBus, strategy);
const feed = new KlineWebSocketClient({
  exchange: config.EXCHANGE,
  symbols: config.SYMBOLS,
  intervals: config.INTERVALS,
  eventBus,
  logger,
});

eventBus.on("feed:connected", (exchange) => logger.info({ exchange }, "Market data connected"));
eventBus.on("feed:disconnected", (exchange, code, reason) =>
  logger.warn({ exchange, code, reason }, "Market data disconnected"),
);
eventBus.on("feed:error", (error) => logger.warn({ err: error }, "Market data issue"));
eventBus.on("strategy:error", (strategyName, error) =>
  logger.error({ err: error, strategy: strategyName }, "Strategy evaluation failed"),
);
eventBus.on("order:filled", (order) =>
  logger.info({ order, snapshot: broker.getSnapshot() }, "Paper order filled"),
);
eventBus.on("order:rejected", (order, reason) =>
  logger.warn({ orderId: order.id, reason }, "Paper order rejected"),
);
eventBus.on("position:closed", (position) =>
  logger.info({ position, snapshot: broker.getSnapshot() }, "Paper position closed"),
);

broker.start();
strategyRunner.start();
feed.start();

function shutdown(signal: string): void {
  logger.info({ signal, snapshot: broker.getSnapshot() }, "Shutting down paper trading bot");
  feed.stop();
  strategyRunner.stop();
  broker.stop();
}

process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));

