// Row draw chart (design §6.7, task-T6.7-brief.md): uPlot wrapper — a
// 60-point window of a row's live IT draw vs its breaker limit. The
// caller (a future task wiring this into RowCard/RoomScene) is
// responsible for maintaining the rolling 60-point window; no selector
// exists for row-draw HISTORY (only the current instantaneous value,
// selectRowITDraw), so this component takes `points` as data, not a
// history-fetching prop.
//
// Canvas has no text alternative — current/peak are rendered as DOM text
// alongside it (design §6.7 accessibility text-equivalents).
import { useEffect, useRef } from 'preact/hooks';
import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';
import type { RowId } from '@core/ids';

const CHART_WIDTH_PX = 300;
const CHART_HEIGHT_PX = 100;

export function RowDrawChart({ rowId, points, limitMW }: { rowId: RowId; points: number[]; limitMW: number }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<uPlot | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;

    const xs = points.map((_, index) => index);
    const limitLine = points.map(() => limitMW);

    chartRef.current = new uPlot(
      { width: CHART_WIDTH_PX, height: CHART_HEIGHT_PX, series: [{}, { label: 'Draw (MW)' }, { label: 'Limit (MW)' }] },
      [xs, points, limitLine],
      container,
    );

    return () => {
      chartRef.current?.destroy();
      chartRef.current = null;
    };
  }, [rowId, points, limitMW]);

  const current = points.at(-1) ?? 0;
  const peak = points.length > 0 ? Math.max(...points) : 0;

  return (
    <div class="vg-row-draw-chart" data-testid={`row-draw-chart-${rowId}`}>
      <div ref={containerRef} data-testid={`row-draw-chart-canvas-${rowId}`} />
      <p class="vg-mono">
        Current: <span data-testid={`row-draw-current-${rowId}`}>{current.toFixed(2)}</span> MW / Peak:{' '}
        <span data-testid={`row-draw-peak-${rowId}`}>{peak.toFixed(2)}</span> MW / Limit: {limitMW} MW
      </p>
    </div>
  );
}
