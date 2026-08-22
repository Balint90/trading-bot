import { existsSync } from "node:fs";
import { resolve } from "node:path";

import staticPlugin from "@fastify/static";
import websocket from "@fastify/websocket";
import Fastify, { type FastifyInstance } from "fastify";
import type { Logger } from "pino";
import type WebSocket from "ws";
import { z } from "zod";

import type { AppMode } from "../config/cli.js";
import type { TradingEventBus } from "../core/events.js";
import type {
  CandleInterval,
  DcaPolicy,
  ExecutionMode,
  FxRates,
  Instrument,
  MarketDataSource,
  RuntimeSummary,
} from "../core/types.js";
import type { BacktestEngine } from "../backtest/backtest-engine.js";
import type { PortfolioStore } from "../database/portfolio-store.js";
import type { TradingStore } from "../database/trading-store.js";
import type { PortfolioManager } from "../engine/portfolio-manager.js";

export interface DashboardServerOptions {
  host: string;
  port: number;
  eventBus: TradingEventBus;
  broker: PortfolioManager;
  store: TradingStore;
  portfolioStore: PortfolioStore;
  backtest: BacktestEngine;
  logger: Logger;
  sessionId: string;
  mode: AppMode;
  execution: ExecutionMode;
  marketSource: MarketDataSource;
  symbols: string[];
  intervals: CandleInterval[];
  strategyInterval: CandleInterval;
  instruments: Instrument[];
  dcaPolicy: DcaPolicy;
  getFxRates: () => FxRates;
  getRuntimeSummary: () => RuntimeSummary;
  webRoot?: string;
}

const historyQuerySchema = z.object({
  symbol: z.string().regex(/^[A-Z0-9]+$/),
  interval: z.enum(["1m", "1h", "4h", "1d", "1w"]),
  limit: z.coerce.number().int().min(1).max(5_000).default(1_000),
  before: z.coerce.number().int().positive().optional(),
});

const limitQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(5_000).default(500),
});

const lotsQuerySchema = z.object({ portfolioId: z.string().min(1).optional() });

const backtestQuerySchema = z.object({
  symbol: z.string().regex(/^[A-Z0-9.]+$/),
  interval: z.enum(["1m", "1h", "4h", "1d", "1w"]),
  limit: z.coerce.number().int().min(20).max(5_000).default(1_000),
  initialCapital: z.coerce.number().positive().max(10_000_000).default(100),
  contribution: z.coerce.number().positive().max(10_000_000).default(10),
  frequencyBars: z.coerce.number().int().positive().max(5_000).default(30),
});

export class DashboardServer {
  private readonly server: FastifyInstance;
  private readonly clients = new Set<WebSocket>();
  private readonly startedAt = Date.now();
  private feedConnected = false;

  constructor(private readonly options: DashboardServerOptions) {
    this.server = Fastify({ logger: false });
    this.attachEventBroadcasts();
  }

  async start(): Promise<void> {
    await this.server.register(websocket);
    this.registerApiRoutes();

    this.server.get("/ws", { websocket: true }, (socket) => {
      this.clients.add(socket);
      socket.send(JSON.stringify({
        type: "state:update",
        payload: {
          ...this.runtimeState(),
          account: this.options.broker.getSnapshot(),
          portfolios: this.options.broker.getPortfolioSnapshots(),
          runtimeSummary: this.options.getRuntimeSummary(),
          fx: this.options.getFxRates(),
          dcaPolicy: this.options.dcaPolicy,
          instruments: this.options.instruments,
        },
      }));
      socket.on("close", () => this.clients.delete(socket));
      socket.on("error", () => this.clients.delete(socket));
    });

    const webRoot = resolve(this.options.webRoot ?? "web/dist");
    if (existsSync(webRoot)) {
      await this.server.register(staticPlugin, { root: webRoot, prefix: "/" });
    } else {
      this.server.get("/", async () => ({
        message: "Dashboard frontend is not built. Run pnpm build:web.",
      }));
    }

    await this.server.listen({ host: this.options.host, port: this.options.port });
    this.options.logger.info(
      { url: `http://${this.options.host}:${this.options.port}` },
      "Local trading dashboard available",
    );
  }

  async stop(): Promise<void> {
    for (const client of this.clients) client.close(1001, "Dashboard shutting down");
    this.clients.clear();
    await this.server.close();
  }

  publishAccountSnapshot(): void {
    this.broadcast("account:update", this.options.broker.getSnapshot());
    this.broadcast("portfolio:update", this.options.broker.getPortfolioSnapshots());
    this.broadcast("runtime:update", this.options.getRuntimeSummary());
  }

  private registerApiRoutes(): void {
    this.server.get("/api/health", async () => ({ ok: true, ...this.runtimeState() }));
    this.server.get("/api/state", async () => ({
      ...this.runtimeState(),
      account: this.options.broker.getSnapshot(),
      portfolios: this.options.broker.getPortfolioSnapshots(),
      runtimeSummary: this.options.getRuntimeSummary(),
      fx: this.options.getFxRates(),
      dcaPolicy: this.options.dcaPolicy,
      instruments: this.options.instruments,
    }));
    this.server.get("/api/runtime", async () => this.options.getRuntimeSummary());
    this.server.get("/api/portfolios", async () => this.options.broker.getPortfolioSnapshots());
    this.server.get("/api/fx", async () => this.options.getFxRates());
    this.server.get("/api/dca", async () => this.options.dcaPolicy);
    this.server.get("/api/instruments", async () => this.options.instruments);

    this.server.get("/api/lots", async (request, reply) => {
      const parsed = lotsQuerySchema.safeParse(request.query);
      if (!parsed.success) return reply.code(400).send({ error: z.prettifyError(parsed.error) });
      return this.options.portfolioStore.getLots(parsed.data.portfolioId);
    });

    this.server.get("/api/backtest", async (request, reply) => {
      const parsed = backtestQuerySchema.safeParse(request.query);
      if (!parsed.success) return reply.code(400).send({ error: z.prettifyError(parsed.error) });
      const source = this.sourceForSymbol(parsed.data.symbol);
      const candles = this.options.store.getCandles(
        source,
        parsed.data.symbol,
        parsed.data.interval,
        parsed.data.limit,
      );
      try {
        return this.options.backtest.run(candles, {
          initialCapital: parsed.data.initialCapital,
          contribution: parsed.data.contribution,
          frequencyBars: parsed.data.frequencyBars,
          feeRate: 0.001,
          slippageRate: 0.0002,
        });
      } catch (error) {
        return reply.code(422).send({ error: error instanceof Error ? error.message : String(error) });
      }
    });

    this.server.get("/api/candles", async (request, reply) => {
      const parsed = historyQuerySchema.safeParse(request.query);
      if (!parsed.success) return reply.code(400).send({ error: z.prettifyError(parsed.error) });
      return this.options.store.getCandles(
        this.sourceForSymbol(parsed.data.symbol),
        parsed.data.symbol,
        parsed.data.interval,
        parsed.data.limit,
        parsed.data.before,
      );
    });

    this.server.get("/api/strategy", async (request, reply) => {
      const parsed = historyQuerySchema.safeParse(request.query);
      if (!parsed.success) return reply.code(400).send({ error: z.prettifyError(parsed.error) });
      return this.options.store.getStrategyEvaluations(
        this.options.sessionId,
        parsed.data.symbol,
        parsed.data.interval,
        parsed.data.limit,
      );
    });

    this.server.get("/api/orders", async (request, reply) => {
      const parsed = limitQuerySchema.safeParse(request.query);
      if (!parsed.success) return reply.code(400).send({ error: z.prettifyError(parsed.error) });
      return this.options.store.getOrders(this.options.sessionId, parsed.data.limit);
    });

    this.server.get("/api/equity", async (request, reply) => {
      const parsed = limitQuerySchema.safeParse(request.query);
      if (!parsed.success) return reply.code(400).send({ error: z.prettifyError(parsed.error) });
      return this.options.store.getEquity(this.options.sessionId, parsed.data.limit);
    });

    this.server.get("/api/events", async (request, reply) => {
      const parsed = limitQuerySchema.safeParse(request.query);
      if (!parsed.success) return reply.code(400).send({ error: z.prettifyError(parsed.error) });
      return this.options.store.getEvents(this.options.sessionId, parsed.data.limit);
    });
  }

  private attachEventBroadcasts(): void {
    const { eventBus } = this.options;
    eventBus.on("feed:connected", (source) => {
      this.feedConnected = true;
      this.broadcast("feed:connected", { source });
      this.broadcast("state:update", this.runtimeState());
    });
    eventBus.on("feed:disconnected", (source, code, reason) => {
      this.feedConnected = false;
      this.broadcast("feed:disconnected", { source, code, reason });
      this.broadcast("state:update", this.runtimeState());
    });
    eventBus.on("candle:update", (candle) => this.broadcast("candle:update", candle));
    eventBus.on("candle:closed", (candle) => this.broadcast("candle:closed", candle));
    eventBus.on("strategy:evaluated", (evaluation) =>
      this.broadcast("strategy:evaluated", evaluation),
    );
    eventBus.on("order:created", (order) => this.broadcast("order:update", order));
    eventBus.on("order:filled", (order) => {
      this.broadcast("order:update", order);
      this.publishAccountSnapshot();
    });
    eventBus.on("order:canceled", (order) => this.broadcast("order:update", order));
    eventBus.on("order:rejected", (order, reason) =>
      this.broadcast("order:update", { ...order, rejectionReason: reason }),
    );
    eventBus.on("position:opened", (position) => {
      this.broadcast("position:update", position);
      this.publishAccountSnapshot();
    });
    eventBus.on("position:updated", (position) =>
      this.broadcast("position:update", position),
    );
    eventBus.on("position:closed", (position) => {
      this.broadcast("position:closed", position);
      this.publishAccountSnapshot();
    });
  }

  private runtimeState(): Record<string, unknown> {
    return {
      sessionId: this.options.sessionId,
      mode: this.options.mode,
      execution: "paper-only",
      executionMode: this.options.execution,
      marketSource: this.options.marketSource,
      feedConnected: this.feedConnected,
      symbols: this.options.symbols,
      intervals: this.options.intervals,
      strategyInterval: this.options.strategyInterval,
      startedAt: this.startedAt,
    };
  }

  private sourceForSymbol(symbol: string): MarketDataSource {
    const instrument = this.options.instruments.find((item) => item.symbol === symbol);
    return instrument && instrument.assetClass !== "CRYPTO" ? "alpaca" : this.options.marketSource;
  }

  private broadcast(type: string, payload: unknown): void {
    if (this.clients.size === 0) return;
    const message = JSON.stringify({ type, payload, sentAt: Date.now() });
    for (const client of this.clients) {
      if (client.readyState === client.OPEN) client.send(message);
    }
  }
}
