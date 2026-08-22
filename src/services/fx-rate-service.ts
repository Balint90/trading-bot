import type { Logger } from "pino";

import type { FxRates } from "../core/types.js";
import type { PortfolioStore } from "../database/portfolio-store.js";

export interface FxRateServiceOptions {
  store: PortfolioStore;
  logger: Logger;
  fallbackUsdEur: number;
  fallbackUsdHuf: number;
  refreshHours: number;
}

const ECB_URL = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml";

/** Cached display-only currency conversion. Trading accounting remains USD based. */
export class FxRateService {
  private rates: FxRates;
  private timer?: NodeJS.Timeout;

  constructor(private readonly options: FxRateServiceOptions) {
    this.rates = options.store.getLatestFxRates() ?? this.fallback();
  }

  start(): void {
    void this.refresh();
    this.timer = setInterval(() => void this.refresh(), this.options.refreshHours * 60 * 60 * 1_000);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }

  getRates(): FxRates {
    return { ...this.rates, rates: { ...this.rates.rates } };
  }

  async refresh(): Promise<FxRates> {
    try {
      const response = await fetch(ECB_URL, { signal: AbortSignal.timeout(10_000) });
      if (!response.ok) throw new Error(`ECB returned HTTP ${response.status}`);
      const xml = await response.text();
      const usdPerEur = this.readRate(xml, "USD");
      const hufPerEur = this.readRate(xml, "HUF");
      const date = /time=['\"]([^'\"]+)['\"]/.exec(xml)?.[1] ?? new Date().toISOString().slice(0, 10);
      this.rates = {
        base: "USD",
        asOf: date,
        source: "ECB",
        rates: { USD: 1, EUR: 1 / usdPerEur, HUF: hufPerEur / usdPerEur },
      };
      this.options.store.saveFxRates(this.rates);
      this.options.logger.info({ fx: this.rates }, "ECB display exchange rates refreshed");
    } catch (error) {
      this.options.logger.warn({ err: error }, "FX refresh failed; cached/fallback rates remain active");
    }
    return this.getRates();
  }

  private readRate(xml: string, currency: string): number {
    const match = new RegExp(`currency=['\"]${currency}['\"]\\s+rate=['\"]([0-9.]+)['\"]`).exec(xml);
    const value = Number(match?.[1]);
    if (!Number.isFinite(value) || value <= 0) throw new Error(`ECB ${currency} rate missing`);
    return value;
  }

  private fallback(): FxRates {
    const rates: FxRates = {
      base: "USD",
      asOf: new Date().toISOString().slice(0, 10),
      source: "fallback",
      rates: {
        USD: 1,
        EUR: this.options.fallbackUsdEur,
        HUF: this.options.fallbackUsdHuf,
      },
    };
    this.options.store.saveFxRates(rates);
    return rates;
  }
}
