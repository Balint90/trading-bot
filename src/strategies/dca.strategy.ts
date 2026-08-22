import type { AppMode } from "../config/cli.js";
import type { TradingEventBus } from "../core/events.js";
import type { Candle, CandleInterval, DcaPolicy, StrategyEvaluation } from "../core/types.js";
import type { PortfolioStore } from "../database/portfolio-store.js";
import type { PaperBroker } from "../engine/paper-broker.js";

interface DcaState {
  candleCount: number;
  closes: number[];
  lastScheduledPeriod?: string;
  dipBuysByPeriod: Record<string, number>;
}

export interface DcaStrategyOptions {
  eventBus: TradingEventBus;
  broker: PaperBroker;
  store: PortfolioStore;
  policy: DcaPolicy;
  interval: CandleInterval;
  mode: AppMode;
  testFrequencyCandles: number;
  initialCapital: number;
  feeRate: number;
}

/** Time-based DCA with a bounded dip supplement and a hard cash-reserve floor. */
export class DcaStrategy {
  readonly name = "time-based-dca";
  private readonly strategyId = "dca-time-based";
  private state: DcaState;
  private started = false;
  private readonly listener = (candle: Candle): void => this.onCandle(candle);

  constructor(private readonly options: DcaStrategyOptions) {
    this.state = options.store.getStrategyState<DcaState>(this.strategyId, options.policy.portfolioId) ?? {
      candleCount: 0,
      closes: [],
      dipBuysByPeriod: {},
    };
  }

  start(): void {
    if (this.started || !this.options.policy.enabled) return;
    this.options.eventBus.on("candle:closed", this.listener);
    this.started = true;
  }

  stop(): void {
    if (!this.started) return;
    this.options.eventBus.off("candle:closed", this.listener);
    this.started = false;
  }

  getPolicy(): DcaPolicy {
    return { ...this.options.policy };
  }

  private onCandle(candle: Candle): void {
    const interval = this.options.mode === "test" ? candle.interval : this.options.interval;
    if (
      candle.symbol !== this.options.policy.symbol ||
      candle.interval !== interval ||
      !candle.isClosed
    ) return;

    this.state.candleCount += 1;
    this.state.closes.push(candle.close);
    this.state.closes = this.state.closes.slice(-this.options.policy.dipLookbackCandles);
    const period = new Date(candle.timestamp).toISOString().slice(0, 7);
    const scheduled = this.options.mode === "test"
      ? this.state.candleCount % this.options.testFrequencyCandles === 0
      : new Date(candle.timestamp).getUTCDate() >= this.options.policy.scheduleDay &&
        this.state.lastScheduledPeriod !== period;
    let signal: StrategyEvaluation["signal"] = "HOLD";

    if (scheduled) {
      const bought = this.buy(candle, this.monthlyBudget(), "scheduled");
      this.state.lastScheduledPeriod = period;
      if (bought) signal = "BUY";
    }

    const recentHigh = Math.max(...this.state.closes);
    const dip = this.state.closes.length >= this.options.policy.dipLookbackCandles &&
      candle.close <= recentHigh * (1 - this.options.policy.dipThresholdPercent / 100);
    const dipCount = this.state.dipBuysByPeriod[period] ?? 0;
    if (dip && dipCount < this.options.policy.maxDipBuysPerMonth) {
      const bought = this.buy(
        candle,
        this.monthlyBudget() * this.options.policy.dipMultiplier,
        "dip",
      );
      if (bought) {
        this.state.dipBuysByPeriod[period] = dipCount + 1;
        signal = "BUY";
      }
    }

    this.options.store.saveStrategyState(this.strategyId, this.options.policy.portfolioId, this.state);
    this.options.eventBus.emit("strategy:evaluated", {
      strategyName: this.name,
      strategyId: this.strategyId,
      portfolioId: this.options.policy.portfolioId,
      source: "stream",
      symbol: candle.symbol,
      interval: candle.interval,
      timestamp: candle.timestamp,
      close: candle.close,
      samplesCollected: this.state.closes.length,
      samplesRequired: this.options.policy.dipLookbackCandles,
      phase: dip ? "BEARISH" : "NEUTRAL",
      signal,
    });
  }

  private monthlyBudget(): number {
    return this.options.initialCapital * this.options.policy.monthlyBudgetPercent / 100;
  }

  private buy(candle: Candle, requestedNotional: number, reason: string): boolean {
    const snapshot = this.options.broker.getSnapshot();
    const reserveFloor = this.options.initialCapital * this.options.policy.reserveFloorPercent / 100;
    const spendableCash = Math.max(0, snapshot.availableBalance - reserveFloor);
    const currentAssetValue = this.options.broker.getPosition(candle.symbol)?.quantity ?? 0;
    const remainingAllocation = Math.max(
      0,
      snapshot.equity * this.options.policy.maxAssetAllocationPercent / 100 - currentAssetValue * candle.close,
    );
    const notional = Math.min(requestedNotional, spendableCash, remainingAllocation);
    if (notional < this.options.policy.minimumOrderNotional) return false;
    const quantity = notional / (candle.close * (1 + this.options.feeRate));
    const order = this.options.broker.placeMarketOrder({
      symbol: candle.symbol,
      side: "BUY",
      quantity,
      strategyId: `${this.strategyId}:${reason}`,
    });
    return order.status === "FILLED";
  }
}
