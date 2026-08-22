import type { BacktestMetrics, BacktestResult, Candle } from "../core/types.js";

export interface BacktestOptions {
  initialCapital: number;
  contribution: number;
  frequencyBars: number;
  feeRate: number;
  slippageRate: number;
}

/** Deterministic DCA versus buy-and-hold comparison on stored closed candles. */
export class BacktestEngine {
  run(candles: Candle[], options: BacktestOptions): BacktestResult {
    const series = candles.filter((item) => item.isClosed).sort((a, b) => a.timestamp - b.timestamp);
    if (series.length < 2) throw new Error("At least two closed candles are required for backtest");
    const first = series[0]!;
    const last = series.at(-1)!;
    const strategy = this.simulateDca(series, options);
    const benchmark = this.simulateBuyAndHold(series, options);
    return {
      symbol: first.symbol,
      interval: first.interval,
      startedAt: first.timestamp,
      endedAt: last.timestamp,
      strategy,
      benchmark,
      assumptions: { ...options },
    };
  }

  private simulateDca(candles: Candle[], options: BacktestOptions): BacktestMetrics {
    let cash = options.initialCapital;
    let quantity = 0;
    let trades = 0;
    let invested = 0;
    let peak = options.initialCapital;
    let maxDrawdown = 0;
    for (let index = 0; index < candles.length; index += 1) {
      const candle = candles[index]!;
      if (index % options.frequencyBars === 0 && cash > 0) {
        const spend = Math.min(cash, options.contribution);
        const price = candle.close * (1 + options.slippageRate);
        const fee = spend * options.feeRate;
        const usable = Math.max(0, spend - fee);
        quantity += usable / price;
        cash -= spend;
        invested += spend;
        trades += 1;
      }
      const equity = cash + quantity * candle.close;
      peak = Math.max(peak, equity);
      maxDrawdown = Math.max(maxDrawdown, peak === 0 ? 0 : (peak - equity) / peak * 100);
    }
    return this.metrics(cash + quantity * candles.at(-1)!.close, options.initialCapital, invested, trades, maxDrawdown);
  }

  private simulateBuyAndHold(candles: Candle[], options: BacktestOptions): BacktestMetrics {
    const price = candles[0]!.close * (1 + options.slippageRate);
    const quantity = options.initialCapital * (1 - options.feeRate) / price;
    let peak = options.initialCapital;
    let maxDrawdown = 0;
    for (const candle of candles) {
      const equity = quantity * candle.close;
      peak = Math.max(peak, equity);
      maxDrawdown = Math.max(maxDrawdown, peak === 0 ? 0 : (peak - equity) / peak * 100);
    }
    const ending = quantity * candles.at(-1)!.close;
    return this.metrics(ending, options.initialCapital, options.initialCapital, 1, maxDrawdown);
  }

  private metrics(ending: number, initial: number, invested: number, trades: number, drawdown: number): BacktestMetrics {
    return {
      endingEquity: ending,
      totalReturnPercent: initial === 0 ? 0 : (ending - initial) / initial * 100,
      maxDrawdownPercent: drawdown,
      investedCapital: invested,
      trades,
    };
  }
}
