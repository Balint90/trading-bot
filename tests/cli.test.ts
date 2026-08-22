import assert from "node:assert/strict";
import test from "node:test";

import { parseCliOptions } from "../src/config/cli.js";

test("uses live market data mode by default", () => {
  assert.deepEqual(parseCliOptions([]), { mode: "live", market: "live", execution: "paper" });
});

test("accepts both documented test flags", () => {
  const expected = { mode: "test", market: "synthetic", execution: "paper" };
  assert.deepEqual(parseCliOptions(["-test"]), expected);
  assert.deepEqual(parseCliOptions(["--test"]), expected);
});

test("separates market data and execution modes", () => {
  assert.deepEqual(parseCliOptions(["--market=synthetic", "--execution=paper"]), {
    mode: "test",
    market: "synthetic",
    execution: "paper",
  });
  assert.deepEqual(parseCliOptions(["--market", "live", "--execution", "live"]), {
    mode: "live",
    market: "live",
    execution: "live",
  });
});

test("rejects unknown command-line flags", () => {
  assert.throws(() => parseCliOptions(["--real-money"]), /Unknown command-line option/);
});
