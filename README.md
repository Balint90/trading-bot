# Paper Trading Bot

Modern, modular Node.js + TypeScript paper-trading example. It consumes public Bybit v5 or Binance kline streams, normalizes them to one `Candle` type, and routes closed candles through a typed `EventEmitter` bus to a virtual broker and an example strategy.

## Modules

- `src/feeds/websocket.ts`: reconnecting feed with exponential backoff, jitter and heartbeat checks.
- `src/feeds/parser.ts`: Zod-validated Bybit/Binance normalization.
- `src/engine/paper-broker.ts`: USDT cash account, MARKET/LIMIT orders, fees, slippage and long-position SL/TP handling.
- `src/core/events.ts`: strictly typed event bus; `candle:closed` drives both broker matching and strategy evaluation.
- `src/strategies/`: strategy contract, runner and a minimal moving-average crossover example.

The broker intentionally models spot-style, long-only positions. On candle data, if SL and TP are both touched in the same candle, SL wins conservatively. Existing risk exits are evaluated before new limit fills because OHLCV data cannot reveal intrabar event order.

## Run

```powershell
Copy-Item .env.example .env
pnpm install
pnpm test
pnpm build
pnpm start
```

Set `EXCHANGE=bybit` or `EXCHANGE=binance`. Symbols are comma-separated uppercase pairs and supported intervals are `1m` and `1h`. No API keys are required because only public market data is used and every order is virtual.

> This is educational simulation software, not financial advice and not a production execution system.
