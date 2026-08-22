import { EquityChart } from "./components/EquityChart";
import { EventLog } from "./components/EventLog";
import { MetricCard } from "./components/MetricCard";
import { OrdersTable } from "./components/OrdersTable";
import { PriceChart } from "./components/PriceChart";
import { useDashboard } from "./hooks/useDashboard";
import { currency, dateTime, duration, money, number, signedMoney } from "./lib/format";
import type { CandleInterval } from "./types";

function phaseLabel(phase: string | undefined): string {
  switch (phase) {
    case "BULLISH": return "Emelkedő";
    case "BEARISH": return "Csökkenő";
    case "NEUTRAL": return "Semleges";
    default: return "Bemelegítés";
  }
}

export function App() {
  const dashboard = useDashboard();
  const { runtime } = dashboard;
  const account = runtime?.account;
  const latestCandle = dashboard.candles.at(-1);
  const latestEvaluation = dashboard.evaluations.at(-1);
  const unrealized = account?.positions.reduce((sum, position) => sum + position.unrealizedPnl, 0) ?? 0;
  const initialEquity = dashboard.equity[0]?.equity ?? account?.equity ?? 0;
  const totalReturn = (account?.equity ?? 0) - initialEquity;
  const connectionOk = Boolean(runtime?.feedConnected && dashboard.socketConnected);
  const uptime = runtime ? Math.max(0, dashboard.now - runtime.startedAt) : 0;
  const fx = runtime?.fx;
  const dcaPosition = account?.positions.find((item) => item.portfolioId === "dca" && item.symbol === runtime?.dcaPolicy.symbol);
  const dcaProfitPercent = dcaPosition
    ? (dcaPosition.marketPrice - dcaPosition.averageEntryPrice) / dcaPosition.averageEntryPrice * 100
    : 0;

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark"><span /></div>
          <div>
            <strong>PAPER<span>/PULSE</span></strong>
            <small>Local trading terminal</small>
          </div>
        </div>
        <div className="topbar-status">
          <span className={`status-pill ${connectionOk ? "is-online" : "is-offline"}`}>
            <i /> {connectionOk ? "Adatfolyam aktív" : "Kapcsolódás…"}
          </span>
          <span className="mode-pill">{runtime?.mode === "test" ? "TEST / GYORSÍTOTT" : "LIVE ADAT"}</span>
        </div>
      </header>

      <main>
        <section className="safety-banner">
          <div className="paper-badge">PAPER ONLY</div>
          <p><strong>Virtuális végrehajtás.</strong> Valós piaci adatot figyelhet, de a bot nem küld megbízást tőzsdére és nem használ API-kulcsot.</p>
          <span>{runtime?.marketSource?.toUpperCase() ?? "—"}</span>
        </section>

        {dashboard.error && <div className="error-banner">Kapcsolati hiba: {dashboard.error}</div>}

        <section className="control-row">
          <div>
            <p className="eyebrow">Megfigyelt piac</p>
            <div className="segmented symbols">
              {(runtime?.symbols ?? [dashboard.selectedSymbol]).filter(Boolean).map((symbol) => (
                <button
                  className={symbol === dashboard.selectedSymbol ? "active" : ""}
                  key={symbol}
                  onClick={() => dashboard.setSelectedSymbol(symbol)}
                >{symbol}</button>
              ))}
            </div>
          </div>
          <div>
            <p className="eyebrow">Idősík</p>
            <div className="segmented">
              {(runtime?.intervals ?? ["1m", "1h"]).map((interval) => (
                <button
                  className={interval === dashboard.selectedInterval ? "active" : ""}
                  key={interval}
                  onClick={() => dashboard.setSelectedInterval(interval as CandleInterval)}
                >{interval}</button>
              ))}
            </div>
          </div>
          <div className="session-meta">
            <span>Munkamenet</span>
            <strong>{runtime?.sessionId?.slice(0, 8) ?? "betöltés"}</strong>
            <small>{runtime ? dateTime(runtime.startedAt) : "—"}</small>
          </div>
        </section>

        <section className="metric-grid">
          <MetricCard label="Számlaérték" value={account ? money(account.equity) : "—"} detail={account && fx ? `${currency(account.equity * fx.rates.HUF, "HUF")} · ${currency(account.equity * fx.rates.EUR, "EUR")}` : "—"} tone={totalReturn >= 0 ? "positive" : "negative"} />
          <MetricCard label="Futásidő" value={runtime ? duration(uptime) : "—"} detail={`Ma: ${runtime ? duration(runtime.runtimeSummary.todayRuntimeMs) : "—"}`} />
          <MetricCard label="Szabad USD/USDT" value={account ? money(account.availableBalance) : "—"} detail={`Készpénz: ${account ? money(account.balance) : "—"}`} />
          <MetricCard label="Nem realizált P&L" value={account ? signedMoney(unrealized) : "—"} detail={`${account?.positions.length ?? 0} nyitott pozíció`} tone={unrealized >= 0 ? "positive" : "negative"} />
          <MetricCard label={`${dashboard.selectedSymbol || "Piac"} utolsó ár`} value={latestCandle ? money(latestCandle.close) : "—"} detail={latestCandle ? `${dashboard.selectedInterval} · ${dateTime(latestCandle.timestamp)}` : "Adatra vár"} />
        </section>

        <section className="dashboard-grid">
          <article className="panel portfolios-panel full-width">
            <div className="panel-heading"><div><p className="eyebrow">Tőkeelkülönítés</p><h2>Virtuális portfóliók</h2></div><span className="count-chip">{runtime?.portfolios.length ?? 0}</span></div>
            <div className="portfolio-grid">
              {(runtime?.portfolios ?? []).map((portfolio) => {
                const pnl = portfolio.equity - portfolio.initialCapital;
                return <div className={`portfolio-card kind-${portfolio.kind.toLowerCase()}`} key={portfolio.portfolioId}>
                  <div><span>{portfolio.kind}</span><b>{portfolio.allocationPercent}%</b></div>
                  <h3>{portfolio.name}</h3>
                  <strong>{money(portfolio.equity)}</strong>
                  <small>Készpénz {money(portfolio.balance)} · <i className={pnl >= 0 ? "return-positive" : "return-negative"}>{signedMoney(pnl)}</i></small>
                </div>;
              })}
            </div>
          </article>

          <article className="panel price-panel">
            <div className="panel-heading">
              <div>
                <p className="eyebrow">Piaci mozgás</p>
                <h2>{dashboard.selectedSymbol || "—"} <span>/ USDT</span></h2>
              </div>
              <div className="chart-legend">
                <span><i className="legend-fast" />Gyors SMA</span>
                <span><i className="legend-slow" />Lassú SMA</span>
              </div>
            </div>
            <PriceChart candles={dashboard.candles} evaluations={dashboard.evaluations} />
          </article>

          <aside className="panel strategy-panel">
            <div className="panel-heading">
              <div><p className="eyebrow">Stratégia</p><h2>SMA keresztezés</h2></div>
              <span className={`phase-chip phase-${latestEvaluation?.phase.toLowerCase() ?? "warming_up"}`}>{phaseLabel(latestEvaluation?.phase)}</span>
            </div>
            <div className="signal-orb">
              <span>Aktuális jel</span>
              <strong className={`signal-${latestEvaluation?.signal.toLowerCase() ?? "hold"}`}>{latestEvaluation?.signal ?? "HOLD"}</strong>
              <small>{latestEvaluation ? `${latestEvaluation.samplesCollected} / ${latestEvaluation.samplesRequired} minta` : "Adatok gyűjtése"}</small>
            </div>
            <dl className="strategy-values">
              <div><dt>Gyors átlag</dt><dd>{latestEvaluation?.fastAverage === undefined ? "—" : number(latestEvaluation.fastAverage, 2)}</dd></div>
              <div><dt>Lassú átlag</dt><dd>{latestEvaluation?.slowAverage === undefined ? "—" : number(latestEvaluation.slowAverage, 2)}</dd></div>
              <div><dt>Kiértékelés</dt><dd>{latestEvaluation ? dateTime(latestEvaluation.timestamp) : "—"}</dd></div>
            </dl>
            <p className="strategy-note">A stratégia minden lezárt {runtime?.strategyInterval ?? "1m"} gyertyán automatikusan újraértékel.</p>
          </aside>

          <article className="panel dca-panel">
            <div className="panel-heading"><div><p className="eyebrow">Hosszú táv</p><h2>DCA terv · {runtime?.dcaPolicy.symbol ?? "BTCUSDT"}</h2></div><span className="phase-chip phase-neutral">{runtime?.dcaPolicy.enabled ? "AKTÍV" : "KIKAPCSOLVA"}</span></div>
            <div className="dca-content">
              <div className="dca-average"><span>Nyilvántartott átlagár</span><strong>{dcaPosition ? money(dcaPosition.averageEntryPrice) : "Még nincs vétel"}</strong><small>{dcaPosition ? `${number(dcaPosition.quantity, 8)} egység · ${dcaProfitPercent >= 0 ? "+" : ""}${number(dcaProfitPercent, 2)}%` : "A lotok újraindítás után is megmaradnak."}</small></div>
              <dl className="strategy-values">
                <div><dt>Havi keret</dt><dd>{runtime?.dcaPolicy.monthlyBudgetPercent ?? "—"}%</dd></div>
                <div><dt>Készpénztartalék</dt><dd>min. {runtime?.dcaPolicy.reserveFloorPercent ?? "—"}%</dd></div>
                <div><dt>Max. eszközarány</dt><dd>{runtime?.dcaPolicy.maxAssetAllocationPercent ?? "—"}%</dd></div>
                <div><dt>Esési extra vétel</dt><dd>{runtime?.dcaPolicy.dipThresholdPercent ?? "—"}% eséstől · max {runtime?.dcaPolicy.maxDipBuysPerMonth ?? "—"}/hó</dd></div>
                <div><dt>Figyelt célhozam</dt><dd>+{runtime?.dcaPolicy.targetProfitPercent ?? "—"}%</dd></div>
              </dl>
              <p className="strategy-note">A célhozam most csak tájékoztató: a DCA magpozíciót a bot nem adja el automatikusan egyetlen küszöb átlépésekor.</p>
            </div>
          </article>

          <article className="panel backtest-panel">
            <div className="panel-heading"><div><p className="eyebrow">Történelmi próba</p><h2>DCA vs. buy & hold</h2></div><span className="count-chip">{dashboard.backtest ? dashboard.selectedInterval : "adat kell"}</span></div>
            {dashboard.backtest ? <div className="comparison-grid">
              <div><span>Időszakos DCA</span><strong>{money(dashboard.backtest.strategy.endingEquity)}</strong><b className={dashboard.backtest.strategy.totalReturnPercent >= 0 ? "return-positive" : "return-negative"}>{number(dashboard.backtest.strategy.totalReturnPercent, 2)}%</b><small>Max. visszaesés: {number(dashboard.backtest.strategy.maxDrawdownPercent, 2)}% · {dashboard.backtest.strategy.trades} vétel</small></div>
              <div><span>Buy & hold</span><strong>{money(dashboard.backtest.benchmark.endingEquity)}</strong><b className={dashboard.backtest.benchmark.totalReturnPercent >= 0 ? "return-positive" : "return-negative"}>{number(dashboard.backtest.benchmark.totalReturnPercent, 2)}%</b><small>Max. visszaesés: {number(dashboard.backtest.benchmark.maxDrawdownPercent, 2)}%</small></div>
            </div> : <div className="empty-state">Legalább 20 eltárolt lezárt gyertya után jelenik meg az összehasonlítás.</div>}
          </article>

          <article className="panel equity-panel">
            <div className="panel-heading">
              <div><p className="eyebrow">Teljesítmény</p><h2>Számlaérték történet</h2></div>
              <span className={totalReturn >= 0 ? "return-positive" : "return-negative"}>{signedMoney(totalReturn)}</span>
            </div>
            <EquityChart points={dashboard.equity} />
          </article>

          <article className="panel positions-panel">
            <div className="panel-heading"><div><p className="eyebrow">Kitettség</p><h2>Nyitott pozíciók</h2></div><span className="count-chip">{account?.positions.length ?? 0}</span></div>
            <div className="position-list">
              {!account || account.positions.length === 0 ? (
                <div className="empty-position"><span>◇</span><p>Nincs nyitott pozíció</p><small>A következő BUY jel itt fog megjelenni.</small></div>
              ) : account.positions.map((position) => (
                <div className="position-card" key={`${position.portfolioId}:${position.symbol}`}>
                  <div><strong>{position.symbol} <small>{position.portfolioId}</small></strong><span>{number(position.quantity, 8)} egység</span></div>
                  <dl>
                    <div><dt>Belépő</dt><dd>{money(position.averageEntryPrice)}</dd></div>
                    <div><dt>Piaci ár</dt><dd>{money(position.marketPrice)}</dd></div>
                    <div><dt>Stop</dt><dd>{position.stopLoss ? money(position.stopLoss) : "—"}</dd></div>
                    <div><dt>Target</dt><dd>{position.takeProfit ? money(position.takeProfit) : "—"}</dd></div>
                  </dl>
                  <b className={position.unrealizedPnl >= 0 ? "return-positive" : "return-negative"}>{signedMoney(position.unrealizedPnl)}</b>
                </div>
              ))}
            </div>
          </article>

          <article className="panel orders-panel">
            <div className="panel-heading"><div><p className="eyebrow">Végrehajtás</p><h2>Virtuális megbízások</h2></div><span className="count-chip">{dashboard.orders.length}</span></div>
            <OrdersTable orders={dashboard.orders} />
          </article>

          <article className="panel events-panel">
            <div className="panel-heading"><div><p className="eyebrow">Napló</p><h2>Bot események</h2></div><span className="live-label"><i /> LIVE</span></div>
            <EventLog events={dashboard.events} />
          </article>

          <article className="panel runtime-panel full-width">
            <div className="panel-heading"><div><p className="eyebrow">Üzemnapló</p><h2>Napi futásidő és eredmény</h2></div><span className="count-chip">Összesen {runtime ? duration(runtime.runtimeSummary.totalRuntimeMs) : "—"}</span></div>
            <div className="table-scroll runtime-table"><table><thead><tr><th>Nap</th><th>Futásidő</th><th>Indítások</th><th>Napi P&L</th><th>Záró számlaérték</th></tr></thead><tbody>
              {(runtime?.runtimeSummary.history ?? []).length === 0 ? <tr><td colSpan={5} className="empty-cell">Az első üzemnapi bejegyzés hamarosan megjelenik.</td></tr> : runtime?.runtimeSummary.history.map((day) => <tr key={day.date}><td className="symbol-cell">{day.date}</td><td>{duration(day.runtimeMs)}</td><td>{day.sessions}</td><td className={(day.netPnl ?? 0) >= 0 ? "return-positive" : "return-negative"}>{day.netPnl === undefined ? "—" : signedMoney(day.netPnl)}</td><td>{day.closingEquity === undefined ? "—" : money(day.closingEquity)}</td></tr>)}
            </tbody></table></div>
          </article>
        </section>
      </main>
      <footer><span>PAPER/PULSE · HELYI FELÜLET</span><span>Az előzmények automatikusan ritkításra kerülnek.</span></footer>
    </div>
  );
}
