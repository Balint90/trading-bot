import type { TradingEventBus } from "../core/events.js";
import type {
  BrokerSnapshot,
  PortfolioDefinition,
  PortfolioSnapshot,
} from "../core/types.js";
import { PaperBroker, type PaperBrokerOptions } from "./paper-broker.js";

export interface PortfolioManagerOptions {
  definitions: PortfolioDefinition[];
  initialCapital: number;
  eventBus: TradingEventBus;
  brokerDefaults: Pick<PaperBrokerOptions, "feeRate" | "slippageRate">;
  recovery?: Map<string, Pick<PaperBrokerOptions, "initialBalance" | "initialOrders" | "initialPositions">>;
}

/** Keeps strategy capital, orders and positions isolated while exposing one aggregate account view. */
export class PortfolioManager {
  private readonly brokers = new Map<string, PaperBroker>();
  private readonly initialCapitalByPortfolio = new Map<string, number>();
  private readonly realizedPnlByPortfolio = new Map<string, number>();

  constructor(private readonly options: PortfolioManagerOptions) {
    for (const definition of options.definitions) {
      const allocatedCapital = options.initialCapital * definition.allocationPercent / 100;
      this.initialCapitalByPortfolio.set(definition.id, allocatedCapital);
      this.realizedPnlByPortfolio.set(definition.id, 0);
      const recovered = options.recovery?.get(definition.id);
      const broker = new PaperBroker({
        initialBalance: recovered?.initialBalance ?? allocatedCapital,
        initialOrders: recovered?.initialOrders,
        initialPositions: recovered?.initialPositions,
        eventBus: options.eventBus,
        portfolioId: definition.id,
        baseCurrency: definition.baseCurrency,
        defaultStrategyId: definition.kind.toLowerCase(),
        ...options.brokerDefaults,
      });
      this.brokers.set(definition.id, broker);
    }

    options.eventBus.on("position:closed", (position) => {
      const portfolioId = position.portfolioId ?? "default";
      this.realizedPnlByPortfolio.set(
        portfolioId,
        (this.realizedPnlByPortfolio.get(portfolioId) ?? 0) + position.realizedPnl,
      );
    });
  }

  start(): void {
    for (const [id, broker] of this.brokers) {
      const definition = this.options.definitions.find((item) => item.id === id);
      if (definition?.kind !== "RESERVE" && definition?.enabled) broker.start();
    }
  }

  stop(): void {
    for (const broker of this.brokers.values()) broker.stop();
  }

  getBroker(portfolioId: string): PaperBroker {
    const broker = this.brokers.get(portfolioId);
    if (!broker) throw new Error(`Unknown portfolio: ${portfolioId}`);
    return broker;
  }

  getPortfolioSnapshots(): PortfolioSnapshot[] {
    return this.options.definitions.map((definition) => {
      const snapshot = this.getBroker(definition.id).getSnapshot();
      return {
        ...snapshot,
        portfolioId: definition.id,
        name: definition.name,
        allocationPercent: definition.allocationPercent,
        kind: definition.kind,
        initialCapital: this.initialCapitalByPortfolio.get(definition.id) ?? 0,
        realizedPnl: this.realizedPnlByPortfolio.get(definition.id) ?? 0,
      };
    });
  }

  getSnapshot(): BrokerSnapshot {
    const snapshots = this.getPortfolioSnapshots();
    return {
      balance: snapshots.reduce((sum, item) => sum + item.balance, 0),
      availableBalance: snapshots.reduce((sum, item) => sum + item.availableBalance, 0),
      equity: snapshots.reduce((sum, item) => sum + item.equity, 0),
      openOrders: snapshots.flatMap((item) => item.openOrders),
      positions: snapshots.flatMap((item) => item.positions),
      portfolioId: "all",
      baseCurrency: "USD",
    };
  }
}
