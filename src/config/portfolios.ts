import type { PortfolioDefinition } from "../core/types.js";
import { portfolioAllocations } from "./env.js";

const portfolioMetadata: Record<string, Pick<PortfolioDefinition, "name" | "kind">> = {
  intraday: { name: "Intraday", kind: "INTRADAY" },
  swing: { name: "Swing", kind: "SWING" },
  dca: { name: "DCA / hosszú táv", kind: "DCA" },
  reserve: { name: "Fiat tartalék", kind: "RESERVE" },
};

export const portfolioDefinitions: PortfolioDefinition[] = portfolioAllocations.map((allocation) => {
  const metadata = portfolioMetadata[allocation.id];
  if (!metadata) throw new Error(`Unsupported portfolio id: ${allocation.id}`);
  return {
    id: allocation.id,
    name: metadata.name,
    kind: metadata.kind,
    allocationPercent: allocation.percent,
    baseCurrency: "USD",
    enabled: allocation.percent > 0,
  };
});
