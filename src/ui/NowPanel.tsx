// Now Panel (design §6.1, task-T6.6-brief.md): top of the right rail,
// always visible — the glanceable 2-minute check-in surface. Blocked
// jobs, envelope re-allocation prompts, expiring board offers (<1h),
// unacknowledged incidents, and (Beta B6.3) a refresh-queue count item.
// The refresh-queue item follows progressive disclosure (design §6.6):
// gated on showRefreshQueue (disclosure.ts) — ABSENT before any
// generation launch has fired (the source is vacuous), never a
// disabled/zeroed placeholder; once a launch has fired it's PRESENT,
// showing the live selectSuperseded count (which itself may legitimately
// read 0 once the queue is fully worked down — that's an active empty
// state, format.ts's refreshQueueItemLabel, not the same thing as being
// hidden).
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
import { selectBlockedJobs, selectPendingPartsOrders, selectQueueForSite } from '@core/selectors/workforce';
import { selectSuperseded } from '@core/selectors/assets';
import { TICKS_PER_HOUR } from '@core/sim-time';
import type { SiteId } from '@core/ids';
import type { Offer } from '@core/domains/contracts';
import type { WorkOrder } from '@core/domains/workforce';
import type { GameState } from '@core/types';
import { alertSubjectLabel, envelopeCategoryLabel, incidentCopy, offerLabel, partsEtaCopy, partsStockoutCopy, refreshQueueItemLabel, unacknowledgedIncidentsCopy, workOrderCopy } from './format';
import { showRefreshQueue } from './disclosure';
import { onActivateKey } from './keyboardActivation';
import { useGameSelector, useGameStore } from './store/GameStore';

const SNOOZE_TICKS = TICKS_PER_HOUR; // design §6.1: "every item type supports snooze (1 hour, or until next session)"
const EXPIRING_SOON_TICKS = TICKS_PER_HOUR; // NowPanel's own "<1h" threshold (task-T6.6-brief.md)
const ENVELOPE_CATEGORIES: EnvelopeCategory[] = ['repairs', 'maintenance', 'freight', 'contractors', 'capex', 'salaries'];

interface NowPanelData {
  blockedJobs: WorkOrder[];
  breachedEnvelopes: EnvelopeCategory[];
  expiringOffers: Offer[];
  unacknowledgedCount: number;
  currentTick: number;
  refreshQueueVisible: boolean;
  refreshQueueCount: number;
  // Beta B6.5 (§4.4/§6.6 "absent, not zeroed"): a stockout item only when a
  // repair at THIS site is actually partsBlocked (0 = the item is absent,
  // per the visibility check below — never a disabled/zeroed placeholder).
  partsBlockedCount: number;
  // A pending-order item only when at least one freight order is in
  // flight for this site — the EARLIEST (soonest-arriving) one, since
  // NowPanel's own "glanceable 2-minute check-in" scope (design §6.1) calls
  // for one summarizing item, not a full per-order list (that's
  // PartsPanel's job).
  earliestPendingOrder: { qty: number; arrivesAtTick: number } | null;
}

function selectNowPanelData(s: GameState, siteId: SiteId): NowPanelData {
  const currentTick = s.meta.tick;
  const partsBlockedCount = selectQueueForSite(s, siteId).filter((order) => order.payload.kind === 'repair' && order.partsBlocked).length;
  const pending = selectPendingPartsOrders(s, siteId);
  const earliestPendingOrder = pending.length === 0 ? null : pending.reduce((soonest, order) => (order.arrivesAtTick < soonest.arrivesAtTick ? order : soonest));
  return {
    blockedJobs: selectBlockedJobs(s, siteId),
    breachedEnvelopes: ENVELOPE_CATEGORIES.filter((category) => selectEnvelopeBreached(s, category)),
    expiringOffers: selectBoardOffers(s).filter((offer) => {
      const remaining = offer.expiresAtTick - currentTick;
      return remaining > 0 && remaining < EXPIRING_SOON_TICKS;
    }),
    unacknowledgedCount: selectUnacknowledgedCount(s),
    currentTick,
    refreshQueueVisible: showRefreshQueue(s),
    refreshQueueCount: selectSuperseded(s).length,
    partsBlockedCount,
    earliestPendingOrder,
  };
}

export function NowPanel({ siteId }: { siteId: SiteId }) {
  const data = useGameSelector(useCallback((s: GameState) => selectNowPanelData(s, siteId), [siteId]));
  // Incidents themselves (for snooze/acknowledge) — separate selector call
  // since selectActiveIncidents needs "now" (design §6.1's ack-model
  // applies per incident, not to the aggregate count above). Human copy
  // (incidentCopy + alertSubjectLabel) is resolved here, at selector time,
  // where the full GameState is in scope for the topology/asset/contract
  // joins alertSubjectLabel needs — the component below renders `copy`
  // only, never `incident.kind`/`incident.refId` directly.
  const incidents = useGameSelector(
    useCallback(
      (s: GameState) =>
        selectActiveIncidents(s, s.meta.tick).map((incident) => ({
          incident,
          copy: incidentCopy(incident, alertSubjectLabel(s, incident.kind, incident.refId)),
        })),
      [],
    ),
  );
  const store = useGameStore();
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
        {visibleBlockedJobs.length === 0 ? (
          <li class="vg-empty-state" aria-hidden="true">
            No blocked jobs.
          </li>
        ) : (
          visibleBlockedJobs.map((job) => (
            <li key={job.id} data-testid={`blocked-job-${job.id}`}>
              <span>{workOrderCopy(job)}</span>
              <button
                type="button"
                class="vg-btn"
                data-testid={`snooze-blocked-job-${job.id}`}
                onClick={snooze(`blocked-job:${job.id}`)}
                onKeyDown={onActivateKey(snooze(`blocked-job:${job.id}`))}
              >
                Snooze
              </button>
            </li>
          ))
        )}
      </ul>

      <ul class="vg-now-panel-section" aria-label="Budget envelope prompts">
        {visibleBreaches.length === 0 ? (
          <li class="vg-empty-state" aria-hidden="true">
            No budget envelopes need re-allocation.
          </li>
        ) : (
          visibleBreaches.map((category) => (
            <li key={category} data-testid={`envelope-prompt-${category}`}>
              <span>{envelopeCategoryLabel(category)} envelope over cap — reallocate?</span>
              <button
                type="button"
                class="vg-btn"
                data-testid={`snooze-envelope-${category}`}
                onClick={snooze(`envelope:${category}`)}
                onKeyDown={onActivateKey(snooze(`envelope:${category}`))}
              >
                Snooze
              </button>
            </li>
          ))
        )}
      </ul>

      <ul class="vg-now-panel-section" aria-label="Expiring board offers">
        {visibleExpiring.length === 0 ? (
          <li class="vg-empty-state" aria-hidden="true">
            No offers expiring soon.
          </li>
        ) : (
          visibleExpiring.map((offer) => (
            <li key={offer.id} data-testid={`expiring-offer-${offer.id}`}>
              <span>{offerLabel(offer)} — expiring soon</span>
              <button
                type="button"
                class="vg-btn"
                data-testid={`snooze-expiring-offer-${offer.id}`}
                onClick={snooze(`expiring-offer:${offer.id}`)}
                onKeyDown={onActivateKey(snooze(`expiring-offer:${offer.id}`))}
              >
                Snooze
              </button>
            </li>
          ))
        )}
      </ul>

      {data.refreshQueueVisible && (
        <div class="vg-now-panel-refresh-queue" aria-label="Refresh queue" data-testid="refresh-queue-item">
          <span class="vg-mono">{refreshQueueItemLabel(data.refreshQueueCount)}</span>
        </div>
      )}

      {/* Beta B6.5 (§4.4/§6.6): absent unless a repair is actually
          partsBlocked at this site — never a disabled/zeroed placeholder. */}
      {data.partsBlockedCount > 0 && (
        <div class="vg-now-panel-parts-stockout" aria-label="Parts stockout" data-testid="parts-stockout-item">
          <span class="vg-mono">{partsStockoutCopy(data.partsBlockedCount)}</span>
        </div>
      )}

      {/* Beta B6.5 (§4.4/§6.6): absent unless a freight order is actually
          in flight for this site. */}
      {data.earliestPendingOrder !== null && (
        <div class="vg-now-panel-parts-pending" aria-label="Parts order pending" data-testid="parts-pending-item">
          <span class="vg-mono">{partsEtaCopy(data.earliestPendingOrder.qty, data.earliestPendingOrder.arrivesAtTick - data.currentTick)}</span>
        </div>
      )}

      <div class="vg-now-panel-incidents" aria-label="Unacknowledged incidents">
        <span class="vg-mono" data-testid="unacknowledged-count">
          {unacknowledgedIncidentsCopy(data.unacknowledgedCount)}
        </span>
        <ul>
          {incidents.map(({ incident, copy }) => {
            // I3: incidents.ts's IncidentsAction is real now (T4.4 landed) —
            // dispatch the real incident.acknowledge/incident.snooze
            // actions (was a placeholder no-op, task-T6.5/T6.6-brief.md).
            // No local isSnoozed()/snoozedUntil bookkeeping needed here the
            // way the sections above use it: selectActiveIncidents(s, tick)
            // already excludes snoozed incidents at the selector level
            // (core/selectors/incidents.ts), so a real incident.snooze
            // dispatch makes the row disappear on its own via the next
            // render — snoozedUntil's local map exists only for the
            // sections above, which have no domain-level snooze action of
            // their own to dispatch against.
            const acknowledge = (): void => {
              store.dispatch({ kind: 'incident.acknowledge', incidentId: incident.id });
            };
            const snoozeIncident = (): void => {
              store.dispatch({ kind: 'incident.snooze', incidentId: incident.id, until: 'hour' });
            };
            return (
              <li key={incident.id} data-testid={`incident-${incident.id}`}>
                <span>{copy}</span>
                <button
                  type="button"
                  class="vg-btn"
                  data-testid={`snooze-incident-${incident.id}`}
                  onClick={snoozeIncident}
                  onKeyDown={onActivateKey(snoozeIncident)}
                >
                  Snooze
                </button>
                <button
                  type="button"
                  class="vg-btn"
                  data-testid={`acknowledge-incident-${incident.id}`}
                  onClick={acknowledge}
                  onKeyDown={onActivateKey(acknowledge)}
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
