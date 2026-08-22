import type { Instrument } from "../core/types.js";

export function createInstrumentRegistry(cryptoSymbols: string[], equitySymbols: string[]): Instrument[] {
  const crypto = cryptoSymbols.map((symbol): Instrument => ({
    id: `crypto:${symbol}`,
    symbol,
    displayName: symbol,
    assetClass: "CRYPTO",
    venue: "configured-exchange",
    quoteCurrency: "USDT",
    timezone: "UTC",
    priceTick: 0.01,
    quantityStep: 0.00000001,
    tradable: true,
  }));
  const equities = equitySymbols.map((symbol): Instrument => ({
    id: `us-equity:${symbol}`,
    symbol,
    displayName: symbol === "SPY" ? "SPDR S&P 500 ETF Trust" : symbol,
    assetClass: symbol === "SPY" || symbol.endsWith("ETF") ? "ETF" : "STOCK",
    venue: "Alpaca market data",
    quoteCurrency: "USD",
    timezone: "America/New_York",
    priceTick: 0.01,
    quantityStep: 0.000001,
    tradable: true,
  }));
  return [...crypto, ...equities];
}
