// Rack detail card (design §6.1, task-T6.5-brief.md): pure display, no
// dispatch (RoomTable owns the actionable buttons). Condition/state color
// reuses scene/renderer.ts's assetVisualState so the same rack reads the
// same color in Scene and Table view. The scheduledFailure ("Signals")
// badge is gated on signalsEnabled (the caller passes
// selectWarningsEnabled(s, siteId) — verdigris tier >= 2, design §3.10) —
// progressive disclosure: the warning never appears before Signals unlocks.
import { assetVisualState } from '@scene/renderer';
import type { Rack } from '@core/domains/assets';

export function RackCard({ rack, signalsEnabled }: { rack: Rack; signalsEnabled: boolean }) {
  const state = assetVisualState(rack);

  return (
    <article class="vg-rack-card" data-testid={`rack-card-${rack.id}`}>
      <h3>{rack.tier} rack</h3>
      <dl class="vg-rack-card-facts">
        <dt>Status</dt>
        <dd class={`vg-state-${state}`} data-testid="rack-card-state">
          {rack.online ? 'Online' : 'Offline'}
        </dd>
        <dt>Condition</dt>
        <dd class="vg-mono" data-testid="rack-card-condition">
          {rack.condition}%
        </dd>
      </dl>
      {signalsEnabled && rack.scheduledFailure !== null && (
        <p class="vg-state-alert" role="status" data-testid="rack-card-signals-badge">
          Signals: failure predicted around tick <span class="vg-mono">{rack.scheduledFailure.dueTick}</span>
        </p>
      )}
    </article>
  );
}
