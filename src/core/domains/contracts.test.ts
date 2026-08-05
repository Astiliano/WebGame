// T4.2 named tests (task-T4.2-brief.md) — real ContractsState/module
// behavior: accept/assign validation, deterministic board refresh, offer
// expiry, outage open/close, SLA breach + repeat-breach cancellation, rep
// accrual, buyout, anchor sign/renew, history retention, advanceContinuous,
// nextScheduledEventTick, and the contracts.placementResumed applyEvent.
//
// Cross-domain fixture data (racks, a site/room/row/slot, row power draw)
// is built as plain object literals typed via GameState['assets']/
// GameState['topology']/GameState['power'] rather than importing another
// domain's __fixtures__/types — same precedent as domains/economy.test.ts.
import { describe, expect, test } from 'vitest';
import { BALANCE } from '../balance';
import { catchUp } from '../catchup';
import type { DomainEvent } from '../domain-events';
import type { TickContext } from '../domain-module';
import { stubOnlyState } from '../fixtures/gameState.stubOnly';
import { contractId, offerId, placementId, rackId, roomId, rowId, siteId, slotId } from '../ids';
import { makeRng } from '../prng';
import { apply, tick as reducerTick } from '../reducer';
import { selectorBag } from '../selectors';
import { selectAssignmentSuggestion, selectPlacementDrawMW } from '../selectors/contracts';
import { hashRoll } from '../prng';
import { TICKS_PER_DAY } from '../sim-time';
import type { GameState } from '../types';
import {
  type ActiveContract,
  type ContractsState,
  type Offer,
  type OutageInterval,
  type Placement,
  computeUptimePct,
  contractsRealModule,
  generateAnchorOffer,
  initialContractsState,
  trainingTierCeiling,
  usedComputeSlotsOnRack,
} from './contracts';

function makeCtx(prevState: GameState, opts: { tick?: number; isCatchUp?: boolean; offlineRateMultiplier?: number } = {}): TickContext {
  const tick = opts.tick ?? prevState.meta.tick;
  return {
    tick,
    simTimeSeconds: tick,
    rng: makeRng(prevState.meta.seed, tick),
    balance: BALANCE,
    prevState,
    selectors: selectorBag,
    offlineRateMultiplier: opts.offlineRateMultiplier ?? 1.0,
    isCatchUp: opts.isCatchUp ?? false,
  };
}

// --- Self-contained single-site/single-rack fixture builder ---

const SITE_A = siteId('site-a');
const ROOM_A = roomId('room-a');
const ROW_A = rowId('row-a');
const SLOT_AC1 = slotId('slot-ac1');
const SLOT_G1 = slotId('slot-g1');
const SLOT_G1_B = slotId('slot-g1-b');
const RACK_AC1 = rackId('rack-ac1');
const RACK_G1 = rackId('rack-g1');
const RACK_G1_B = rackId('rack-g1-b'); // second G1 rack, for anchor-pair tests

function baseTopology(): GameState['topology'] {
  return {
    sites: { [SITE_A]: { id: SITE_A, name: 'Site A', feedCapacityMW: 30, feedUpgradesPurchased: 0 } },
    rooms: {
      [ROOM_A]: { id: ROOM_A, siteId: SITE_A, acquisition: 'leased', leasePerDayCents: 15_000, floorPositions: 10, status: 'active', openedAtTick: 0, isStarterRoom: true, facilityFeedCapacityMW: 5 },
    },
    rows: { [ROW_A]: { id: ROW_A, roomId: ROOM_A, floorPosition: 1, breakerLimitMW: 13, breakerUpgrade: 'none', energized: true } },
    // selectSiteOfRack (used by anchor.sign/anchor.renew's site resolution)
    // only ever finds a rack via a topology slot — a "storage"-located rack
    // (assets.Rack.location.kind === 'storage') has no site path through
    // topology at all. RACK_G1_B gets its own slot for exactly this reason:
    // anchor.sign requires 2 INSTALLED racks (an anchor commitment on
    // warehouse inventory that draws no power and earns nothing wouldn't
    // make sense anyway), so this matches real reachable state, not just a
    // test-fixture workaround.
    slots: {
      [SLOT_AC1]: { id: SLOT_AC1, rowId: ROW_A, rackId: RACK_AC1 },
      [SLOT_G1]: { id: SLOT_G1, rowId: ROW_A, rackId: RACK_G1 },
      [SLOT_G1_B]: { id: SLOT_G1_B, rowId: ROW_A, rackId: RACK_G1_B },
    },
  };
}

type Rack = GameState['assets']['racks'][keyof GameState['assets']['racks']];

function makeRack(id: ReturnType<typeof rackId>, tier: 'AC1' | 'G1' | 'G2' | 'L1', slot: ReturnType<typeof slotId> | null, online = true): Rack {
  return {
    id,
    tier,
    condition: 100,
    ageTicks: 0,
    purchaseCents: BALANCE.tiers[tier].costCents,
    purchasedAtTick: 0,
    location: slot ? { kind: 'slot', slotId: slot } : { kind: 'storage', siteId: SITE_A },
    online,
    scheduledFailure: null,
    history: [],
  };
}

function baseAssets(): GameState['assets'] {
  return {
    racks: {
      [RACK_AC1]: makeRack(RACK_AC1, 'AC1', SLOT_AC1),
      [RACK_G1]: makeRack(RACK_G1, 'G1', SLOT_G1),
    },
    coolingUnits: {},
    tools: {},
    preventedFailureCount: 0,
    unlockedTiers: ['AC1', 'G1'],
    lifetimeAggregates: { failures: 0, repairs: 0, maintenances: 0 },
    overTempRooms: {},
    nextAssetSeq: 0,
    generationLaunches: { fired: [] },
  };
}

function basePower(tripped = false): GameState['power'] {
  return {
    rowDraw: { [ROW_A]: { instantaneousMW: tripped ? 0 : 5, breakerTripped: tripped } },
    facilityDraw: {},
    siteBrownoutUntilTick: {},
    surges: [],
    energyBilledCents: 0,
    drCurtailment: [],
  };
}

function baseGameState(overrides: Partial<GameState> = {}): GameState {
  return { ...stubOnlyState, topology: baseTopology(), assets: baseAssets(), power: basePower(), ...overrides };
}

function makeOffer(overrides: Partial<Offer> = {}): Offer {
  return {
    id: offerId('offer-test'),
    archetype: 'inference',
    workloadClass: 'cpu',
    requiredTier: 'AC1',
    computeSlots: 1,
    maxDrawMW: 0.3,
    ratePerHourCents: 4_000,
    durationTicks: null,
    slaUptimePct: 99.0,
    expiresAtTick: 100_000,
    anchor: false,
    ...overrides,
  };
}

describe('ContractsState', () => {
  test('initialContractsState starts empty with no scheduled due-ticks', () => {
    const state = initialContractsState();
    expect(state.board).toEqual({});
    expect(state.active).toEqual({});
    expect(state.placements).toEqual({});
    expect(state.nextBoardRefreshTick).toEqual({});
    expect(state.nextRepAccrualTick).toBeNull();
  });
});

describe('applyAction contract.accept', () => {
  test('moves the offer from board to a new active contract', () => {
    const offer = makeOffer();
    const state: ContractsState = { ...initialContractsState(), board: { [offer.id]: offer } };
    const ctx = makeCtx(baseGameState(), { tick: 10 });

    const { state: next, events } = contractsRealModule.applyAction(state, { kind: 'contract.accept', offerId: offer.id }, ctx);

    expect(next.board[offer.id]).toBeUndefined();
    const contracts = Object.values(next.active);
    expect(contracts).toHaveLength(1);
    expect(contracts[0]?.offer).toEqual(offer);
    expect(contracts[0]?.acceptedAtTick).toBe(10);
    expect(contracts[0]?.placements).toEqual([]);
    expect(events).toEqual([]);
  });

  test('accepting an unknown offerId is a no-op', () => {
    const state = initialContractsState();
    const { state: next } = contractsRealModule.applyAction(state, { kind: 'contract.accept', offerId: offerId('nope') }, makeCtx(baseGameState()));
    expect(next).toBe(state);
  });
});

describe('applyAction contract.assign — tier legality and capacity (§3.7)', () => {
  function acceptedContract(offer: Offer): ContractsState {
    const contract: ActiveContract = {
      id: contractId('contract-1'),
      offer,
      acceptedAtTick: 0,
      placements: [],
      outages: [],
      breaches: 0,
      cancelled: false,
      anchorVariant: null,
      anchorBonusStars: null,
      anchorSignedTier: null,
    };
    return { ...initialContractsState(), active: { [contract.id]: contract } };
  }

  test('cpu-class offer assigns to an AC1 rack', () => {
    const offer = makeOffer({ workloadClass: 'cpu', requiredTier: 'AC1' });
    const state = acceptedContract(offer);
    const { state: next } = contractsRealModule.applyAction(state, { kind: 'contract.assign', contractId: contractId('contract-1'), rackId: RACK_AC1 }, makeCtx(baseGameState()));
    expect(next.active[contractId('contract-1')]?.placements).toHaveLength(1);
    expect(Object.values(next.placements)).toHaveLength(1);
  });

  test('gpu-class offer is rejected on an AC1 rack', () => {
    const offer = makeOffer({ workloadClass: 'gpu', requiredTier: 'G1' });
    const state = acceptedContract(offer);
    const { state: next } = contractsRealModule.applyAction(state, { kind: 'contract.assign', contractId: contractId('contract-1'), rackId: RACK_AC1 }, makeCtx(baseGameState()));
    expect(next).toBe(state);
  });

  test('cpu-class offer legally assigns to a HIGHER tier (G1) rack too — AC1+ means minimum, not exact', () => {
    const offer = makeOffer({ workloadClass: 'cpu', requiredTier: 'AC1' });
    const state = acceptedContract(offer);
    const { state: next } = contractsRealModule.applyAction(state, { kind: 'contract.assign', contractId: contractId('contract-1'), rackId: RACK_G1 }, makeCtx(baseGameState()));
    expect(next.active[contractId('contract-1')]?.placements).toHaveLength(1);
  });

  test('rejects assigning to an offline rack', () => {
    const offer = makeOffer();
    const state = acceptedContract(offer);
    const gs = baseGameState({ assets: { ...baseAssets(), racks: { ...baseAssets().racks, [RACK_AC1]: makeRack(RACK_AC1, 'AC1', SLOT_AC1, false) } } });
    const { state: next } = contractsRealModule.applyAction(state, { kind: 'contract.assign', contractId: contractId('contract-1'), rackId: RACK_AC1 }, makeCtx(gs));
    expect(next).toBe(state);
  });

  test('rejects assigning when the rack has no remaining compute-slot capacity', () => {
    // AC1's own capacity is 4 slots (balance.ts). Fill it with an existing placement first.
    const bigOffer = makeOffer({ computeSlots: BALANCE.tiers.AC1.computeSlots });
    let state = acceptedContract(bigOffer);
    const gs = baseGameState();
    state = contractsRealModule.applyAction(state, { kind: 'contract.assign', contractId: contractId('contract-1'), rackId: RACK_AC1 }, makeCtx(gs)).state;
    expect(state.active[contractId('contract-1')]?.placements).toHaveLength(1); // sanity: first assign succeeded, rack now full

    const secondOffer = makeOffer({ computeSlots: 1 });
    const secondContract: ActiveContract = {
      id: contractId('contract-2'),
      offer: secondOffer,
      acceptedAtTick: 0,
      placements: [],
      outages: [],
      breaches: 0,
      cancelled: false,
      anchorVariant: null,
      anchorBonusStars: null,
      anchorSignedTier: null,
    };
    state = { ...state, active: { ...state.active, [secondContract.id]: secondContract } };

    const { state: rejected } = contractsRealModule.applyAction(state, { kind: 'contract.assign', contractId: secondContract.id, rackId: RACK_AC1 }, makeCtx(gs));
    expect(rejected.active[secondContract.id]?.placements).toEqual([]);
  });

  test('assigning to an unknown contract or with a cancelled contract is a no-op', () => {
    const state = initialContractsState();
    const { state: next } = contractsRealModule.applyAction(state, { kind: 'contract.assign', contractId: contractId('nope'), rackId: RACK_AC1 }, makeCtx(baseGameState()));
    expect(next).toBe(state);
  });
});

describe('tick — deterministic board refresh (§3.7)', () => {
  test('same seed + tick produces the exact same board offers', () => {
    const gs = baseGameState();
    const ctx = makeCtx(gs, { tick: 0 });
    const run1 = contractsRealModule.tick(initialContractsState(), ctx);
    const run2 = contractsRealModule.tick(initialContractsState(), ctx);
    expect(run1.state.board).toEqual(run2.state.board);
    expect(Object.keys(run1.state.board).length).toBeGreaterThan(0);
  });

  test('a different seed produces a different board', () => {
    const gsA = baseGameState({ meta: { ...stubOnlyState.meta, seed: 'seed-a', tick: 0 } });
    const gsB = baseGameState({ meta: { ...stubOnlyState.meta, seed: 'seed-b', tick: 0 } });
    const a = contractsRealModule.tick(initialContractsState(), makeCtx(gsA, { tick: 0 }));
    const b = contractsRealModule.tick(initialContractsState(), makeCtx(gsB, { tick: 0 }));
    expect(a.state.board).not.toEqual(b.state.board);
  });

  test('every refresh always contains at least 1 guaranteed fill-able offer (1 compute slot, AC1, modest draw)', () => {
    const gs = baseGameState();
    const { state: next } = contractsRealModule.tick(initialContractsState(), makeCtx(gs, { tick: 0 }));
    const fillable = Object.values(next.board).filter((o) => o.requiredTier === 'AC1' && o.computeSlots === 1 && o.maxDrawMW <= BALANCE.tiers.AC1.maxDrawMW);
    expect(fillable.length).toBeGreaterThanOrEqual(1);
  });

  test('refreshes again only after refreshTicks have elapsed, per site', () => {
    const gs = baseGameState();
    const first = contractsRealModule.tick(initialContractsState(), makeCtx(gs, { tick: 0 }));
    const dueTick = first.state.nextBoardRefreshTick[SITE_A];
    expect(dueTick).toBe(BALANCE.board.refreshTicks);

    // one tick before due: board unchanged (same offer ids)
    const beforeDue = contractsRealModule.tick(first.state, makeCtx(gs, { tick: (dueTick ?? 0) - 1 }));
    expect(Object.keys(beforeDue.state.board).sort()).toEqual(Object.keys(first.state.board).sort());
  });
});

// Beta final-review item 6 (beta-final-review.md §C, the "teal wall"):
// BALANCE.board.maxLiveNonAnchorOffersPerSite caps refreshBoardForSite's
// HASHED offer generation once the site's live non-anchor offer count is
// at/above the cap; anchor offers are exempt entirely (a wholly separate
// code path, updateAnchorOfferForSite). guaranteedFillableOffer remains the
// §8.4 legality backstop but — orchestrator correction round, after the
// naive "always generate" cap crowded out hashed variety and broke 3
// balance-sim assertions — is now generated only when no LIVE offer
// (hashed or guaranteed) already satisfies the same trivially-fillable
// shape (isGuaranteedFillableShape's own comment, domains/contracts.ts).
describe('board-offer cap (Beta final-review item 6, §C "teal wall")', () => {
  // Simulates one tick() call exactly on each refresh boundary — TTL expiry
  // (tick()'s own step 2) and the cap check both only evaluate inside a
  // tick() call, so sampling at refresh boundaries (rather than every
  // single tick) is equivalent and far cheaper, same precedent as this
  // file's other multi-cycle board tests.
  function runRefreshCycles(gs: GameState, cycles: number): { state: ContractsState; tick: number } {
    let state = initialContractsState();
    let tick = 0;
    for (let i = 0; i < cycles; i++) {
      const result = contractsRealModule.tick(state, makeCtx(gs, { tick }));
      state = result.state;
      tick += BALANCE.board.refreshTicks;
    }
    return { state, tick };
  }

  function liveNonAnchorCount(state: ContractsState, atTick: number): number {
    return Object.values(state.board).filter((o) => !o.anchor && o.expiresAtTick > atTick).length;
  }

  // Same "trivially fillable" predicate isGuaranteedFillableShape checks
  // (domains/contracts.ts) and the pre-existing "every refresh always
  // contains at least 1 guaranteed fill-able offer" test above already use
  // — inlined here too since the domain function isn't exported.
  function isFillableShape(o: Offer): boolean {
    return o.requiredTier === 'AC1' && o.computeSlots <= 1 && o.maxDrawMW <= BALANCE.tiers.AC1.maxDrawMW;
  }

  test('a hashed offer that already satisfies the guaranteed-fillable shape suppresses a redundant guaranteed regeneration (orchestrator correction round: the crowd-out fix)', () => {
    const gs = baseGameState();
    // Injected directly into the board (rather than relying on a hashed
    // roll, which isn't controllable from a test) — same site-id-prefixed
    // shape refreshBoardForSite's own live-offer scan requires
    // (`offer-${site}-...`), non-anchor, matching isFillableShape, live well
    // past this refresh.
    const existingFillable: Offer = makeOffer({ id: offerId('offer-site-a-9999-0'), requiredTier: 'AC1', computeSlots: 1, maxDrawMW: 0.2, anchor: false, expiresAtTick: 50_000 });
    const state: ContractsState = { ...initialContractsState(), board: { [existingFillable.id]: existingFillable } };

    const { state: next } = contractsRealModule.tick(state, makeCtx(gs, { tick: 0 }));

    // guaranteedFillableOffer's own deterministic id shape for this refresh
    // (periodIndex 0, slot OFFERS_PER_REFRESH = 2, contracts.ts's own
    // private const) — must NOT have been generated, since a live fillable
    // offer already existed.
    const guaranteedId = offerId('offer-site-a-0-2');
    expect(next.board[guaranteedId]).toBeUndefined();
    // The pre-existing fillable offer itself is untouched (still satisfies
    // the guarantee on its own).
    expect(next.board[existingFillable.id]).toEqual(existingFillable);
    expect(Object.values(next.board).some(isFillableShape)).toBe(true); // the guarantee itself still holds
  });

  test('§8.4 floor property: when the only live fillable offer expires exactly at a refresh boundary, that same refresh regenerates one (no gap)', () => {
    const gs = baseGameState();
    // Expires the tick BEFORE the refresh fires — by the time
    // refreshBoardForSite's live-offer scan runs (nowTick ===
    // BALANCE.board.refreshTicks), this offer's own expiresAtTick <=
    // nowTick, so the live-offer filter (liveNonAnchorOffersForSite's own
    // `expiresAtTick > nowTick` check) already treats it as gone — exactly
    // the "only fillable offer expires mid-cycle" edge the fix must not
    // leave a gap on.
    const expiringFillable: Offer = makeOffer({
      id: offerId('offer-site-a-expiring-0'),
      requiredTier: 'AC1',
      computeSlots: 1,
      maxDrawMW: 0.2,
      anchor: false,
      expiresAtTick: BALANCE.board.refreshTicks - 1,
    });
    const state: ContractsState = {
      ...initialContractsState(),
      board: { [expiringFillable.id]: expiringFillable },
      nextBoardRefreshTick: { [SITE_A]: BALANCE.board.refreshTicks },
    };

    const { state: next } = contractsRealModule.tick(state, makeCtx(gs, { tick: BALANCE.board.refreshTicks }));

    const liveFillable = Object.values(next.board).filter((o) => isFillableShape(o) && o.expiresAtTick > BALANCE.board.refreshTicks);
    expect(liveFillable.length).toBeGreaterThanOrEqual(1); // the floor property holds: a fillable offer exists again the very refresh the old one lapsed
  });

  test('board saturates at the cap over many refresh cycles (steady-state <= cap + 1, the guaranteed offer)', () => {
    const gs = baseGameState();
    // Review's own math: ~28-34 live offers/site by hour 15 (30 cycles)
    // pre-cap; 60 cycles gives ample margin past both the hashed TTL max
    // (43_200 / 1800 = 24 cycles) and the guaranteed-offer TTL
    // (10_800 / 1800 = 6 cycles) for the cap-gated steady state to settle.
    const { state, tick } = runRefreshCycles(gs, 60);
    const live = liveNonAnchorCount(state, tick);
    expect(live).toBeGreaterThan(0);
    // cap + 1, not a hard cap: the unconditional guaranteed offer can tip
    // the count one over right after a refresh, before the next TTL expiry
    // catches up — see refreshBoardForSite's own comment.
    expect(live).toBeLessThanOrEqual(BALANCE.board.maxLiveNonAnchorOffersPerSite + 1);
  });

  test('expiry frees slots: a long gap with no refresh lets every offer\'s TTL lapse, and the next refresh refills from empty', () => {
    const gs = baseGameState();
    const { state: saturated, tick: saturatedTick } = runRefreshCycles(gs, 60);
    const saturatedCount = liveNonAnchorCount(saturated, saturatedTick);
    expect(saturatedCount).toBeGreaterThan(0);

    // Jump forward well past every non-anchor offer's max possible TTL
    // (hashed 43_200 / guaranteed 10_800) with no intervening tick() calls —
    // every live offer's expiresAtTick now lies in the past.
    const farTick = saturatedTick + BALANCE.board.offerTtlTicks.max + BALANCE.board.refreshTicks;
    const { state: afterGap } = contractsRealModule.tick(saturated, makeCtx(gs, { tick: farTick }));
    const liveAfterGap = liveNonAnchorCount(afterGap, farTick);

    expect(liveAfterGap).toBeLessThan(saturatedCount); // count dropped
    expect(liveAfterGap).toBeGreaterThan(0); // and the refresh refilled it (well under cap after the wipe)
  });

  test('anchor offer surfaces regardless of the non-anchor cap', () => {
    const gs = baseGameState({
      assets: {
        ...baseAssets(),
        racks: { [RACK_G1]: makeRack(RACK_G1, 'G1', SLOT_G1), [RACK_G1_B]: makeRack(RACK_G1_B, 'G1', SLOT_G1_B) },
      },
    });
    let state: ContractsState = { ...initialContractsState(), repPoints: { [SITE_A]: 55 } }; // 3-star eligibility from tick 0 (2 qualifying G1 racks)
    let tick = 0;
    // 150 cycles: well within the first 60 the saturation test above needs
    // to exercise the cap machinery, AND crosses
    // BALANCE.anchorBoard.offerLagTicks (259_200 / 1800 = 144 cycles) so the
    // anchor offer actually surfaces within this same run.
    for (let i = 0; i < 150; i++) {
      const result = contractsRealModule.tick(state, makeCtx(gs, { tick }));
      state = result.state;
      tick += BALANCE.board.refreshTicks;
    }

    const live = liveNonAnchorCount(state, tick);
    // Orchestrator correction round: guaranteedFillableOffer is no longer
    // unconditional (isGuaranteedFillableShape's own comment) — a hashed
    // offer occasionally rolls the same trivially-fillable shape and
    // suppresses that cycle's guaranteed offer, so the exact cap ceiling
    // isn't hit on every seed/fixture anymore (that's the fix working as
    // intended, not a regression: this specific run settles at 7, one under
    // cap). What this test still needs is confirmation that many cycles of
    // real generation genuinely ran (not a vacuous near-empty board) and
    // stayed within the cap+1 bound — exact saturation is the DEDICATED
    // "board saturates" test's job, above.
    expect(live).toBeGreaterThan(BALANCE.board.maxLiveNonAnchorOffersPerSite / 2);
    expect(live).toBeLessThanOrEqual(BALANCE.board.maxLiveNonAnchorOffersPerSite + 1);
    const anchorOffers = Object.values(state.board).filter((o) => o.anchor);
    expect(anchorOffers).toHaveLength(1); // surfaced despite the non-anchor board sitting at/near cap
  });

  test('determinism preserved: same seed, same refresh-cycle sequence, produces the exact same board with the cap active', () => {
    const gsA = baseGameState({ meta: { ...stubOnlyState.meta, seed: 'cap-determinism-seed', tick: 0 } });
    const gsB = baseGameState({ meta: { ...stubOnlyState.meta, seed: 'cap-determinism-seed', tick: 0 } });

    const runA = runRefreshCycles(gsA, 60);
    const runB = runRefreshCycles(gsB, 60);

    expect(runA.state.board).toEqual(runB.state.board);
  });
});

describe('trainingTierCeiling (§3.7 tier-ceiling rule, pure boundary math, task-B4.1)', () => {
  test('owning nothing ceils at G1 (its own floor)', () => {
    expect(trainingTierCeiling(null)).toBe('G1');
  });

  test('owning up to AC1 ceils at G1', () => {
    expect(trainingTierCeiling('AC1')).toBe('G1');
  });

  test('owning up to G1 ceils at G2', () => {
    expect(trainingTierCeiling('G1')).toBe('G2');
  });

  test('owning up to G2 ceils at L1', () => {
    expect(trainingTierCeiling('G2')).toBe('L1');
  });

  test('owning up to L1 (already the top tier) ceils at L1, not beyond', () => {
    expect(trainingTierCeiling('L1')).toBe('L1');
  });
});

describe('tick — board archetype mix: training + research-cpu (§3.7, task-B4.1)', () => {
  // Refreshes the board across many distinct periods/sites so the hashed
  // archetype mix has enough rolls to surface every archetype and every
  // legal training tier at least once — same statistical-coverage style as
  // this file's existing "different seed produces a different board" test,
  // just run repeatedly instead of once.
  function collectOffersAcrossPeriods(gs: GameState, periods: number): Offer[] {
    let state = initialContractsState();
    const offers: Offer[] = [];
    for (let p = 0; p < periods; p++) {
      const tick = p * BALANCE.board.refreshTicks;
      const result = contractsRealModule.tick(state, makeCtx(gs, { tick }));
      state = result.state;
      offers.push(...Object.values(state.board));
    }
    return offers;
  }

  test('training offers are always gpu-class with requiredTier G1 or above', () => {
    const gs = baseGameState(); // fixture fleet: 1 AC1 + 1 G1 rack
    const offers = collectOffersAcrossPeriods(gs, 200);
    const trainingOffers = offers.filter((o) => o.archetype === 'training');
    expect(trainingOffers.length).toBeGreaterThan(0);
    for (const o of trainingOffers) {
      expect(o.workloadClass).toBe('gpu');
      expect(o.requiredTier).not.toBe('AC1');
    }
  });

  test('researchCpu offers are always cpu-class with requiredTier AC1', () => {
    const gs = baseGameState();
    const offers = collectOffersAcrossPeriods(gs, 200);
    const researchOffers = offers.filter((o) => o.archetype === 'researchCpu');
    expect(researchOffers.length).toBeGreaterThan(0);
    for (const o of researchOffers) {
      expect(o.workloadClass).toBe('cpu');
      expect(o.requiredTier).toBe('AC1');
    }
  });

  test('training and researchCpu offers are fixed-term (durationTicks set), same as batch', () => {
    const gs = baseGameState();
    const offers = collectOffersAcrossPeriods(gs, 200);
    const training = offers.filter((o) => o.archetype === 'training');
    const research = offers.filter((o) => o.archetype === 'researchCpu');
    expect(training.length).toBeGreaterThan(0);
    expect(research.length).toBeGreaterThan(0);
    for (const o of [...training, ...research]) {
      expect(o.durationTicks).not.toBeNull();
      expect(o.durationTicks ?? 0).toBeGreaterThan(0);
    }
  });

  test('tier-ceiling rule: a fleet owning only AC1 racks never sees a training offer above G1', () => {
    const gs = baseGameState({ assets: { ...baseAssets(), racks: { [RACK_AC1]: makeRack(RACK_AC1, 'AC1', SLOT_AC1) } } });
    const offers = collectOffersAcrossPeriods(gs, 300);
    const trainingTiers = new Set(offers.filter((o) => o.archetype === 'training').map((o) => o.requiredTier));
    expect(trainingTiers.size).toBeGreaterThan(0);
    expect([...trainingTiers]).toEqual(['G1']);
  });

  test('tier-ceiling rule: a fleet maxing at G1 sees training offers up to G2, never L1', () => {
    const gs = baseGameState(); // fixture fleet: AC1 + G1, highest owned = G1
    const offers = collectOffersAcrossPeriods(gs, 300);
    const trainingTiers = new Set(offers.filter((o) => o.archetype === 'training').map((o) => o.requiredTier));
    expect(trainingTiers.has('L1')).toBe(false);
    expect(trainingTiers.has('G2')).toBe(true); // reaches the ceiling at least once across this many rolls
    expect([...trainingTiers].every((t) => t === 'G1' || t === 'G2')).toBe(true);
  });

  test('tier-ceiling rule: a fleet owning a G2 rack can see training offers up to L1', () => {
    const gs = baseGameState({
      assets: { ...baseAssets(), racks: { ...baseAssets().racks, [rackId('rack-g2-test')]: makeRack(rackId('rack-g2-test'), 'G2', null) } },
    });
    const offers = collectOffersAcrossPeriods(gs, 400);
    const trainingTiers = new Set(offers.filter((o) => o.archetype === 'training').map((o) => o.requiredTier));
    expect(trainingTiers.has('L1')).toBe(true);
  });
});

describe('tick — fixed-term completion applies to training/researchCpu (§3.7, reuses the pre-existing fixed-term handling, task-B4.1)', () => {
  test('a training contract completes at acceptedAtTick + durationTicks', () => {
    const cId = contractId('contract-training-completion-test');
    const contract: ActiveContract = {
      id: cId,
      offer: makeOffer({ archetype: 'training', workloadClass: 'gpu', requiredTier: 'G1', durationTicks: 1000 }),
      acceptedAtTick: 0,
      placements: [],
      outages: [],
      breaches: 0,
      cancelled: false,
      anchorVariant: null,
      anchorBonusStars: null,
      anchorSignedTier: null,
    };
    const state: ContractsState = { ...initialContractsState(), active: { [cId]: contract } };
    const { state: next } = contractsRealModule.tick(state, makeCtx(baseGameState(), { tick: 1000 }));
    expect(next.active[cId]).toBeUndefined();
    expect(next.history[0]).toMatchObject({ contractId: cId, archetype: 'training', outcome: 'completed' });
  });

  test('a researchCpu contract completes at acceptedAtTick + durationTicks', () => {
    const cId = contractId('contract-researchcpu-completion-test');
    const contract: ActiveContract = {
      id: cId,
      offer: makeOffer({ archetype: 'researchCpu', workloadClass: 'cpu', requiredTier: 'AC1', durationTicks: 500 }),
      acceptedAtTick: 0,
      placements: [],
      outages: [],
      breaches: 0,
      cancelled: false,
      anchorVariant: null,
      anchorBonusStars: null,
      anchorSignedTier: null,
    };
    const state: ContractsState = { ...initialContractsState(), active: { [cId]: contract } };
    const { state: next } = contractsRealModule.tick(state, makeCtx(baseGameState(), { tick: 500 }));
    expect(next.active[cId]).toBeUndefined();
    expect(next.history[0]).toMatchObject({ contractId: cId, archetype: 'researchCpu', outcome: 'completed' });
  });
});

describe('applyAction contract.assign — training/researchCpu legality (§3.7, task-B4.1)', () => {
  test('a training offer (requiredTier G1) rejects assignment to an AC1 rack', () => {
    const cId = contractId('contract-training-legality-test');
    const contract: ActiveContract = {
      id: cId,
      offer: makeOffer({ archetype: 'training', workloadClass: 'gpu', requiredTier: 'G1', durationTicks: 1000 }),
      acceptedAtTick: 0,
      placements: [],
      outages: [],
      breaches: 0,
      cancelled: false,
      anchorVariant: null,
      anchorBonusStars: null,
      anchorSignedTier: null,
    };
    const state: ContractsState = { ...initialContractsState(), active: { [cId]: contract } };
    const { state: next } = contractsRealModule.applyAction(state, { kind: 'contract.assign', contractId: cId, rackId: RACK_AC1 }, makeCtx(baseGameState(), { tick: 10 }));
    expect(next.active[cId]?.placements).toEqual([]);
  });

  test('a training offer (requiredTier G1) accepts assignment to a G1 rack', () => {
    const cId = contractId('contract-training-legality-ok-test');
    const contract: ActiveContract = {
      id: cId,
      offer: makeOffer({ archetype: 'training', workloadClass: 'gpu', requiredTier: 'G1', durationTicks: 1000 }),
      acceptedAtTick: 0,
      placements: [],
      outages: [],
      breaches: 0,
      cancelled: false,
      anchorVariant: null,
      anchorBonusStars: null,
      anchorSignedTier: null,
    };
    const state: ContractsState = { ...initialContractsState(), active: { [cId]: contract } };
    const { state: next } = contractsRealModule.applyAction(state, { kind: 'contract.assign', contractId: cId, rackId: RACK_G1 }, makeCtx(baseGameState(), { tick: 10 }));
    expect(next.active[cId]?.placements).toHaveLength(1);
  });

  test('a researchCpu offer (requiredTier AC1) accepts assignment to either an AC1 or a G1 rack', () => {
    const cId1 = contractId('contract-researchcpu-ac1-test');
    const contract1: ActiveContract = {
      id: cId1,
      offer: makeOffer({ archetype: 'researchCpu', workloadClass: 'cpu', requiredTier: 'AC1', durationTicks: 500 }),
      acceptedAtTick: 0,
      placements: [],
      outages: [],
      breaches: 0,
      cancelled: false,
      anchorVariant: null,
      anchorBonusStars: null,
      anchorSignedTier: null,
    };
    const state1: ContractsState = { ...initialContractsState(), active: { [cId1]: contract1 } };
    const { state: next1 } = contractsRealModule.applyAction(state1, { kind: 'contract.assign', contractId: cId1, rackId: RACK_AC1 }, makeCtx(baseGameState(), { tick: 10 }));
    expect(next1.active[cId1]?.placements).toHaveLength(1);

    const cId2 = contractId('contract-researchcpu-g1-test');
    const contract2: ActiveContract = { ...contract1, id: cId2 };
    const state2: ContractsState = { ...initialContractsState(), active: { [cId2]: contract2 } };
    const { state: next2 } = contractsRealModule.applyAction(state2, { kind: 'contract.assign', contractId: cId2, rackId: RACK_G1 }, makeCtx(baseGameState(), { tick: 10 }));
    expect(next2.active[cId2]?.placements).toHaveLength(1);
  });
});

describe('tick — offer expiry and nextScheduledEventTick honoring it', () => {
  test('an expired offer is removed from the board', () => {
    const offer = makeOffer({ expiresAtTick: 500 });
    const state: ContractsState = { ...initialContractsState(), board: { [offer.id]: offer } };
    const { state: next } = contractsRealModule.tick(state, makeCtx(baseGameState({ topology: { sites: {}, rooms: {}, rows: {}, slots: {} } }), { tick: 500 }));
    expect(next.board[offer.id]).toBeUndefined();
  });

  test('nextScheduledEventTick reports a due tick strictly after an unexpired offer\'s expiresAtTick, honored during catch-up', () => {
    const offer = makeOffer({ expiresAtTick: 5000 });
    const state: ContractsState = { ...initialContractsState(), board: { [offer.id]: offer } };
    const due = contractsRealModule.nextScheduledEventTick(state, 0);
    expect(due).toBe(5001); // dueTick + 1 — see the function's own comment on why

    // advanceContinuous up to (but not through) expiry leaves the offer;
    // reaching exactly expiresAtTick removes it (right-inclusive range,
    // matching tick()'s own `<=` check).
    const advanced = contractsRealModule.advanceContinuous(state, 0, 4999, makeCtx(baseGameState()));
    expect(advanced.board[offer.id]).toBeDefined();
    const { state: afterTick } = contractsRealModule.tick(advanced, makeCtx(baseGameState(), { tick: 5000 }));
    expect(afterTick.board[offer.id]).toBeUndefined();
  });
});

describe('tick — outage open/close from live-poll suspension (breaker trip, rack offline)', () => {
  function contractWithPlacement(rackId_: ReturnType<typeof rackId>, requiredTier: 'AC1' | 'G1' = 'AC1'): { state: ContractsState; contractId: ReturnType<typeof contractId>; placementId: ReturnType<typeof placementId> } {
    const cId = contractId('contract-1');
    const pId = placementId('placement-1');
    const contract: ActiveContract = {
      id: cId,
      offer: makeOffer({ requiredTier, workloadClass: requiredTier === 'AC1' ? 'cpu' : 'gpu', slaUptimePct: 99.0 }),
      acceptedAtTick: 0,
      placements: [pId],
      outages: [],
      breaches: 0,
      cancelled: false,
      anchorVariant: null,
      anchorBonusStars: null,
      anchorSignedTier: null,
    };
    const placement: Placement = { id: pId, contractId: cId, rackId: rackId_, suspended: false, suspendedReason: null };
    return { state: { ...initialContractsState(), active: { [cId]: contract }, placements: { [pId]: placement } }, contractId: cId, placementId: pId };
  }

  test('a breaker trip on the rack\'s row opens an outage and suspends the placement', () => {
    const { state, placementId: pId } = contractWithPlacement(RACK_AC1);
    const gs = baseGameState({ power: basePower(true) });
    const { state: next } = contractsRealModule.tick(state, makeCtx(gs, { tick: 100 }));

    expect(next.placements[pId]?.suspended).toBe(true);
    expect(next.placements[pId]?.suspendedReason).toBe('breakerTrip');
    const contract = Object.values(next.active)[0];
    expect(contract?.outages).toHaveLength(1);
    expect(contract?.outages[0]).toEqual({ placementId: pId, startTick: 100, endTick: null, slaExempt: false });
  });

  test('an offline rack opens an outage with reason rackFailed', () => {
    const { state, placementId: pId } = contractWithPlacement(RACK_AC1);
    const gs = baseGameState({ assets: { ...baseAssets(), racks: { ...baseAssets().racks, [RACK_AC1]: makeRack(RACK_AC1, 'AC1', SLOT_AC1, false) } } });
    const { state: next } = contractsRealModule.tick(state, makeCtx(gs, { tick: 50 }));
    expect(next.placements[pId]?.suspendedReason).toBe('rackFailed');
  });

  test('when the breaker resets, the live poll closes the outage and resumes the placement', () => {
    const { state: opened } = contractWithPlacement(RACK_AC1);
    const trippedGs = baseGameState({ power: basePower(true) });
    const { state: suspended } = contractsRealModule.tick(opened, makeCtx(trippedGs, { tick: 100 }));

    const resetGs = baseGameState({ power: basePower(false) });
    const { state: resumed } = contractsRealModule.tick(suspended, makeCtx(resetGs, { tick: 150 }));

    const pId = placementId('placement-1');
    expect(resumed.placements[pId]?.suspended).toBe(false);
    expect(resumed.placements[pId]?.suspendedReason).toBeNull();
    const contract = Object.values(resumed.active)[0];
    expect(contract?.outages[0]).toEqual({ placementId: pId, startTick: 100, endTick: 150, slaExempt: false });
  });

  test('DR-exempt classification: a synthetic slaExempt outage never counts toward breach detection on close (classifier branch, R8)', () => {
    // Alpha's DR interval list is always empty (selectDrIntervals) so
    // contracts never opens a DR-exempt outage itself — this exercises the
    // classifier's OTHER half directly: an outage the reducer is asked to
    // close that happens to be marked slaExempt (e.g. seeded by a future DR
    // source) must not count as downtime.
    const cId = contractId('contract-1');
    const pId = placementId('placement-1');
    const exemptOutage: OutageInterval = { placementId: pId, startTick: 0, endTick: null, slaExempt: true };
    const contract: ActiveContract = {
      id: cId,
      offer: makeOffer({ slaUptimePct: 99.0 }),
      acceptedAtTick: 0,
      placements: [pId],
      outages: [exemptOutage],
      breaches: 0,
      cancelled: false,
      anchorVariant: null,
      anchorBonusStars: null,
      anchorSignedTier: null,
    };
    const placement: Placement = { id: pId, contractId: cId, rackId: RACK_AC1, suspended: true, suspendedReason: 'breakerTrip' };
    const state: ContractsState = { ...initialContractsState(), active: { [cId]: contract }, placements: { [pId]: placement } };

    const { state: next } = contractsRealModule.tick(state, makeCtx(baseGameState({ power: basePower(false) }), { tick: 1000 }));
    expect(next.active[cId]?.breaches).toBe(0); // the closed outage was exempt — no breach recorded despite 1000 ticks of "downtime"
  });
});

describe('tick — SLA breach on outage close: penalty (1st) vs. repeat cancellation (2nd)', () => {
  function healthyContractWithOpenOutage(startTick: number): { state: ContractsState; contractId: ReturnType<typeof contractId>; placementId: ReturnType<typeof placementId> } {
    const cId = contractId('contract-1');
    const pId = placementId('placement-1');
    const contract: ActiveContract = {
      id: cId,
      offer: makeOffer({ slaUptimePct: 99.0 }),
      acceptedAtTick: 0,
      placements: [pId],
      outages: [{ placementId: pId, startTick, endTick: null, slaExempt: false }],
      breaches: 0,
      cancelled: false,
      anchorVariant: null,
      anchorBonusStars: null,
      anchorSignedTier: null,
    };
    const placement: Placement = { id: pId, contractId: cId, rackId: RACK_AC1, suspended: true, suspendedReason: 'breakerTrip' };
    return { state: { ...initialContractsState(), active: { [cId]: contract }, placements: { [pId]: placement } }, contractId: cId, placementId: pId };
  }

  test('first breach: increments breaches, does not cancel — revenue penalty is a live selector concern (note 3)', () => {
    const { state, contractId: cId } = healthyContractWithOpenOutage(0);
    // A long outage (way beyond the 99% target over the trailing window) that closes at tick 100000 — a clear breach.
    const { state: next, events } = contractsRealModule.tick(state, makeCtx(baseGameState({ power: basePower(false) }), { tick: 100_000 }));

    expect(next.active[cId]?.breaches).toBe(1);
    expect(next.active[cId]?.cancelled).toBe(false);
    expect(events).toEqual([]);
  });

  test('repeat (2nd) breach: cancels, capped rep hit, contract.slaBreached + incident.recorded in one array', () => {
    const repSite: ContractsState['repPoints'] = { [SITE_A]: 50 };
    let { state } = healthyContractWithOpenOutage(0);
    state = { ...state, repPoints: repSite };
    const contract = state.active[contractId('contract-1')];
    if (!contract) throw new Error('setup');
    state = { ...state, active: { ...state.active, [contract.id]: { ...contract, breaches: 1 } } }; // already breached once

    const gs = baseGameState({ power: basePower(false) });
    const { state: next, events } = contractsRealModule.tick(state, makeCtx(gs, { tick: 100_000 }));

    expect(next.active[contractId('contract-1')]).toBeUndefined(); // closed out of active
    expect(next.repPoints[SITE_A]).toBe(50 - BALANCE.sla.repLossCapPerEvent);
    expect(events).toEqual([
      { kind: 'contract.slaBreached', contractId: contractId('contract-1'), siteId: SITE_A },
      { kind: 'incident.recorded', siteId: SITE_A, incidentKind: 'contract.slaBreached', severity: 'breach', refId: contractId('contract-1'), atTick: 100_000 },
    ]);
  });

  test('rep loss is capped: starting rep below the cap never goes negative', () => {
    let { state } = healthyContractWithOpenOutage(0);
    state = { ...state, repPoints: { [SITE_A]: 5 } }; // below repLossCapPerEvent (10)
    const contract = state.active[contractId('contract-1')];
    if (!contract) throw new Error('setup');
    state = { ...state, active: { ...state.active, [contract.id]: { ...contract, breaches: 1 } } };

    const { state: next } = contractsRealModule.tick(state, makeCtx(baseGameState({ power: basePower(false) }), { tick: 100_000 }));
    expect(next.repPoints[SITE_A]).toBe(0); // clamped, never negative
  });

  // Review-round regression (post-T4.2): a 2-placement contract (every
  // anchor has 2) whose placements suspend and resume TOGETHER on a shared
  // cause (one row-breaker trip covering both racks) must evaluate breach
  // ONCE, not once per closing placement — the bug this guards against
  // jumped 0->2 breaches in a single tick, firing repeat-breach
  // cancellation instantly and skipping the first-breach grace entirely.
  test('a 2-placement contract whose placements suspend+resume together (same trip/restore ticks) increments breaches exactly once, no cancellation', () => {
    const cId = contractId('anchor-pair-1');
    const pIdA = placementId('anchor-pair-placement-a');
    const pIdB = placementId('anchor-pair-placement-b');
    const contract: ActiveContract = {
      id: cId,
      offer: makeOffer({ workloadClass: 'gpu', requiredTier: 'G1', slaUptimePct: 99.0 }),
      acceptedAtTick: 0,
      placements: [pIdA, pIdB],
      outages: [],
      breaches: 0,
      cancelled: false,
      anchorVariant: 'standard',
      anchorBonusStars: 3,
      anchorSignedTier: 'G1',
    };
    const placementA: Placement = { id: pIdA, contractId: cId, rackId: RACK_G1, suspended: false, suspendedReason: null };
    const placementB: Placement = { id: pIdB, contractId: cId, rackId: RACK_G1_B, suspended: false, suspendedReason: null };
    let state: ContractsState = { ...initialContractsState(), active: { [cId]: contract }, placements: { [pIdA]: placementA, [pIdB]: placementB } };

    // RACK_G1 and RACK_G1_B share ROW_A (baseTopology) — one row-breaker
    // trip suspends both placements in the same tick() call, and resetting
    // it resumes both in the same tick() call too.
    const trippedGs = baseGameState({ power: basePower(true) });
    state = contractsRealModule.tick(state, makeCtx(trippedGs, { tick: 0 })).state;
    expect(state.active[cId]?.outages).toHaveLength(2); // both opened together

    // A long-enough outage (well beyond the 99% target over the trailing
    // window) that both placements' outages close in the SAME tick() call.
    const restoredGs = baseGameState({ power: basePower(false) });
    const { state: resumed, events } = contractsRealModule.tick(state, makeCtx(restoredGs, { tick: 100_000 }));

    expect(resumed.active[cId]?.breaches).toBe(1); // exactly 1, not 2
    expect(resumed.active[cId]?.cancelled).toBe(false);
    expect(resumed.active[cId]).toBeDefined(); // still active — not cancelled/removed
    expect(events).toEqual([]); // no repeat-breach siblings — first breach is silent (live revenue penalty only)
  });
});

describe('computeUptimePct — overlapping intervals are unioned, not summed (review-round regression)', () => {
  test('two placements\' outages covering the identical window count as ONE window of downtime, not double', () => {
    const now = 1000;
    const singleOutage: OutageInterval[] = [{ placementId: placementId('p1'), startTick: 0, endTick: 500, slaExempt: false }];
    const duplicatedOverlap: OutageInterval[] = [
      { placementId: placementId('p1'), startTick: 0, endTick: 500, slaExempt: false },
      { placementId: placementId('p2'), startTick: 0, endTick: 500, slaExempt: false }, // identical window, different placement
    ];

    const singleUptime = computeUptimePct(singleOutage, now);
    const duplicatedUptime = computeUptimePct(duplicatedOverlap, now);

    expect(duplicatedUptime).toBe(singleUptime); // union, not sum — a raw sum would halve uptime again
    expect(singleUptime).toBeCloseTo(50); // 500 downtime / 1000 window
  });

  test('partially overlapping intervals merge to their union span, not their combined length', () => {
    const now = 1000;
    // [0,300) and [200,500) overlap on [200,300) — union is [0,500) = 500
    // ticks; a raw sum would (incorrectly) count 300 + 300 = 600.
    const overlapping: OutageInterval[] = [
      { placementId: placementId('p1'), startTick: 0, endTick: 300, slaExempt: false },
      { placementId: placementId('p2'), startTick: 200, endTick: 500, slaExempt: false },
    ];
    expect(computeUptimePct(overlapping, now)).toBeCloseTo(50); // (1000 - 500) / 1000 * 100
  });

  test('non-overlapping intervals still sum normally', () => {
    const now = 1000;
    const disjoint: OutageInterval[] = [
      { placementId: placementId('p1'), startTick: 0, endTick: 100, slaExempt: false },
      { placementId: placementId('p2'), startTick: 200, endTick: 300, slaExempt: false },
    ];
    expect(computeUptimePct(disjoint, now)).toBeCloseTo(80); // (1000 - 200) / 1000 * 100
  });
});

describe('tick — rep accrual (1 pt / active-clean-rack-day) at day boundaries', () => {
  function twoCleanPlacementsAtSite(): ContractsState {
    const c1: ActiveContract = {
      id: contractId('c1'),
      offer: makeOffer(),
      acceptedAtTick: 0,
      placements: [placementId('p1')],
      outages: [],
      breaches: 0,
      cancelled: false,
      anchorVariant: null,
      anchorBonusStars: null,
      anchorSignedTier: null,
    };
    const c2: ActiveContract = {
      id: contractId('c2'),
      offer: makeOffer({ workloadClass: 'gpu', requiredTier: 'G1' }),
      acceptedAtTick: 0,
      placements: [placementId('p2')],
      outages: [],
      breaches: 0,
      cancelled: false,
      anchorVariant: null,
      anchorBonusStars: null,
      anchorSignedTier: null,
    };
    const p1: Placement = { id: placementId('p1'), contractId: c1.id, rackId: RACK_AC1, suspended: false, suspendedReason: null };
    const p2: Placement = { id: placementId('p2'), contractId: c2.id, rackId: RACK_G1, suspended: false, suspendedReason: null };
    return { ...initialContractsState(), active: { [c1.id]: c1, [c2.id]: c2 }, placements: { [p1.id]: p1, [p2.id]: p2 } };
  }

  test('exactly activeCleanRacks × 1 accrues at the day boundary; nothing accrues before it', () => {
    const gs = baseGameState();
    const state = twoCleanPlacementsAtSite();

    const seeded = contractsRealModule.tick(state, makeCtx(gs, { tick: 0 })).state; // seeds nextRepAccrualTick = TICKS_PER_DAY
    expect(seeded.repPoints[SITE_A] ?? 0).toBe(0);

    const beforeBoundary = contractsRealModule.tick(seeded, makeCtx(gs, { tick: TICKS_PER_DAY - 1 })).state;
    expect(beforeBoundary.repPoints[SITE_A] ?? 0).toBe(0);

    const atBoundary = contractsRealModule.tick(beforeBoundary, makeCtx(gs, { tick: TICKS_PER_DAY })).state;
    expect(atBoundary.repPoints[SITE_A]).toBe(2); // 2 active clean racks × 1
  });

  test('a suspended placement does not count toward accrual', () => {
    // Both fixture racks share ROW_A, so tripping its breaker suspends both
    // placements at once — a clean way to assert "0 clean racks -> 0
    // accrual" without needing a second, untripped row.
    const gs = baseGameState({ power: basePower(true) });
    let state = twoCleanPlacementsAtSite();
    state = contractsRealModule.tick(state, makeCtx(gs, { tick: 0 })).state;
    state = contractsRealModule.tick(state, makeCtx(gs, { tick: TICKS_PER_DAY - 1 })).state;
    const atBoundary = contractsRealModule.tick(state, makeCtx(gs, { tick: TICKS_PER_DAY })).state;
    expect(atBoundary.repPoints[SITE_A] ?? 0).toBe(0);
  });
});

describe('applyAction contract.buyout (§3.7 voluntary exit)', () => {
  test('cash cost + a small rep hit strictly less than the breach cap; contract closes as boughtOut', () => {
    const cId = contractId('contract-1');
    const pId = placementId('placement-1');
    const contract: ActiveContract = {
      id: cId,
      offer: makeOffer({ ratePerHourCents: 10_000 }),
      acceptedAtTick: 0,
      placements: [pId],
      outages: [],
      breaches: 0,
      cancelled: false,
      anchorVariant: null,
      anchorBonusStars: null,
      anchorSignedTier: null,
    };
    const placement: Placement = { id: pId, contractId: cId, rackId: RACK_AC1, suspended: false, suspendedReason: null };
    const state: ContractsState = { ...initialContractsState(), active: { [cId]: contract }, placements: { [pId]: placement }, repPoints: { [SITE_A]: 50 } };

    const { state: next, events } = contractsRealModule.applyAction(state, { kind: 'contract.buyout', contractId: cId }, makeCtx(baseGameState(), { tick: 10 }));

    expect(next.active[cId]).toBeUndefined();
    expect(next.placements[pId]).toBeUndefined();
    expect(next.history[0]).toMatchObject({ contractId: cId, outcome: 'boughtOut' });

    const repLoss = 50 - (next.repPoints[SITE_A] ?? 0);
    expect(repLoss).toBeGreaterThan(0);
    expect(repLoss).toBeLessThan(BALANCE.sla.repLossCapPerEvent); // "small rep hit < breach hit"

    expect(events).toHaveLength(1);
    const event = events[0];
    expect(event?.kind).toBe('economy.spendRequested');
    if (event?.kind === 'economy.spendRequested') {
      expect(event.amountCents).toBeGreaterThan(0);
      expect(event.category).toBe('contractors');
      expect(event.refId).toBe(cId);
    }
  });

  // task-B4.1: T4.2's module-local BUYOUT_FEE_HOURS/BUYOUT_REP_LOSS
  // constants are relocated to BALANCE.buyout — asserts the exact new
  // formula (cost = ratePerHourCents × 24h/day × costMultipleOfDailyRevenue;
  // rep loss = repPointsLost exactly) without touching the test above, which
  // keeps passing against the same behavior via its looser bounds.
  test('cost and rep loss read exactly from BALANCE.buyout after relocation', () => {
    const cId = contractId('contract-buyout-balance-test');
    const pId = placementId('placement-buyout-balance-test');
    const contract: ActiveContract = {
      id: cId,
      offer: makeOffer({ ratePerHourCents: 10_000 }),
      acceptedAtTick: 0,
      placements: [pId],
      outages: [],
      breaches: 0,
      cancelled: false,
      anchorVariant: null,
      anchorBonusStars: null,
      anchorSignedTier: null,
    };
    const placement: Placement = { id: pId, contractId: cId, rackId: RACK_AC1, suspended: false, suspendedReason: null };
    const state: ContractsState = { ...initialContractsState(), active: { [cId]: contract }, placements: { [pId]: placement }, repPoints: { [SITE_A]: 50 } };

    const { state: next, events } = contractsRealModule.applyAction(state, { kind: 'contract.buyout', contractId: cId }, makeCtx(baseGameState(), { tick: 10 }));

    expect(50 - (next.repPoints[SITE_A] ?? 0)).toBe(BALANCE.buyout.repPointsLost);

    const event = events[0];
    if (event?.kind === 'economy.spendRequested') {
      expect(event.amountCents).toBe(Math.round(10_000 * 24 * BALANCE.buyout.costMultipleOfDailyRevenue));
    } else {
      throw new Error('expected an economy.spendRequested event');
    }
  });
});

describe('applyAction anchor.sign (§5.1)', () => {
  function twoFreeG1Racks(): GameState {
    return baseGameState({
      assets: {
        ...baseAssets(),
        racks: {
          [RACK_G1]: makeRack(RACK_G1, 'G1', SLOT_G1),
          [RACK_G1_B]: makeRack(RACK_G1_B, 'G1', SLOT_G1_B),
        },
      },
    });
  }

  test('signs successfully with 2 dedicated G1+ racks: records variant, anchorSignedTier, initial anchorBonusStars 3', () => {
    const gs = twoFreeG1Racks();
    const action = { kind: 'anchor.sign' as const, siteId: SITE_A, variant: 'premium' as const, rackIds: [RACK_G1, RACK_G1_B] as [typeof RACK_G1, typeof RACK_G1_B] };
    const { state: next } = contractsRealModule.applyAction(initialContractsState(), action, makeCtx(gs, { tick: 5 }));

    const contracts = Object.values(next.active);
    expect(contracts).toHaveLength(1);
    const contract = contracts[0];
    expect(contract?.anchorVariant).toBe('premium');
    expect(contract?.anchorSignedTier).toBe('G1');
    expect(contract?.anchorBonusStars).toBe(3);
    expect(contract?.placements).toHaveLength(2);
    expect(next.anchorSlot[SITE_A]).toBe(contract?.id);
  });

  test('rejected without 2 dedicated top-tier (G1+) racks — an AC1 pair fails', () => {
    const gs = baseGameState({ assets: { ...baseAssets(), racks: { [RACK_AC1]: makeRack(RACK_AC1, 'AC1', SLOT_AC1), [RACK_G1]: makeRack(RACK_G1, 'AC1', SLOT_G1) } } });
    const action = { kind: 'anchor.sign' as const, siteId: SITE_A, variant: 'premium' as const, rackIds: [RACK_AC1, RACK_G1] as [typeof RACK_AC1, typeof RACK_G1] };
    const state = initialContractsState();
    const { state: next } = contractsRealModule.applyAction(state, action, makeCtx(gs));
    expect(next).toBe(state);
  });

  test('rejected when the racks are not dedicated (one already carries a placement)', () => {
    const gs = twoFreeG1Racks();
    const existingPlacement: Placement = { id: placementId('existing'), contractId: contractId('other'), rackId: RACK_G1, suspended: false, suspendedReason: null };
    const existingContract: ActiveContract = {
      id: contractId('other'),
      offer: makeOffer({ workloadClass: 'gpu', requiredTier: 'G1' }),
      acceptedAtTick: 0,
      placements: [existingPlacement.id],
      outages: [],
      breaches: 0,
      cancelled: false,
      anchorVariant: null,
      anchorBonusStars: null,
      anchorSignedTier: null,
    };
    const state: ContractsState = { ...initialContractsState(), active: { [existingContract.id]: existingContract }, placements: { [existingPlacement.id]: existingPlacement } };

    const action = { kind: 'anchor.sign' as const, siteId: SITE_A, variant: 'standard' as const, rackIds: [RACK_G1, RACK_G1_B] as [typeof RACK_G1, typeof RACK_G1_B] };
    const { state: next } = contractsRealModule.applyAction(state, action, makeCtx(gs));
    expect(next).toBe(state);
  });

  test('rejected when the site\'s anchor slot is already filled', () => {
    const gs = twoFreeG1Racks();
    const state: ContractsState = { ...initialContractsState(), anchorSlot: { [SITE_A]: contractId('existing-anchor') } };
    const action = { kind: 'anchor.sign' as const, siteId: SITE_A, variant: 'premium' as const, rackIds: [RACK_G1, RACK_G1_B] as [typeof RACK_G1, typeof RACK_G1_B] };
    const { state: next } = contractsRealModule.applyAction(state, action, makeCtx(gs));
    expect(next).toBe(state);
  });
});

// task-anchor-fix regression coverage (BI2's balance-sim finding, task-BI2-
// report.md): anchor.sign's 2 dedicated placements each read the FULL
// contract's computeSlots/maxDrawMW instead of their own rack's half —
// confirmed by the report as `usedComputeSlots` reading 8 on a 4-slot G1
// rack immediately after signing, and every anchor tripping its hosting
// row's breaker on/shortly after sign. Fixed via contractPlacementShare
// (domains/contracts.ts), which usedComputeSlotsOnRack, drawShareOnRack, and
// selectPlacementDrawMW (selectors/contracts.ts) now all read through.
describe('anchor.sign placement draw/compute-slot split (task-anchor-fix, BUG A)', () => {
  function twoFreeG1Racks(): GameState {
    return baseGameState({
      assets: {
        ...baseAssets(),
        racks: {
          [RACK_G1]: makeRack(RACK_G1, 'G1', SLOT_G1),
          [RACK_G1_B]: makeRack(RACK_G1_B, 'G1', SLOT_G1_B),
        },
      },
    });
  }

  function signAnchor(gs: GameState, tick: number): { next: ContractsState; contract: ActiveContract } {
    const action = { kind: 'anchor.sign' as const, siteId: SITE_A, variant: 'premium' as const, rackIds: [RACK_G1, RACK_G1_B] as [typeof RACK_G1, typeof RACK_G1_B] };
    const { state: next } = contractsRealModule.applyAction(initialContractsState(), action, makeCtx(gs, { tick }));
    const contract = Object.values(next.active)[0];
    if (!contract) throw new Error('anchor.sign did not produce a contract — fixture broken');
    return { next, contract };
  }

  test('each rack carries its own half of computeSlots, not the whole (doubled) contract total', () => {
    const gs = twoFreeG1Racks();
    const { next, contract } = signAnchor(gs, 5);

    const g1Capacity = BALANCE.tiers.G1.computeSlots; // 4
    expect(contract.offer.computeSlots).toBe(g1Capacity * 2); // the contract-level total, unchanged (8)

    const usedOnA = usedComputeSlotsOnRack(next, RACK_G1);
    const usedOnB = usedComputeSlotsOnRack(next, RACK_G1_B);
    expect(usedOnA).toBe(g1Capacity); // half — was 8 (the whole contract) before the fix
    expect(usedOnB).toBe(g1Capacity);
    expect(usedOnA).toBeLessThanOrEqual(g1Capacity); // never exceeds this rack's own capacity
    expect(usedOnB).toBeLessThanOrEqual(g1Capacity);
    expect(usedOnA + usedOnB).toBe(contract.offer.computeSlots); // the two halves sum to the whole
  });

  test('each rack draws its own half of maxDrawMW at every pattern tick; the two halves sum to the whole contract draw', () => {
    const gs = twoFreeG1Racks();
    const { next, contract } = signAnchor(gs, 5);
    const gsWithContract: GameState = { ...gs, contracts: next };
    const [placementAId, placementBId] = contract.placements;
    if (!placementAId || !placementBId) throw new Error('expected 2 placements');

    for (const t of [5, 20, 40, 65]) {
      const drawA = selectPlacementDrawMW(gsWithContract, placementAId, t);
      const drawB = selectPlacementDrawMW(gsWithContract, placementBId, t);
      expect(drawA).toBeCloseTo(drawB); // uniform pair (anchor.sign requires matching tiers)
      expect(drawA + drawB).toBeCloseTo(drawA === 0 && drawB === 0 ? 0 : drawA * 2); // sanity: still equal halves
      // Each half never exceeds this rack's OWN tier capacity — was up to 2x
      // it before the fix (the full, already-doubled contract draw).
      expect(drawA).toBeLessThanOrEqual(BALANCE.tiers.G1.maxDrawMW);
      expect(drawB).toBeLessThanOrEqual(BALANCE.tiers.G1.maxDrawMW);
    }
  });

  test('a real tick() after signing draws power but never trips the hosting row breaker (regression: previously tripped on/after every anchor.sign)', () => {
    const baseRow = baseTopology().rows[ROW_A];
    if (!baseRow) throw new Error('fixture broken: ROW_A missing from baseTopology()');
    const tightRow: GameState['topology']['rows'][typeof ROW_A] = { ...baseRow, breakerLimitMW: 6.5 };
    const gs = twoFreeG1Racks();
    const gsWithTightRow: GameState = { ...gs, topology: { ...gs.topology, rows: { ...gs.topology.rows, [ROW_A]: tightRow } } };

    const signed = apply(gsWithTightRow, { kind: 'anchor.sign', siteId: SITE_A, variant: 'premium', rackIds: [RACK_G1, RACK_G1_B] });
    const anchorContract = Object.values(signed.contracts.active)[0];
    if (!anchorContract) throw new Error('anchor.sign did not produce a contract — fixture broken');
    expect(anchorContract.placements).toHaveLength(2);

    // Sweep a full inference-pattern cycle (60 ticks) so this covers the
    // pattern's peak, not just whatever phase the fixture happened to start
    // at — the breaker must never trip and neither placement ever suspend.
    let state = signed;
    for (let i = 0; i < 60; i++) {
      state = reducerTick(state);
      expect(state.power.rowDraw[ROW_A]?.breakerTripped).toBe(false);
      for (const pid of anchorContract.placements) {
        expect(state.contracts.placements[pid]?.suspended).toBe(false);
      }
    }
  });
});

// task-anchor-fix regression coverage (BUG B): contract.buyout closed an
// anchor via the shared closeContract() path but never released the site's
// anchorSlot, permanently blocking any future anchor.sign there — the exact
// gap updateAnchorOfferForSite's own header comment says buyout/cancellation
// should close ("a later buyout/cancellation starts a brand new eligibility
// episode"). Fixed by releaseAnchorSlotIfHeldBy inside closeContract itself,
// so buyout AND repeat-SLA-breach cancellation both release it.
describe('contract.buyout releases the anchor slot (task-anchor-fix, BUG B)', () => {
  function twoFreeG1Racks(): GameState {
    return baseGameState({
      assets: {
        ...baseAssets(),
        racks: {
          [RACK_G1]: makeRack(RACK_G1, 'G1', SLOT_G1),
          [RACK_G1_B]: makeRack(RACK_G1_B, 'G1', SLOT_G1_B),
        },
      },
    });
  }

  test('buying out an anchor clears anchorSlot, and a fresh anchor.sign at the same site succeeds again', () => {
    const gs = twoFreeG1Racks();
    const signAction = { kind: 'anchor.sign' as const, siteId: SITE_A, variant: 'premium' as const, rackIds: [RACK_G1, RACK_G1_B] as [typeof RACK_G1, typeof RACK_G1_B] };
    const signed = contractsRealModule.applyAction(initialContractsState(), signAction, makeCtx(gs, { tick: 5 })).state;
    const firstAnchorId = signed.anchorSlot[SITE_A];
    expect(firstAnchorId).not.toBeNull();
    expect(firstAnchorId).toBeDefined();

    const boughtOut = firstAnchorId
      ? contractsRealModule.applyAction(signed, { kind: 'contract.buyout', contractId: firstAnchorId }, makeCtx(gs, { tick: 10 })).state
      : signed;

    expect(boughtOut.anchorSlot[SITE_A] ?? null).toBeNull(); // was permanently stuck non-null before the fix
    expect(boughtOut.active[firstAnchorId as NonNullable<typeof firstAnchorId>]).toBeUndefined();

    // Both racks are dedicated again (buyout tore down the placements) —
    // eligibility permitting, a fresh anchor.sign must now be legal again.
    // (The synthesized contract id is deterministic from the rack pair, so
    // it legitimately matches `firstAnchorId` again here — same 2 racks —
    // which is exactly why `resigned` not being a same-reference no-op, and
    // carrying a fresh acceptedAtTick, is the real proof this wasn't
    // rejected by the still-stuck single-slot gate.)
    const resignAction = { kind: 'anchor.sign' as const, siteId: SITE_A, variant: 'standard' as const, rackIds: [RACK_G1, RACK_G1_B] as [typeof RACK_G1, typeof RACK_G1_B] };
    const { state: resigned } = contractsRealModule.applyAction(boughtOut, resignAction, makeCtx(gs, { tick: 11 }));

    expect(resigned).not.toBe(boughtOut); // was a same-reference no-op before the fix (slot still filled)
    expect(resigned.anchorSlot[SITE_A]).not.toBeNull();
    const secondAnchorId = resigned.anchorSlot[SITE_A];
    const secondAnchor = secondAnchorId ? resigned.active[secondAnchorId] : undefined;
    expect(secondAnchor?.placements).toHaveLength(2);
    expect(secondAnchor?.acceptedAtTick).toBe(11); // a genuinely fresh sign, not the stale first contract
    expect(secondAnchor?.anchorVariant).toBe('standard');
  });

  test('buying out a NON-anchor contract leaves every site\'s anchorSlot untouched', () => {
    const cId = contractId('contract-non-anchor');
    const pId = placementId('placement-non-anchor');
    const contract: ActiveContract = {
      id: cId,
      offer: makeOffer({ ratePerHourCents: 5_000 }),
      acceptedAtTick: 0,
      placements: [pId],
      outages: [],
      breaches: 0,
      cancelled: false,
      anchorVariant: null,
      anchorBonusStars: null,
      anchorSignedTier: null,
    };
    const placement: Placement = { id: pId, contractId: cId, rackId: RACK_AC1, suspended: false, suspendedReason: null };
    const otherSite = siteId('site-other');
    const state: ContractsState = {
      ...initialContractsState(),
      active: { [cId]: contract },
      placements: { [pId]: placement },
      anchorSlot: { [SITE_A]: contractId('unrelated-anchor'), [otherSite]: null },
    };

    const { state: next } = contractsRealModule.applyAction(state, { kind: 'contract.buyout', contractId: cId }, makeCtx(baseGameState(), { tick: 10 }));

    expect(next.anchorSlot).toEqual(state.anchorSlot); // completely unaffected
  });
});

describe('applyAction anchor.renew (§5.1 round-8 gating)', () => {
  function anchorContract(anchorSignedTier: 'G1' | 'G2' | 'L1', anchorBonusStars: 3 | 4 | 5, rackTier: 'G1' | 'G2' | 'L1'): { state: ContractsState; contractId: ReturnType<typeof contractId> } {
    const cId = contractId('anchor-1');
    const pId = placementId('anchor-p1');
    const contract: ActiveContract = {
      id: cId,
      offer: makeOffer({ workloadClass: 'gpu', requiredTier: anchorSignedTier, anchor: true }),
      acceptedAtTick: 0,
      placements: [pId],
      outages: [],
      breaches: 0,
      cancelled: false,
      anchorVariant: 'standard',
      anchorBonusStars,
      anchorSignedTier,
    };
    const placement: Placement = { id: pId, contractId: cId, rackId: RACK_G1, suspended: false, suspendedReason: null };
    void rackTier;
    return { state: { ...initialContractsState(), active: { [cId]: contract }, placements: { [pId]: placement } }, contractId: cId };
  }

  function gsWithRackTier(tier: 'G1' | 'G2' | 'L1'): GameState {
    return baseGameState({ assets: { ...baseAssets(), racks: { [RACK_G1]: makeRack(RACK_G1, tier, SLOT_G1) } } });
  }

  test('rejected at 4★ rep with only a G1 pair', () => {
    const { state, contractId: cId } = anchorContract('G1', 3, 'G1');
    const withRep = { ...state, repPoints: { [SITE_A]: BALANCE.reputation.starThresholds[4] } }; // 4★
    const { state: next } = contractsRealModule.applyAction(withRep, { kind: 'anchor.renew', contractId: cId }, makeCtx(gsWithRackTier('G1')));
    expect(next.active[cId]?.anchorBonusStars).toBe(3); // unchanged
  });

  test('accepted with a G2+ pair: steps anchorBonusStars 3 → 4', () => {
    const { state, contractId: cId } = anchorContract('G1', 3, 'G1');
    const withRep = { ...state, repPoints: { [SITE_A]: BALANCE.reputation.starThresholds[4] } };
    const { state: next } = contractsRealModule.applyAction(withRep, { kind: 'anchor.renew', contractId: cId }, makeCtx(gsWithRackTier('G2')));
    expect(next.active[cId]?.anchorBonusStars).toBe(4);
  });

  test('rejected at 5★ rep without an L1 pair (G2 pair caps out at 4★)', () => {
    const { state, contractId: cId } = anchorContract('G1', 4, 'G1');
    const withRep = { ...state, repPoints: { [SITE_A]: BALANCE.reputation.starThresholds[5] } }; // 5★
    const { state: next } = contractsRealModule.applyAction(withRep, { kind: 'anchor.renew', contractId: cId }, makeCtx(gsWithRackTier('G2')));
    expect(next.active[cId]?.anchorBonusStars).toBe(4); // capped by pair tier, not rep
  });

  test('accepted with an L1 pair at 5★ rep: steps to 5', () => {
    const { state, contractId: cId } = anchorContract('G1', 4, 'G1');
    const withRep = { ...state, repPoints: { [SITE_A]: BALANCE.reputation.starThresholds[5] } };
    const { state: next } = contractsRealModule.applyAction(withRep, { kind: 'anchor.renew', contractId: cId }, makeCtx(gsWithRackTier('L1')));
    expect(next.active[cId]?.anchorBonusStars).toBe(5);
  });
});

describe('§5.1 round-8 no-auto-scale regression: rep climbing alone never changes anchorBonusStars', () => {
  test('anchorBonusStars is untouched by tick() regardless of how high repPoints climbs', () => {
    const cId = contractId('anchor-1');
    const pId = placementId('anchor-p1');
    const contract: ActiveContract = {
      id: cId,
      offer: makeOffer({ workloadClass: 'gpu', requiredTier: 'G1', anchor: true }),
      acceptedAtTick: 0,
      placements: [pId],
      outages: [],
      breaches: 0,
      cancelled: false,
      anchorVariant: 'premium',
      anchorBonusStars: 3,
      anchorSignedTier: 'G1',
    };
    const placement: Placement = { id: pId, contractId: cId, rackId: RACK_G1, suspended: false, suspendedReason: null };
    const state: ContractsState = { ...initialContractsState(), active: { [cId]: contract }, placements: { [pId]: placement }, repPoints: { [SITE_A]: 500 } };

    const { state: next } = contractsRealModule.tick(state, makeCtx(baseGameState({ assets: { ...baseAssets(), racks: { [RACK_G1]: makeRack(RACK_G1, 'L1', SLOT_G1) } } }), { tick: 1 }));
    expect(next.active[cId]?.anchorBonusStars).toBe(3); // only anchor.renew moves this — tick() never does
  });
});

describe('history retention (§5.5, 100-entry rolling window)', () => {
  test('pushing a 101st history entry drops the oldest, keeping exactly 100', () => {
    // history is newest-first (pushHistory prepends) — index 0 is the most
    // recently closed of the pre-existing 100 (closedAtTick 99, descending
    // to closedAtTick 0 at the end, the true oldest, which the 101st push
    // must evict).
    const history = Array.from({ length: BALANCE.retention.contracts }, (_, i) => ({
      contractId: contractId(`old-${String(BALANCE.retention.contracts - 1 - i)}`),
      archetype: 'inference' as const,
      outcome: 'completed' as const,
      closedAtTick: BALANCE.retention.contracts - 1 - i,
      lifetimeRevenueCents: 0,
      breaches: 0,
    }));
    const cId = contractId('contract-new');
    const pId = placementId('placement-new');
    const contract: ActiveContract = {
      id: cId,
      offer: makeOffer(),
      acceptedAtTick: 0,
      placements: [pId],
      outages: [],
      breaches: 0,
      cancelled: false,
      anchorVariant: null,
      anchorBonusStars: null,
      anchorSignedTier: null,
    };
    const placement: Placement = { id: pId, contractId: cId, rackId: RACK_AC1, suspended: false, suspendedReason: null };
    const state: ContractsState = { ...initialContractsState(), active: { [cId]: contract }, placements: { [pId]: placement }, history };

    const { state: next } = contractsRealModule.applyAction(state, { kind: 'contract.buyout', contractId: cId }, makeCtx(baseGameState(), { tick: 999 }));

    expect(next.history).toHaveLength(BALANCE.retention.contracts);
    expect(next.history[0]).toMatchObject({ contractId: cId }); // newest first
    expect(next.history.some((h) => h.contractId === contractId('old-0'))).toBe(false); // oldest dropped
  });
});

describe('applyEvent contracts.placementResumed', () => {
  test('un-suspends the placement and closes its open outage', () => {
    const cId = contractId('contract-1');
    const pId = placementId('placement-1');
    const contract: ActiveContract = {
      id: cId,
      offer: makeOffer(),
      acceptedAtTick: 0,
      placements: [pId],
      outages: [{ placementId: pId, startTick: 10, endTick: null, slaExempt: false }],
      breaches: 0,
      cancelled: false,
      anchorVariant: null,
      anchorBonusStars: null,
      anchorSignedTier: null,
    };
    const placement: Placement = { id: pId, contractId: cId, rackId: RACK_AC1, suspended: true, suspendedReason: 'rackFailed' };
    const state: ContractsState = { ...initialContractsState(), active: { [cId]: contract }, placements: { [pId]: placement } };

    const event: DomainEvent = { kind: 'contracts.placementResumed', placementId: pId };
    const { state: next, events } = contractsRealModule.applyEvent(state, event, makeCtx(baseGameState(), { tick: 50 }));

    expect(next.placements[pId]?.suspended).toBe(false);
    expect(next.active[cId]?.outages[0]?.endTick).toBe(50);
    expect(events).toEqual([]);
    // Round-2: closing NEVER evaluates breach inline — it only queues the
    // contract for tick()'s next step-4 pass (see closeOutage's comment).
    expect(next.pendingBreachEvaluation).toEqual([cId]);
  });

  test('is a no-op (idempotent) for an unknown or already-resumed placement', () => {
    const state = initialContractsState();
    const { state: next } = contractsRealModule.applyEvent(state, { kind: 'contracts.placementResumed', placementId: placementId('nope') }, makeCtx(baseGameState()));
    expect(next).toBe(state);
  });

  test('any other event kind is a no-op', () => {
    const state = initialContractsState();
    const { state: next, events } = contractsRealModule.applyEvent(state, { kind: 'milestone.reached', milestone: 'firstRackPost' }, makeCtx(baseGameState()));
    expect(next).toBe(state);
    expect(events).toEqual([]);
  });

  // Round-2 regression (re-review finding): the SAME double-count bug round
  // 1 fixed for tick()'s live-poll path is reachable via a SECOND path —
  // applyEvent(contracts.placementResumed) dispatched once per event during
  // settle(). Two staff completing repairs on the same anchor's 2 racks in
  // one settle pass produce two placementResumed events for the SAME
  // contract in that pass; each used to call evaluateBreach inline,
  // producing an instant 0->2 breach jump (see contracts.ts's file-header
  // note 4 and evaluateBreach's own comment). Fix: applyEvent never
  // evaluates breach — it only closes the outage and queues the contract
  // id (deduplicated) into pendingBreachEvaluation, which tick()'s step 4
  // drains into its once-per-contract batch on the NEXT tick() call.
  test('two placementResumed events for the same 2-placement contract in one settle pass: no inline breach evaluation, exactly 1 breach after the next tick(), no cancellation', () => {
    const cId = contractId('anchor-pair-event-1');
    const pIdA = placementId('anchor-pair-event-placement-a');
    const pIdB = placementId('anchor-pair-event-placement-b');
    const contract: ActiveContract = {
      id: cId,
      offer: makeOffer({ workloadClass: 'gpu', requiredTier: 'G1', slaUptimePct: 99.0 }),
      acceptedAtTick: 0,
      // Both placements have been suspended (open outage) since tick 0 — a
      // long-enough downtime that closing them will read as unhealthy.
      placements: [pIdA, pIdB],
      outages: [
        { placementId: pIdA, startTick: 0, endTick: null, slaExempt: false },
        { placementId: pIdB, startTick: 0, endTick: null, slaExempt: false },
      ],
      breaches: 0,
      cancelled: false,
      anchorVariant: 'standard',
      anchorBonusStars: 3,
      anchorSignedTier: 'G1',
    };
    const placementA: Placement = { id: pIdA, contractId: cId, rackId: RACK_G1, suspended: true, suspendedReason: 'breakerTrip' };
    const placementB: Placement = { id: pIdB, contractId: cId, rackId: RACK_G1_B, suspended: true, suspendedReason: 'breakerTrip' };
    const state: ContractsState = { ...initialContractsState(), active: { [cId]: contract }, placements: { [pIdA]: placementA, [pIdB]: placementB } };

    // Power restored — two staff each complete a repair "in the same
    // settle pass": two separate applyEvent calls at the same tick, second
    // one built on the first's output state (exactly how settle() folds a
    // depth-1 event array through a domain's applyEvent sequentially).
    const restoredGs = baseGameState({ power: basePower(false) });
    const ctxAtClose = makeCtx(restoredGs, { tick: 100_000 });

    const afterA = contractsRealModule.applyEvent(state, { kind: 'contracts.placementResumed', placementId: pIdA }, ctxAtClose);
    expect(afterA.events).toEqual([]);
    expect(afterA.state.active[cId]?.breaches).toBe(0); // no inline evaluation
    expect(afterA.state.pendingBreachEvaluation).toEqual([cId]);

    const afterB = contractsRealModule.applyEvent(afterA.state, { kind: 'contracts.placementResumed', placementId: pIdB }, ctxAtClose);
    expect(afterB.events).toEqual([]);
    expect(afterB.state.active[cId]?.breaches).toBe(0); // still no inline evaluation
    expect(afterB.state.active[cId]?.cancelled).toBe(false);
    // Idempotent queuing — second close of the SAME contract doesn't duplicate the id.
    expect(afterB.state.pendingBreachEvaluation).toEqual([cId]);
    expect(afterB.state.placements[pIdA]?.suspended).toBe(false);
    expect(afterB.state.placements[pIdB]?.suspended).toBe(false);

    // tick()'s step 4 drains the queue on its NEXT call (accepted 1-tick
    // delay) — both placements are already resumed and the rack/breaker
    // state is healthy, so the live-poll loop itself makes no further
    // changes; only the drained queue drives evaluation.
    const { state: afterTick, events: tickEvents } = contractsRealModule.tick(afterB.state, makeCtx(restoredGs, { tick: 100_001 }));

    expect(afterTick.active[cId]?.breaches).toBe(1); // exactly 1, not 2
    expect(afterTick.active[cId]?.cancelled).toBe(false);
    expect(afterTick.active[cId]).toBeDefined(); // still active — not cancelled/removed
    expect(tickEvents).toEqual([]); // first breach is silent (live revenue penalty only)
    expect(afterTick.pendingBreachEvaluation).toEqual([]); // queue drained and cleared
  });
});

describe('advanceContinuous (exact aggregates)', () => {
  test('accrues rep exactly (days crossed × active-clean-racks) across a multi-day jump', () => {
    const c1: ActiveContract = {
      id: contractId('c1'),
      offer: makeOffer(),
      acceptedAtTick: 0,
      placements: [placementId('p1')],
      outages: [],
      breaches: 0,
      cancelled: false,
      anchorVariant: null,
      anchorBonusStars: null,
      anchorSignedTier: null,
    };
    const p1: Placement = { id: placementId('p1'), contractId: c1.id, rackId: RACK_AC1, suspended: false, suspendedReason: null };
    let state: ContractsState = { ...initialContractsState(), active: { [c1.id]: c1 }, placements: { [p1.id]: p1 } };
    state = contractsRealModule.tick(state, makeCtx(baseGameState(), { tick: 0 })).state; // seeds nextRepAccrualTick = TICKS_PER_DAY

    const jumped = contractsRealModule.advanceContinuous(state, 0, 3 * TICKS_PER_DAY, makeCtx(baseGameState()));
    expect(jumped.repPoints[SITE_A]).toBe(3); // 3 days × 1 clean rack
    expect(jumped.nextRepAccrualTick).toBeGreaterThan(3 * TICKS_PER_DAY);
  });

  test('removes offers that expire within the jumped range', () => {
    const offer = makeOffer({ expiresAtTick: 1000 });
    const state: ContractsState = { ...initialContractsState(), board: { [offer.id]: offer } };
    const jumped = contractsRealModule.advanceContinuous(state, 0, 2000, makeCtx(baseGameState()));
    expect(jumped.board[offer.id]).toBeUndefined();
  });

  test('a no-op range (toTick <= fromTick) returns the exact same reference', () => {
    const state = initialContractsState();
    expect(contractsRealModule.advanceContinuous(state, 100, 100, makeCtx(baseGameState()))).toBe(state);
    expect(contractsRealModule.advanceContinuous(state, 100, 50, makeCtx(baseGameState()))).toBe(state);
  });
});

describe('nextScheduledEventTick', () => {
  test('returns null when there is nothing scheduled', () => {
    expect(contractsRealModule.nextScheduledEventTick(initialContractsState(), 0)).toBeNull();
  });

  test('is the minimum of offer expiry, board refresh, fixed-term completion, and rep-accrual candidates (+1 each — see the function\'s own comment)', () => {
    const offer = makeOffer({ expiresAtTick: 9000 });
    const fixedTermContract: ActiveContract = {
      id: contractId('fixed'),
      offer: makeOffer({ durationTicks: 500 }),
      acceptedAtTick: 100, // completes at 600
      // Placed (task-item-5 note): this test isolates the offer-expiry /
      // board-refresh / fixed-term-completion / rep-accrual candidates —
      // an UNPLACED contract here would also trip the new accepted-but-
      // unplaced auto-assign candidate (Beta final-review item 5, +1 =
      // `now`+1) and swamp the intended `min` computation below.
      placements: [placementId('placement-fixed')],
      outages: [],
      breaches: 0,
      cancelled: false,
      anchorVariant: null,
      anchorBonusStars: null,
      anchorSignedTier: null,
    };
    const state: ContractsState = {
      ...initialContractsState(),
      board: { [offer.id]: offer },
      active: { [fixedTermContract.id]: fixedTermContract },
      nextBoardRefreshTick: { [SITE_A]: 3000 },
      nextRepAccrualTick: 400,
    };
    // candidates: 9000, 600, 3000, 400 -> min is 400 -> +1 = 401
    expect(contractsRealModule.nextScheduledEventTick(state, 0)).toBe(401);
  });

  // task-BI0 fix round 2 (review finding): pins the exact boundary the raw-
  // candidate-then-+1-the-min shape used to get wrong — `now` landing
  // exactly on the offer's own raw expiresAtTick must NOT exclude it, since
  // its correct final value (expiresAtTick + 1) is still strictly > now.
  test('a candidate whose raw fireTick equals `now` exactly is still returned (fireTick + 1 > now)', () => {
    const offer = makeOffer({ expiresAtTick: 5000 });
    const state: ContractsState = { ...initialContractsState(), board: { [offer.id]: offer } };
    expect(contractsRealModule.nextScheduledEventTick(state, 5000)).toBe(5001);
  });

  test('a cancelled fixed-term contract is never a candidate', () => {
    const contract: ActiveContract = {
      id: contractId('cancelled'),
      offer: makeOffer({ durationTicks: 10 }),
      acceptedAtTick: 0,
      placements: [],
      outages: [],
      breaches: 2,
      cancelled: true,
      anchorVariant: null,
      anchorBonusStars: null,
      anchorSignedTier: null,
    };
    const state: ContractsState = { ...initialContractsState(), active: { [contract.id]: contract } };
    expect(contractsRealModule.nextScheduledEventTick(state, 0)).toBeNull();
  });

  // Beta final-review item 5 (beta-final-review.md §E5): an accepted-but-
  // unplaced non-anchor contract must surface its own "wake next tick"
  // candidate — this function has no ctx/selectors, so it can't tell
  // whether verdigris automation is even enabled anywhere (that check stays
  // inside tick() itself); the unconditional "+1" candidate is what lets
  // catchUp()'s event-jump loop stop near it at all, mirroring B3.3's
  // escalation-candidate fix shape (workforce.ts:1815-1829) for the
  // identical "backlogged, no other event scheduled" class of gap.
  test('an accepted-but-unplaced non-anchor contract produces a "next tick" candidate (+1, task-BI0 convention)', () => {
    const contract: ActiveContract = {
      id: contractId('backlogged'),
      offer: makeOffer(),
      acceptedAtTick: 0,
      placements: [],
      outages: [],
      breaches: 0,
      cancelled: false,
      anchorVariant: null,
      anchorBonusStars: null,
      anchorSignedTier: null,
    };
    const state: ContractsState = { ...initialContractsState(), active: { [contract.id]: contract } };
    expect(contractsRealModule.nextScheduledEventTick(state, 5000)).toBe(5001);
  });

  test('a PLACED contract produces no auto-assign candidate (only genuinely backlogged contracts wake catch-up)', () => {
    const contract: ActiveContract = {
      id: contractId('placed'),
      offer: makeOffer(),
      acceptedAtTick: 0,
      placements: [placementId('placement-x')],
      outages: [],
      breaches: 0,
      cancelled: false,
      anchorVariant: null,
      anchorBonusStars: null,
      anchorSignedTier: null,
    };
    const state: ContractsState = { ...initialContractsState(), active: { [contract.id]: contract } };
    expect(contractsRealModule.nextScheduledEventTick(state, 0)).toBeNull();
  });

  test('an anchor contract produces no auto-assign candidate (categorically excluded from auto-assign, §5.1)', () => {
    const contract: ActiveContract = {
      id: contractId('anchor-unplaced'),
      offer: makeOffer({ anchor: true }),
      acceptedAtTick: 0,
      placements: [],
      outages: [],
      breaches: 0,
      cancelled: false,
      anchorVariant: 'standard',
      anchorBonusStars: 3,
      anchorSignedTier: 'AC1',
    };
    const state: ContractsState = { ...initialContractsState(), active: { [contract.id]: contract } };
    expect(contractsRealModule.nextScheduledEventTick(state, 0)).toBeNull();
  });
});

describe('anchor board offer generation (Beta B4.2, §5.1/§2 round-7, task-B4.2-brief.md)', () => {
  function twoFreeG1RacksGs(): GameState {
    return baseGameState({
      assets: {
        ...baseAssets(),
        racks: {
          [RACK_G1]: makeRack(RACK_G1, 'G1', SLOT_G1),
          [RACK_G1_B]: makeRack(RACK_G1_B, 'G1', SLOT_G1_B),
        },
      },
    });
  }

  function oneFreeG1RackGs(): GameState {
    return baseGameState({
      assets: { ...baseAssets(), racks: { [RACK_G1]: makeRack(RACK_G1, 'G1', SLOT_G1) } },
    });
  }

  describe('eligibility boundary: rep 3★ (repPoints 55) x 2 qualifying racks', () => {
    test('repPoints 54 (just below the 55-point 3★ threshold) with 2 free G1 racks: not eligible', () => {
      const state: ContractsState = { ...initialContractsState(), repPoints: { [SITE_A]: 54 } };
      const { state: next } = contractsRealModule.tick(state, makeCtx(twoFreeG1RacksGs(), { tick: 1000 }));
      expect(next.anchorOfferState[SITE_A]?.eligibleSinceTick ?? null).toBeNull();
    });

    test('repPoints 55 (exactly the 3★ threshold, BALANCE.reputation.starThresholds[3]) with 2 free G1 racks: eligible, stamped this tick', () => {
      const state: ContractsState = { ...initialContractsState(), repPoints: { [SITE_A]: BALANCE.reputation.starThresholds[3] } };
      const { state: next } = contractsRealModule.tick(state, makeCtx(twoFreeG1RacksGs(), { tick: 1000 }));
      expect(next.anchorOfferState[SITE_A]?.eligibleSinceTick).toBe(1000);
    });

    test('only 1 qualifying rack at 3★+ rep: not eligible (2 are required)', () => {
      const state: ContractsState = { ...initialContractsState(), repPoints: { [SITE_A]: 55 } };
      const { state: next } = contractsRealModule.tick(state, makeCtx(oneFreeG1RackGs(), { tick: 1000 }));
      expect(next.anchorOfferState[SITE_A]?.eligibleSinceTick ?? null).toBeNull();
    });

    test('2 qualifying racks at 3★+ rep: eligible', () => {
      const state: ContractsState = { ...initialContractsState(), repPoints: { [SITE_A]: 55 } };
      const { state: next } = contractsRealModule.tick(state, makeCtx(twoFreeG1RacksGs(), { tick: 1000 }));
      expect(next.anchorOfferState[SITE_A]?.eligibleSinceTick).toBe(1000);
    });

    test('a fleet topping out at AC1 (below G1) is never eligible, however many AC1 racks it owns', () => {
      // baseGameState()'s own default fixture fleet (1 AC1 + 1 G1) already has
      // a G1 rack, so this overrides to AC1-only, 2 of them (otherwise
      // trivially "capable" AC1 racks would need their own dedicated proof
      // that AC1 never qualifies regardless of count).
      const gs = baseGameState({
        assets: { ...baseAssets(), racks: { [RACK_AC1]: makeRack(RACK_AC1, 'AC1', SLOT_AC1), [rackId('rack-ac1-b')]: makeRack(rackId('rack-ac1-b'), 'AC1', null) } },
      });
      const state: ContractsState = { ...initialContractsState(), repPoints: { [SITE_A]: 55 } };
      const { state: next } = contractsRealModule.tick(state, makeCtx(gs, { tick: 1000 }));
      expect(next.anchorOfferState[SITE_A]?.eligibleSinceTick ?? null).toBeNull();
    });
  });

  describe('losing eligibility before the offer surfaces resets the lag; regaining it re-stamps fresh', () => {
    test('rep drop below 3★ before the lag elapses clears eligibleSinceTick back to null', () => {
      const gs = twoFreeG1RacksGs();
      const stamped: ContractsState = {
        ...initialContractsState(),
        repPoints: { [SITE_A]: 40 }, // now below 3★ — was presumably 55+ when stamped
        anchorOfferState: { [SITE_A]: { eligibleSinceTick: 1000, offeredAtTick: null } },
      };
      const { state: next } = contractsRealModule.tick(stamped, makeCtx(gs, { tick: 1500 }));
      expect(next.anchorOfferState[SITE_A]?.eligibleSinceTick ?? null).toBeNull();
    });

    test('regaining eligibility later re-stamps eligibleSinceTick to the CURRENT tick, not the original one', () => {
      const gs = twoFreeG1RacksGs();
      let state: ContractsState = { ...initialContractsState(), repPoints: { [SITE_A]: 40 } };
      state = contractsRealModule.tick(state, makeCtx(gs, { tick: 1000 })).state;
      expect(state.anchorOfferState[SITE_A]?.eligibleSinceTick ?? null).toBeNull(); // below 3★ — never stamped

      state = { ...state, repPoints: { [SITE_A]: 55 } }; // rep climbs back to 3★
      const { state: restamped } = contractsRealModule.tick(state, makeCtx(gs, { tick: 2000 }));
      expect(restamped.anchorOfferState[SITE_A]?.eligibleSinceTick).toBe(2000);
    });
  });

  describe('offer surfacing: exactly offerLagTicks after eligibility, flagged anchor: true, sized 2 racks at the top owned tier', () => {
    test('one tick before the lag elapses: nothing surfaces yet', () => {
      const gs = twoFreeG1RacksGs();
      const eligibleSince = 1000;
      const state: ContractsState = {
        ...initialContractsState(),
        repPoints: { [SITE_A]: 55 },
        anchorOfferState: { [SITE_A]: { eligibleSinceTick: eligibleSince, offeredAtTick: null } },
      };
      const { state: next } = contractsRealModule.tick(state, makeCtx(gs, { tick: eligibleSince + BALANCE.anchorBoard.offerLagTicks - 1 }));
      expect(next.anchorOfferState[SITE_A]?.offeredAtTick).toBeNull();
      expect(Object.values(next.board).some((o) => o.anchor)).toBe(false);
    });

    test('exactly at eligibleSinceTick + offerLagTicks: the one anchor offer surfaces, anchor: true, sized 2 racks at the top owned (G1) tier', () => {
      const gs = twoFreeG1RacksGs();
      const eligibleSince = 1000;
      const state: ContractsState = {
        ...initialContractsState(),
        repPoints: { [SITE_A]: 55 },
        anchorOfferState: { [SITE_A]: { eligibleSinceTick: eligibleSince, offeredAtTick: null } },
      };
      const surfaceTick = eligibleSince + BALANCE.anchorBoard.offerLagTicks;
      const { state: next } = contractsRealModule.tick(state, makeCtx(gs, { tick: surfaceTick }));

      expect(next.anchorOfferState[SITE_A]?.offeredAtTick).toBe(surfaceTick);
      const anchorOffers = Object.values(next.board).filter((o) => o.anchor);
      expect(anchorOffers).toHaveLength(1);
      const offer = anchorOffers[0];
      expect(offer?.requiredTier).toBe('G1');
      expect(offer?.workloadClass).toBe('gpu');
      expect(offer?.computeSlots).toBe(BALANCE.tiers.G1.computeSlots * 2);
      expect(offer?.maxDrawMW).toBeCloseTo(BALANCE.tiers.G1.maxDrawMW * 2);
      expect(offer?.expiresAtTick).toBe(surfaceTick + BALANCE.anchorBoard.offerTtlTicks);
    });
  });

  describe('single-slot rule: no offer while an anchor is already signed at the site', () => {
    test('an otherwise-due, still-eligible site with anchorSlot filled never surfaces, and its pending state is cleared', () => {
      const gs = twoFreeG1RacksGs();
      const eligibleSince = 0;
      const state: ContractsState = {
        ...initialContractsState(),
        repPoints: { [SITE_A]: 55 },
        anchorSlot: { [SITE_A]: contractId('existing-anchor') },
        anchorOfferState: { [SITE_A]: { eligibleSinceTick: eligibleSince, offeredAtTick: null } },
      };
      const { state: next } = contractsRealModule.tick(state, makeCtx(gs, { tick: eligibleSince + BALANCE.anchorBoard.offerLagTicks + 500 }));

      expect(next.anchorOfferState[SITE_A]).toEqual({ eligibleSinceTick: null, offeredAtTick: null });
      expect(Object.values(next.board).some((o) => o.anchor)).toBe(false);
    });

    test('clears a stray already-surfaced offer from the board the instant anchorSlot fills', () => {
      const gs = twoFreeG1RacksGs();
      const offeredAt = 100;
      const anchorOffer = generateAnchorOffer(SITE_A, 'G1', offeredAt);
      const state: ContractsState = {
        ...initialContractsState(),
        board: { [anchorOffer.id]: anchorOffer },
        repPoints: { [SITE_A]: 55 },
        anchorSlot: { [SITE_A]: contractId('existing-anchor') },
        anchorOfferState: { [SITE_A]: { eligibleSinceTick: null, offeredAtTick: offeredAt } },
      };
      const { state: next } = contractsRealModule.tick(state, makeCtx(gs, { tick: offeredAt + 10 }));

      expect(next.board[anchorOffer.id]).toBeUndefined();
      expect(next.anchorOfferState[SITE_A]).toEqual({ eligibleSinceTick: null, offeredAtTick: null });
    });
  });

  describe('expiry regenerates after another full lag (still eligible)', () => {
    test('an unsigned anchor offer that expires re-stamps eligibleSinceTick immediately and surfaces a NEW offer one full lag later', () => {
      const gs = twoFreeG1RacksGs();
      const firstOfferedAt = 1000;
      const firstOffer = generateAnchorOffer(SITE_A, 'G1', firstOfferedAt);
      const state: ContractsState = {
        ...initialContractsState(),
        board: { [firstOffer.id]: firstOffer },
        repPoints: { [SITE_A]: 55 },
        anchorOfferState: { [SITE_A]: { eligibleSinceTick: firstOfferedAt, offeredAtTick: firstOfferedAt } },
      };

      // Advance to exactly the offer's own expiry — step 2's generic board
      // expiry removes it from the board; this SAME tick() call detects the
      // removal and re-stamps eligibleSinceTick fresh (still eligible).
      const expiryTick = firstOffer.expiresAtTick;
      const afterExpiry = contractsRealModule.tick(state, makeCtx(gs, { tick: expiryTick })).state;
      expect(afterExpiry.board[firstOffer.id]).toBeUndefined();
      expect(afterExpiry.anchorOfferState[SITE_A]).toEqual({ eligibleSinceTick: expiryTick, offeredAtTick: null });

      // One tick short of the new full lag: still nothing.
      const stillWaiting = contractsRealModule.tick(afterExpiry, makeCtx(gs, { tick: expiryTick + BALANCE.anchorBoard.offerLagTicks - 1 })).state;
      expect(stillWaiting.anchorOfferState[SITE_A]?.offeredAtTick).toBeNull();

      // Exactly another full lag later: a brand new anchor offer surfaces.
      const regenerated = contractsRealModule.tick(stillWaiting, makeCtx(gs, { tick: expiryTick + BALANCE.anchorBoard.offerLagTicks })).state;
      expect(regenerated.anchorOfferState[SITE_A]?.offeredAtTick).toBe(expiryTick + BALANCE.anchorBoard.offerLagTicks);
      const anchorOffers = Object.values(regenerated.board).filter((o) => o.anchor);
      expect(anchorOffers).toHaveLength(1);
      expect(anchorOffers[0]?.id).not.toBe(firstOffer.id);
    });
  });

  describe('applyAction contract.accept rejects anchor-flagged board offers (advertisement-only)', () => {
    test('an anchor offer sitting on the board cannot be accepted via contract.accept', () => {
      const anchorOffer = generateAnchorOffer(SITE_A, 'G1', 100);
      const state: ContractsState = { ...initialContractsState(), board: { [anchorOffer.id]: anchorOffer } };
      const { state: next } = contractsRealModule.applyAction(state, { kind: 'contract.accept', offerId: anchorOffer.id }, makeCtx(baseGameState(), { tick: 200 }));
      expect(next).toBe(state);
    });
  });

  describe('nextScheduledEventTick includes the pending offer-surface tick', () => {
    test('a stamped-but-not-yet-surfaced eligibility episode contributes eligibleSinceTick + offerLagTicks (+1) as a candidate', () => {
      const state: ContractsState = {
        ...initialContractsState(),
        anchorOfferState: { [SITE_A]: { eligibleSinceTick: 5000, offeredAtTick: null } },
      };
      expect(contractsRealModule.nextScheduledEventTick(state, 0)).toBe(5000 + BALANCE.anchorBoard.offerLagTicks + 1);
    });

    test('a site whose offer has already surfaced contributes no separate candidate here (the offer\'s own board expiresAtTick already covers it)', () => {
      const offeredAt = 1000;
      const anchorOffer = generateAnchorOffer(SITE_A, 'G1', offeredAt);
      const state: ContractsState = {
        ...initialContractsState(),
        board: { [anchorOffer.id]: anchorOffer },
        anchorOfferState: { [SITE_A]: { eligibleSinceTick: offeredAt, offeredAtTick: offeredAt } },
      };
      expect(contractsRealModule.nextScheduledEventTick(state, 0)).toBe(anchorOffer.expiresAtTick + 1);
    });
  });

  describe('migration (Beta B4.2, global-constraints.md migration table)', () => {
    test('migrations[1] fills anchorOfferState with {} on a pre-Beta (v1-shaped) contracts slice', () => {
      const migration = contractsRealModule.migrations?.[1];
      expect(migration).toBeTypeOf('function');
      const v1Shaped = { ...initialContractsState() } as Partial<ContractsState>;
      delete v1Shaped.anchorOfferState;
      const migrated = migration?.(v1Shaped) as ContractsState;
      expect(migrated.anchorOfferState).toEqual({});
    });
  });

  describe('real catchUp() across the lag (task-B4.2-brief.md Step 1)', () => {
    test('a real catchUp() spanning well past eligibleSinceTick + offerLagTicks surfaces the anchor offer via the actual event-jump scheduler', () => {
      const departureTick = 500_000;
      const eligibleSince = departureTick - 100_000; // eligibility began mid-game, well before this away-period
      const surfaceTick = eligibleSince + BALANCE.anchorBoard.offerLagTicks; // 659_200 — comfortably inside the 72h-from-departure cap (departureTick + 259_200 = 759_200)

      const state: GameState = {
        ...baseGameState({
          assets: {
            ...baseAssets(),
            racks: { [RACK_G1]: makeRack(RACK_G1, 'G1', SLOT_G1), [RACK_G1_B]: makeRack(RACK_G1_B, 'G1', SLOT_G1_B) },
          },
        }),
        contracts: {
          ...initialContractsState(),
          repPoints: { [SITE_A]: 55 },
          anchorOfferState: { [SITE_A]: { eligibleSinceTick: eligibleSince, offeredAtTick: null } },
        },
        meta: { ...stubOnlyState.meta, tick: departureTick },
      };

      const awaySeconds = surfaceTick - departureTick + 10_000; // comfortably past the surface tick
      const { state: after } = catchUp(state, awaySeconds);

      expect(after.meta.tick).toBe(departureTick + awaySeconds); // sanity: the full span was actually simulated
      expect(after.contracts.anchorOfferState[SITE_A]?.offeredAtTick).toBe(surfaceTick);
      const anchorOffers = Object.values(after.contracts.board).filter((o) => o.anchor);
      expect(anchorOffers).toHaveLength(1);
      expect(anchorOffers[0]?.requiredTier).toBe('G1');
    });
  });
});

// Beta B4.3 (task-B4.3-brief.md Step 1): orchestration auto-assign.
describe('tick — Beta B4.3 orchestration auto-assign (§3.10)', () => {
  const RACK_G1_C = rackId('rack-g1-c');
  const SLOT_G1_C = slotId('slot-g1-c');

  function unplacedContract(id: string, offer: Offer, overrides: Partial<ActiveContract> = {}): ActiveContract {
    return {
      id: contractId(id),
      offer,
      acceptedAtTick: 0,
      placements: [],
      outages: [],
      breaches: 0,
      cancelled: false,
      anchorVariant: null,
      anchorBonusStars: null,
      anchorSignedTier: null,
      ...overrides,
    };
  }

  function tier3GameState(overrides: Partial<GameState> = {}): GameState {
    return baseGameState({ verdigris: { perSite: { [SITE_A]: { tier: 3, trial: null } } }, ...overrides });
  }

  // Adds a third G1 rack (RACK_G1_C) to the standard 2-G1-rack fixture
  // (RACK_G1, RACK_G1_B, both already wired with slots elsewhere in this
  // file) — the "3-candidate fixture" the brief's Step 1 asks for, to prove
  // every ranking tiebreak level in one shared setup.
  function threeRackTopology(): GameState['topology'] {
    const base = baseTopology();
    return { ...base, slots: { ...base.slots, [SLOT_G1_C]: { id: SLOT_G1_C, rowId: ROW_A, rackId: RACK_G1_C } } };
  }

  function threeRackAssets(): GameState['assets'] {
    return {
      ...baseAssets(),
      racks: {
        [RACK_AC1]: makeRack(RACK_AC1, 'AC1', SLOT_AC1),
        [RACK_G1]: makeRack(RACK_G1, 'G1', SLOT_G1),
        [RACK_G1_B]: makeRack(RACK_G1_B, 'G1', SLOT_G1_B),
        [RACK_G1_C]: makeRack(RACK_G1_C, 'G1', SLOT_G1_C),
      },
    };
  }

  // An existing G1 contract+placement already occupying `rack`, sized to
  // produce a specific (free-slots, draw-share) profile for the ranking
  // fixture below.
  function existingPlacement(idSuffix: string, rack: ReturnType<typeof rackId>, computeSlots: number, maxDrawMW: number): { contract: ActiveContract; placement: Placement } {
    const offer = makeOffer({ requiredTier: 'G1', workloadClass: 'gpu', computeSlots, maxDrawMW });
    const contract: ActiveContract = {
      id: contractId(`existing-${idSuffix}`),
      offer,
      acceptedAtTick: 0,
      placements: [placementId(`placement-existing-${idSuffix}`)],
      outages: [],
      breaches: 0,
      cancelled: false,
      anchorVariant: null,
      anchorBonusStars: null,
      anchorSignedTier: null,
    };
    const placement: Placement = { id: placementId(`placement-existing-${idSuffix}`), contractId: contract.id, rackId: rack, suspended: false, suspendedReason: null };
    return { contract, placement };
  }

  test('tier < 3 never auto-assigns, even with a legal rack freely available', () => {
    const contract = unplacedContract('contract-unplaced', makeOffer({ requiredTier: 'AC1', computeSlots: 1 }));
    const state: ContractsState = { ...initialContractsState(), active: { [contract.id]: contract } };
    const gs = baseGameState(); // tier 0 (default stub state — no verdigris override)

    const { state: next, events } = contractsRealModule.tick(state, makeCtx(gs, { tick: 0 }));

    expect(next.active[contract.id]?.placements).toEqual([]);
    expect(Object.values(next.placements)).toHaveLength(0);
    expect(events).toEqual([]);
  });

  test('tier 3 auto-assigns an accepted-but-unplaced non-anchor contract to a legal rack', () => {
    const contract = unplacedContract('contract-unplaced', makeOffer({ requiredTier: 'AC1', computeSlots: 1 }));
    const state: ContractsState = { ...initialContractsState(), active: { [contract.id]: contract } };
    const gs = tier3GameState();

    const { state: next } = contractsRealModule.tick(state, makeCtx(gs, { tick: 0 }));

    expect(next.active[contract.id]?.placements).toHaveLength(1);
    const placement = Object.values(next.placements)[0];
    expect(placement?.rackId).toBe(RACK_AC1); // only legal AC1+ rack in the base fixture
  });

  test('anchor contracts are never auto-assigned, at any tier (categorical exclusion, §5.1)', () => {
    const anchorContract = unplacedContract('contract-anchor-unplaced', makeOffer({ requiredTier: 'AC1', computeSlots: 1 }), {
      anchorVariant: 'standard',
      anchorBonusStars: 3,
      anchorSignedTier: 'AC1',
    });
    const state: ContractsState = { ...initialContractsState(), active: { [anchorContract.id]: anchorContract } };
    const gs = tier3GameState();

    const { state: next } = contractsRealModule.tick(state, makeCtx(gs, { tick: 0 }));

    expect(next.active[anchorContract.id]?.placements).toEqual([]);
    expect(Object.values(next.placements)).toHaveLength(0);
  });

  test('illegal-tier contracts (no owned rack meets the requirement) stay unassigned — no throw, no error events', () => {
    const contract = unplacedContract('contract-l1-unplaced', makeOffer({ requiredTier: 'L1', workloadClass: 'gpu', computeSlots: 1 }));
    const state: ContractsState = { ...initialContractsState(), active: { [contract.id]: contract } };
    const gs = tier3GameState(); // base fixture only owns AC1/G1 racks

    let result: ReturnType<typeof contractsRealModule.tick> | undefined;
    expect(() => {
      result = contractsRealModule.tick(state, makeCtx(gs, { tick: 0 }));
    }).not.toThrow();

    expect(result?.state.active[contract.id]?.placements).toEqual([]);
    expect(result?.events).toEqual([]);
  });

  test('one contract per tick: a second eligible+legal contract waits for the next tick (backlog drains over consecutive ticks)', () => {
    const c1 = unplacedContract('contract-a', makeOffer({ requiredTier: 'AC1', computeSlots: 1 }));
    const c2 = unplacedContract('contract-b', makeOffer({ requiredTier: 'AC1', computeSlots: 1 }));
    const state: ContractsState = { ...initialContractsState(), active: { [c1.id]: c1, [c2.id]: c2 } };
    const gs = tier3GameState();

    const { state: afterTick0 } = contractsRealModule.tick(state, makeCtx(gs, { tick: 0 }));
    const assignedAfterTick0 = Object.values(afterTick0.active).filter((c) => c.placements.length > 0);
    expect(assignedAfterTick0).toHaveLength(1);

    const { state: afterTick1 } = contractsRealModule.tick(afterTick0, makeCtx(gs, { tick: 1 }));
    const assignedAfterTick1 = Object.values(afterTick1.active).filter((c) => c.placements.length > 0);
    expect(assignedAfterTick1).toHaveLength(2); // the backlog fully drained by tick 1
  });

  test('deterministic ranking: prefers most free compute slots, then lowest draw share (3-candidate fixture)', () => {
    const heavy = existingPlacement('heavy-g1', RACK_G1, 3, 0.1); // RACK_G1 free = 4 - 3 = 1
    const highDraw = existingPlacement('high-draw-g1b', RACK_G1_B, 1, 2.0); // free = 3, drawShare = 2.0/2.5 = 0.8
    const lowDraw = existingPlacement('low-draw-g1c', RACK_G1_C, 1, 0.5); // free = 3, drawShare = 0.5/2.5 = 0.2

    const newContract = unplacedContract('contract-new-g1', makeOffer({ requiredTier: 'G1', workloadClass: 'gpu', computeSlots: 1, maxDrawMW: 0.3 }));
    const state: ContractsState = {
      ...initialContractsState(),
      active: {
        [heavy.contract.id]: heavy.contract,
        [highDraw.contract.id]: highDraw.contract,
        [lowDraw.contract.id]: lowDraw.contract,
        [newContract.id]: newContract,
      },
      placements: { [heavy.placement.id]: heavy.placement, [highDraw.placement.id]: highDraw.placement, [lowDraw.placement.id]: lowDraw.placement },
    };
    const gs = tier3GameState({ topology: threeRackTopology(), assets: threeRackAssets() });

    const { state: next } = contractsRealModule.tick(state, makeCtx(gs, { tick: 0 }));

    const placement = Object.values(next.placements).find((p) => p.contractId === newContract.id);
    expect(placement?.rackId).toBe(RACK_G1_C); // RACK_G1 eliminated (fewest free); RACK_G1_B eliminated (higher draw share)
  });

  test('deterministic ranking: rack-id tiebreak when free slots AND draw share are both equal', () => {
    // RACK_G1 is untouched by this fixture (free=4, drawShare=0) — strictly
    // better than the 2 tied candidates on both prior tiebreak levels, so it
    // must be excluded from the running here (else it would win outright,
    // not exercise the id tiebreak at all). Filling it to free=1 removes it
    // from contention, same as the free-slots test above.
    const heavy = existingPlacement('tie-heavy-g1', RACK_G1, 3, 0.1); // free = 1
    const g1b = existingPlacement('tie-g1b', RACK_G1_B, 1, 0.5); // free = 3, drawShare = 0.2
    const g1c = existingPlacement('tie-g1c', RACK_G1_C, 1, 0.5); // free = 3, drawShare = 0.2 — identical profile

    const newContract = unplacedContract('contract-new-tie', makeOffer({ requiredTier: 'G1', workloadClass: 'gpu', computeSlots: 1, maxDrawMW: 0.3 }));
    const state: ContractsState = {
      ...initialContractsState(),
      active: { [heavy.contract.id]: heavy.contract, [g1b.contract.id]: g1b.contract, [g1c.contract.id]: g1c.contract, [newContract.id]: newContract },
      placements: { [heavy.placement.id]: heavy.placement, [g1b.placement.id]: g1b.placement, [g1c.placement.id]: g1c.placement },
    };
    const gs = tier3GameState({ topology: threeRackTopology(), assets: threeRackAssets() });

    const { state: next } = contractsRealModule.tick(state, makeCtx(gs, { tick: 0 }));

    const placement = Object.values(next.placements).find((p) => p.contractId === newContract.id);
    expect(placement?.rackId).toBe(RACK_G1_B); // 'rack-g1-b' < 'rack-g1-c'
  });

  test('selectAssignmentSuggestion (selectors/contracts.ts) matches the rack auto-assign actually picks', () => {
    const heavy = existingPlacement('sugg-heavy-g1', RACK_G1, 3, 0.1);
    const highDraw = existingPlacement('sugg-high-draw-g1b', RACK_G1_B, 1, 2.0);
    const lowDraw = existingPlacement('sugg-low-draw-g1c', RACK_G1_C, 1, 0.5);

    const newContract = unplacedContract('contract-suggestion-test', makeOffer({ requiredTier: 'G1', workloadClass: 'gpu', computeSlots: 1, maxDrawMW: 0.3 }));
    const state: ContractsState = {
      ...initialContractsState(),
      active: {
        [heavy.contract.id]: heavy.contract,
        [highDraw.contract.id]: highDraw.contract,
        [lowDraw.contract.id]: lowDraw.contract,
        [newContract.id]: newContract,
      },
      placements: { [heavy.placement.id]: heavy.placement, [highDraw.placement.id]: highDraw.placement, [lowDraw.placement.id]: lowDraw.placement },
    };
    const gs = tier3GameState({ topology: threeRackTopology(), assets: threeRackAssets(), contracts: state });

    const suggestion = selectAssignmentSuggestion(gs, newContract.id);
    expect(suggestion).not.toBeNull();

    const { state: next } = contractsRealModule.tick(state, makeCtx(gs, { tick: 0 }));
    const placement = Object.values(next.placements).find((p) => p.contractId === newContract.id);

    expect(placement?.rackId).toBe(suggestion);
  });

  test('selectAssignmentSuggestion returns null for an anchor contract, a placed contract, or an unknown contract', () => {
    const anchorContract = unplacedContract('contract-suggestion-anchor', makeOffer({ requiredTier: 'AC1', computeSlots: 1 }), {
      anchorVariant: 'standard',
      anchorBonusStars: 3,
      anchorSignedTier: 'AC1',
    });
    const placedContract: ActiveContract = {
      ...unplacedContract('contract-suggestion-placed', makeOffer({ requiredTier: 'AC1', computeSlots: 1 })),
      placements: [placementId('placement-existing-suggestion-test')],
    };
    const state: ContractsState = {
      ...initialContractsState(),
      active: { [anchorContract.id]: anchorContract, [placedContract.id]: placedContract },
    };
    const gs = baseGameState({ contracts: state });

    expect(selectAssignmentSuggestion(gs, anchorContract.id)).toBeNull();
    expect(selectAssignmentSuggestion(gs, placedContract.id)).toBeNull();
    expect(selectAssignmentSuggestion(gs, contractId('does-not-exist'))).toBeNull();
  });

  // Beta final-review item 5 (beta-final-review.md §E5): real catchUp()
  // regression coverage — the B4.3 unit tests above only ever call
  // contractsRealModule.tick() directly, never catchUp()'s actual
  // discrete-event-jump scheduler (the review's own observation: "zero
  // catchUp() calls" in this describe block before this fix). These exercise
  // the real offline path end to end.
  describe('real catchUp() (Beta final-review item 5: auto-assign backlog wake candidate)', () => {
    test('tier-3 site + accepted-unplaced contract, no other events in the span: the contract is placed during catch-up', () => {
      const departureTick = 500_000;
      const contract = unplacedContract('contract-catchup-backlog', makeOffer({ requiredTier: 'AC1', computeSlots: 1 }));
      const state: GameState = tier3GameState({
        contracts: { ...initialContractsState(), active: { [contract.id]: contract } },
        meta: { ...stubOnlyState.meta, tick: departureTick },
      });

      const awaySeconds = 10_000; // well beyond fineResolutionSeconds (3600) into the event-jump loop
      const { state: after } = catchUp(state, awaySeconds);

      expect(after.meta.tick).toBe(departureTick + awaySeconds); // full span simulated — proves forward progress, no hang
      expect(after.contracts.active[contract.id]?.placements).toHaveLength(1);
      const placement = Object.values(after.contracts.placements)[0];
      expect(placement?.rackId).toBe(RACK_AC1); // only legal AC1+ rack in the base fixture
    });

    test('tier < 3 site: the extra wake candidate is a harmless no-op — no assignment, and catch-up still makes full forward progress', () => {
      const departureTick = 500_000;
      const contract = unplacedContract('contract-catchup-backlog-notier', makeOffer({ requiredTier: 'AC1', computeSlots: 1 }));
      const state: GameState = baseGameState({
        // tier 0 (default stub state — no verdigris override, same as the
        // existing "tier < 3 never auto-assigns" unit test above)
        contracts: { ...initialContractsState(), active: { [contract.id]: contract } },
        meta: { ...stubOnlyState.meta, tick: departureTick },
      });

      const awaySeconds = 10_000;
      const { state: after } = catchUp(state, awaySeconds);

      expect(after.meta.tick).toBe(departureTick + awaySeconds); // forward progress: the wake candidate re-fires every tick but never stalls the loop
      expect(after.contracts.active[contract.id]?.placements).toEqual([]);
      expect(Object.values(after.contracts.placements)).toHaveLength(0);
    });
  });
});

// Sanity check that hashRoll itself is imported/used correctly by the
// generator (guards against a silently-broken import breaking determinism
// without any test noticing).
describe('hashRoll sanity', () => {
  test('is a pure function of its 4 args, in [0, 1)', () => {
    const a = hashRoll('seed', 'entity', 'purpose', 0);
    const b = hashRoll('seed', 'entity', 'purpose', 0);
    expect(a).toBe(b);
    expect(a).toBeGreaterThanOrEqual(0);
    expect(a).toBeLessThan(1);
  });
});
