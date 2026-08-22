import { useEffect, useRef } from "react";
import {
  CandlestickSeries,
  ColorType,
  createChart,
  HistogramSeries,
  LineSeries,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from "lightweight-charts";

import type { Candle, StrategyEvaluation } from "../types";

interface PriceChartProps {
  candles: Candle[];
  evaluations: StrategyEvaluation[];
}

function time(timestamp: number): UTCTimestamp {
  return Math.floor(timestamp / 1_000) as UTCTimestamp;
}

export function PriceChart({ candles, evaluations }: PriceChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | undefined>(undefined);
  const candleSeriesRef = useRef<ISeriesApi<"Candlestick"> | undefined>(undefined);
  const volumeSeriesRef = useRef<ISeriesApi<"Histogram"> | undefined>(undefined);
  const fastSeriesRef = useRef<ISeriesApi<"Line"> | undefined>(undefined);
  const slowSeriesRef = useRef<ISeriesApi<"Line"> | undefined>(undefined);

  useEffect(() => {
    if (!containerRef.current) return;
    const chart = createChart(containerRef.current, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: "#7f928d",
        attributionLogo: false,
      },
      grid: {
        vertLines: { color: "rgba(129, 157, 149, .07)" },
        horzLines: { color: "rgba(129, 157, 149, .07)" },
      },
      rightPriceScale: { borderColor: "rgba(129, 157, 149, .18)" },
      timeScale: {
        borderColor: "rgba(129, 157, 149, .18)",
        timeVisible: true,
        secondsVisible: false,
      },
      crosshair: {
        vertLine: { color: "rgba(159, 255, 203, .35)", labelBackgroundColor: "#18362d" },
        horzLine: { color: "rgba(159, 255, 203, .35)", labelBackgroundColor: "#18362d" },
      },
    });
    chartRef.current = chart;
    candleSeriesRef.current = chart.addSeries(CandlestickSeries, {
      upColor: "#56e39f",
      downColor: "#ff6f7d",
      borderVisible: false,
      wickUpColor: "#56e39f",
      wickDownColor: "#ff6f7d",
      priceLineColor: "#b4ffcf",
    });
    volumeSeriesRef.current = chart.addSeries(HistogramSeries, {
      priceFormat: { type: "volume" },
      priceScaleId: "volume",
    });
    chart.priceScale("volume").applyOptions({
      scaleMargins: { top: 0.82, bottom: 0 },
    });
    fastSeriesRef.current = chart.addSeries(LineSeries, {
      color: "#f3ca52",
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    slowSeriesRef.current = chart.addSeries(LineSeries, {
      color: "#70a1ff",
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: false,
    });

    const observer = new ResizeObserver(() => chart.timeScale().fitContent());
    observer.observe(containerRef.current);
    return () => {
      observer.disconnect();
      chart.remove();
    };
  }, []);

  useEffect(() => {
    const uniqueCandles = [...new Map(candles.map((candle) => [time(candle.timestamp), candle])).values()];
    candleSeriesRef.current?.setData(
      uniqueCandles.map((candle) => ({
        time: time(candle.timestamp),
        open: candle.open,
        high: candle.high,
        low: candle.low,
        close: candle.close,
      })),
    );
    volumeSeriesRef.current?.setData(
      uniqueCandles.map((candle) => ({
        time: time(candle.timestamp),
        value: candle.volume,
        color: candle.close >= candle.open ? "rgba(86, 227, 159, .25)" : "rgba(255, 111, 125, .25)",
      })),
    );
  }, [candles]);

  useEffect(() => {
    fastSeriesRef.current?.setData(
      evaluations
        .filter((item) => item.fastAverage !== undefined)
        .map((item) => ({ time: time(item.timestamp), value: item.fastAverage! })),
    );
    slowSeriesRef.current?.setData(
      evaluations
        .filter((item) => item.slowAverage !== undefined)
        .map((item) => ({ time: time(item.timestamp), value: item.slowAverage! })),
    );
  }, [evaluations]);

  return <div className="chart-canvas price-chart" ref={containerRef} aria-label="Gyertya- és mozgóátlag grafikon" />;
}
