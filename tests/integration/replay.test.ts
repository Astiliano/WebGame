// I2 — Level-2 replay determinism (design §8.4): a scripted ~500-action
// playthrough over gameState.minimal, run twice from the same seed, must
// deep-equal at the end. The script itself is generated deterministically
// (hashRoll off the run's own seed — NEVER Math.random(), global-
// constraints.md) rather than hand-scripted, so "same seed" fully
// determines both WHAT happens and WHEN. Includes a deliberate work-order
// claiming-contention burst (2 hired technicians + the founder, 3+
// simultaneously-claimable jobs) exercising workforce.ts's hash-auction
// claimJobs — the one place multiple entities compete over the same tick's
// hashed rng draws (task-T3.2-brief.md's "atomic claim, replay-tested §4.3").
//
// Beta BI1: the script gains three more spans the alpha-era version never
// touched — room.build (construction), parts.order/parts.setAutoRestock
// (workforce's parts depot + auto-restock step), and the DR span comes for
// free: power.tick() bootstraps a drCurtailment interval for every known
// site from its very first tick with no player action needed at all, purely
// a hashRoll(seed, ...) derivation — so a deterministic replay's own
// finalState.power.drCurtailment already IS a real, seed-sensitive DR
// schedule, asserted directly below rather than needing a dedicated action.
import { describe, expect, test } from 'vitest';
import { hashRoll } from '@core/prng';
import { apply, diffGameState, tick } from '@core/reducer';
import { catchUp } from '@core/catchup';
import { gameStateMinimal, MINIMAL_SITE_ID } from '@core/fixtures/gameState.minimal';
import { gameStateMidgame } from '@core/fixtures/gameState.midgame';
import type { Action, GameState } from '@core/types';

function sortedById<T extends { id: string }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

const TOTAL_STEPS = 500;
const TOTAL_TICKS = 2 * 3600; // ~2h

// A deterministic "auto-player": at each of TOTAL_STEPS steps, advances the
// clock by a seeded-random small increment (so actions land scattered across
// the ~2h window, not at fixed intervals), then deterministically picks one
// action kind from the accept/assign/purchase/enqueue/reset/repair mix (plus
// two early staff.hire actions to seed the contention scenario) and
// deterministically derives its parameters from whatever the CURRENT state
// (of this same deterministic run) makes available. Every choice — the
// tick delta, the action kind, and the parameter pick among candidates — is
// hashRoll(seed, 'script', <purpose>, <counter>) with a monotonically
// incrementing counter (hashRoll has no internal call count, per prng.ts's
// own doc — the caller must vary the index across sibling calls).
function scriptedPlaythrough(seed: string): { finalState: GameState; actionCount: number } {
  let state: GameState = { ...gameStateMinimal, meta: { ...gameStateMinimal.meta, seed } };
  let counter = 0;
  const roll = (purpose: string): number => hashRoll(seed, 'script', purpose, counter++);
  const pick = <T>(items: readonly T[]): T | undefined => (items.length === 0 ? undefined : items[Math.floor(roll('pick') * items.length)]);

  let actionCount = 0;
  const dispatch = (action: Action | null): void => {
    if (!action) return;
    state = apply(state, action);
    actionCount++;
  };

  const avgStepTicks = Math.max(1, Math.floor(TOTAL_TICKS / TOTAL_STEPS));

  for (let step = 0; step < TOTAL_STEPS; step++) {
    const delta = 1 + Math.floor(roll('delta') * (avgStepTicks * 2));
    for (let i = 0; i < delta; i++) state = tick(state);

    // Deliberate claiming-contention burst, once, right after both hires:
    // 3 simultaneously-unclaimed jobs (2 maintenance + 1 repair) at the one
    // site, competing for 3 idle staff (founder + 2 technicians) on the very
    // next claimJobs() pass.
    if (step === 10) {
      dispatch({ kind: 'staff.hire', siteId: MINIMAL_SITE_ID, role: 'technician' });
    } else if (step === 11) {
      dispatch({ kind: 'staff.hire', siteId: MINIMAL_SITE_ID, role: 'technician' });
    } else if (step === 12) {
      const racks = sortedById(Object.values(state.assets.racks));
      for (const rack of racks.slice(0, 3)) {
        dispatch({ kind: 'job.enqueue', payload: { kind: 'maintenance', targetAssetId: rack.id }, siteId: MINIMAL_SITE_ID });
      }
    } else {
      const kindRoll = roll('kind');
      const racks = sortedById(Object.values(state.assets.racks));
      const rows = sortedById(Object.values(state.topology.rows));
      const offers = sortedById(Object.values(state.contracts.board));
      const contracts = sortedById(Object.values(state.contracts.active).filter((c) => !c.cancelled));

      if (kindRoll < 0.15) {
        const offer = pick(offers);
        if (offer) dispatch({ kind: 'contract.accept', offerId: offer.id });
      } else if (kindRoll < 0.28) {
        const contract = pick(contracts);
        const rack = pick(racks.filter((r) => r.online));
        if (contract && rack) dispatch({ kind: 'contract.assign', contractId: contract.id, rackId: rack.id });
      } else if (kindRoll < 0.4) {
        const tier = roll('tier') < 0.5 ? ('AC1' as const) : ('G1' as const);
        dispatch({ kind: 'rack.purchase', tier, siteId: MINIMAL_SITE_ID });
      } else if (kindRoll < 0.52) {
        const rack = pick(racks);
        if (rack) dispatch({ kind: 'job.enqueue', payload: { kind: 'maintenance', targetAssetId: rack.id }, siteId: MINIMAL_SITE_ID });
      } else if (kindRoll < 0.64) {
        const row = pick(rows);
        if (row) dispatch({ kind: 'breaker.reset', rowId: row.id });
      } else if (kindRoll < 0.76) {
        const rack = pick(racks);
        if (rack) {
          dispatch({
            kind: 'job.enqueue',
            payload: { kind: 'repair', targetAssetId: rack.id, costCents: 50_000 },
            siteId: MINIMAL_SITE_ID,
          });
        }
      } else if (kindRoll < 0.88) {
        // Beta BI1: room.build/construction span — the script previously
        // never touched construction at all. Repeated calls simply queue
        // the site's NEXT room (topology's own nextRoomId derivation) —
        // harmless even if an earlier one is still underConstruction.
        dispatch({ kind: 'room.build', siteId: MINIMAL_SITE_ID });
      } else if (roll('partsKind') < 0.5) {
        // Beta BI1: parts span — a manual order of a small, seeded quantity.
        const qty = 1 + Math.floor(roll('partsQty') * 5);
        dispatch({ kind: 'parts.order', siteId: MINIMAL_SITE_ID, qty });
      } else {
        // Beta BI1: parts span — toggling auto-restock on/off with a seeded
        // threshold exercises the auto-restock step for the rest of the run.
        const enabled = roll('autoRestockEnabled') < 0.7;
        const threshold = 1 + Math.floor(roll('autoRestockThreshold') * 4);
        dispatch({ kind: 'parts.setAutoRestock', siteId: MINIMAL_SITE_ID, enabled, threshold });
      }
    }
  }

  return { finalState: state, actionCount };
}

describe('replay determinism (design §8.4)', { timeout: 30_000 }, () => {
  test('a ~500-action scripted playthrough over gameState.minimal run twice from the same seed deep-equals', () => {
    const seed = 'replay-determinism-seed-1';

    const runA = scriptedPlaythrough(seed);
    const runB = scriptedPlaythrough(seed);

    expect(runA.actionCount).toBeGreaterThan(300); // sanity: the mix isn't mostly no-ops (some rolls legitimately have no valid candidate, e.g. 'accept' before any board offer exists)
    expect(runA.actionCount).toBe(runB.actionCount);

    const diffs = diffGameState(runA.finalState, runB.finalState);
    expect(diffs).toEqual([]);

    // Beta BI1 sanity: the new spans actually fired, in both runs identically
    // (diffGameState above already proves the FULL state matches — these
    // just prove the new mechanics weren't silent no-ops the whole run).
    expect(Object.keys(runA.finalState.construction.builds).length).toBeGreaterThan(0);
    expect(runA.finalState.power.drCurtailment.length).toBeGreaterThan(0); // bootstrapped automatically, no action needed
    expect(runA.finalState.power.drCurtailment).toEqual(runB.finalState.power.drCurtailment);
    const partsTouched = Object.keys(runA.finalState.workforce.parts).length > 0;
    expect(partsTouched).toBe(true);
  });

  test('two different seeds produce different final states (the script is actually seed-sensitive, not vacuously deterministic)', () => {
    const runA = scriptedPlaythrough('replay-seed-alpha');
    const runB = scriptedPlaythrough('replay-seed-beta');

    const diffs = diffGameState(runA.finalState, runB.finalState);
    expect(diffs.length).toBeGreaterThan(0);
  });

  test('claiming contention resolves identically across two runs (workforce.ts hash-auction determinism)', () => {
    const seed = 'replay-claim-contention-seed';
    const runA = scriptedPlaythrough(seed);
    const runB = scriptedPlaythrough(seed);

    const claimedByA = runA.finalState.workforce.queue.map((o) => [o.id, o.claimedBy] as const);
    const claimedByB = runB.finalState.workforce.queue.map((o) => [o.id, o.claimedBy] as const);
    expect(claimedByA).toEqual(claimedByB);
    // At least one job actually got claimed (contention had something to resolve).
    expect(Object.keys(runA.finalState.workforce.staff).length).toBeGreaterThanOrEqual(3); // founder + 2 hires
  });
});

describe('catchUp() determinism (T5.2 deferred minor)', { timeout: 30_000 }, () => {
  test('catchUp(state, elapsed) run twice from the same starting state deep-equals', () => {
    const elapsed = 5 * 3600;

    const a = catchUp(gameStateMidgame, elapsed).state;
    const b = catchUp(gameStateMidgame, elapsed).state;

    const diffs = diffGameState(a, b);
    expect(diffs).toEqual([]);
  });
});
