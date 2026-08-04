// Row detail card (design §6.1, task-T6.5-brief.md): pure display, no
// dispatch (RoomTable owns the breaker-reset button). Only 3 states are
// backed by real fields — offline (not energized), alert (breaker
// tripped), ok — no "warn" threshold is invented here without a BALANCE
// constant backing it.
import type { Row } from '@core/domains/topology';

export function RowCard({ row, itDrawMW, breakerTripped }: { row: Row; itDrawMW: number; breakerTripped: boolean }) {
  const state = !row.energized ? 'offline' : breakerTripped ? 'alert' : 'ok';

  return (
    <article class="vg-row-card" data-testid={`row-card-${row.id}`}>
      <h3>Row {row.floorPosition}</h3>
      <dl class="vg-row-card-facts">
        <dt>Status</dt>
        <dd class={`vg-state-${state}`} data-testid="row-card-state">
          {!row.energized ? 'Not energized' : breakerTripped ? 'Tripped' : 'Normal'}
        </dd>
        <dt>Draw</dt>
        <dd class="vg-mono" data-testid="row-card-draw">
          {itDrawMW.toFixed(2)} / {row.breakerLimitMW} MW
        </dd>
      </dl>
    </article>
  );
}
