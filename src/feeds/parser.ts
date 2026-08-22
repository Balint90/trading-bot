import { z } from "zod";

import type { Candle, CandleInterval, Exchange } from "../core/types.js";

const finiteNumber = z.union([z.string(), z.number()]).transform((value, context) => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    context.addIssue({ code: "custom", message: `Expected a finite number, got ${value}` });
    return z.NEVER;
  }
  return parsed;
});

const bybitKlineSchema = z.object({
  topic: z.string(),
  data: z.array(
    z.object({
      start: finiteNumber,
      interval: z.union([z.string(), z.number()]).transform(String),
      open: finiteNumber,
      high: finiteNumber,
      low: finiteNumber,
      close: finiteNumber,
      volume: finiteNumber,
      confirm: z.boolean(),
    }),
  ),
});

const binanceKlineDataSchema = z.object({
  e: z.literal("kline"),
  s: z.string(),
  k: z.object({
    t: finiteNumber,
    i: z.string(),
    o: finiteNumber,
    h: finiteNumber,
    l: finiteNumber,
    c: finiteNumber,
    v: finiteNumber,
    x: z.boolean(),
  }),
});

const binanceEnvelopeSchema = z.union([
  binanceKlineDataSchema,
  z.object({ stream: z.string(), data: binanceKlineDataSchema }),
]);

function bybitInterval(value: string): CandleInterval | undefined {
  const intervals: Record<string, CandleInterval> = {
    "1": "1m",
    "60": "1h",
    "240": "4h",
    D: "1d",
    W: "1w",
  };
  return intervals[value];
}

function supportedInterval(value: string): CandleInterval | undefined {
  return value === "1m" || value === "1h" || value === "4h" || value === "1d" || value === "1w"
    ? value
    : undefined;
}

function parseBybit(payload: unknown): Candle[] {
  if (
    typeof payload !== "object" ||
    payload === null ||
    !("topic" in payload) ||
    typeof payload.topic !== "string" ||
    !payload.topic.startsWith("kline.")
  ) {
    return [];
  }

  const message = bybitKlineSchema.parse(payload);
  const topicParts = message.topic.split(".");
  const topicSymbol = topicParts[2];

  if (!topicSymbol) {
    throw new Error(`Cannot determine symbol from Bybit topic: ${message.topic}`);
  }

  return message.data.flatMap((item) => {
    const interval = bybitInterval(item.interval);
    if (!interval) return [];

    return [
      {
        exchange: "bybit",
        symbol: topicSymbol,
        interval,
        timestamp: item.start,
        open: item.open,
        high: item.high,
        low: item.low,
        close: item.close,
        volume: item.volume,
        isClosed: item.confirm,
      } satisfies Candle,
    ];
  });
}

function parseBinance(payload: unknown): Candle[] {
  if (typeof payload !== "object" || payload === null) return [];

  const maybeData = "data" in payload ? payload.data : payload;
  if (
    typeof maybeData !== "object" ||
    maybeData === null ||
    !("e" in maybeData) ||
    maybeData.e !== "kline"
  ) {
    return [];
  }

  const envelope = binanceEnvelopeSchema.parse(payload);
  const message = "data" in envelope ? envelope.data : envelope;
  const interval = supportedInterval(message.k.i);
  if (!interval) return [];

  return [
    {
      exchange: "binance",
      symbol: message.s,
      interval,
      timestamp: message.k.t,
      open: message.k.o,
      high: message.k.h,
      low: message.k.l,
      close: message.k.c,
      volume: message.k.v,
      isClosed: message.k.x,
    },
  ];
}

export function parseKlineMessage(exchange: Exchange, rawMessage: string): Candle[] {
  const payload: unknown = JSON.parse(rawMessage);
  return exchange === "bybit" ? parseBybit(payload) : parseBinance(payload);
}
