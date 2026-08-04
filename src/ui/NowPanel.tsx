// Now Panel (design §6.1, task-T6.6-brief.md): top of the right rail,
// always visible — the glanceable 2-minute check-in surface. Blocked
// jobs, envelope re-allocation prompts, expiring board offers (<1h),
// unacknowledged incidents. NO refresh-queue item (progressive
// disclosure, design §6.6: hardware-generation refresh is a Beta feature
// — the source is vacuous in alpha, so the item is ABSENT, never zeroed).
//
// Acknowledge model (design §6.1): "items auto-clear when their
// underlying condition resolves — acknowledging is never required."
// Every section here is a pure derivation from live state (useGameSelector),
// so auto-clear is free: once a condition stops being true, the next
// render simply no longer includes that item. Snooze (1h; "until next
// session" is deferred to save/reload plumbing this component doesn't
// own) is the one piece of real local state — a snoozed item is hidden
// until its snooze expires, tracked by key so it works uniformly across
// every section.
import { useCallback, useState } from 'preact/hooks';
import type { EnvelopeCategory } from '@core/domain-types';
import { selectEnvelopeBreached } from '@core/selectors/economy';
import { selectUnacknowledgedCount, selectActiveIncidents } from '@core/selectors/incidents';
import { selectBoardOffers } from '@core/selectors/contracts';
import { selectBlockedJobs } from '@core/selectors/workforce';
import { TICKS_PER_HOUR } from '@core/sim-time';
import type { SiteId } from '@core/ids';
import type { Offer } from '@core/domains/contracts';
import type { WorkOrder } from '@core/domains/workforce';
import type { GameState } from '@core/types';
import { onActivateKey } from './keyboardActivation';
import { useGameSelector } from './store/GameStore';

const SNOOZE_TICKS = TICKS_PER_HOUR; // design §6.1: "every item type supports snooze (1 hour, or until next session)"
const EXPIRING_SOON_TICKS = TICKS_PER_HOUR; // NowPanel's own "<1h" threshold (task-T6.6-brief.md)
const ENVELOPE_CATEGORIES: EnvelopeCategory[] = ['repairs', 'maintenance', 'freight', 'contractors', 'capex', 'salaries'];

interface NowPanelData {
  blockedJobs: WorkOrder[];
  breachedEnvelopes: EnvelopeCategory[];
  expiringOffers: Offer[];
  unacknowledgedCount: number;
  currentTick: number;
}

function selectNowPanelData(s: GameState, siteId: SiteId): NowPanelData {
  const currentTick = s.meta.tick;
  return {
    blockedJobs: selectBlockedJobs(s, siteId),
    breachedEnvelopes: ENVELOPE_CATEGORIES.filter((category) => selectEnvelopeBreached(s, category)),
    expiringOffers: selectBoardOffers(s).filter((offer) => {
      const remaining = offer.expiresAtTick - currentTick;
      return remaining > 0 && remaining < EXPIRING_SOON_TICKS;
    }),
    unacknowledgedCount: selectUnacknowledgedCount(s),
    currentTick,
  };
}

export function NowPanel({ siteId }: { siteId: SiteId }) {
  const data = useGameSelector(useCallback((s: GameState) => selectNowPanelData(s, siteId), [siteId]));
  // Incidents themselves (for snooze/acknowledge placeholders) — separate
  // selector call since selectActiveIncidents needs "now" (design §6.1's
  // ack-model applies per incident, not to the aggregate count above).
  const incidents = useGameSelector(useCallback((s: GameState) => selectActiveIncidents(s, s.meta.tick), []));
  const [snoozedUntil, setSnoozedUntil] = useState<Partial<Record<string, number>>>({});

  const isSnoozed = (key: string): boolean => {
    const until = snoozedUntil[key];
    return until !== undefined && data.currentTick < until;
  };
  const snooze = (key: string) => () => {
    setSnoozedUntil((prev) => ({ ...prev, [key]: data.currentTick + SNOOZE_TICKS }));
  };

  const visibleBlockedJobs = data.blockedJobs.filter((job) => !isSnoozed(`blocked-job:${job.id}`));
  const visibleBreaches = data.breachedEnvelopes.filter((category) => !isSnoozed(`envelope:${category}`));
  const visibleExpiring = data.expiringOffers.filter((offer) => !isSnoozed(`expiring-offer:${offer.id}`));

  return (
    <section class="vg-now-panel" aria-label="Now">
      <h2>Now</h2>

      <ul class="vg-now-panel-section" aria-label="Blocked jobs">
        {visibleBlockedJobs.map((job) => (
          <li key={job.id} data-testid={`blocked-job-${job.id}`}>
            <span>
              {job.payload.kind} ({job.spendAuth})
            </span>
            <button
              type="button"
              data-testid={`snooze-blocked-job-${job.id}`}
              onClick={snooze(`blocked-job:${job.id}`)}
              onKeyDown={onActivateKey(snooze(`blocked-job:${job.id}`))}
            >
              Snooze
            </button>
          </li>
        ))}
      </ul>

      <ul class="vg-now-panel-section" aria-label="Budget envelope prompts">
        {visibleBreaches.map((category) => (
          <li key={category} data-testid={`envelope-prompt-${category}`}>
            <span>{category} envelope over cap — reallocate?</span>
            <button
              type="button"
              data-testid={`snooze-envelope-${category}`}
              onClick={snooze(`envelope:${category}`)}
              onKeyDown={onActivateKey(snooze(`envelope:${category}`))}
            >
              Snooze
            </button>
          </li>
        ))}
      </ul>

      <ul class="vg-now-panel-section" aria-label="Expiring board offers">
        {visibleExpiring.map((offer) => (
          <li key={offer.id} data-testid={`expiring-offer-${offer.id}`}>
            <span>{offer.archetype} offer expiring soon</span>
            <button
              type="button"
              data-testid={`snooze-expiring-offer-${offer.id}`}
              onClick={snooze(`expiring-offer:${offer.id}`)}
              onKeyDown={onActivateKey(snooze(`expiring-offer:${offer.id}`))}
            >
              Snooze
            </button>
          </li>
        ))}
      </ul>

      <div class="vg-now-panel-incidents" aria-label="Unacknowledged incidents">
        <span class="vg-mono" data-testid="unacknowledged-count">
          {data.unacknowledgedCount}
        </span>
        <ul>
          {incidents.map((incident, index) => {
            // Incident is still F6/F9's placeholder shape — read
            // defensively via unknown (same pattern as core/catchup.ts's
            // isBreachSeverity), forward-compatible once T4.4 lands real
            // fields.
            const typed = incident as unknown as { id?: string; incidentKind?: string };
            const id = typed.id ?? `incident-${String(index)}`;
            // Placeholder handlers (task-T6.5-brief.md's established
            // pattern): incidents.ts's IncidentsAction is still `never`
            // (T4.4 hasn't landed) — no real Action exists yet to dispatch
            // snooze/acknowledge against. Real dispatch wiring lands at
            // CP2/I3 alongside incidents.
            const acknowledgePlaceholder = (): void => undefined;
            const snoozeIncidentPlaceholder = (): void => undefined;
            return (
              <li key={id} data-testid={`incident-${id}`}>
                <span>{typed.incidentKind ?? 'incident'}</span>
                <button
                  type="button"
                  data-testid={`snooze-incident-${id}`}
                  onClick={snoozeIncidentPlaceholder}
                  onKeyDown={onActivateKey(snoozeIncidentPlaceholder)}
                >
                  Snooze
                </button>
                <button
                  type="button"
                  data-testid={`acknowledge-incident-${id}`}
                  onClick={acknowledgePlaceholder}
                  onKeyDown={onActivateKey(acknowledgePlaceholder)}
                >
                  Acknowledge
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
