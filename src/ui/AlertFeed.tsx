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
import { selectBreakerTripped } from '@core/selectors/power';
import { selectActiveIncidents } from '@core/selectors/incidents';
import { TICKS_PER_MINUTE } from '@core/sim-time';
import type { GameState } from '@core/types';
import { useGameSelector } from './store/GameStore';

// UI-owned notification-fatigue tuning, not a BALANCE/game-economy
// constant (design §6.4 names the mechanism but not a duration) — 5
// simulated minutes.
const DEBOUNCE_WINDOW_TICKS = 5 * TICKS_PER_MINUTE;

interface AlertCondition {
  kind: string;
  refId: string;
}

interface AlertEntry extends AlertCondition {
  count: number;
  lastTriggeredTick: number;
  active: boolean;
}

function conditionKey(c: AlertCondition): string {
  return `${c.kind}:${c.refId}`;
}

function selectActiveAlertConditions(s: GameState): AlertCondition[] {
  const conditions: AlertCondition[] = [];

  for (const room of Object.values(s.topology.rooms)) {
    if (selectRoomOverTemp(s, room.id)) conditions.push({ kind: 'thermal.overTemp', refId: room.id });
  }
  for (const row of Object.values(s.topology.rows)) {
    if (selectBreakerTripped(s, row.id)) conditions.push({ kind: 'power.breakerTripped', refId: row.id });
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
    conditions.push({ kind: incident.kind, refId: incident.refId });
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
        }
        // else: still continuously active — not a new trigger, no count change.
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
      {visible.map((entry) => (
        <div key={conditionKey(entry)} class="vg-alert-entry vg-state-alert" data-testid={`alert-entry-${conditionKey(entry)}`}>
          <span>{entry.kind}</span>
          <span class="vg-mono">{entry.refId}</span>
          {entry.count > 1 && (
            <span class="vg-mono" data-testid={`alert-count-${conditionKey(entry)}`}>
              ×{entry.count}
            </span>
          )}
        </div>
      ))}
    </div>
  );
}
