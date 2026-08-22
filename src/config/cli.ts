import type { ExecutionMode, MarketMode } from "../core/types.js";

export type AppMode = "live" | "test";

export interface CliOptions {
  mode: AppMode;
  market: MarketMode;
  execution: ExecutionMode;
}

export function parseCliOptions(args: string[]): CliOptions {
  const testFlags = new Set(["-test", "--test"]);
  let market: MarketMode = "live";
  let execution: ExecutionMode = "paper";
  let legacyTest = false;

  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index]!;
    if (testFlags.has(argument)) {
      legacyTest = true;
      market = "synthetic";
      execution = "paper";
      continue;
    }
    const [name, inlineValue] = argument.split("=", 2);
    if (name !== "--market" && name !== "--execution") {
      throw new Error(`Unknown command-line option: ${argument}`);
    }
    const value = inlineValue ?? args[++index];
    if (!value || value.startsWith("--")) {
      throw new Error(`Missing value for ${name}`);
    }
    if (name === "--market") {
      if (value !== "synthetic" && value !== "live") {
        throw new Error(`Invalid market mode: ${value}`);
      }
      market = value;
    } else {
      if (value !== "paper" && value !== "live") {
        throw new Error(`Invalid execution mode: ${value}`);
      }
      execution = value;
    }
  }

  return { mode: legacyTest || market === "synthetic" ? "test" : "live", market, execution };
}
