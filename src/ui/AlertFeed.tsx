// Persistent alert strip (design §6.1/§6.4, task-T6.6-brief.md): fills
// T6.2's reserved slot, visible in every view, outside any tab set.
// Sources: active incidents (selectActiveIncidents — incidents.ts is
// still a stub on this branch, always returns [] today; wired correctly
// for T4.4/CP2), thermal over-temp per room, tripped breakers per row.
//
// Hysteresis/debounce (design §6.4): "repeat triggers within the
// debounce window collapse into a single entry with a count." A boolean
// state poll alone can't show repeats (there's only ever one current
// value) — repeats come from FLAPPING (active -> cleared -> active
// again). This tracks each (kind, refId)'s own rising-edge history: a
// re-trigger within DEBOUNCE_WINDOW_TICKS of the previous one increments
// the existing entry's count; one further out starts a fresh entry.
import { useCallback, useEffect, useState } from 'preact/hooks';
import { selectRoomOverTemp } from '@core/selectors/thermal';
import { selectBreakerTripped, selectDrIntervals } from '@core/selectors/power';
import { selectActiveIncidents } from '@core/selectors/incidents';
import { selectSuperseded } from '@core/selectors/assets';
import { TICKS_PER_MINUTE } from '@core/sim-time';
import type { GameState } from '@core/types';
import { alertSubjectLabel, drWarningCopy, eventCopy, generationLaunchCopy } from './format';
import { useGameSelector } from './store/GameStore';

// UI-owned notification-fatigue tuning, not a BALANCE/game-economy
// constant (design §6.4 names the mechanism but not a duration) — 5
// simulated minutes.
const DEBOUNCE_WINDOW_TICKS = 5 * TICKS_PER_MINUTE;

interface AlertCondition {
  kind: string;
  refId: string;
  // Human copy resolved at selection time (has access to full GameState
  // for the topology/asset/contract joins alertSubjectLabel needs) — the
  // ONLY text this component ever renders for an entry (design B6.0: no
  // raw kind/refId strings in the DOM).
  copy: string;
  // Beta B6.5 (§3.4/§6.4): 'warn' for the upcoming-DR telegraph phase
  // (before the interval starts), undefined/'alert' for every other
  // condition kind AND for a DR interval that has actually started — see
  // the render below for the class mapping. Every existing condition kind
  // keeps its original 'alert' (vg-state-alert) styling untouched.
  severity?: 'warn' | 'alert';
}

interface AlertEntry extends AlertCondition {
  count: number;
  lastTriggeredTick: number;
  active: boolean;
}

// Dedupe/flapping key stays kind:refId (raw, but never rendered — see
// AlertEntry.copy) so re-triggers of the identical underlying condition
// keep coalescing into the same entry the way they always have.
function conditionKey(c: Pick<AlertCondition, 'kind' | 'refId'>): string {
  return `${c.kind}:${c.refId}`;
}

function selectActiveAlertConditions(s: GameState): AlertCondition[] {
  const conditions: AlertCondition[] = [];

  for (const room of Object.values(s.topology.rooms)) {
    if (selectRoomOverTemp(s, room.id)) {
      conditions.push({ kind: 'thermal.overTemp', refId: room.id, copy: eventCopy('thermal.overTemp', alertSubjectLabel(s, 'thermal.overTemp', room.id)) });
    }
  }
  for (const row of Object.values(s.topology.rows)) {
    if (selectBreakerTripped(s, row.id)) {
      conditions.push({
        kind: 'power.breakerTripped',
        refId: row.id,
        copy: eventCopy('power.breakerTripped', alertSubjectLabel(s, 'power.breakerTripped', row.id)),
      });
    }
  }
  // I3: incidents.ts's real Incident shape landed (T4.4) — read its real
  // `kind`/`refId` fields directly (was a defensive `as unknown` read
  // against F6/F9's placeholder shape, task-T6.6-brief.md). `refId` (the
  // AFFECTED ENTITY — a rack/row/etc id), not `id` (the incident record's
  // own identity, which bakes in atTick — using that here would defeat
  // this file's whole flapping/debounce mechanism above, since every
  // re-trigger of the same underlying condition mints a brand new
  // incident id).
  for (const incident of selectActiveIncidents(s, s.meta.tick)) {
    conditions.push({ kind: incident.kind, refId: incident.refId, copy: eventCopy(incident.kind, alertSubjectLabel(s, incident.kind, incident.refId)) });
  }

  // Beta B6.3 (design §3.6/§6.4): a generation-launch notice, one per
  // fired tier — refId is the tier itself (a launch has no other entity id
  // to key off), reusing this file's same (kind, refId) debounce/dedup
  // mechanism so a re-render doesn't duplicate the entry. fired is
  // monotonic (assets.ts never un-fires a launch), so this condition, once
  // true, stays active — the "fires once (debounced)" the task brief calls
  // for falls out of the SAME rising-edge logic below, not special-cased
  // here: there is exactly one rising edge per tier, ever.
  for (const tier of s.assets.generationLaunches.fired) {
    conditions.push({
      kind: 'assets.generationLaunched',
      refId: tier,
      copy: generationLaunchCopy(tier, selectSuperseded(s).length),
    });
  }

  // Beta B6.5 (§3.4/§6.4): upcoming/active demand-response warning. A
  // DrInterval only ever exists already telegraphed (domains/power.ts's
  // scheduleNextDrInterval always sets startTick >= schedulingTick +
  // minLeadTicks) and PowerState.drCurtailment holds AT MOST one
  // current-or-future entry per site, retired the instant it ends — so
  // "present in this list" already IS "telegraphed and not yet ended",
  // exactly the window the brief calls for. refId = the interval's own id:
  // when it retires and the next interval is scheduled, the id changes, so
  // the OLD entry naturally drops out of `conditions` (auto-clearing, same
  // model as every other NowPanel/AlertFeed item) and a fresh entry starts
  // uncounted for the new interval, rather than incrementing a stale count.
  for (const interval of selectDrIntervals(s)) {
    const endTick = interval.startTick + interval.durationTicks;
    if (s.meta.tick >= endTick) continue; // defensive: tick()'s own housekeeping should never leave a settled interval in the array
    const isUnderway = s.meta.tick >= interval.startTick;
    conditions.push({
      kind: 'power.drScheduled',
      refId: interval.id,
      copy: drWarningCopy(interval, s.meta.tick),
      severity: isUnderway ? 'alert' : 'warn',
    });
  }

  return conditions.sort((a, b) => (conditionKey(a) < conditionKey(b) ? -1 : conditionKey(a) > conditionKey(b) ? 1 : 0));
}

export function AlertFeed() {
  const conditions = useGameSelector(useCallback((s: GameState) => selectActiveAlertConditions(s), []));
  const currentTick = useGameSelector(useCallback((s: GameState) => s.meta.tick, []));
  const [entries, setEntries] = useState<Map<string, AlertEntry>>(new Map());

  useEffect(() => {
    setEntries((prev) => {
      const next = new Map(prev);
      const activeKeys = new Set(conditions.map(conditionKey));

      for (const condition of conditions) {
        const key = conditionKey(condition);
        const existing = next.get(key);
        if (!existing) {
          next.set(key, { ...condition, count: 1, lastTriggeredTick: currentTick, active: true });
        } else if (!existing.active) {
          // Rising edge: was cleared, now active again.
          const withinWindow = currentTick - existing.lastTriggeredTick <= DEBOUNCE_WINDOW_TICKS;
          next.set(key, {
            ...condition,
            count: withinWindow ? existing.count + 1 : 1,
            lastTriggeredTick: currentTick,
            active: true,
          });
        } else {
          // Still continuously active — not a new trigger, so count/
          // lastTriggeredTick/active stay put, but the CONDITION's own
          // fields are refreshed from this tick's fresh computation (Beta
          // B6.5: a DR entry's copy/severity legitimately changes over its
          // lifetime — "upcoming" -> "active" -> a shrinking remaining-time
          // countdown — as the SAME interval.id stays continuously active
          // start to end). A no-op for every pre-existing condition kind,
          // whose copy is a static subject-label join that never changes
          // tick-to-tick for the same refId.
          next.set(key, { ...existing, ...condition });
        }
      }

      for (const [key, entry] of next) {
        if (entry.active && !activeKeys.has(key)) {
          next.set(key, { ...entry, active: false });
        }
      }

      return next;
    });
  }, [conditions, currentTick]);

  const visible = [...entries.values()].filter((entry) => entry.active).sort((a, b) => (conditionKey(a) < conditionKey(b) ? -1 : 1));

  return (
    <div class="vg-alert-feed" role="status" aria-label="Alerts">
      {visible.length === 0 ? (
        <p class="vg-alert-feed-empty vg-empty-state">All systems normal — no active alerts.</p>
      ) : (
        visible.map((entry) => (
          <div
            key={conditionKey(entry)}
            class={`vg-alert-entry ${entry.severity === 'warn' ? 'vg-state-warn' : 'vg-state-alert'}`}
            data-testid={`alert-entry-${conditionKey(entry)}`}
          >
            <span>{entry.copy}</span>
            {entry.count > 1 && (
              <span class="vg-mono" data-testid={`alert-count-${conditionKey(entry)}`}>
                ×{entry.count}
              </span>
            )}
          </div>
        ))
      )}
    </div>
  );
}
