import { useEffect, useRef } from "react";
import {
  AreaSeries,
  ColorType,
  createChart,
  type ISeriesApi,
  type UTCTimestamp,
} from "lightweight-charts";

import type { EquityPoint } from "../types";

interface EquityChartProps {
  points: EquityPoint[];
}

export function EquityChart({ points }: EquityChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const seriesRef = useRef<ISeriesApi<"Area"> | undefined>(undefined);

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
        vertLines: { color: "rgba(129, 157, 149, .06)" },
        horzLines: { color: "rgba(129, 157, 149, .06)" },
      },
      rightPriceScale: { borderVisible: false },
      timeScale: { borderVisible: false, timeVisible: true, secondsVisible: true },
    });
    seriesRef.current = chart.addSeries(AreaSeries, {
      lineColor: "#56e39f",
      topColor: "rgba(86, 227, 159, .28)",
      bottomColor: "rgba(86, 227, 159, .01)",
      lineWidth: 2,
      priceLineVisible: false,
    });
    return () => chart.remove();
  }, []);

  useEffect(() => {
    const bySecond = new Map<number, EquityPoint>();
    for (const point of points) bySecond.set(Math.floor(point.timestamp / 1_000), point);
    seriesRef.current?.setData(
      [...bySecond.entries()].map(([timestamp, point]) => ({
        time: timestamp as UTCTimestamp,
        value: point.equity,
      })),
    );
  }, [points]);

  return <div className="chart-canvas equity-chart" ref={containerRef} aria-label="Számlaérték grafikon" />;
}
