import assert from "node:assert/strict";
import test from "node:test";

import { parseHistoricalKlines } from "../src/feeds/history.js";

test("normalizes, sorts and removes an open Bybit history candle", () => {
  const now = 1_700_000_120_000;
  const candles = parseHistoricalKlines(
    "bybit",
    "BTCUSDT",
    "1m",
    {
      retCode: 0,
      retMsg: "OK",
      result: {
        list: [
          ["1700000100000", "105", "111", "104", "110", "2"],
          ["1700000040000", "100", "106", "99", "105", "1"],
        ],
      },
    },
    now,
  );

  assert.deepEqual(
    candles.map((candle) => candle.timestamp),
    [1_700_000_040_000],
  );
  assert.equal(candles[0]?.close, 105);
});

test("uses Binance close time to exclude an unfinished candle", () => {
  const now = 1_700_000_120_000;
  const candles = parseHistoricalKlines(
    "binance",
    "BTCUSDT",
    "1m",
    [
      [1_700_000_000_000, "100", "106", "99", "105", "1", 1_700_000_059_999],
      [1_700_000_060_000, "105", "111", "104", "110", "2", 1_700_000_120_999],
    ],
    now,
  );

  assert.equal(candles.length, 1);
  assert.equal(candles[0]?.timestamp, 1_700_000_000_000);
});
