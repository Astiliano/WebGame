// Site sparkline (design §6.7, task-T6.7-brief.md): minimal — a compact
// single-series trend line, no axes/legend chrome. Caller supplies
// `points` (no site-history selector exists yet, same boundary as
// RowDrawChart). Current/peak rendered as DOM text (accessibility
// text-equivalent — canvas has no text alternative of its own).
import { useEffect, useRef } from 'preact/hooks';
import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';
import type { SiteId } from '@core/ids';

const CHART_WIDTH_PX = 120;
const CHART_HEIGHT_PX = 32;

export function SiteSparkline({ siteId, points }: { siteId: SiteId; points: number[] }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<uPlot | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;

    const xs = points.map((_, index) => index);
    chartRef.current = new uPlot(
      {
        width: CHART_WIDTH_PX,
        height: CHART_HEIGHT_PX,
        legend: { show: false },
        axes: [{ show: false }, { show: false }],
        series: [{}, {}],
      },
      [xs, points],
      container,
    );

    return () => {
      chartRef.current?.destroy();
      chartRef.current = null;
    };
  }, [siteId, points]);

  const current = points.at(-1) ?? 0;
  const peak = points.length > 0 ? Math.max(...points) : 0;

  return (
    <div class="vg-site-sparkline" data-testid={`site-sparkline-${siteId}`}>
      <div ref={containerRef} data-testid={`site-sparkline-canvas-${siteId}`} />
      <span class="vg-mono" data-testid={`site-sparkline-current-${siteId}`}>
        {current}
      </span>
      <span class="vg-mono" data-testid={`site-sparkline-peak-${siteId}`}>
        {peak}
      </span>
    </div>
  );
}
