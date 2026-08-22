import { useCallback, useEffect, useRef, useState } from "react";

import type {
  BrokerSnapshot,
  BacktestResult,
  Candle,
  CandleInterval,
  EquityPoint,
  Order,
  Position,
  RealtimeMessage,
  RuntimeState,
  RuntimeSummary,
  PortfolioSnapshot,
  StoredEvent,
  StrategyEvaluation,
} from "../types";

const MAX_CANDLES = 2_000;
const MAX_EVALUATIONS = 2_000;
const MAX_EVENTS = 500;

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
  return response.json() as Promise<T>;
}

function upsertByTimestamp<T extends { timestamp: number }>(items: T[], item: T, limit: number): T[] {
  const index = items.findIndex((candidate) => candidate.timestamp === item.timestamp);
  if (index >= 0) {
    const next = [...items];
    next[index] = item;
    return next;
  }
  return [...items, item].sort((left, right) => left.timestamp - right.timestamp).slice(-limit);
}

function upsertOrder(items: Order[], order: Order): Order[] {
  return [order, ...items.filter((candidate) => candidate.id !== order.id)]
    .sort((left, right) => right.createdAt - left.createdAt)
    .slice(0, 500);
}

function asPosition(payload: unknown): Position {
  return payload as Position;
}

export function useDashboard() {
  const [runtime, setRuntime] = useState<RuntimeState>();
  const [selectedSymbol, setSelectedSymbol] = useState("");
  const [selectedInterval, setSelectedInterval] = useState<CandleInterval>("1m");
  const [candles, setCandles] = useState<Candle[]>([]);
  const [evaluations, setEvaluations] = useState<StrategyEvaluation[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [equity, setEquity] = useState<EquityPoint[]>([]);
  const [events, setEvents] = useState<StoredEvent[]>([]);
  const [socketConnected, setSocketConnected] = useState(false);
  const [error, setError] = useState<string>();
  const [backtest, setBacktest] = useState<BacktestResult>();
  const [now, setNow] = useState(Date.now());
  const selectionRef = useRef({ symbol: "", interval: "1m" as CandleInterval });
  const localEventId = useRef(-1);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    selectionRef.current = { symbol: selectedSymbol, interval: selectedInterval };
  }, [selectedInterval, selectedSymbol]);

  const addLocalEvent = useCallback((eventType: string, payload: unknown, level = "info") => {
    const event: StoredEvent = {
      id: localEventId.current--,
      timestamp: Date.now(),
      level,
      eventType,
      payload,
    };
    setEvents((current) => [event, ...current].slice(0, MAX_EVENTS));
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.all([
      getJson<RuntimeState>("/api/state"),
      getJson<Order[]>("/api/orders?limit=500"),
      getJson<EquityPoint[]>("/api/equity?limit=2000"),
      getJson<StoredEvent[]>("/api/events?limit=500"),
    ])
      .then(([state, orderHistory, equityHistory, eventHistory]) => {
        if (!active) return;
        setRuntime(state);
        setSelectedSymbol((current) => current || state.symbols[0] || "BTCUSDT");
        setSelectedInterval(state.strategyInterval);
        setOrders(orderHistory);
        setEquity(equityHistory);
        setEvents(eventHistory);
      })
      .catch((reason: unknown) => {
        if (active) setError(reason instanceof Error ? reason.message : String(reason));
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!runtime || !selectedSymbol) return;
    let active = true;
    const query = new URLSearchParams({
      symbol: selectedSymbol,
      interval: selectedInterval,
      limit: "2000",
    });
    void Promise.all([
      getJson<Candle[]>(`/api/candles?${query}`),
      getJson<StrategyEvaluation[]>(`/api/strategy?${query}`),
    ])
      .then(([candleHistory, strategyHistory]) => {
        if (!active) return;
        setCandles(candleHistory);
        setEvaluations(strategyHistory);
      })
      .catch((reason: unknown) => {
        if (active) setError(reason instanceof Error ? reason.message : String(reason));
      });
    return () => {
      active = false;
    };
  }, [runtime?.sessionId, selectedInterval, selectedSymbol]);

  useEffect(() => {
    if (!runtime || !selectedSymbol) return;
    const dcaPortfolio = runtime.portfolios.find((item) => item.kind === "DCA");
    const initialCapital = dcaPortfolio?.initialCapital ?? runtime.account.equity;
    const contribution = Math.max(
      1,
      initialCapital * runtime.dcaPolicy.monthlyBudgetPercent / 100,
    );
    const query = new URLSearchParams({
      symbol: selectedSymbol,
      interval: selectedInterval,
      limit: "2000",
      initialCapital: String(Math.max(1, initialCapital)),
      contribution: String(contribution),
      frequencyBars: selectedInterval === "1d" ? "30" : "20",
    });
    let active = true;
    void getJson<BacktestResult>(`/api/backtest?${query}`)
      .then((result) => { if (active) setBacktest(result); })
      .catch(() => { if (active) setBacktest(undefined); });
    return () => { active = false; };
  }, [runtime?.sessionId, selectedInterval, selectedSymbol]);

  useEffect(() => {
    let socket: WebSocket | undefined;
    let reconnectTimer: number | undefined;
    let stopped = false;
    let retry = 0;

    const connect = (): void => {
      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      socket = new WebSocket(`${protocol}//${window.location.host}/ws`);
      socket.addEventListener("open", () => {
        retry = 0;
        setSocketConnected(true);
        setError(undefined);
      });
      socket.addEventListener("message", (raw) => {
        const message = JSON.parse(String(raw.data)) as RealtimeMessage;
        const selected = selectionRef.current;
        switch (message.type) {
          case "state:update":
            setRuntime((current) => {
              const incoming = message.payload as Partial<RuntimeState>;
              if (current) return { ...current, ...incoming };
              return incoming.account && incoming.runtimeSummary
                ? incoming as RuntimeState
                : current;
            });
            break;
          case "account:update": {
            const account = message.payload as BrokerSnapshot;
            setRuntime((current) => (current ? { ...current, account } : current));
            setEquity((current) =>
              upsertByTimestamp(
                current,
                {
                  timestamp: message.sentAt ?? Date.now(),
                  balance: account.balance,
                  availableBalance: account.availableBalance,
                  equity: account.equity,
                },
                2_000,
              ),
            );
            break;
          }
          case "portfolio:update":
            setRuntime((current) => current
              ? { ...current, portfolios: message.payload as PortfolioSnapshot[] }
              : current);
            break;
          case "runtime:update":
            setRuntime((current) => current
              ? { ...current, runtimeSummary: message.payload as RuntimeSummary }
              : current);
            break;
          case "candle:update":
          case "candle:closed": {
            const candle = message.payload as Candle;
            if (candle.symbol === selected.symbol && candle.interval === selected.interval) {
              setCandles((current) => upsertByTimestamp(current, candle, MAX_CANDLES));
            }
            break;
          }
          case "strategy:evaluated": {
            const evaluation = message.payload as StrategyEvaluation;
            if (
              evaluation.symbol === selected.symbol &&
              evaluation.interval === selected.interval
            ) {
              setEvaluations((current) =>
                upsertByTimestamp(current, evaluation, MAX_EVALUATIONS),
              );
            }
            if (evaluation.signal !== "HOLD") addLocalEvent(`signal:${evaluation.signal.toLowerCase()}`, evaluation);
            break;
          }
          case "order:update": {
            const order = message.payload as Order;
            setOrders((current) => upsertOrder(current, order));
            addLocalEvent(`order:${order.status.toLowerCase()}`, order);
            break;
          }
          case "position:update": {
            const position = asPosition(message.payload);
            setRuntime((current) =>
              current
                ? {
                    ...current,
                    account: {
                      ...current.account,
                      positions: [
                        position,
                        ...current.account.positions.filter(
                          (candidate) => candidate.symbol !== position.symbol || candidate.portfolioId !== position.portfolioId,
                        ),
                      ],
                    },
                  }
                : current,
            );
            break;
          }
          case "position:closed": {
            const position = asPosition(message.payload);
            setRuntime((current) =>
              current
                ? {
                    ...current,
                    account: {
                      ...current.account,
                      positions: current.account.positions.filter(
                        (candidate) => candidate.symbol !== position.symbol || candidate.portfolioId !== position.portfolioId,
                      ),
                    },
                  }
                : current,
            );
            addLocalEvent("position:closed", message.payload);
            break;
          }
          case "feed:connected":
            setRuntime((current) => (current ? { ...current, feedConnected: true } : current));
            addLocalEvent("feed:connected", message.payload);
            break;
          case "feed:disconnected":
            setRuntime((current) => (current ? { ...current, feedConnected: false } : current));
            addLocalEvent("feed:disconnected", message.payload, "warn");
            break;
        }
      });
      socket.addEventListener("close", () => {
        setSocketConnected(false);
        if (!stopped) {
          const delay = Math.min(10_000, 500 * 2 ** retry++);
          reconnectTimer = window.setTimeout(connect, delay);
        }
      });
      socket.addEventListener("error", () => socket?.close());
    };

    connect();
    return () => {
      stopped = true;
      if (reconnectTimer !== undefined) window.clearTimeout(reconnectTimer);
      socket?.close();
    };
  }, [addLocalEvent]);

  return {
    runtime,
    selectedSymbol,
    setSelectedSymbol,
    selectedInterval,
    setSelectedInterval,
    candles,
    evaluations,
    orders,
    equity,
    events,
    socketConnected,
    error,
    backtest,
    now,
  };
}
