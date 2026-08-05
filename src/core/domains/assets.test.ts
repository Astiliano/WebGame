// T1.4 named tests (task-T1.4-brief.md, design §3.5/§3.8) — real
// AssetsState/module behavior: condition decay, hazard scheduling +
// failure firing (racks AND cooling units), Signals-gated warnings,
// prevented-failure counting, retention pruning, purchase/resell/move
// actions, and the catch-up plumbing (nextScheduledEventTick/
// advanceContinuous). Hand-assembled ctx rather than reducer.ts's
// makeTickContext — a domain file (and its test) only gets the
// allow-listed imports (global-constraints.md); @core/reducer is not one
// of them (same discipline as verdigris.test.ts).
import { describe, expect, test } from 'vitest';
import { BALANCE } from '../balance';
import type { TickContext } from '../domain-module';
import { stubOnlyState } from '../fixtures/gameState.stubOnly';
import { contractId, coolingUnitId, jobId, offerId, placementId, rackId, siteId, slotId, toolId } from '../ids';
import { logger } from '../log';
import { hashRoll, makeRng } from '../prng';
import { selectorBag } from '../selectors';
import { tickToSeconds } from '../sim-time';
import type { GameState } from '../types';
import { COOLING_UNIT_1, RACK_AC1_1, coolingUnit1, rackAc1_1 } from './__fixtures__/assets.realistic';
import { ROOM_PDX_1_STARTER, ROW_PDX_1_1, SITE_PDX_1, realisticTopologyFixture } from './__fixtures__/topology.realistic';
import { assetsRealModule, initialAssetsState, type AssetsState, type CoolingUnit, type Rack } from './assets';

const TEST_SEED = 'assets-test-seed';
// An open slot (row 2 is empty in topology.realistic) distinct from
// RACK_AC1_1's own slot-row-pdx-1-1-1 — used by the rackInstalled/move
// tests below as a real, resolvable "somewhere else" target.
const OPEN_SLOT_ID = slotId('slot-row-pdx-1-2-1');

function makeCtx(tick: number, gameState: GameState, isCatchUp = false): TickContext {
  return {
    tick,
    simTimeSeconds: tickToSeconds(tick),
    rng: makeRng(gameState.meta.seed, tick),
    balance: BALANCE,
    prevState: gameState,
    selectors: selectorBag,
    offlineRateMultiplier: 1.0,
    isCatchUp,
  };
}

// A massively over-provisioned offer (maxDrawMW way beyond any tier's own
// maxDrawMW) so the attributed load fraction clamps to exactly 1 at EVERY
// tick regardless of the underlying pattern's phase (balance.ts's
// patterns.inference/.batch both vary 0.2–1.0) — keeps load-driven
// decay/hazard tests independent of which tick they land on.
function fullLoadContractsState(targetRackId: typeof RACK_AC1_1): GameState['contracts'] {
  const cId = contractId('contract-full-load-1');
  const pId = placementId('placement-full-load-1');
  return {
    board: {},
    active: {
      [cId]: {
        id: cId,
        offer: {
          id: offerId('offer-full-load-1'),
          archetype: 'inference',
          workloadClass: 'cpu',
          requiredTier: 'AC1',
          computeSlots: 1,
          maxDrawMW: 1000,
          ratePerHourCents: 1,
          durationTicks: null,
          slaUptimePct: 99,
          expiresAtTick: 10_000_000,
          anchor: false,
        },
        acceptedAtTick: 0,
        placements: [pId],
        outages: [],
        breaches: 0,
        cancelled: false,
        anchorVariant: null,
        anchorBonusStars: null,
        anchorSignedTier: null,
      },
    },
    placements: {
      [pId]: { id: pId, contractId: cId, rackId: targetRackId, suspended: false, suspendedReason: null },
    },
    repPoints: {},
    anchorSlot: {},
    history: [],
    lifetime: { completed: 0, cancelled: 0, breached: 0 },
    // Additive contracts fields (task-T4.2-brief.md) — no board refresh/rep
    // accrual has happened against this synthetic fixture.
    nextBoardRefreshTick: {},
    nextRepAccrualTick: null,
    pendingBreachEvaluation: [],
    anchorOfferState: {},
  };
}

function emptyContractsState(): GameState['contracts'] {
  return {
    board: {},
    active: {},
    placements: {},
    repPoints: {},
    anchorSlot: {},
    history: [],
    lifetime: { completed: 0, cancelled: 0, breached: 0 },
    nextBoardRefreshTick: {},
    nextRepAccrualTick: null,
    pendingBreachEvaluation: [],
    anchorOfferState: {},
  };
}

function verdigrisState(siteTier: Record<string, 0 | 1 | 2 | 3>): GameState['verdigris'] {
  const perSite: GameState['verdigris']['perSite'] = {};
  for (const [site, tier] of Object.entries(siteTier)) {
    perSite[site as keyof typeof perSite] = { tier, trial: null };
  }
  return { perSite };
}

// Base test bed: the real topology fixture (so slot→row→room→site
// resolution works) plus an otherwise-empty everything-else. Individual
// tests override `assets`/`contracts`/`verdigris` as needed.
function baseGameState(overrides: Partial<GameState> = {}): GameState {
  return {
    ...stubOnlyState,
    meta: { ...stubOnlyState.meta, seed: TEST_SEED },
    topology: realisticTopologyFixture,
    contracts: emptyContractsState(),
    verdigris: verdigrisState({}),
    ...overrides,
  };
}

function soloRackAssetsState(rack: Rack): AssetsState {
  return { ...initialAssetsState(), racks: { [rack.id]: rack }, unlockedTiers: ['AC1', 'G1'] };
}

function soloCoolingAssetsState(unit: CoolingUnit): AssetsState {
  return { ...initialAssetsState(), coolingUnits: { [unit.id]: unit } };
}

describe('initialAssetsState (task-T1.4-brief.md additive fields)', () => {
  test('starts with empty overTempRooms and nextAssetSeq 1', () => {
    const state = initialAssetsState();
    expect(state.overTempRooms).toEqual({});
    expect(state.nextAssetSeq).toBe(1);
  });
});

describe('condition decay (named test: monotonic with load-hours, over-temp multiplies by BALANCE.hazard.overTempMult)', () => {
  test('condition falls monotonically as load-hours (ticks under load) accumulate', () => {
    const rack: Rack = { ...rackAc1_1, condition: 100 };
    const assets = soloRackAssetsState(rack);
    const gs = baseGameState({ assets, contracts: fullLoadContractsState(RACK_AC1_1) });
    const ctx = makeCtx(0, gs);

    const after50 = assetsRealModule.advanceContinuous(assets, 0, 50, ctx);
    const after100 = assetsRealModule.advanceContinuous(assets, 0, 100, ctx);
    const after200 = assetsRealModule.advanceContinuous(assets, 0, 200, ctx);

    const c0 = rack.condition;
    const c50 = after50.racks[RACK_AC1_1]?.condition ?? c0;
    const c100 = after100.racks[RACK_AC1_1]?.condition ?? c0;
    const c200 = after200.racks[RACK_AC1_1]?.condition ?? c0;

    expect(c50).toBeLessThan(c0);
    expect(c100).toBeLessThan(c50);
    expect(c200).toBeLessThan(c100);
  });

  test('an over-temp room multiplies decay by BALANCE.hazard.overTempMult', () => {
    const rack: Rack = { ...rackAc1_1, condition: 100 };
    const assets = soloRackAssetsState(rack);
    const contracts = fullLoadContractsState(RACK_AC1_1);

    const normalGs = baseGameState({ assets, contracts });
    const overTempAssets: AssetsState = { ...assets, overTempRooms: { [ROOM_PDX_1_STARTER]: true } };
    const overTempGs = baseGameState({ assets: overTempAssets, contracts });

    const normalResult = assetsRealModule.advanceContinuous(assets, 0, 60, makeCtx(0, normalGs));
    const overTempResult = assetsRealModule.advanceContinuous(overTempAssets, 0, 60, makeCtx(0, overTempGs));

    const normalDecay = 100 - (normalResult.racks[RACK_AC1_1]?.condition ?? 100);
    const overTempDecay = 100 - (overTempResult.racks[RACK_AC1_1]?.condition ?? 100);

    expect(overTempDecay).toBeCloseTo(normalDecay * BALANCE.hazard.overTempMult, 9);
  });

  test('coarse (advanceContinuous) vs fine (tick() N times) exact-aggregate equivalence, across a partial-cycle remainder', () => {
    const rack: Rack = { ...rackAc1_1, condition: 100 };
    const initialAssets = soloRackAssetsState(rack);
    const contracts = fullLoadContractsState(RACK_AC1_1);
    const gs = baseGameState({ assets: initialAssets, contracts });
    const N = 125; // 2 full 60-tick cycles + a 5-tick remainder

    let fineAssets = initialAssets;
    for (let t = 0; t < N; t++) {
      const stepGs = baseGameState({ assets: fineAssets, contracts });
      const result = assetsRealModule.tick(fineAssets, makeCtx(t, stepGs));
      fineAssets = result.state;
    }
    const fineCondition = fineAssets.racks[RACK_AC1_1]?.condition;

    const coarseAssets = assetsRealModule.advanceContinuous(initialAssets, 0, N, makeCtx(0, gs));
    const coarseCondition = coarseAssets.racks[RACK_AC1_1]?.condition;

    expect(fineCondition).toBeDefined();
    expect(coarseCondition).toBeDefined();
    expect(coarseCondition).toBeCloseTo(fineCondition ?? 0, 6);
  });

  test('advanceContinuous still ages a rack with no active placements (0 load-hours) without touching condition', () => {
    const rack: Rack = { ...rackAc1_1, condition: 92, ageTicks: 0 };
    const assets = soloRackAssetsState(rack); // no contracts state override — no placements anywhere
    const gs = baseGameState({ assets });

    const result = assetsRealModule.advanceContinuous(assets, 0, 500, makeCtx(0, gs));
    expect(result.racks[RACK_AC1_1]?.condition).toBe(92);
    expect(result.racks[RACK_AC1_1]?.ageTicks).toBe(500);
  });

  test('advanceContinuous decays an online cooling unit and leaves an offline one untouched', () => {
    const onlineUnit = { ...coolingUnit1, condition: 90, online: true };
    const offlineUnit = { ...coolingUnit1, id: coolingUnitId('cooling-offline-1'), condition: 90, online: false };
    const assets: AssetsState = {
      ...initialAssetsState(),
      coolingUnits: { [onlineUnit.id]: onlineUnit, [offlineUnit.id]: offlineUnit },
      overTempRooms: { [ROOM_PDX_1_STARTER]: true },
    };
    const gs = baseGameState({ assets });

    const result = assetsRealModule.advanceContinuous(assets, 0, 1000, makeCtx(0, gs));
    expect(result.coolingUnits[onlineUnit.id]?.condition).toBeLessThan(90);
    expect(result.coolingUnits[offlineUnit.id]?.condition).toBe(90);
  });
});

describe('failure hazard (named test: uses hashRoll(seed, rackId, "failure", tick))', () => {
  test('schedules a failure exactly at a tick where hashRoll(seed, rackId, "failure", tick) < the worst-case hazard bound', () => {
    // Worst case: condition 0 (max conditionTerm === conditionMaxMult
    // exactly, since (knee-0)/knee === 1) and an over-temp room, at full
    // load ⇒ h === base * conditionMaxMult * overTempMult exactly.
    const h = BALANCE.hazard.base * BALANCE.hazard.conditionMaxMult * BALANCE.hazard.overTempMult;

    const rack: Rack = { ...rackAc1_1, condition: 0, scheduledFailure: null };
    const assets: AssetsState = { ...soloRackAssetsState(rack), overTempRooms: { [ROOM_PDX_1_STARTER]: true } };
    const contracts = fullLoadContractsState(RACK_AC1_1);
    const gs = baseGameState({ assets, contracts });

    let hitTick = -1;
    let missTick = -1;
    for (let t = 0; t < 300_000; t++) {
      const roll = hashRoll(TEST_SEED, RACK_AC1_1, 'failure', t);
      if (roll < h) {
        hitTick = t;
        break;
      }
      if (missTick === -1) missTick = t; // any tick that does NOT satisfy roll<h — a real, non-contrived negative control
    }
    expect(hitTick).toBeGreaterThanOrEqual(0);

    const hitResult = assetsRealModule.tick(assets, makeCtx(hitTick, gs));
    expect(hitResult.state.racks[RACK_AC1_1]?.scheduledFailure).not.toBeNull();

    const missResult = assetsRealModule.tick(assets, makeCtx(missTick, gs));
    expect(missResult.state.racks[RACK_AC1_1]?.scheduledFailure).toBeNull();
  });
});

describe('failure firing (named test: online:false + exact 3-event sibling set in ONE tick() return)', () => {
  test('rack failure fires power.rackDrawZeroed + workforce.repairJobRequested + incident.recorded in that order', () => {
    const dueTick = 5_000;
    const rack: Rack = { ...rackAc1_1, scheduledFailure: { dueTick, warnAtTick: dueTick - 300 } };
    const assets = soloRackAssetsState(rack);
    const gs = baseGameState({ assets });

    const { state: nextState, events } = assetsRealModule.tick(assets, makeCtx(dueTick, gs));

    expect(nextState.racks[RACK_AC1_1]?.online).toBe(false);
    expect(nextState.racks[RACK_AC1_1]?.scheduledFailure).toBeNull();
    expect(nextState.racks[RACK_AC1_1]?.history.at(-1)).toEqual({ atTick: dueTick, kind: 'failed' });
    expect(nextState.lifetimeAggregates.failures).toBe(assets.lifetimeAggregates.failures + 1);

    expect(events).toEqual([
      { kind: 'power.rackDrawZeroed', rackId: RACK_AC1_1 },
      {
        kind: 'workforce.repairJobRequested',
        targetAssetId: RACK_AC1_1,
        siteId: SITE_PDX_1,
        costCents: BALANCE.tiers.AC1.repairCostCents,
      },
      { kind: 'incident.recorded', siteId: SITE_PDX_1, incidentKind: 'rack.failed', severity: 'breach', refId: RACK_AC1_1, atTick: dueTick },
    ]);
  });

  // T1.4 review round 1, finding 2 (Important): when site resolution fails
  // at dueTick, the sibling events are skipped (nothing to route them to)
  // but that must never be SILENT — log.error via @core/log, tagged with
  // the entity id, so an unrepairable-and-invisible rack is still
  // debuggable.
  test('logs an ERROR (not a silent drop) when the failing rack\'s site cannot be resolved', () => {
    const dueTick = 5_100;
    // A rack "installed" in a slot id that doesn't exist in the topology
    // fixture — resolveRackSiteId's slot→row→room→site walk fails.
    const rack: Rack = { ...rackAc1_1, location: { kind: 'slot', slotId: slotId('slot-does-not-exist') }, scheduledFailure: { dueTick, warnAtTick: dueTick - 300 } };
    const assets = soloRackAssetsState(rack);
    const gs = baseGameState({ assets });

    const before = logger.query({ domain: 'assets', tag: ['rackId', RACK_AC1_1] }).length;
    const { state: nextState, events } = assetsRealModule.tick(assets, makeCtx(dueTick, gs));
    const errorEntries = logger.query({ domain: 'assets', tag: ['rackId', RACK_AC1_1], level: 'ERROR' });

    // Local state still mutates — the rack really did fail — only the
    // site-scoped sibling events are missing.
    expect(nextState.racks[RACK_AC1_1]?.online).toBe(false);
    expect(events).toEqual([{ kind: 'power.rackDrawZeroed', rackId: RACK_AC1_1 }]);
    expect(errorEntries.length).toBeGreaterThan(before);
    expect(errorEntries.at(-1)?.msg).toContain(RACK_AC1_1);
  });
});

describe('assets.rackRepaired (named test: restores condition to 100, emits nothing further)', () => {
  test('repair restores condition 100 + online true, appends history, emits no events', () => {
    const rack: Rack = { ...rackAc1_1, condition: 40, online: false, scheduledFailure: null };
    const assets = soloRackAssetsState(rack);
    const gs = baseGameState({ assets });
    const ctx = makeCtx(1_000, gs);

    const { state: next, events } = assetsRealModule.applyEvent(assets, { kind: 'assets.rackRepaired', rackId: RACK_AC1_1, jobId: jobId('job-1') }, ctx);

    expect(next.racks[RACK_AC1_1]?.condition).toBe(100);
    expect(next.racks[RACK_AC1_1]?.online).toBe(true);
    expect(next.racks[RACK_AC1_1]?.history.at(-1)).toEqual({ atTick: 1_000, kind: 'repaired' });
    expect(events).toEqual([]);
  });
});

describe('Signals-gated warning (named test: fires only at Signals tier — test both tiers)', () => {
  test('no warning at tier < 2 (no Signals)', () => {
    const warnAtTick = 2_000;
    const rack: Rack = { ...rackAc1_1, scheduledFailure: { dueTick: warnAtTick + 600, warnAtTick } };
    const assets = soloRackAssetsState(rack);
    const gs = baseGameState({ assets, verdigris: verdigrisState({ [SITE_PDX_1]: 1 }) });

    const { events } = assetsRealModule.tick(assets, makeCtx(warnAtTick, gs));
    expect(events).toEqual([]);
  });

  test('warning fires at tier >= 2 (Signals active)', () => {
    const warnAtTick = 2_000;
    const rack: Rack = { ...rackAc1_1, scheduledFailure: { dueTick: warnAtTick + 600, warnAtTick } };
    const assets = soloRackAssetsState(rack);
    const gs = baseGameState({ assets, verdigris: verdigrisState({ [SITE_PDX_1]: 2 }) });

    const { events } = assetsRealModule.tick(assets, makeCtx(warnAtTick, gs));
    expect(events).toEqual([
      { kind: 'incident.recorded', siteId: SITE_PDX_1, incidentKind: 'rack.failed', severity: 'warn', refId: RACK_AC1_1, atTick: warnAtTick },
    ]);
  });
});

describe('preventedFailureCount (named test: increments only when repair lands before dueTick — boundary dueTick-1 vs dueTick)', () => {
  test('repair at dueTick - 1 (strictly before) increments preventedFailureCount', () => {
    const dueTick = 3_000;
    const rack: Rack = { ...rackAc1_1, scheduledFailure: { dueTick, warnAtTick: dueTick - 300 } };
    const assets = { ...soloRackAssetsState(rack), preventedFailureCount: 0 };
    const gs = baseGameState({ assets });

    const { state: next } = assetsRealModule.applyEvent(
      assets,
      { kind: 'assets.rackRepaired', rackId: RACK_AC1_1, jobId: jobId('job-1') },
      makeCtx(dueTick - 1, gs),
    );

    expect(next.preventedFailureCount).toBe(1);
    expect(next.racks[RACK_AC1_1]?.scheduledFailure).toBeNull();
  });

  test('repair exactly at dueTick (not before) does NOT increment preventedFailureCount', () => {
    const dueTick = 3_000;
    const rack: Rack = { ...rackAc1_1, scheduledFailure: { dueTick, warnAtTick: dueTick - 300 } };
    const assets = { ...soloRackAssetsState(rack), preventedFailureCount: 0 };
    const gs = baseGameState({ assets });

    const { state: next } = assetsRealModule.applyEvent(
      assets,
      { kind: 'assets.rackRepaired', rackId: RACK_AC1_1, jobId: jobId('job-1') },
      makeCtx(dueTick, gs),
    );

    expect(next.preventedFailureCount).toBe(0);
    // Repair still succeeds regardless of the counter outcome.
    expect(next.racks[RACK_AC1_1]?.condition).toBe(100);
  });

  // T1.4 review round 1, finding 3 (Minor): the dueTick-1/dueTick boundary
  // was only exercised for racks — cooling units go through the exact same
  // applyCoolingUnitRepaired code path and need their own coverage.
  test('cooling: repair at dueTick - 1 (strictly before) increments preventedFailureCount', () => {
    const dueTick = 3_100;
    const unit = { ...coolingUnit1, scheduledFailure: { dueTick, warnAtTick: dueTick - 300 } };
    const assets = { ...soloCoolingAssetsState(unit), preventedFailureCount: 0 };
    const gs = baseGameState({ assets });

    const { state: next } = assetsRealModule.applyEvent(
      assets,
      { kind: 'assets.coolingUnitRepaired', coolingUnitId: COOLING_UNIT_1, jobId: jobId('job-1') },
      makeCtx(dueTick - 1, gs),
    );

    expect(next.preventedFailureCount).toBe(1);
    expect(next.coolingUnits[COOLING_UNIT_1]?.scheduledFailure).toBeNull();
  });

  test('cooling: repair exactly at dueTick (not before) does NOT increment preventedFailureCount', () => {
    const dueTick = 3_100;
    const unit = { ...coolingUnit1, scheduledFailure: { dueTick, warnAtTick: dueTick - 300 } };
    const assets = { ...soloCoolingAssetsState(unit), preventedFailureCount: 0 };
    const gs = baseGameState({ assets });

    const { state: next } = assetsRealModule.applyEvent(
      assets,
      { kind: 'assets.coolingUnitRepaired', coolingUnitId: COOLING_UNIT_1, jobId: jobId('job-1') },
      makeCtx(dueTick, gs),
    );

    expect(next.preventedFailureCount).toBe(0);
    expect(next.coolingUnits[COOLING_UNIT_1]?.condition).toBe(100);
  });
});

describe('rack.resell (named test: removes rack, requests economy credit)', () => {
  // T1.4 review round 1, finding 1 (Critical): reselling an INSTALLED rack
  // must free its topology slot (topology.slotOccupancyChanged toSlotId:
  // null) — otherwise topology.slots[x].rackId points at a deleted rack
  // forever (a permanently unusable slot, T1.2's invariant).
  test('resell of an installed (slotted) rack emits BOTH the economy credit and topology.slotOccupancyChanged clearing the slot', () => {
    const rack: Rack = { ...rackAc1_1, purchaseCents: 800_000 };
    expect(rack.location.kind).toBe('slot'); // sanity: rackAc1_1 is installed in the fixture
    const assets = soloRackAssetsState(rack);
    const gs = baseGameState({ assets });

    const { state: next, events } = assetsRealModule.applyAction(assets, { kind: 'rack.resell', rackId: RACK_AC1_1 }, makeCtx(0, gs));

    expect(next.racks[RACK_AC1_1]).toBeUndefined();
    expect(events).toEqual([
      { kind: 'economy.spendRequested', category: 'capex', amountCents: -400_000, refId: RACK_AC1_1 },
      { kind: 'topology.slotOccupancyChanged', rackId: RACK_AC1_1, fromSlotId: slotId('slot-row-pdx-1-1-1'), toSlotId: null },
    ]);
  });

  test('resell of a rack in storage (never installed) emits no topology event', () => {
    const rack: Rack = { ...rackAc1_1, purchaseCents: 800_000, location: { kind: 'storage', siteId: SITE_PDX_1 } };
    const assets = soloRackAssetsState(rack);
    const gs = baseGameState({ assets });

    const { events } = assetsRealModule.applyAction(assets, { kind: 'rack.resell', rackId: RACK_AC1_1 }, makeCtx(0, gs));

    expect(events).toEqual([{ kind: 'economy.spendRequested', category: 'capex', amountCents: -400_000, refId: RACK_AC1_1 }]);
  });

  test('unknown rackId is a no-op', () => {
    const assets = soloRackAssetsState(rackAc1_1);
    const gs = baseGameState({ assets });
    const result = assetsRealModule.applyAction(assets, { kind: 'rack.resell', rackId: rackId('rack-does-not-exist') }, makeCtx(0, gs));
    expect(result.state).toBe(assets);
    expect(result.events).toEqual([]);
  });

  // B6.3 finding: applyRackResell priced every resell at BALANCE.bookValue.
  // currentGen (50%) unconditionally, never checking supersession — out of
  // step with selectBookValueCents (selectors/assets.ts), which already
  // priced a superseded rack's DISPLAYED book value at 25%. A superseded
  // rack resold from the refresh-queue view must actually CREDIT at the
  // same 25% rate the ledger shows it, not the stale 50%.
  test('resell of a rack whose tier has been superseded credits at BALANCE.bookValue.superseded (25%), not currentGen', () => {
    const rack: Rack = { ...rackAc1_1, purchaseCents: 800_000, location: { kind: 'storage', siteId: SITE_PDX_1 } };
    const assets: AssetsState = { ...soloRackAssetsState(rack), generationLaunches: { fired: ['G2'] } }; // AC1 is now superseded
    const gs = baseGameState({ assets });

    const { events } = assetsRealModule.applyAction(assets, { kind: 'rack.resell', rackId: RACK_AC1_1 }, makeCtx(0, gs));

    expect(events).toEqual([{ kind: 'economy.spendRequested', category: 'capex', amountCents: -200_000, refId: RACK_AC1_1 }]);
  });
});

describe('retention pruning (named test: 50 events/asset, boundary 50/51)', () => {
  test('a repair pushed onto a 50-entry history stays at 50, dropping the oldest', () => {
    const fullHistory = Array.from({ length: 50 }, (_, i) => ({ atTick: i, kind: 'maintained' as const }));
    const rack: Rack = { ...rackAc1_1, history: fullHistory };
    const assets = soloRackAssetsState(rack);
    const gs = baseGameState({ assets });

    const { state: next } = assetsRealModule.applyEvent(assets, { kind: 'assets.rackRepaired', rackId: RACK_AC1_1, jobId: jobId('job-1') }, makeCtx(999, gs));

    expect(next.racks[RACK_AC1_1]?.history).toHaveLength(50);
    expect(next.racks[RACK_AC1_1]?.history[0]).toEqual({ atTick: 1, kind: 'maintained' }); // entry 0 dropped
    expect(next.racks[RACK_AC1_1]?.history.at(-1)).toEqual({ atTick: 999, kind: 'repaired' });
  });

  test('retentionPolicy trims a directly-constructed 51-entry history down to the most recent 50', () => {
    const overLimitHistory = Array.from({ length: 51 }, (_, i) => ({ atTick: i, kind: 'maintained' as const }));
    const rack: Rack = { ...rackAc1_1, history: overLimitHistory };
    const assets = soloRackAssetsState(rack);

    expect(assetsRealModule.retentionPolicy).toBeDefined();
    const pruned = assetsRealModule.retentionPolicy?.(assets);

    expect(pruned?.racks[RACK_AC1_1]?.history).toHaveLength(50);
    expect(pruned?.racks[RACK_AC1_1]?.history[0]).toEqual({ atTick: 1, kind: 'maintained' });
  });
});

describe('rack.purchase (named test: rejected when tier not in unlockedTiers)', () => {
  test('an unlocked tier (G2, not in [AC1, G1]) is a no-op', () => {
    const assets: AssetsState = { ...initialAssetsState(), unlockedTiers: ['AC1', 'G1'] };
    const gs = baseGameState({ assets });
    const result = assetsRealModule.applyAction(assets, { kind: 'rack.purchase', tier: 'G2', siteId: SITE_PDX_1 }, makeCtx(0, gs));
    expect(result.state).toBe(assets);
    expect(result.events).toEqual([]);
  });

  test('an unlocked tier (AC1) mints a new rack into storage and requests economy capex', () => {
    const assets: AssetsState = { ...initialAssetsState(), unlockedTiers: ['AC1', 'G1'] };
    const gs = baseGameState({ assets });
    const { state: next, events } = assetsRealModule.applyAction(assets, { kind: 'rack.purchase', tier: 'AC1', siteId: SITE_PDX_1 }, makeCtx(500, gs));

    const newRackIds = Object.keys(next.racks);
    expect(newRackIds).toHaveLength(1);
    const newRack = next.racks[rackId(newRackIds[0] ?? '')];
    expect(newRack).toMatchObject({ tier: 'AC1', condition: 100, online: false, purchaseCents: BALANCE.tiers.AC1.costCents, purchasedAtTick: 500 });
    expect(next.nextAssetSeq).toBe(assets.nextAssetSeq + 1);
    expect(events).toEqual([{ kind: 'economy.spendRequested', category: 'capex', amountCents: BALANCE.tiers.AC1.costCents, refId: newRackIds[0] }]);
  });

  // Beta B1.2 Step 1: "G2 rack purchase works via existing rack.purchase
  // (one test: tier 'G2' emits the right capex)" — G2 needs no special
  // handling beyond being present in unlockedTiers; this exercises that.
  test('an unlocked tier (G2) mints a new rack into storage and requests the correct capex amount', () => {
    const assets: AssetsState = { ...initialAssetsState(), unlockedTiers: ['AC1', 'G1', 'G2', 'L1'] };
    const gs = baseGameState({ assets });
    const { state: next, events } = assetsRealModule.applyAction(assets, { kind: 'rack.purchase', tier: 'G2', siteId: SITE_PDX_1 }, makeCtx(0, gs));

    const newRackIds = Object.keys(next.racks);
    expect(newRackIds).toHaveLength(1);
    expect(next.racks[rackId(newRackIds[0] ?? '')]).toMatchObject({ tier: 'G2', purchaseCents: BALANCE.tiers.G2.costCents });
    expect(events).toEqual([{ kind: 'economy.spendRequested', category: 'capex', amountCents: BALANCE.tiers.G2.costCents, refId: newRackIds[0] }]);
  });
});

describe('tool.purchase (Beta B1.2, design §4.1)', () => {
  test('purchasing serverLift adds a Tool and requests economy capex', () => {
    const assets = initialAssetsState();
    const gs = baseGameState({ assets });
    const { state: next, events } = assetsRealModule.applyAction(
      assets,
      { kind: 'tool.purchase', siteId: SITE_PDX_1, tool: 'serverLift' },
      makeCtx(0, gs),
    );

    const newToolIds = Object.keys(next.tools);
    expect(newToolIds).toHaveLength(1);
    const newTool = next.tools[toolId(newToolIds[0] ?? '')];
    expect(newTool).toMatchObject({
      siteId: SITE_PDX_1,
      catalogKey: 'serverLift',
      speedMultiplier: BALANCE.tools.serverLift.multiplier,
      name: 'Server Lift',
    });
    expect(next.nextAssetSeq).toBe(assets.nextAssetSeq + 1);
    expect(events).toEqual([
      { kind: 'economy.spendRequested', category: 'capex', amountCents: BALANCE.tools.serverLift.costCents, refId: newToolIds[0] },
    ]);
  });

  test('rejects a duplicate purchase of the same tool at the same site: unchanged state, zero events', () => {
    const assets = initialAssetsState();
    const gs = baseGameState({ assets });
    const { state: onceOwned } = assetsRealModule.applyAction(
      assets,
      { kind: 'tool.purchase', siteId: SITE_PDX_1, tool: 'diagnosticKit' },
      makeCtx(0, gs),
    );

    const gs2 = baseGameState({ assets: onceOwned });
    const { state: next, events } = assetsRealModule.applyAction(
      onceOwned,
      { kind: 'tool.purchase', siteId: SITE_PDX_1, tool: 'diagnosticKit' },
      makeCtx(0, gs2),
    );

    expect(next).toBe(onceOwned);
    expect(events).toEqual([]);
  });

  test('the same tool at a DIFFERENT site is allowed — ownership is per-site', () => {
    const otherSiteId = siteId('site-other');
    const assets = initialAssetsState();
    const gs = baseGameState({ assets });
    const { state: onceOwned } = assetsRealModule.applyAction(
      assets,
      { kind: 'tool.purchase', siteId: SITE_PDX_1, tool: 'palletJack' },
      makeCtx(0, gs),
    );

    const gs2 = baseGameState({ assets: onceOwned });
    const { state: next, events } = assetsRealModule.applyAction(
      onceOwned,
      { kind: 'tool.purchase', siteId: otherSiteId, tool: 'palletJack' },
      makeCtx(0, gs2),
    );

    expect(Object.keys(next.tools)).toHaveLength(2);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ kind: 'economy.spendRequested', category: 'capex', amountCents: BALANCE.tools.palletJack.costCents });
  });
});

describe('cooling-unit hazard (task-T1.4-brief.md Step 1b)', () => {
  test('an online cooling unit rolls hazard and schedules a failure (mirrors the rack hashRoll test)', () => {
    const h = BALANCE.hazard.base * BALANCE.hazard.conditionMaxMult * BALANCE.hazard.overTempMult;
    const unit = { ...coolingUnit1, condition: 0, online: true, scheduledFailure: null };
    const assets: AssetsState = { ...soloCoolingAssetsState(unit), overTempRooms: { [ROOM_PDX_1_STARTER]: true } };
    const gs = baseGameState({ assets });

    let hitTick = -1;
    for (let t = 0; t < 300_000; t++) {
      if (hashRoll(TEST_SEED, COOLING_UNIT_1, 'failure', t) < h) {
        hitTick = t;
        break;
      }
    }
    expect(hitTick).toBeGreaterThanOrEqual(0);

    const result = assetsRealModule.tick(assets, makeCtx(hitTick, gs));
    expect(result.state.coolingUnits[COOLING_UNIT_1]?.scheduledFailure).not.toBeNull();
  });

  test('an offline cooling unit never rolls hazard (idle units carry no failure risk)', () => {
    const unit = { ...coolingUnit1, condition: 0, online: false, scheduledFailure: null };
    const assets: AssetsState = { ...soloCoolingAssetsState(unit), overTempRooms: { [ROOM_PDX_1_STARTER]: true } };
    const gs = baseGameState({ assets });

    for (let t = 0; t < 200; t++) {
      const result = assetsRealModule.tick(assets, makeCtx(t, gs));
      expect(result.state.coolingUnits[COOLING_UNIT_1]?.scheduledFailure ?? null).toBeNull();
    }
  });

  test('a cooling unit failure fires online:false + its 2-event sibling set (no power sibling)', () => {
    const dueTick = 6_000;
    const unit = { ...coolingUnit1, scheduledFailure: { dueTick, warnAtTick: dueTick - 300 } };
    const assets = soloCoolingAssetsState(unit);
    const gs = baseGameState({ assets });

    const { state: next, events } = assetsRealModule.tick(assets, makeCtx(dueTick, gs));

    expect(next.coolingUnits[COOLING_UNIT_1]?.online).toBe(false);
    expect(next.coolingUnits[COOLING_UNIT_1]?.scheduledFailure).toBeNull();
    expect(events).toEqual([
      {
        kind: 'workforce.repairJobRequested',
        targetAssetId: COOLING_UNIT_1,
        siteId: SITE_PDX_1,
        costCents: Math.round(BALANCE.site1.coolingUnitCents * 0.1),
      },
      { kind: 'incident.recorded', siteId: SITE_PDX_1, incidentKind: 'cooling.failed', severity: 'breach', refId: COOLING_UNIT_1, atTick: dueTick },
    ]);
  });

  test('assets.coolingUnitRepaired restores condition + online', () => {
    const unit = { ...coolingUnit1, condition: 20, online: false, scheduledFailure: null };
    const assets = soloCoolingAssetsState(unit);
    const gs = baseGameState({ assets });

    const { state: next, events } = assetsRealModule.applyEvent(
      assets,
      { kind: 'assets.coolingUnitRepaired', coolingUnitId: COOLING_UNIT_1, jobId: jobId('job-1') },
      makeCtx(0, gs),
    );

    expect(next.coolingUnits[COOLING_UNIT_1]?.condition).toBe(100);
    expect(next.coolingUnits[COOLING_UNIT_1]?.online).toBe(true);
    expect(events).toEqual([]);
  });

  test('cooling failure warning raises the warn incident only while Signals is active', () => {
    const warnAtTick = 4_000;
    const unit = { ...coolingUnit1, scheduledFailure: { dueTick: warnAtTick + 600, warnAtTick } };
    const assets = soloCoolingAssetsState(unit);

    const noSignalsGs = baseGameState({ assets, verdigris: verdigrisState({ [SITE_PDX_1]: 0 }) });
    const noSignalsResult = assetsRealModule.tick(assets, makeCtx(warnAtTick, noSignalsGs));
    expect(noSignalsResult.events).toEqual([]);

    const signalsGs = baseGameState({ assets, verdigris: verdigrisState({ [SITE_PDX_1]: 2 }) });
    const signalsResult = assetsRealModule.tick(assets, makeCtx(warnAtTick, signalsGs));
    expect(signalsResult.events).toEqual([
      { kind: 'incident.recorded', siteId: SITE_PDX_1, incidentKind: 'cooling.failed', severity: 'warn', refId: COOLING_UNIT_1, atTick: warnAtTick },
    ]);
  });
});

// Beta B1.1: every fixture below sets generationLaunches.fired to every
// BALANCE.generations.launches tier up front, so these pre-existing
// rack/cooling-only assertions stay isolated from the new launch candidate
// (covered separately by its own "nextScheduledEventTick (Beta B1.1 ...)"
// describe block below).
const ALL_LAUNCHES_FIRED = { fired: BALANCE.generations.launches.map((l) => l.tier) };

describe('nextScheduledEventTick', () => {
  test('returns the min over racks AND cooling units\' warnAtTick/dueTick', () => {
    const scheduledRack: Rack = { ...rackAc1_1, id: rackId('rack-scheduled'), scheduledFailure: { dueTick: 9_000, warnAtTick: 8_700 } };
    const unscheduledRack: Rack = { ...rackAc1_1, id: rackId('rack-unscheduled'), scheduledFailure: null };
    const scheduledUnit = { ...coolingUnit1, scheduledFailure: { dueTick: 5_000, warnAtTick: 4_700 } };
    const unscheduledUnit = { ...coolingUnit1, id: coolingUnitId('cooling-unscheduled'), scheduledFailure: null };
    const assets: AssetsState = {
      ...initialAssetsState(),
      racks: { [scheduledRack.id]: scheduledRack, [unscheduledRack.id]: unscheduledRack },
      coolingUnits: { [scheduledUnit.id]: scheduledUnit, [unscheduledUnit.id]: unscheduledUnit },
      generationLaunches: ALL_LAUNCHES_FIRED,
    };

    expect(assetsRealModule.nextScheduledEventTick(assets, 0)).toBe(4_700);
  });

  test('returns null when nothing is scheduled (including every generation launch already fired)', () => {
    const assets: AssetsState = { ...initialAssetsState(), generationLaunches: ALL_LAUNCHES_FIRED };
    expect(assetsRealModule.nextScheduledEventTick(assets, 0)).toBeNull();
  });
});

describe('generation launches (Beta B1.1, design §3.6): named test — launch fires exactly once at launches[0].atTick, no re-fire', () => {
  const G2_LAUNCH = BALANCE.generations.launches[0];

  test('a tick strictly before atTick does not fire; the tick at atTick fires exactly once, stamping fired + emitting assets.generationLaunched', () => {
    const assets = initialAssetsState();
    const gsBefore = baseGameState({ assets });
    const before = assetsRealModule.tick(assets, makeCtx(G2_LAUNCH.atTick - 1, gsBefore));
    expect(before.state).toBe(assets); // identity — nothing changed
    expect(before.events).toEqual([]);

    const gsAt = baseGameState({ assets });
    const { state: fired, events } = assetsRealModule.tick(assets, makeCtx(G2_LAUNCH.atTick, gsAt));
    expect(fired.generationLaunches.fired).toEqual([G2_LAUNCH.tier]);
    expect(events).toEqual([{ kind: 'assets.generationLaunched', tier: G2_LAUNCH.tier, atTick: G2_LAUNCH.atTick }]);
  });

  test('never re-fires: ticking again at (or past) the same atTick against the already-fired state is a no-op', () => {
    const alreadyFired: AssetsState = { ...initialAssetsState(), generationLaunches: { fired: [G2_LAUNCH.tier] } };
    const gs = baseGameState({ assets: alreadyFired });

    const sameTick = assetsRealModule.tick(alreadyFired, makeCtx(G2_LAUNCH.atTick, gs));
    expect(sameTick.state).toBe(alreadyFired);
    expect(sameTick.events).toEqual([]);

    const laterTick = assetsRealModule.tick(alreadyFired, makeCtx(G2_LAUNCH.atTick + 500, gs));
    expect(laterTick.state).toBe(alreadyFired);
    expect(laterTick.events).toEqual([]);
  });

  test('the L1 launch fires independently and supersedes on top of an already-fired G2', () => {
    const L1_LAUNCH = BALANCE.generations.launches[1];
    const g2AlreadyFired: AssetsState = { ...initialAssetsState(), generationLaunches: { fired: [G2_LAUNCH.tier] } };
    const gs = baseGameState({ assets: g2AlreadyFired });

    const { state: next, events } = assetsRealModule.tick(g2AlreadyFired, makeCtx(L1_LAUNCH.atTick, gs));
    expect(next.generationLaunches.fired).toEqual([G2_LAUNCH.tier, L1_LAUNCH.tier]);
    expect(events).toEqual([{ kind: 'assets.generationLaunched', tier: L1_LAUNCH.tier, atTick: L1_LAUNCH.atTick }]);
  });

  test('assets.generationLaunched applyEvent is a no-op (tick() already stamped the state)', () => {
    const assets = initialAssetsState();
    const gs = baseGameState({ assets });
    const { state: next, events } = assetsRealModule.applyEvent(
      assets,
      { kind: 'assets.generationLaunched', tier: 'G2', atTick: G2_LAUNCH.atTick },
      makeCtx(G2_LAUNCH.atTick, gs),
    );
    expect(next).toBe(assets);
    expect(events).toEqual([]);
  });
});

// Fix round 1 (review escalation, confirmed hard bug): a migrated-late save
// (migrations[1] fills generationLaunches: { fired: [] } unconditionally,
// regardless of meta.tick) whose tick is already past a launch's atTick
// must still fire that launch — a strict `===` guard can never do this
// (ctx.tick only ever increases; catchup.ts's event-jump loop also
// discards any nextScheduledEventTick candidate that isn't strictly after
// `from`, so it can't rescue a missed equality either). `>=` fixes this by
// construction: whatever tick processing first resumes on fires anything
// already due.
describe('generation launches: self-healing catch-up-late-arrival firing (Beta B1.1 fix round 1)', () => {
  const G2_LAUNCH = BALANCE.generations.launches[0];
  const L1_LAUNCH = BALANCE.generations.launches[1];

  test('a state with fired: [] ticked well PAST G2\'s atTick fires it on that tick, exactly once', () => {
    const wellPast = G2_LAUNCH.atTick + 50_000;
    const assets = initialAssetsState();
    const gs = baseGameState({ assets });

    const { state: next, events } = assetsRealModule.tick(assets, makeCtx(wellPast, gs));
    expect(next.generationLaunches.fired).toEqual([G2_LAUNCH.tier]);
    expect(events).toEqual([{ kind: 'assets.generationLaunched', tier: G2_LAUNCH.tier, atTick: wellPast }]);

    // Ticking again at the same (or a later) tick against the now-fired
    // state must not re-fire — the fired.includes guard is unchanged.
    const again = assetsRealModule.tick(next, makeCtx(wellPast + 10, baseGameState({ assets: next })));
    expect(again.state).toBe(next);
    expect(again.events).toEqual([]);
  });

  test('a state with fired: [] ticked well past BOTH launches\' atTicks fires both in the same tick, in launches order', () => {
    const wellPastBoth = L1_LAUNCH.atTick + 50_000;
    const assets = initialAssetsState();
    const gs = baseGameState({ assets });

    const { state: next, events } = assetsRealModule.tick(assets, makeCtx(wellPastBoth, gs));
    expect(next.generationLaunches.fired).toEqual([G2_LAUNCH.tier, L1_LAUNCH.tier]);
    expect(events).toEqual([
      { kind: 'assets.generationLaunched', tier: G2_LAUNCH.tier, atTick: wellPastBoth },
      { kind: 'assets.generationLaunched', tier: L1_LAUNCH.tier, atTick: wellPastBoth },
    ]);
  });
});

describe('nextScheduledEventTick (Beta B1.1: includes next unfired launch +1)', () => {
  test('a fresh AssetsState schedules the first unfired launch at atTick + 1', () => {
    const G2_LAUNCH = BALANCE.generations.launches[0];
    expect(assetsRealModule.nextScheduledEventTick(initialAssetsState(), 0)).toBe(G2_LAUNCH.atTick + 1);
  });

  test('once the first launch has fired, the candidate advances to the second launch + 1', () => {
    const G2_LAUNCH = BALANCE.generations.launches[0];
    const L1_LAUNCH = BALANCE.generations.launches[1];
    const assets: AssetsState = { ...initialAssetsState(), generationLaunches: { fired: [G2_LAUNCH.tier] } };
    expect(assetsRealModule.nextScheduledEventTick(assets, 0)).toBe(L1_LAUNCH.atTick + 1);
  });

  test('once every launch has fired, no launch candidate remains (falls back to null with nothing else scheduled)', () => {
    const assets: AssetsState = {
      ...initialAssetsState(),
      generationLaunches: { fired: BALANCE.generations.launches.map((l) => l.tier) },
    };
    expect(assetsRealModule.nextScheduledEventTick(assets, 0)).toBeNull();
  });

  test('an unfired launch candidate competes with an existing scheduledFailure — the smaller wins', () => {
    const G2_LAUNCH = BALANCE.generations.launches[0];
    const rack: Rack = { ...rackAc1_1, scheduledFailure: { dueTick: G2_LAUNCH.atTick - 5, warnAtTick: G2_LAUNCH.atTick - 305 } };
    const assets: AssetsState = { ...soloRackAssetsState(rack) };
    expect(assetsRealModule.nextScheduledEventTick(assets, 0)).toBe(G2_LAUNCH.atTick - 305);
  });
});

describe('assets migrations[1] (v1 -> v2, Beta B1.1)', () => {
  test('widens unlockedTiers to all four tiers and fills generationLaunches: { fired: [] }, leaving other fields untouched', () => {
    const migration = assetsRealModule.migrations?.[1];
    expect(migration).toBeDefined();
    if (!migration) return;

    const v1Slice = {
      racks: {},
      coolingUnits: {},
      tools: {},
      preventedFailureCount: 3,
      unlockedTiers: ['AC1', 'G1'],
      lifetimeAggregates: { failures: 1, repairs: 2, maintenances: 3 },
      overTempRooms: {},
      nextAssetSeq: 7,
    };

    const migrated = migration(v1Slice) as AssetsState;

    expect(migrated.unlockedTiers).toEqual(['AC1', 'G1', 'G2', 'L1']);
    expect(migrated.generationLaunches).toEqual({ fired: [] });
    expect(migrated.nextAssetSeq).toBe(7);
    expect(migrated.preventedFailureCount).toBe(3);
    expect(migrated.lifetimeAggregates).toEqual({ failures: 1, repairs: 2, maintenances: 3 });
  });
});

describe('assets.maintenanceCompleted', () => {
  test('resets rack wear and cancels a pending schedule (counts prevented when strictly before dueTick)', () => {
    const dueTick = 7_000;
    const rack: Rack = { ...rackAc1_1, condition: 55, scheduledFailure: { dueTick, warnAtTick: dueTick - 300 } };
    const assets = { ...soloRackAssetsState(rack), preventedFailureCount: 0 };
    const gs = baseGameState({ assets });

    const { state: next } = assetsRealModule.applyEvent(assets, { kind: 'assets.maintenanceCompleted', assetId: RACK_AC1_1 }, makeCtx(dueTick - 1, gs));

    expect(next.racks[RACK_AC1_1]?.condition).toBe(100);
    expect(next.racks[RACK_AC1_1]?.scheduledFailure).toBeNull();
    expect(next.preventedFailureCount).toBe(1);
    expect(next.lifetimeAggregates.maintenances).toBe(assets.lifetimeAggregates.maintenances + 1);
  });

  test('resets cooling-unit wear via the same event (union assetId)', () => {
    const unit = { ...coolingUnit1, condition: 30, scheduledFailure: null };
    const assets = soloCoolingAssetsState(unit);
    const gs = baseGameState({ assets });

    const { state: next } = assetsRealModule.applyEvent(assets, { kind: 'assets.maintenanceCompleted', assetId: COOLING_UNIT_1 }, makeCtx(0, gs));

    expect(next.coolingUnits[COOLING_UNIT_1]?.condition).toBe(100);
  });

  // T1.4 review round 1, finding 3 (Minor): boundary coverage for cooling
  // units via the maintenance path too (mirrors the rack case above).
  test('cooling: maintenance at dueTick - 1 (strictly before) increments preventedFailureCount', () => {
    const dueTick = 7_100;
    const unit = { ...coolingUnit1, condition: 55, scheduledFailure: { dueTick, warnAtTick: dueTick - 300 } };
    const assets = { ...soloCoolingAssetsState(unit), preventedFailureCount: 0 };
    const gs = baseGameState({ assets });

    const { state: next } = assetsRealModule.applyEvent(
      assets,
      { kind: 'assets.maintenanceCompleted', assetId: COOLING_UNIT_1 },
      makeCtx(dueTick - 1, gs),
    );

    expect(next.coolingUnits[COOLING_UNIT_1]?.condition).toBe(100);
    expect(next.coolingUnits[COOLING_UNIT_1]?.scheduledFailure).toBeNull();
    expect(next.preventedFailureCount).toBe(1);
  });

  test('cooling: maintenance exactly at dueTick (not before) does NOT increment preventedFailureCount', () => {
    const dueTick = 7_100;
    const unit = { ...coolingUnit1, condition: 55, scheduledFailure: { dueTick, warnAtTick: dueTick - 300 } };
    const assets = { ...soloCoolingAssetsState(unit), preventedFailureCount: 0 };
    const gs = baseGameState({ assets });

    const { state: next } = assetsRealModule.applyEvent(assets, { kind: 'assets.maintenanceCompleted', assetId: COOLING_UNIT_1 }, makeCtx(dueTick, gs));

    expect(next.coolingUnits[COOLING_UNIT_1]?.condition).toBe(100);
    expect(next.preventedFailureCount).toBe(0);
  });
});

describe('assets.rackInstalled / assets.coolingUnitRegistered', () => {
  test('rackInstalled on a never-placed rack pushes an "installed" history entry and flips online', () => {
    const rack: Rack = { ...rackAc1_1, location: { kind: 'storage', siteId: SITE_PDX_1 }, online: false, history: [] };
    const assets = soloRackAssetsState(rack);
    const gs = baseGameState({ assets });

    const { state: next } = assetsRealModule.applyEvent(
      assets,
      { kind: 'assets.rackInstalled', rackId: RACK_AC1_1, slotId: OPEN_SLOT_ID },
      makeCtx(10, gs),
    );

    expect(next.racks[RACK_AC1_1]?.online).toBe(true);
    expect(next.racks[RACK_AC1_1]?.location).toEqual({ kind: 'slot', slotId: OPEN_SLOT_ID });
    expect(next.racks[RACK_AC1_1]?.history.at(-1)).toEqual({ atTick: 10, kind: 'installed' });
  });

  test('rackInstalled on an already-placed rack (has a prior installed/moved entry) pushes "moved" instead', () => {
    const rack: Rack = { ...rackAc1_1, history: [{ atTick: 0, kind: 'installed' }] };
    const assets = soloRackAssetsState(rack);
    const gs = baseGameState({ assets });

    const { state: next } = assetsRealModule.applyEvent(
      assets,
      { kind: 'assets.rackInstalled', rackId: RACK_AC1_1, slotId: OPEN_SLOT_ID },
      makeCtx(20, gs),
    );
    expect(next.racks[RACK_AC1_1]?.history.at(-1)).toEqual({ atTick: 20, kind: 'moved' });
  });

  test('coolingUnitRegistered flips a purchased-but-unregistered unit online', () => {
    const unit = { ...coolingUnit1, online: false, history: [] };
    const assets = soloCoolingAssetsState(unit);
    const gs = baseGameState({ assets });

    const { state: next } = assetsRealModule.applyEvent(
      assets,
      { kind: 'assets.coolingUnitRegistered', coolingUnitId: COOLING_UNIT_1, roomId: ROOM_PDX_1_STARTER },
      makeCtx(30, gs),
    );

    expect(next.coolingUnits[COOLING_UNIT_1]?.online).toBe(true);
    expect(next.coolingUnits[COOLING_UNIT_1]?.history.at(-1)).toEqual({ atTick: 30, kind: 'installed' });
  });
});

describe('thermal.overTempEntered / thermal.overTempCleared', () => {
  test('entering sets the local overTempRooms flag, clearing resets it', () => {
    const assets = initialAssetsState();
    const gs = baseGameState({ assets });

    const entered = assetsRealModule.applyEvent(assets, { kind: 'thermal.overTempEntered', roomId: ROOM_PDX_1_STARTER }, makeCtx(0, gs));
    expect(entered.state.overTempRooms[ROOM_PDX_1_STARTER]).toBe(true);

    const cleared = assetsRealModule.applyEvent(entered.state, { kind: 'thermal.overTempCleared', roomId: ROOM_PDX_1_STARTER }, makeCtx(1, gs));
    expect(cleared.state.overTempRooms[ROOM_PDX_1_STARTER]).toBe(false);
  });
});

describe('rack.move (minimal: validates + marks pending, emits nothing)', () => {
  test('an online rack goes offline (pending move) and emits no events', () => {
    const rack: Rack = { ...rackAc1_1, online: true };
    const assets = soloRackAssetsState(rack);
    const gs = baseGameState({ assets });

    const { state: next, events } = assetsRealModule.applyAction(
      assets,
      { kind: 'rack.move', rackId: RACK_AC1_1, toSlotId: OPEN_SLOT_ID },
      makeCtx(0, gs),
    );

    expect(next.racks[RACK_AC1_1]?.online).toBe(false);
    expect(events).toEqual([]);
  });

  test('an already-offline rack is a no-op', () => {
    const rack: Rack = { ...rackAc1_1, online: false };
    const assets = soloRackAssetsState(rack);
    const gs = baseGameState({ assets });
    const result = assetsRealModule.applyAction(assets, { kind: 'rack.move', rackId: RACK_AC1_1, toSlotId: OPEN_SLOT_ID }, makeCtx(0, gs));
    expect(result.state).toBe(assets);
  });
});

describe('cooling.purchase', () => {
  test('mints a new offline cooling unit and requests economy capex', () => {
    const assets = initialAssetsState();
    const gs = baseGameState({ assets });
    const { state: next, events } = assetsRealModule.applyAction(assets, { kind: 'cooling.purchase', roomId: ROOM_PDX_1_STARTER }, makeCtx(0, gs));

    const newIds = Object.keys(next.coolingUnits);
    expect(newIds).toHaveLength(1);
    expect(next.coolingUnits[coolingUnitId(newIds[0] ?? '')]).toMatchObject({ roomId: ROOM_PDX_1_STARTER, online: false, condition: 100 });
    expect(events).toEqual([{ kind: 'economy.spendRequested', category: 'capex', amountCents: BALANCE.site1.coolingUnitCents, refId: newIds[0] }]);
  });
});

describe('assets module identity on empty state (stub-parity smoke test)', () => {
  test('tick on an empty AssetsState returns identity', () => {
    const empty = initialAssetsState();
    const gs = baseGameState({ assets: empty });
    const result = assetsRealModule.tick(empty, makeCtx(0, gs));
    expect(result.state).toBe(empty);
    expect(result.events).toEqual([]);
  });
});

// A tiny smoke test that the module composes against ROW_PDX_1_1 too — used
// indirectly by resolveRackSiteId's slot→row→room→site walk (exercised
// throughout the failure-firing tests above via RACK_AC1_1's real slot).
describe('topology composition sanity', () => {
  test('RACK_AC1_1 is installed under ROW_PDX_1_1 in the shared topology fixture', () => {
    expect(rackAc1_1.location).toEqual({ kind: 'slot', slotId: slotId('slot-row-pdx-1-1-1') });
    const slot = realisticTopologyFixture.slots[slotId('slot-row-pdx-1-1-1')];
    expect(slot?.rowId).toBe(ROW_PDX_1_1);
  });
});
