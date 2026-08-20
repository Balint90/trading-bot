import assert from "node:assert/strict";
import test from "node:test";

import { parseKlineMessage } from "../src/feeds/parser.js";

test("normalizes a closed Bybit v5 kline", () => {
  const [candle] = parseKlineMessage(
    "bybit",
    JSON.stringify({
      topic: "kline.1.BTCUSDT",
      type: "snapshot",
      ts: 1_700_000_060_000,
      data: [
        {
          start: 1_700_000_000_000,
          end: 1_700_000_059_999,
          interval: "1",
          open: "100",
          high: "110",
          low: "90",
          close: "105",
          volume: "12.5",
          confirm: true,
        },
      ],
    }),
  );

  assert.deepEqual(candle, {
    exchange: "bybit",
    symbol: "BTCUSDT",
    interval: "1m",
    timestamp: 1_700_000_000_000,
    open: 100,
    high: 110,
    low: 90,
    close: 105,
    volume: 12.5,
    isClosed: true,
  });
});

test("normalizes a Binance kline envelope", () => {
  const [candle] = parseKlineMessage(
    "binance",
    JSON.stringify({
      stream: "btcusdt@kline_1h",
      data: {
        e: "kline",
        s: "BTCUSDT",
        k: {
          t: 1_700_000_000_000,
          i: "1h",
          o: "100",
          h: "110",
          l: "90",
          c: "105",
          v: "12.5",
          x: false,
        },
      },
    }),
  );

  assert.equal(candle?.exchange, "binance");
  assert.equal(candle?.interval, "1h");
  assert.equal(candle?.isClosed, false);
  assert.equal(candle?.close, 105);
});

