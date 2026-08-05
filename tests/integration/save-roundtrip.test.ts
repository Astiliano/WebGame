// I2 — Level-2 save-continuity: a mid-run serialize/deserialize round-trip
// must be transparent to the simulation — 2h live + save/load + 1h live
// must produce the exact same state as an uninterrupted 3h run. Also covers
// the exportSave/importSave string boundary (JSON.stringify/parse) on top
// of the same continuity property.
import { describe, expect, test } from 'vitest';
import { diffGameState, tick } from '@core/reducer';
import { deserialize, exportSave, importSave, migrate, serialize } from '@core/save';
import { gameStateMidgame } from '@core/fixtures/gameState.midgame';
import { FIXTURE_SITE_ID } from '@core/domains/__fixtures__/workforce.realistic';
import type { PartsDepot, WorkforceState } from '@core/domains/workforce';
import type { AnchorOfferState, ContractsState } from '@core/domains/contracts';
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

  // Beta BI1 (v2-field continuity): gameStateMidgame's own realistic
  // fixtures leave EVERY Beta-additive field at its empty/default value
  // (workforce.realistic.ts's parts: {}/partsOrdersInFlight: {}/
  // contractorAutoEscalate all-false, assets.realistic.ts's
  // generationLaunches: { fired: [] }, contracts.realistic.ts's
  // anchorOfferState: {} — verified directly against those files) — so the
  // three tests above, while a genuine save.ts round-trip proof, never
  // actually exercise save/load continuity of a NON-DEFAULT v2 field value.
  // save.test.ts already proves migrate() fills v2 defaults correctly in
  // isolation (the save-v1-minimal.json fixture); what neither file proves
  // is that a save/load boundary mid-run preserves a v2 mechanic ALREADY IN
  // FLIGHT (a scheduled parts delivery, a converted contractor job, a
  // partway anchor-offer eligibility episode) well enough for it to resolve
  // identically afterward. This constructs exactly that state and reruns the
  // same "2h -> save/load -> 1h ≡ uninterrupted 3h" property against it.
  describe('v2 field continuity (Beta-additive state, non-default going in)', () => {
    const PARTS_ARRIVAL_TICK = gameStateMidgame.meta.tick + TWO_HOURS + 1_000; // lands DURING the post-restore 1h leg, not before it

    function withV2FieldsInFlight(base: GameState): GameState {
      const partsDepot: PartsDepot = {
        stock: 1,
        pending: [{ qty: 5, arrivesAtTick: PARTS_ARRIVAL_TICK }],
        autoRestock: true,
        restockThreshold: 3,
      };
      const workforce: WorkforceState = {
        ...base.workforce,
        parts: { [FIXTURE_SITE_ID]: partsDepot },
        contractorAutoEscalate: { ...base.workforce.contractorAutoEscalate, repairs: true },
      };
      const anchorOfferState: AnchorOfferState = { eligibleSinceTick: base.meta.tick, offeredAtTick: null };
      const contracts: ContractsState = {
        ...base.contracts,
        anchorOfferState: { [FIXTURE_SITE_ID]: anchorOfferState },
      };
      return {
        ...base,
        workforce,
        contracts,
        assets: { ...base.assets, generationLaunches: { fired: ['G2'] } },
      };
    }

    test('sanity: the v2 fields are genuinely non-default going into the run (not a vacuous fixture)', () => {
      const start = withV2FieldsInFlight(gameStateMidgame);
      expect(start.workforce.parts[FIXTURE_SITE_ID]?.pending).toHaveLength(1);
      expect(start.workforce.contractorAutoEscalate.repairs).toBe(true);
      expect(start.contracts.anchorOfferState[FIXTURE_SITE_ID]?.eligibleSinceTick).not.toBeNull();
      expect(start.assets.generationLaunches.fired).toEqual(['G2']);
    });

    test('2h live -> serialize -> deserialize -> 1h live (crossing the in-flight parts arrival) ≡ an uninterrupted 3h live run', () => {
      const start = withV2FieldsInFlight(gameStateMidgame);

      const afterTwoHours = runFor(start, TWO_HOURS);
      const restored = deserialize(migrate(serialize(afterTwoHours)));
      // The v2 fields must survive the save/load boundary itself, not just
      // agree with the uninterrupted branch below (both branches could share
      // an identical corruption and still diff-equal each other).
      expect(restored.workforce.parts[FIXTURE_SITE_ID]).toEqual(afterTwoHours.workforce.parts[FIXTURE_SITE_ID]);
      expect(restored.contracts.anchorOfferState).toEqual(afterTwoHours.contracts.anchorOfferState);
      expect(restored.assets.generationLaunches).toEqual(afterTwoHours.assets.generationLaunches);

      const continued = runFor(restored, ONE_HOUR);
      const uninterrupted = runFor(start, TWO_HOURS + ONE_HOUR);

      // The scheduled parts delivery actually landed within this leg (sanity
      // the continuity check below isn't vacuous for the one field with real
      // in-run behavior attached to it — arrival resolves into stock).
      expect(PARTS_ARRIVAL_TICK).toBeLessThan(uninterrupted.meta.tick);
      expect(uninterrupted.workforce.parts[FIXTURE_SITE_ID]?.pending).toEqual([]);

      assertContinuityDeepEqual(continued, uninterrupted);
    });

    test('export/import string boundary preserves the same in-flight v2 fields exactly, mid-run', () => {
      const start = withV2FieldsInFlight(gameStateMidgame);
      const midRun = runFor(start, TWO_HOURS);

      const restored = importSave(exportSave(midRun));

      expect(restored.workforce.parts).toEqual(midRun.workforce.parts);
      expect(restored.workforce.contractorAutoEscalate).toEqual(midRun.workforce.contractorAutoEscalate);
      expect(restored.contracts.anchorOfferState).toEqual(midRun.contracts.anchorOfferState);
      expect(restored.assets.generationLaunches).toEqual(midRun.assets.generationLaunches);
      assertContinuityDeepEqual(restored, midRun);
    });
  });
});
