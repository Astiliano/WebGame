// Pattern preview chart (design §6.7, task-T6.7-brief.md): the full
// 60-step archetype power-draw curve (BALANCE.patterns), shown on
// contract-offer hover post-EV2 (the hover/power-visibility gate lives in
// the caller, ContractBoard — this component just draws whatever
// archetype/maxDrawMW it's given). training/researchCpu fall back to the
// inference curve, matching ContractBoard's own established convention
// (BALANCE.patterns only carries inference/batch curves — alpha's offer
// generator never emits the other two archetypes, global-constraints.md).
import { useEffect, useRef } from 'preact/hooks';
import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';
import { BALANCE } from '@core/balance';
import type { Archetype } from '@core/domain-types';

const CHART_WIDTH_PX = 300;
const CHART_HEIGHT_PX = 100;

function patternFor(archetype: Archetype): readonly number[] {
  return archetype === 'batch' ? BALANCE.patterns.batch : BALANCE.patterns.inference;
}

export function PatternPreview({ archetype, maxDrawMW }: { archetype: Archetype; maxDrawMW: number }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<uPlot | null>(null);

  const points = patternFor(archetype).map((step) => step * maxDrawMW);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;

    const xs = points.map((_, index) => index);
    chartRef.current = new uPlot(
      { width: CHART_WIDTH_PX, height: CHART_HEIGHT_PX, series: [{}, { label: 'Draw (MW)' }] },
      [xs, points],
      container,
    );

    return () => {
      chartRef.current?.destroy();
      chartRef.current = null;
    };
    // Depends on [archetype, maxDrawMW] (not the derived `points` array,
    // which is a fresh array every render) — re-mounts uPlot only when
    // the actual inputs change.
  }, [archetype, maxDrawMW]);

  const current = points.at(0) ?? 0;
  const peak = points.length > 0 ? Math.max(...points) : 0;

  return (
    <div class="vg-pattern-preview" data-testid="pattern-preview">
      <div ref={containerRef} data-testid="pattern-preview-canvas" />
      <p class="vg-mono">
        Start: <span data-testid="pattern-preview-current">{current}</span> MW / Peak:{' '}
        <span data-testid="pattern-preview-peak">{peak}</span> MW
      </p>
    </div>
  );
}
