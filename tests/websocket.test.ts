import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import test from "node:test";

import pino from "pino";
import { WebSocketServer } from "ws";

import { TradingEventBus } from "../src/core/events.js";
import type { Candle } from "../src/core/types.js";
import { KlineWebSocketClient } from "../src/feeds/websocket.js";

test("reconnects after a dropped WebSocket and resumes normalized events", async () => {
  const server = new WebSocketServer({ port: 0 });
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const port = (server.address() as AddressInfo).port;
  let connectionCount = 0;

  server.on("connection", (socket) => {
    connectionCount += 1;
    const currentConnection = connectionCount;
    socket.once("message", () => {
      if (currentConnection === 1) {
        socket.close(1012, "Simulated restart");
        return;
      }

      socket.send(
        JSON.stringify({
          e: "kline",
          s: "BTCUSDT",
          k: {
            t: 1_700_000_000_000,
            i: "1m",
            o: "100",
            h: "110",
            l: "90",
            c: "105",
            v: "12.5",
            x: true,
          },
        }),
      );
    });
  });

  const eventBus = new TradingEventBus();
  const client = new KlineWebSocketClient({
    exchange: "binance",
    symbols: ["BTCUSDT"],
    intervals: ["1m"],
    eventBus,
    logger: pino({ level: "silent" }),
    url: `ws://127.0.0.1:${port}`,
    initialReconnectDelayMs: 10,
    maxReconnectDelayMs: 20,
    heartbeatIntervalMs: 1_000,
    heartbeatTimeoutMs: 2_000,
  });

  try {
    const candle = await new Promise<Candle>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Timed out waiting for reconnect")), 2_000);
      eventBus.once("candle:closed", (value) => {
        clearTimeout(timeout);
        resolve(value);
      });
      client.start();
    });

    assert.equal(connectionCount, 2);
    assert.equal(candle.symbol, "BTCUSDT");
    assert.equal(candle.close, 105);
    assert.equal(candle.isClosed, true);
  } finally {
    client.stop();
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
});
