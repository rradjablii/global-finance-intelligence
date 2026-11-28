import { useEffect, useRef } from "react";
import * as echarts from "echarts/core";
import { BarChart, LineChart, HeatmapChart } from "echarts/charts";
import { GridComponent, LegendComponent, TooltipComponent, VisualMapComponent, MarkLineComponent, DataZoomComponent } from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";

echarts.use([BarChart, LineChart, HeatmapChart, GridComponent, LegendComponent, TooltipComponent, VisualMapComponent, MarkLineComponent, DataZoomComponent, CanvasRenderer]);

const AXIS = { axisLine: { lineStyle: { color: "#1f2a3f" } }, axisLabel: { color: "#8793aa" }, splitLine: { lineStyle: { color: "#182237" } } };
export const PALETTE = ["#d6a94a", "#5b9bf0", "#3fbf8f", "#e5685f", "#c792ea", "#6fd3e0", "#f29e4c", "#a3b86c"];

export function Chart({ option, height = 220, label }: { option: any; height?: number; label: string }) {
  const el = useRef<HTMLDivElement>(null);
  const chart = useRef<echarts.ECharts | null>(null);
  useEffect(() => {
    chart.current = echarts.init(el.current!);
    const observer = new ResizeObserver(() => chart.current?.resize());
    observer.observe(el.current!);
    return () => {
      observer.disconnect();
      chart.current?.dispose();
    };
  }, []);
  useEffect(() => {
    const axis = (a: any) => (Array.isArray(a) ? a.map((x) => ({ ...AXIS, ...x })) : a ? { ...AXIS, ...a } : undefined);
    chart.current?.setOption(
      {
        color: PALETTE, animation: false, backgroundColor: "transparent", textStyle: { color: "#8793aa" },
        grid: { left: 8, right: 12, top: option.legend ? 30 : 12, bottom: 8, containLabel: true },
        tooltip: { trigger: "axis", backgroundColor: "#141d2e", borderColor: "#1f2a3f", textStyle: { color: "#e6ebf3" } },
        ...option,
        legend: option.legend && { textStyle: { color: "#8793aa" }, top: 0, type: "scroll", ...option.legend },
        xAxis: axis(option.xAxis),
        yAxis: axis(option.yAxis),
      },
      true,
    );
  }, [option]);
  return <div ref={el} style={{ height }} className="w-full min-w-0" role="img" aria-label={label} />;
}

export function lineOption(series: { name: string; points: [string, number][] }[], unit = "") {
  return {
    legend: series.length > 1 ? {} : undefined,
    xAxis: { type: "time" },
    yAxis: { type: "value", scale: true, name: unit },
    series: series.map((s) => ({ name: s.name, type: "line", showSymbol: false, data: s.points })),
  };
}

export function barOption(labels: string[], values: (number | null)[], colors?: string[]) {
  return {
    xAxis: { type: "category", data: labels, axisLabel: { color: "#8793aa", interval: 0, rotate: labels.length > 8 ? 55 : 0 } },
    yAxis: { type: "value" },
    series: [{ type: "bar", data: values.map((v, i) => ({ value: v, itemStyle: colors ? { color: colors[i] } : undefined })) }],
  };
}
