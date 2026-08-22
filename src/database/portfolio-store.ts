import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

import Database from "better-sqlite3";

import type {
  FxRates,
  Order,
  PortfolioDefinition,
  Position,
  RuntimeSummary,
} from "../core/types.js";

interface PortfolioRecovery {
  initialBalance: number;
  initialPositions: Position[];
  initialOrders: Order[];
}

export interface PortfolioLedgerOptions {
  path: string;
  timezone?: string;
}

interface LotRow {
  id: string;
  strategy_id: string;
  symbol: string;
  remaining_quantity: number;
  unit_price: number;
  buy_fee_remaining: number;
  opened_at: number;
}

/** Append-oriented portfolio ledger. Trade and lot records are deliberately not retention-pruned. */
export class PortfolioStore {
  private readonly database: Database.Database;
  private readonly timezone: string;

  constructor(options: PortfolioLedgerOptions) {
    const path = options.path === ":memory:" ? options.path : resolve(options.path);
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.database = new Database(path);
    this.database.pragma("journal_mode = WAL");
    this.database.pragma("synchronous = NORMAL");
    this.database.pragma("foreign_keys = ON");
    this.database.pragma("busy_timeout = 5000");
    this.timezone = options.timezone ?? "Europe/Budapest";
    this.migrate();
  }

  close(): void {
    if (this.database.open) this.database.close();
  }

  ensurePortfolios(definitions: PortfolioDefinition[], totalCapital: number, timestamp = Date.now()): void {
    const transaction = this.database.transaction(() => {
      const upsert = this.database.prepare(`
        INSERT INTO portfolio_definitions (
          id, name, kind, allocation_percent, base_currency, initial_capital, enabled,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          kind = excluded.kind,
          allocation_percent = excluded.allocation_percent,
          enabled = excluded.enabled,
          updated_at = excluded.updated_at
      `);
      const hasLedger = this.database.prepare(
        "SELECT 1 FROM portfolio_cash_ledger WHERE portfolio_id = ? LIMIT 1",
      );
      const deposit = this.database.prepare(`
        INSERT INTO portfolio_cash_ledger (
          id, portfolio_id, entry_type, amount, currency, timestamp, metadata_json
        ) VALUES (?, ?, 'INITIAL_DEPOSIT', ?, ?, ?, '{}')
      `);

      for (const definition of definitions) {
        const initialCapital = totalCapital * definition.allocationPercent / 100;
        upsert.run(
          definition.id,
          definition.name,
          definition.kind,
          definition.allocationPercent,
          definition.baseCurrency,
          initialCapital,
          definition.enabled ? 1 : 0,
          timestamp,
          timestamp,
        );
        if (!hasLedger.get(definition.id)) {
          deposit.run(randomUUID(), definition.id, initialCapital, definition.baseCurrency, timestamp);
        }
      }
    });
    transaction();
  }

  recoverPortfolios(definitions: PortfolioDefinition[]): Map<string, PortfolioRecovery> {
    const recovery = new Map<string, PortfolioRecovery>();
    for (const definition of definitions) {
      const cashRow = this.database.prepare(`
        SELECT COALESCE(SUM(amount), 0) AS balance
        FROM portfolio_cash_ledger WHERE portfolio_id = ?
      `).get(definition.id) as { balance: number };
      const lotRows = this.database.prepare(`
        SELECT id, strategy_id, symbol, remaining_quantity, unit_price,
               buy_fee_remaining, opened_at
        FROM portfolio_lots
        WHERE portfolio_id = ? AND remaining_quantity > 0
        ORDER BY opened_at
      `).all(definition.id) as LotRow[];
      const positionsBySymbol = new Map<string, Position>();
      for (const lot of lotRows) {
        const current = positionsBySymbol.get(lot.symbol);
        const currentQuantity = current?.quantity ?? 0;
        const quantity = currentQuantity + lot.remaining_quantity;
        const averageEntryPrice = (
          (current?.averageEntryPrice ?? 0) * currentQuantity +
          lot.unit_price * lot.remaining_quantity
        ) / quantity;
        positionsBySymbol.set(lot.symbol, {
          symbol: lot.symbol,
          quantity,
          averageEntryPrice,
          marketPrice: averageEntryPrice,
          unrealizedPnl: 0,
          openedAt: Math.min(current?.openedAt ?? lot.opened_at, lot.opened_at),
          updatedAt: Date.now(),
          portfolioId: definition.id,
          strategyId: lot.strategy_id,
        });
      }

      const openOrders = this.getOpenOrders(definition.id);
      recovery.set(definition.id, {
        initialBalance: cashRow.balance,
        initialPositions: [...positionsBySymbol.values()],
        initialOrders: openOrders,
      });
    }
    return recovery;
  }

  recordFilledOrder(order: Order): void {
    if (order.status !== "FILLED" || order.fillPrice === undefined || order.filledAt === undefined) return;
    const portfolioId = order.portfolioId ?? "default";
    const strategyId = order.strategyId ?? "manual";
    const fillId = `${order.id}:1`;
    const exists = this.database.prepare("SELECT 1 FROM portfolio_fills WHERE id = ?").get(fillId);
    if (exists) return;

    const transaction = this.database.transaction(() => {
      const notional = order.quantity * order.fillPrice!;
      const fee = order.fee ?? 0;
      let realizedPnl = 0;

      if (order.side === "BUY") {
        this.database.prepare(`
          INSERT INTO portfolio_lots (
            id, portfolio_id, strategy_id, symbol, opened_fill_id, opened_at,
            original_quantity, remaining_quantity, unit_price, buy_fee_remaining
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          randomUUID(), portfolioId, strategyId, order.symbol, fillId, order.filledAt,
          order.quantity, order.quantity, order.fillPrice, fee,
        );
      } else {
        realizedPnl = this.consumeLots(portfolioId, order.symbol, order.quantity, notional - fee);
      }

      this.database.prepare(`
        INSERT INTO portfolio_fills (
          id, order_id, portfolio_id, strategy_id, symbol, side, quantity,
          price, fee, realized_pnl, timestamp
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        fillId, order.id, portfolioId, strategyId, order.symbol, order.side,
        order.quantity, order.fillPrice, fee, realizedPnl, order.filledAt,
      );
      this.database.prepare(`
        INSERT INTO portfolio_cash_ledger (
          id, portfolio_id, entry_type, amount, currency, timestamp, reference_id, metadata_json
        ) VALUES (?, ?, ?, ?, 'USD', ?, ?, ?)
      `).run(
        randomUUID(), portfolioId, order.side === "BUY" ? "BUY" : "SELL",
        order.side === "BUY" ? -(notional + fee) : notional - fee,
        order.filledAt, fillId, JSON.stringify({ fee, symbol: order.symbol, strategyId }),
      );
    });
    transaction();
  }

  savePortfolioEquity(
    sessionId: string,
    portfolioId: string,
    balance: number,
    equity: number,
    timestamp = Date.now(),
  ): void {
    this.database.prepare(`
      INSERT INTO portfolio_equity_snapshots (
        session_id, portfolio_id, timestamp, local_date, balance, equity
      ) VALUES (?, ?, ?, ?, ?, ?)
    `).run(sessionId, portfolioId, timestamp, this.localDate(timestamp), balance, equity);
  }

  beginRuntimeSession(sessionId: string, startedAt = Date.now()): void {
    this.database.prepare(`
      INSERT OR REPLACE INTO runtime_sessions (
        session_id, started_at, last_heartbeat, status
      ) VALUES (?, ?, ?, 'RUNNING')
    `).run(sessionId, startedAt, startedAt);
    this.ensureRuntimeDay(sessionId, startedAt);
  }

  heartbeat(sessionId: string, timestamp = Date.now(), maximumGapMs = 120_000): void {
    const row = this.database.prepare(`
      SELECT last_heartbeat FROM runtime_sessions WHERE session_id = ?
    `).get(sessionId) as { last_heartbeat: number } | undefined;
    if (!row) return;
    const delta = Math.max(0, Math.min(maximumGapMs, timestamp - row.last_heartbeat));
    this.ensureRuntimeDay(sessionId, timestamp);
    this.database.prepare(`
      UPDATE runtime_session_days SET runtime_ms = runtime_ms + ?
      WHERE session_id = ? AND local_date = ?
    `).run(delta, sessionId, this.localDate(timestamp));
    this.database.prepare(`
      UPDATE runtime_sessions SET last_heartbeat = ? WHERE session_id = ?
    `).run(timestamp, sessionId);
  }

  stopRuntimeSession(sessionId: string, timestamp = Date.now()): void {
    this.heartbeat(sessionId, timestamp);
    this.database.prepare(`
      UPDATE runtime_sessions
      SET last_heartbeat = ?, stopped_at = ?, status = 'STOPPED'
      WHERE session_id = ?
    `).run(timestamp, timestamp, sessionId);
  }

  recoverInterruptedRuntimeSessions(timestamp = Date.now()): number {
    void timestamp;
    const result = this.database.prepare(`
      UPDATE runtime_sessions
      SET stopped_at = last_heartbeat, status = 'INTERRUPTED'
      WHERE status = 'RUNNING'
    `).run();
    return result.changes;
  }

  getRuntimeSummary(sessionId: string, startedAt: number, limit = 30): RuntimeSummary {
    const rows = this.database.prepare(`
      SELECT local_date, SUM(runtime_ms) AS runtime_ms, COUNT(*) AS sessions
      FROM runtime_session_days
      GROUP BY local_date
      ORDER BY local_date DESC
      LIMIT ?
    `).all(limit) as Array<{ local_date: string; runtime_ms: number; sessions: number }>;
    const history = rows.map((row) => {
      const daily = this.database.prepare(`
        WITH totals AS (
          SELECT timestamp, SUM(equity) AS equity
          FROM portfolio_equity_snapshots
          WHERE local_date = ?
          GROUP BY timestamp
        )
        SELECT
          (SELECT equity FROM totals ORDER BY timestamp ASC LIMIT 1) AS opening_equity,
          (SELECT equity FROM totals ORDER BY timestamp DESC LIMIT 1) AS closing_equity
      `).get(row.local_date) as { opening_equity: number | null; closing_equity: number | null };
      const openingEquity = daily.opening_equity ?? undefined;
      const closingEquity = daily.closing_equity ?? undefined;
      return {
        date: row.local_date,
        runtimeMs: row.runtime_ms,
        sessions: row.sessions,
        ...(openingEquity !== undefined ? { openingEquity } : {}),
        ...(closingEquity !== undefined ? { closingEquity } : {}),
        ...(openingEquity !== undefined && closingEquity !== undefined
          ? { netPnl: closingEquity - openingEquity }
          : {}),
      };
    });
    const todayRuntimeMs = history.find((row) => row.date === this.localDate(Date.now()))?.runtimeMs ?? 0;
    const total = this.database.prepare(`
      SELECT COALESCE(SUM(runtime_ms), 0) AS runtime_ms FROM runtime_session_days
    `).get() as { runtime_ms: number };
    return {
      startedAt,
      currentUptimeMs: Math.max(0, Date.now() - startedAt),
      todayRuntimeMs,
      totalRuntimeMs: total.runtime_ms,
      history,
    };
  }

  saveStrategyState(strategyId: string, portfolioId: string, state: unknown, timestamp = Date.now()): void {
    this.database.prepare(`
      INSERT INTO strategy_states (strategy_id, portfolio_id, state_json, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(strategy_id, portfolio_id) DO UPDATE SET
        state_json = excluded.state_json,
        updated_at = excluded.updated_at
    `).run(strategyId, portfolioId, JSON.stringify(state), timestamp);
  }

  getStrategyState<T>(strategyId: string, portfolioId: string): T | undefined {
    const row = this.database.prepare(`
      SELECT state_json FROM strategy_states WHERE strategy_id = ? AND portfolio_id = ?
    `).get(strategyId, portfolioId) as { state_json: string } | undefined;
    return row ? JSON.parse(row.state_json) as T : undefined;
  }

  saveFxRates(rates: FxRates, timestamp = Date.now()): void {
    this.database.prepare(`
      INSERT INTO fx_rate_snapshots (timestamp, as_of, source, usd_eur, usd_huf)
      VALUES (?, ?, ?, ?, ?)
    `).run(timestamp, rates.asOf, rates.source, rates.rates.EUR, rates.rates.HUF);
  }

  getLatestFxRates(): FxRates | undefined {
    const row = this.database.prepare(`
      SELECT as_of, source, usd_eur, usd_huf
      FROM fx_rate_snapshots ORDER BY timestamp DESC LIMIT 1
    `).get() as { as_of: string; source: FxRates["source"]; usd_eur: number; usd_huf: number } | undefined;
    return row ? {
      base: "USD",
      asOf: row.as_of,
      source: row.source,
      rates: { USD: 1, EUR: row.usd_eur, HUF: row.usd_huf },
    } : undefined;
  }

  getLots(portfolioId?: string): Array<Record<string, unknown>> {
    const query = `
      SELECT id, portfolio_id, strategy_id, symbol, opened_at, original_quantity,
             remaining_quantity, unit_price, buy_fee_remaining, closed_at
      FROM portfolio_lots
      ${portfolioId ? "WHERE portfolio_id = ?" : ""}
      ORDER BY opened_at DESC
    `;
    return (portfolioId
      ? this.database.prepare(query).all(portfolioId)
      : this.database.prepare(query).all()) as Array<Record<string, unknown>>;
  }

  private consumeLots(portfolioId: string, symbol: string, quantity: number, proceeds: number): number {
    const lots = this.database.prepare(`
      SELECT id, strategy_id, symbol, remaining_quantity, unit_price,
             buy_fee_remaining, opened_at
      FROM portfolio_lots
      WHERE portfolio_id = ? AND symbol = ? AND remaining_quantity > 0
      ORDER BY opened_at
    `).all(portfolioId, symbol) as LotRow[];
    let remaining = quantity;
    let costBasis = 0;
    for (const lot of lots) {
      if (remaining <= 1e-12) break;
      const consumed = Math.min(remaining, lot.remaining_quantity);
      const ratio = consumed / lot.remaining_quantity;
      const feeConsumed = lot.buy_fee_remaining * ratio;
      costBasis += consumed * lot.unit_price + feeConsumed;
      const remainingQuantity = lot.remaining_quantity - consumed;
      const remainingFee = lot.buy_fee_remaining - feeConsumed;
      this.database.prepare(`
        UPDATE portfolio_lots
        SET remaining_quantity = ?, buy_fee_remaining = ?,
            closed_at = CASE WHEN ? <= 0.000000000001 THEN ? ELSE NULL END
        WHERE id = ?
      `).run(remainingQuantity, remainingFee, remainingQuantity, Date.now(), lot.id);
      remaining -= consumed;
    }
    if (remaining > 1e-9) {
      throw new Error(`Ledger has insufficient ${symbol} lots in portfolio ${portfolioId}`);
    }
    return proceeds - costBasis;
  }

  private getOpenOrders(portfolioId: string): Order[] {
    const hasPortfolioColumn = this.database.prepare("PRAGMA table_info(orders)").all()
      .some((row) => (row as { name: string }).name === "portfolio_id");
    if (!hasPortfolioColumn) return [];
    const rows = this.database.prepare(`
      SELECT id, symbol, side, type, quantity, limit_price, stop_loss, take_profit,
             status, created_at, updated_at, portfolio_id, strategy_id
      FROM orders WHERE portfolio_id = ? AND status = 'OPEN'
    `).all(portfolioId) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: String(row.id),
      symbol: String(row.symbol),
      side: row.side as Order["side"],
      type: row.type as Order["type"],
      quantity: Number(row.quantity),
      ...(row.limit_price !== null ? { limitPrice: Number(row.limit_price) } : {}),
      ...(row.stop_loss !== null ? { stopLoss: Number(row.stop_loss) } : {}),
      ...(row.take_profit !== null ? { takeProfit: Number(row.take_profit) } : {}),
      status: "OPEN",
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
      portfolioId: String(row.portfolio_id),
      strategyId: String(row.strategy_id),
    }));
  }

  private ensureRuntimeDay(sessionId: string, timestamp: number): void {
    this.database.prepare(`
      INSERT OR IGNORE INTO runtime_session_days (session_id, local_date, runtime_ms)
      VALUES (?, ?, 0)
    `).run(sessionId, this.localDate(timestamp));
  }

  private localDate(timestamp: number): string {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: this.timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(timestamp);
    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    return `${values.year}-${values.month}-${values.day}`;
  }

  private migrate(): void {
    this.database.exec(`
      CREATE TABLE IF NOT EXISTS portfolio_definitions (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        kind TEXT NOT NULL,
        allocation_percent REAL NOT NULL,
        base_currency TEXT NOT NULL,
        initial_capital REAL NOT NULL,
        enabled INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS portfolio_cash_ledger (
        id TEXT PRIMARY KEY,
        portfolio_id TEXT NOT NULL REFERENCES portfolio_definitions(id),
        entry_type TEXT NOT NULL,
        amount REAL NOT NULL,
        currency TEXT NOT NULL,
        timestamp INTEGER NOT NULL,
        reference_id TEXT,
        metadata_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_cash_ledger_portfolio_time
        ON portfolio_cash_ledger(portfolio_id, timestamp);

      CREATE TABLE IF NOT EXISTS portfolio_fills (
        id TEXT PRIMARY KEY,
        order_id TEXT NOT NULL,
        portfolio_id TEXT NOT NULL REFERENCES portfolio_definitions(id),
        strategy_id TEXT NOT NULL,
        symbol TEXT NOT NULL,
        side TEXT NOT NULL,
        quantity REAL NOT NULL,
        price REAL NOT NULL,
        fee REAL NOT NULL,
        realized_pnl REAL NOT NULL,
        timestamp INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS portfolio_lots (
        id TEXT PRIMARY KEY,
        portfolio_id TEXT NOT NULL REFERENCES portfolio_definitions(id),
        strategy_id TEXT NOT NULL,
        symbol TEXT NOT NULL,
        opened_fill_id TEXT NOT NULL,
        opened_at INTEGER NOT NULL,
        original_quantity REAL NOT NULL,
        remaining_quantity REAL NOT NULL,
        unit_price REAL NOT NULL,
        buy_fee_remaining REAL NOT NULL,
        closed_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_lots_open
        ON portfolio_lots(portfolio_id, symbol, remaining_quantity, opened_at);

      CREATE TABLE IF NOT EXISTS strategy_states (
        strategy_id TEXT NOT NULL,
        portfolio_id TEXT NOT NULL REFERENCES portfolio_definitions(id),
        state_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY(strategy_id, portfolio_id)
      );

      CREATE TABLE IF NOT EXISTS runtime_sessions (
        session_id TEXT PRIMARY KEY,
        started_at INTEGER NOT NULL,
        last_heartbeat INTEGER NOT NULL,
        stopped_at INTEGER,
        status TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS runtime_session_days (
        session_id TEXT NOT NULL REFERENCES runtime_sessions(session_id),
        local_date TEXT NOT NULL,
        runtime_ms INTEGER NOT NULL,
        PRIMARY KEY(session_id, local_date)
      );

      CREATE TABLE IF NOT EXISTS portfolio_equity_snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL,
        portfolio_id TEXT NOT NULL REFERENCES portfolio_definitions(id),
        timestamp INTEGER NOT NULL,
        local_date TEXT NOT NULL,
        balance REAL NOT NULL,
        equity REAL NOT NULL
      );

      CREATE TABLE IF NOT EXISTS fx_rate_snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        timestamp INTEGER NOT NULL,
        as_of TEXT NOT NULL,
        source TEXT NOT NULL,
        usd_eur REAL NOT NULL,
        usd_huf REAL NOT NULL
      );
    `);

    this.ensureColumn("orders", "portfolio_id", "TEXT NOT NULL DEFAULT 'default'");
    this.ensureColumn("orders", "strategy_id", "TEXT NOT NULL DEFAULT 'manual'");
  }

  private ensureColumn(table: string, column: string, definition: string): void {
    const columns = this.database.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (columns.length === 0) return;
    if (!columns.some((item) => item.name === column)) {
      this.database.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  }
}
