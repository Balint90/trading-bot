import WebSocket, { type RawData } from "ws";

import type { Logger } from "pino";

import type { TradingEventBus } from "../core/events.js";
import type { CandleInterval, Exchange } from "../core/types.js";
import { parseKlineMessage } from "./parser.js";

export interface KlineWebSocketOptions {
  exchange: Exchange;
  symbols: string[];
  intervals: CandleInterval[];
  eventBus: TradingEventBus;
  logger: Logger;
  url?: string;
  initialReconnectDelayMs?: number;
  maxReconnectDelayMs?: number;
  heartbeatIntervalMs?: number;
  heartbeatTimeoutMs?: number;
}

const defaultUrls: Record<Exchange, string> = {
  bybit: "wss://stream.bybit.com/v5/public/linear",
  binance: "wss://stream.binance.com:9443/ws",
};

const bybitInterval: Record<CandleInterval, string> = {
  "1m": "1",
  "1h": "60",
  "4h": "240",
  "1d": "D",
  "1w": "W",
};

function toError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}

export class KlineWebSocketClient {
  private readonly url: string;
  private readonly initialReconnectDelayMs: number;
  private readonly maxReconnectDelayMs: number;
  private readonly heartbeatIntervalMs: number;
  private readonly heartbeatTimeoutMs: number;
  private socket?: WebSocket;
  private reconnectTimer?: NodeJS.Timeout;
  private heartbeatTimer?: NodeJS.Timeout;
  private reconnectAttempts = 0;
  private lastActivityAt = 0;
  private stopped = true;

  constructor(private readonly options: KlineWebSocketOptions) {
    this.url = options.url ?? defaultUrls[options.exchange];
    this.initialReconnectDelayMs = options.initialReconnectDelayMs ?? 1_000;
    this.maxReconnectDelayMs = options.maxReconnectDelayMs ?? 30_000;
    this.heartbeatIntervalMs = options.heartbeatIntervalMs ?? 20_000;
    this.heartbeatTimeoutMs = options.heartbeatTimeoutMs ?? 45_000;
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    this.clearTimers();

    const socket = this.socket;
    this.socket = undefined;
    if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
      socket.close(1000, "Client shutdown");
    }
  }

  private connect(): void {
    if (this.stopped) return;
    if (
      this.socket?.readyState === WebSocket.OPEN ||
      this.socket?.readyState === WebSocket.CONNECTING
    ) {
      return;
    }

    this.options.logger.info(
      { exchange: this.options.exchange, url: this.url },
      "Connecting market data WebSocket",
    );

    const socket = new WebSocket(this.url, { handshakeTimeout: 15_000 });
    this.socket = socket;

    socket.on("open", () => {
      if (this.socket !== socket || this.stopped) return;
      this.reconnectAttempts = 0;
      this.lastActivityAt = Date.now();
      this.subscribe(socket);
      this.startHeartbeat(socket);
      this.options.eventBus.emit("feed:connected", this.options.exchange);
    });

    socket.on("message", (data: RawData) => {
      if (this.socket !== socket || this.stopped) return;
      this.lastActivityAt = Date.now();
      this.handleMessage(data);
    });

    socket.on("pong", () => {
      this.lastActivityAt = Date.now();
    });

    socket.on("error", (error) => {
      const normalized = toError(error);
      this.options.logger.error({ err: normalized }, "Market data WebSocket error");
      this.options.eventBus.emit("feed:error", normalized);
    });

    socket.on("close", (code, reasonBuffer) => {
      if (this.socket === socket) this.socket = undefined;
      this.clearHeartbeat();
      const reason = reasonBuffer.toString() || "No reason supplied";
      this.options.eventBus.emit("feed:disconnected", this.options.exchange, code, reason);
      if (!this.stopped) this.scheduleReconnect();
    });
  }

  private subscribe(socket: WebSocket): void {
    const { exchange, symbols, intervals } = this.options;

    if (exchange === "bybit") {
      const args = symbols.flatMap((symbol) =>
        intervals.map((interval) => `kline.${bybitInterval[interval]}.${symbol.toUpperCase()}`),
      );
      socket.send(JSON.stringify({ op: "subscribe", args }));
      return;
    }

    const params = symbols.flatMap((symbol) =>
      intervals.map((interval) => `${symbol.toLowerCase()}@kline_${interval}`),
    );
    socket.send(JSON.stringify({ method: "SUBSCRIBE", params, id: Date.now() }));
  }

  private handleMessage(data: RawData): void {
    try {
      const candles = parseKlineMessage(this.options.exchange, data.toString());
      for (const candle of candles) {
        this.options.eventBus.emit("candle:update", candle);
        if (candle.isClosed) this.options.eventBus.emit("candle:closed", candle);
      }
    } catch (error) {
      const normalized = toError(error);
      this.options.logger.warn({ err: normalized }, "Ignored malformed WebSocket message");
      this.options.eventBus.emit("feed:error", normalized);
    }
  }

  private startHeartbeat(socket: WebSocket): void {
    this.clearHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      if (this.socket !== socket || socket.readyState !== WebSocket.OPEN) return;

      if (Date.now() - this.lastActivityAt > this.heartbeatTimeoutMs) {
        this.options.logger.warn("WebSocket heartbeat timed out; reconnecting");
        socket.terminate();
        return;
      }

      if (this.options.exchange === "bybit") {
        socket.send(JSON.stringify({ op: "ping" }));
      } else {
        socket.ping();
      }
    }, this.heartbeatIntervalMs);
    this.heartbeatTimer.unref();
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer) return;

    const exponentialDelay = Math.min(
      this.maxReconnectDelayMs,
      this.initialReconnectDelayMs * 2 ** this.reconnectAttempts,
    );
    const jitteredDelay = Math.round(exponentialDelay * (0.8 + Math.random() * 0.4));
    this.reconnectAttempts += 1;

    this.options.logger.info(
      { delayMs: jitteredDelay, attempt: this.reconnectAttempts },
      "Scheduling WebSocket reconnect",
    );

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      this.connect();
    }, jitteredDelay);
  }

  private clearHeartbeat(): void {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = undefined;
  }

  private clearTimers(): void {
    this.clearHeartbeat();
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
  }
}
