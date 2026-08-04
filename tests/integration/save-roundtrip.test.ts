// I2 — Level-2 save-continuity: a mid-run serialize/deserialize round-trip
// must be transparent to the simulation — 2h live + save/load + 1h live
// must produce the exact same state as an uninterrupted 3h run. Also covers
// the exportSave/importSave string boundary (JSON.stringify/parse) on top
// of the same continuity property.
import { describe, expect, test } from 'vitest';
import { diffGameState, tick } from '@core/reducer';
import { deserialize, exportSave, importSave, migrate, serialize } from '@core/save';
import { gameStateMidgame } from '@core/fixtures/gameState.midgame';
import type { GameState } from '@core/types';

function runFor(state: GameState, ticks: number): GameState {
  let s = state;
  for (let i = 0; i < ticks; i++) s = tick(s);
  return s;
}

const TWO_HOURS = 2 * 3600;
const ONE_HOUR = 1 * 3600;

// Legitimately-excluded field (found while writing this test, not assumed
// up front): incidents.clearSessionSnoozes runs ONLY at deserialize()'s
// save/load boundary (src/core/save.ts's duck-typed hook, task-T5.3-brief.md;
// incidents.ts's own doc comment on the export: "clears 'nextSession'
// snoozes at the save/load boundary, letting a snoozed-until-next-session
// incident resurface next time the player returns"). A save/load-interrupted
// run genuinely represents a new session starting — its
// snoozedUntil:{kind:'nextSession'} entries correctly clear to null exactly
// once, at the restore point. An uninterrupted run never crosses that
// boundary, so its matching entries correctly stay snoozed. This is the
// mechanism working as designed, not a determinism bug — excluding it from
// the comparison is the field-scoped part of "field-scoped deepEqual;
// document any legitimately-excluded fields" (task-I2-brief.md).
function isSessionSnoozeClearDiff(diff: { domain: string; path: string }): boolean {
  return diff.domain === 'incidents' && /^feed\.\d+\.snoozedUntil$/.test(diff.path);
}

function assertContinuityDeepEqual(actual: GameState, expected: GameState): void {
  const diffs = diffGameState(actual, expected).filter((diff) => !isSessionSnoozeClearDiff(diff));
  expect(diffs).toEqual([]);
}

describe('save round-trip mid-run continuity', () => {
  test('2h live -> serialize -> deserialize -> 1h live ≡ an uninterrupted 3h live run', () => {
    const start = gameStateMidgame;

    const afterTwoHours = runFor(start, TWO_HOURS);
    const restored = deserialize(migrate(serialize(afterTwoHours)));
    const continued = runFor(restored, ONE_HOUR);

    const uninterrupted = runFor(start, TWO_HOURS + ONE_HOUR);

    // Beyond the documented session-snooze exclusion above: no OTHER fields
    // are excluded here, and that itself is a deliberate finding, not an
    // oversight — retentionPolicy (workforce/assets/contracts/incidents'
    // rolling-window pruning) only ever runs at deserialize()'s save/load
    // boundary, never mid-tick (arch §2.7: "save.ts itself only
    // orchestrates ... then its retentionPolicy" — tick() never calls it).
    // A run long/busy enough to cross a retention limit (200 work-orders/
    // site, 50 asset-history entries, 500 incidents, 100 contract-history
    // entries — BALANCE.retention) WOULD legitimately diverge here too: the
    // save/load path prunes at the 2h mark, the uninterrupted path doesn't
    // prune at all until ITS OWN eventual deserialize. midgame's fixture
    // data + 3h of activity never gets remotely close to any of those
    // limits (its own realistic fixtures start with single-digit array
    // lengths per domain), so this run exercises the true "is save/load
    // transparent" property without needing to also exclude retention —
    // but a MUCH longer/busier continuity test would need to.
    assertContinuityDeepEqual(continued, uninterrupted);
  });

  test('export/import string boundary (JSON.stringify/parse) preserves state exactly, mid-run', () => {
    const midRun = runFor(gameStateMidgame, TWO_HOURS);

    const json = exportSave(midRun);
    const restored = importSave(json); // importSave also crosses the deserialize() boundary — same session-snooze exclusion applies

    assertContinuityDeepEqual(restored, midRun);
  });

  test('continuing after the string-boundary round-trip is also continuity-preserving', () => {
    const start = gameStateMidgame;

    const afterTwoHours = runFor(start, TWO_HOURS);
    const restored = importSave(exportSave(afterTwoHours));
    const continued = runFor(restored, ONE_HOUR);

    const uninterrupted = runFor(start, TWO_HOURS + ONE_HOUR);

    assertContinuityDeepEqual(continued, uninterrupted);
  });
});
