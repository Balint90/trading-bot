import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

import Database from "better-sqlite3";

import type {
  BrokerSnapshot,
  Candle,
  ClosedPosition,
  MarketDataSource,
  Order,
  Position,
  StrategyEvaluation,
} from "../core/types.js";
import type { AppMode } from "../config/cli.js";

export interface TradingStoreOptions {
  path: string;
  candleRetentionDays1m: number;
  candleRetentionDays1h: number;
  strategyRetentionDays: number;
  equityRetentionDays: number;
  eventRetentionDays: number;
  tradeRetentionDays: number;
}

export interface SessionRecord {
  id: string;
  startedAt: number;
  endedAt: number | null;
  mode: AppMode;
  marketSource: MarketDataSource;
  status: "RUNNING" | "STOPPED";
}

export interface EquityPoint {
  timestamp: number;
  balance: number;
  availableBalance: number;
  equity: number;
}

export interface StoredEvent {
  id: number;
  timestamp: number;
  level: string;
  eventType: string;
  payload: unknown;
}

const DAY_MS = 86_400_000;

export class TradingStore {
  private readonly database: Database.Database;
  private readonly insertCandles: (candles: Candle[]) => void;

  constructor(private readonly options: TradingStoreOptions) {
    const databasePath = options.path === ":memory:" ? options.path : resolve(options.path);
    if (databasePath !== ":memory:") mkdirSync(dirname(databasePath), { recursive: true });
    this.database = new Database(databasePath);
    this.database.pragma("journal_mode = WAL");
    this.database.pragma("synchronous = NORMAL");
    this.database.pragma("foreign_keys = ON");
    this.database.pragma("busy_timeout = 5000");
    this.migrate();
    this.insertCandles = this.database.transaction((candles: Candle[]) => {
      const statement = this.database.prepare(`
        INSERT INTO candles (
          market_source, symbol, interval, timestamp, open, high, low, close, volume
        ) VALUES (
          @marketSource, @symbol, @interval, @timestamp, @open, @high, @low, @close, @volume
        )
        ON CONFLICT(market_source, symbol, interval, timestamp) DO UPDATE SET
          open = excluded.open,
          high = excluded.high,
          low = excluded.low,
          close = excluded.close,
          volume = excluded.volume
      `);
      for (const candle of candles) {
        statement.run({
          marketSource: candle.exchange,
          symbol: candle.symbol,
          interval: candle.interval,
          timestamp: candle.timestamp,
          open: candle.open,
          high: candle.high,
          low: candle.low,
          close: candle.close,
          volume: candle.volume,
        });
      }
    });
  }

  close(): void {
    if (this.database.open) this.database.close();
  }

  startSession(
    id: string,
    mode: AppMode,
    marketSource: MarketDataSource,
    configuration: unknown,
    timestamp = Date.now(),
  ): void {
    this.database.prepare(`
      INSERT INTO sessions (id, started_at, mode, market_source, status, configuration_json)
      VALUES (?, ?, ?, ?, 'RUNNING', ?)
    `).run(id, timestamp, mode, marketSource, JSON.stringify(configuration));
  }

  stopSession(id: string, timestamp = Date.now()): void {
    this.database.prepare(`
      UPDATE sessions SET ended_at = ?, status = 'STOPPED' WHERE id = ?
    `).run(timestamp, id);
  }

  saveCandles(candles: Candle[]): void {
    if (candles.length > 0) this.insertCandles(candles);
  }

  saveStrategyEvaluation(
    sessionId: string,
    marketSource: MarketDataSource,
    evaluation: StrategyEvaluation,
  ): void {
    this.database.prepare(`
      INSERT INTO strategy_evaluations (
        session_id, market_source, strategy_name, source, symbol, interval, timestamp,
        close, fast_average, slow_average, samples_collected, samples_required, phase, signal
      ) VALUES (
        @sessionId, @marketSource, @strategyName, @source, @symbol, @interval, @timestamp,
        @close, @fastAverage, @slowAverage, @samplesCollected, @samplesRequired, @phase, @signal
      )
    `).run({
      sessionId,
      marketSource,
      strategyName: evaluation.strategyName,
      source: evaluation.source,
      symbol: evaluation.symbol,
      interval: evaluation.interval,
      timestamp: evaluation.timestamp,
      close: evaluation.close,
      fastAverage: evaluation.fastAverage ?? null,
      slowAverage: evaluation.slowAverage ?? null,
      samplesCollected: evaluation.samplesCollected,
      samplesRequired: evaluation.samplesRequired,
      phase: evaluation.phase,
      signal: evaluation.signal,
    });
  }

  saveOrder(sessionId: string, marketSource: MarketDataSource, order: Order): void {
    this.database.prepare(`
      INSERT INTO orders (
        id, session_id, market_source, symbol, side, type, quantity, limit_price,
        stop_loss, take_profit, status, created_at, updated_at, filled_at, fill_price,
        fee, rejection_reason, portfolio_id, strategy_id
      ) VALUES (
        @id, @sessionId, @marketSource, @symbol, @side, @type, @quantity, @limitPrice,
        @stopLoss, @takeProfit, @status, @createdAt, @updatedAt, @filledAt, @fillPrice,
        @fee, @rejectionReason, @portfolioId, @strategyId
      )
      ON CONFLICT(id) DO UPDATE SET
        status = excluded.status,
        updated_at = excluded.updated_at,
        filled_at = excluded.filled_at,
        fill_price = excluded.fill_price,
        fee = excluded.fee,
        rejection_reason = excluded.rejection_reason
    `).run({
      id: order.id,
      sessionId,
      marketSource,
      symbol: order.symbol,
      side: order.side,
      type: order.type,
      quantity: order.quantity,
      limitPrice: order.limitPrice ?? null,
      stopLoss: order.stopLoss ?? null,
      takeProfit: order.takeProfit ?? null,
      status: order.status,
      createdAt: order.createdAt,
      updatedAt: order.updatedAt,
      filledAt: order.filledAt ?? null,
      fillPrice: order.fillPrice ?? null,
      fee: order.fee ?? null,
      rejectionReason: order.rejectionReason ?? null,
      portfolioId: order.portfolioId ?? "default",
      strategyId: order.strategyId ?? "manual",
    });
  }

  savePositionEvent(
    sessionId: string,
    eventType: "OPENED" | "UPDATED" | "CLOSED",
    position: Position | ClosedPosition,
    timestamp = Date.now(),
  ): void {
    this.database.prepare(`
      INSERT INTO position_events (session_id, timestamp, event_type, symbol, payload_json)
      VALUES (?, ?, ?, ?, ?)
    `).run(sessionId, timestamp, eventType, position.symbol, JSON.stringify(position));
  }

  saveEquitySnapshot(sessionId: string, snapshot: BrokerSnapshot, timestamp = Date.now()): void {
    this.database.prepare(`
      INSERT INTO equity_snapshots (
        session_id, timestamp, balance, available_balance, equity, positions_json
      ) VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      sessionId,
      timestamp,
      snapshot.balance,
      snapshot.availableBalance,
      snapshot.equity,
      JSON.stringify(snapshot.positions),
    );
  }

  saveEvent(
    sessionId: string,
    level: "info" | "warn" | "error",
    eventType: string,
    payload: unknown,
    timestamp = Date.now(),
  ): void {
    this.database.prepare(`
      INSERT INTO bot_events (session_id, timestamp, level, event_type, payload_json)
      VALUES (?, ?, ?, ?, ?)
    `).run(sessionId, timestamp, level, eventType, JSON.stringify(payload));
  }

  getCandles(
    marketSource: MarketDataSource,
    symbol: string,
    interval: string,
    limit: number,
    before = Number.MAX_SAFE_INTEGER,
  ): Candle[] {
    const rows = this.database.prepare(`
      SELECT market_source, symbol, interval, timestamp, open, high, low, close, volume
      FROM candles
      WHERE market_source = ? AND symbol = ? AND interval = ? AND timestamp < ?
      ORDER BY timestamp DESC
      LIMIT ?
    `).all(marketSource, symbol, interval, before, limit) as Array<{
      market_source: MarketDataSource;
      symbol: string;
      interval: Candle["interval"];
      timestamp: number;
      open: number;
      high: number;
      low: number;
      close: number;
      volume: number;
    }>;
    return rows.reverse().map((row) => ({
      exchange: row.market_source,
      symbol: row.symbol,
      interval: row.interval,
      timestamp: row.timestamp,
      open: row.open,
      high: row.high,
      low: row.low,
      close: row.close,
      volume: row.volume,
      isClosed: true,
    }));
  }

  getStrategyEvaluations(sessionId: string, symbol: string, interval: string, limit: number): StrategyEvaluation[] {
    const rows = this.database.prepare(`
      SELECT strategy_name, source, symbol, interval, timestamp, close, fast_average,
             slow_average, samples_collected, samples_required, phase, signal
      FROM strategy_evaluations
      WHERE session_id = ? AND symbol = ? AND interval = ?
      ORDER BY timestamp DESC
      LIMIT ?
    `).all(sessionId, symbol, interval, limit) as Array<{
      strategy_name: string;
      source: StrategyEvaluation["source"];
      symbol: string;
      interval: StrategyEvaluation["interval"];
      timestamp: number;
      close: number;
      fast_average: number | null;
      slow_average: number | null;
      samples_collected: number;
      samples_required: number;
      phase: StrategyEvaluation["phase"];
      signal: StrategyEvaluation["signal"];
    }>;
    return rows.reverse().map((row) => ({
      strategyName: row.strategy_name,
      source: row.source,
      symbol: row.symbol,
      interval: row.interval,
      timestamp: row.timestamp,
      close: row.close,
      ...(row.fast_average !== null ? { fastAverage: row.fast_average } : {}),
      ...(row.slow_average !== null ? { slowAverage: row.slow_average } : {}),
      samplesCollected: row.samples_collected,
      samplesRequired: row.samples_required,
      phase: row.phase,
      signal: row.signal,
    }));
  }

  getOrders(sessionId: string, limit: number): Order[] {
    const rows = this.database.prepare(`
      SELECT id, symbol, side, type, quantity, limit_price, stop_loss, take_profit,
             status, created_at, updated_at, filled_at, fill_price, fee, rejection_reason,
             portfolio_id, strategy_id
      FROM orders WHERE session_id = ? ORDER BY created_at DESC LIMIT ?
    `).all(sessionId, limit) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: String(row.id),
      symbol: String(row.symbol),
      side: row.side as Order["side"],
      type: row.type as Order["type"],
      quantity: Number(row.quantity),
      ...(row.limit_price !== null ? { limitPrice: Number(row.limit_price) } : {}),
      ...(row.stop_loss !== null ? { stopLoss: Number(row.stop_loss) } : {}),
      ...(row.take_profit !== null ? { takeProfit: Number(row.take_profit) } : {}),
      status: row.status as Order["status"],
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
      ...(row.filled_at !== null ? { filledAt: Number(row.filled_at) } : {}),
      ...(row.fill_price !== null ? { fillPrice: Number(row.fill_price) } : {}),
      ...(row.fee !== null ? { fee: Number(row.fee) } : {}),
      ...(row.rejection_reason !== null ? { rejectionReason: String(row.rejection_reason) } : {}),
      portfolioId: String(row.portfolio_id ?? "default"),
      strategyId: String(row.strategy_id ?? "manual"),
    }));
  }

  getEquity(sessionId: string, limit: number): EquityPoint[] {
    const rows = this.database.prepare(`
      SELECT timestamp, balance, available_balance, equity
      FROM equity_snapshots WHERE session_id = ? ORDER BY timestamp DESC LIMIT ?
    `).all(sessionId, limit) as Array<{
      timestamp: number;
      balance: number;
      available_balance: number;
      equity: number;
    }>;
    return rows.reverse().map((row) => ({
      timestamp: row.timestamp,
      balance: row.balance,
      availableBalance: row.available_balance,
      equity: row.equity,
    }));
  }

  getEvents(sessionId: string, limit: number): StoredEvent[] {
    const rows = this.database.prepare(`
      SELECT id, timestamp, level, event_type, payload_json
      FROM bot_events WHERE session_id = ? ORDER BY timestamp DESC LIMIT ?
    `).all(sessionId, limit) as Array<{
      id: number;
      timestamp: number;
      level: string;
      event_type: string;
      payload_json: string;
    }>;
    return rows.map((row) => ({
      id: row.id,
      timestamp: row.timestamp,
      level: row.level,
      eventType: row.event_type,
      payload: JSON.parse(row.payload_json) as unknown,
    }));
  }

  prune(now = Date.now()): void {
    const transaction = this.database.transaction(() => {
      this.database.prepare("DELETE FROM candles WHERE interval = '1m' AND timestamp < ?")
        .run(now - this.options.candleRetentionDays1m * DAY_MS);
      this.database.prepare("DELETE FROM candles WHERE interval = '1h' AND timestamp < ?")
        .run(now - this.options.candleRetentionDays1h * DAY_MS);
      this.database.prepare("DELETE FROM strategy_evaluations WHERE timestamp < ?")
        .run(now - this.options.strategyRetentionDays * DAY_MS);
      this.database.prepare("DELETE FROM equity_snapshots WHERE timestamp < ?")
        .run(now - this.options.equityRetentionDays * DAY_MS);
      this.database.prepare("DELETE FROM bot_events WHERE timestamp < ?")
        .run(now - this.options.eventRetentionDays * DAY_MS);
      this.database.prepare("DELETE FROM orders WHERE created_at < ?")
        .run(now - this.options.tradeRetentionDays * DAY_MS);
      this.database.prepare("DELETE FROM position_events WHERE timestamp < ?")
        .run(now - this.options.tradeRetentionDays * DAY_MS);

      const sessionRetentionDays = Math.max(
        this.options.strategyRetentionDays,
        this.options.equityRetentionDays,
        this.options.eventRetentionDays,
        this.options.tradeRetentionDays,
      );
      this.database.prepare(`
        DELETE FROM sessions
        WHERE status = 'STOPPED' AND ended_at < ?
          AND NOT EXISTS (SELECT 1 FROM strategy_evaluations WHERE session_id = sessions.id)
          AND NOT EXISTS (SELECT 1 FROM orders WHERE session_id = sessions.id)
          AND NOT EXISTS (SELECT 1 FROM position_events WHERE session_id = sessions.id)
          AND NOT EXISTS (SELECT 1 FROM equity_snapshots WHERE session_id = sessions.id)
          AND NOT EXISTS (SELECT 1 FROM bot_events WHERE session_id = sessions.id)
      `).run(now - sessionRetentionDays * DAY_MS);
    });
    transaction();
    this.database.pragma("wal_checkpoint(PASSIVE)");
  }

  private migrate(): void {
    this.database.exec(`
      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        started_at INTEGER NOT NULL,
        ended_at INTEGER,
        mode TEXT NOT NULL,
        market_source TEXT NOT NULL,
        status TEXT NOT NULL,
        configuration_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS candles (
        market_source TEXT NOT NULL,
        symbol TEXT NOT NULL,
        interval TEXT NOT NULL,
        timestamp INTEGER NOT NULL,
        open REAL NOT NULL,
        high REAL NOT NULL,
        low REAL NOT NULL,
        close REAL NOT NULL,
        volume REAL NOT NULL,
        PRIMARY KEY (market_source, symbol, interval, timestamp)
      );

      CREATE TABLE IF NOT EXISTS strategy_evaluations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL REFERENCES sessions(id),
        market_source TEXT NOT NULL,
        strategy_name TEXT NOT NULL,
        source TEXT NOT NULL,
        symbol TEXT NOT NULL,
        interval TEXT NOT NULL,
        timestamp INTEGER NOT NULL,
        close REAL NOT NULL,
        fast_average REAL,
        slow_average REAL,
        samples_collected INTEGER NOT NULL,
        samples_required INTEGER NOT NULL,
        phase TEXT NOT NULL,
        signal TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_strategy_session_symbol_time
        ON strategy_evaluations(session_id, symbol, interval, timestamp);

      CREATE TABLE IF NOT EXISTS orders (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(id),
        market_source TEXT NOT NULL,
        symbol TEXT NOT NULL,
        side TEXT NOT NULL,
        type TEXT NOT NULL,
        quantity REAL NOT NULL,
        limit_price REAL,
        stop_loss REAL,
        take_profit REAL,
        status TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        filled_at INTEGER,
        fill_price REAL,
        fee REAL,
        rejection_reason TEXT,
        portfolio_id TEXT NOT NULL DEFAULT 'default',
        strategy_id TEXT NOT NULL DEFAULT 'manual'
      );

      CREATE TABLE IF NOT EXISTS position_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL REFERENCES sessions(id),
        timestamp INTEGER NOT NULL,
        event_type TEXT NOT NULL,
        symbol TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS equity_snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL REFERENCES sessions(id),
        timestamp INTEGER NOT NULL,
        balance REAL NOT NULL,
        available_balance REAL NOT NULL,
        equity REAL NOT NULL,
        positions_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_equity_session_time
        ON equity_snapshots(session_id, timestamp);

      CREATE TABLE IF NOT EXISTS bot_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL REFERENCES sessions(id),
        timestamp INTEGER NOT NULL,
        level TEXT NOT NULL,
        event_type TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_events_session_time
        ON bot_events(session_id, timestamp);
    `);
    this.ensureColumn("orders", "portfolio_id", "TEXT NOT NULL DEFAULT 'default'");
    this.ensureColumn("orders", "strategy_id", "TEXT NOT NULL DEFAULT 'manual'");
  }

  private ensureColumn(table: string, column: string, definition: string): void {
    const columns = this.database.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!columns.some((item) => item.name === column)) {
      this.database.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  }
}
