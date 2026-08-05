// T4.3 named tests (task-T4.3-brief.md) — real EconomyState/module behavior:
// revenue/opex accrual, the margin-floor structural check, the
// economy.spendRequested handshake (online-always-authorizes vs.
// offline-hard-rejects, the credit addendum, R11 fleet-wide cap), the
// indexed repairs/maintenance floor, §5.3 negative-cash-interval tracking
// and forced abandonment (incl. the named starter-room 21-day exemption),
// daily lease/salary postings, monthly P&L rollup + envelope recompute,
// budget.setEnvelope validation, advanceContinuous exact aggregates, and
// nextScheduledEventTick.
//
// Cross-domain fixture data (a starter room, a rack fleet) is built as
// plain object literals typed via GameState['topology']/GameState['assets']
// rather than importing another domain's __fixtures__/types — construction.test.ts
// and verdigris.test.ts (domains/**-scoped, same allow-list) establish that
// precedent: no existing domain test file imports another domain's fixture.
import { describe, expect, test } from 'vitest';
import { BALANCE } from '../balance';
import type { DomainEvent } from '../domain-events';
import type { TickContext } from '../domain-module';
import type { EnvelopeCategory } from '../domain-types';
import { stubOnlyState } from '../fixtures/gameState.stubOnly';
import { initialWorkforceState } from './workforce';
import { placementId, rackId, roomId, siteId, staffId } from '../ids';
import type { StaffId } from '../ids';
import { makeRng } from '../prng';
import { selectorBag } from '../selectors';
import { selectEffectiveEnvelopeCap } from '../selectors/economy';
import { TICKS_PER_DAY } from '../sim-time';
import type { GameState } from '../types';
import { contractsRealisticState } from './__fixtures__/contracts.realistic';
import { TICKS_PER_MONTH, economyRealModule, initialEconomyState, type EconomyState } from './economy';

// Hand-assembled rather than reducer.ts's makeTickContext — a domain file
// (and its test) only gets the allow-listed imports (global-constraints.md);
// @core/reducer is not one of them (same pattern as verdigris.test.ts).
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

const ZEROED_SPEND: Record<EnvelopeCategory, number> = {
  repairs: 0,
  maintenance: 0,
  freight: 0,
  contractors: 0,
  capex: 0,
  salaries: 0,
};

const SITE_A = siteId('site-a');
const ROOM_STARTER = roomId('room-starter');

// A minimal GameState carrying one active leased starter room — self-
// contained plain data (see file header), not topology.realistic.
const gameStateWithStarterRoom: GameState = {
  ...stubOnlyState,
  topology: {
    sites: { [SITE_A]: { id: SITE_A, name: 'Site A', feedCapacityMW: 30, feedUpgradesPurchased: 0 } },
    rooms: {
      [ROOM_STARTER]: {
        id: ROOM_STARTER,
        siteId: SITE_A,
        acquisition: 'leased',
        leasePerDayCents: 15_000,
        floorPositions: 10,
        status: 'active',
        openedAtTick: 0,
        isStarterRoom: true,
        // Room's own facility power pool (topology.ts, review round 1 fix
        // / T2.2-T2.3 review) — not exercised by economy's own tests,
        // generous/non-constraining default.
        facilityFeedCapacityMW: 1000,
      },
    },
    rows: {},
    slots: {},
  },
};

// A GameState carrying the T4.1 contracts fixture (3 active, unsuspended
// placements with known multipliers) — used to prove tick()/
// advanceContinuous compute revenue via the exact same selector calls, not
// to assert a specific hand-derived cent value.
const gameStateWithContracts: GameState = { ...stubOnlyState, contracts: contractsRealisticState };

// T4.3 FOLLOW-UP ROUND (contract-deltas.md): a second, NON-starter leased
// room, alongside the starter room — proves dailyLeaseCents/
// applyNegativeCashTracking reach every leased room fleet-wide
// (selectLeasedRooms), not just the starter room the original T4.3 body
// was limited to.
const ROOM_SECOND = roomId('room-second');
const gameStateWithTwoLeasedRooms: GameState = {
  ...stubOnlyState,
  topology: {
    sites: { [SITE_A]: { id: SITE_A, name: 'Site A', feedCapacityMW: 30, feedUpgradesPurchased: 0 } },
    rooms: {
      [ROOM_STARTER]: {
        id: ROOM_STARTER,
        siteId: SITE_A,
        acquisition: 'leased',
        leasePerDayCents: 15_000,
        floorPositions: 10,
        status: 'active',
        openedAtTick: 0,
        isStarterRoom: true,
        facilityFeedCapacityMW: 1000,
      },
      [ROOM_SECOND]: {
        id: ROOM_SECOND,
        siteId: SITE_A,
        acquisition: 'leased',
        leasePerDayCents: 22_000,
        floorPositions: 10,
        status: 'active',
        openedAtTick: 0,
        isStarterRoom: false,
        facilityFeedCapacityMW: 1000,
      },
    },
    rows: {},
    slots: {},
  },
};

describe('EconomyState', () => {
  test('initialEconomyState starts at BALANCE.startingCashCents with one open month (index 0) and zeroed spend', () => {
    const state = initialEconomyState();
    expect(state.cashCents).toBe(BALANCE.startingCashCents);
    expect(state.trailing30dRevenueCents).toBe(0);
    expect(state.negativeCashSinceTick).toBeNull();
    expect(state.plHistory).toEqual([
      { monthIndex: 0, revenueCents: 0, powerCents: 0, leasesCents: 0, salariesCents: 0, maintenanceCents: 0, repairsCents: 0, freightCents: 0, contractorCents: 0, depreciationCents: 0, drPaymentsCents: 0 },
    ]);
    expect(state.spendThisMonthCents).toEqual(ZEROED_SPEND);
  });

  test('all 6 envelope categories are present, shares sum to 1.0', () => {
    const state = initialEconomyState();
    const categories: EnvelopeCategory[] = ['repairs', 'maintenance', 'freight', 'contractors', 'capex', 'salaries'];
    expect(Object.keys(state.envelopes).sort()).toEqual([...categories].sort());
    const sum = categories.reduce((total, category) => total + state.envelopes[category].shareOfFleetTrailing30dRevenue, 0);
    expect(sum).toBeCloseTo(1.0);
  });
});

describe('margin-floor structural check (§5.1/§8.4: multiplier > 1 ⇒ revenue > power cost)', () => {
  const baseMultipliers = [
    BALANCE.marginMultiplier.cpuClassAtAC1,
    BALANCE.marginMultiplier.G1,
    BALANCE.marginMultiplier.G2,
    BALANCE.marginMultiplier.L1,
  ];
  const anchorStarTiers = [3, 4, 5] as const;
  const drawMW = 2.5; // representative, arbitrary draw

  function revenueCentsFor(multiplier: number): number {
    return (drawMW * BALANCE.powerRateCentsPerMWh * multiplier) / 3600;
  }
  function powerCostCents(): number {
    return (drawMW * BALANCE.powerRateCentsPerMWh) / 3600;
  }

  test('every base tier multiplier alone is > 1, so revenue > power cost for the same draw', () => {
    for (const base of baseMultipliers) {
      expect(base).toBeGreaterThan(1);
      expect(revenueCentsFor(base)).toBeGreaterThan(powerCostCents());
    }
  });

  test('every base tier + training premium is > 1', () => {
    for (const base of baseMultipliers) {
      const multiplier = base * (1 + BALANCE.trainingPremium);
      expect(multiplier).toBeGreaterThan(1);
      expect(revenueCentsFor(multiplier)).toBeGreaterThan(powerCostCents());
    }
  });

  test('every base tier + every anchor bonus star tier (premium and standard variant) is > 1', () => {
    for (const base of baseMultipliers) {
      for (const stars of anchorStarTiers) {
        const premium = base + BALANCE.anchorBonus[stars];
        const standard = premium + BALANCE.anchorStandardVariantDelta;
        expect(premium).toBeGreaterThan(1);
        expect(standard).toBeGreaterThan(1);
        expect(revenueCentsFor(premium)).toBeGreaterThan(powerCostCents());
        expect(revenueCentsFor(standard)).toBeGreaterThan(powerCostCents());
      }
    }
  });
});

describe('tick — revenue/power-opex accrual', () => {
  test('a tick with no placements and no draw returns the exact same reference (nothing to accrue)', () => {
    const state = initialEconomyState();
    const { state: next, events } = economyRealModule.tick(state, makeCtx(stubOnlyState, { tick: 1 }));
    expect(next).toBe(state);
    expect(events).toEqual([]);
  });

  test('revenue accrues from every active, unsuspended contracts placement via the exact selector formula', () => {
    const state = initialEconomyState();
    const ctx = makeCtx(gameStateWithContracts, { tick: 500 });

    let expectedRevenue = 0;
    for (const placement of selectorBag.contracts.selectActivePlacements(gameStateWithContracts)) {
      if (placement.suspended) continue;
      const drawMW = selectorBag.contracts.selectPlacementDrawMW(gameStateWithContracts, placement.id, 500);
      const multiplier = selectorBag.contracts.selectRevenueMultiplier(gameStateWithContracts, placement.contractId);
      expectedRevenue += (drawMW * BALANCE.powerRateCentsPerMWh * multiplier) / 3600;
    }
    expectedRevenue = Math.round(expectedRevenue);

    const { state: next } = economyRealModule.tick(state, ctx);
    expect(next.cashCents).toBe(state.cashCents + expectedRevenue);
    expect(next.plHistory[0]?.revenueCents).toBe(expectedRevenue);
  });

  test('a suspended placement contributes no revenue', () => {
    const placement1 = contractsRealisticState.placements[placementId('placement-1')];
    if (!placement1) throw new Error('fixture missing placement-1');
    const suspended = {
      ...contractsRealisticState,
      placements: {
        ...contractsRealisticState.placements,
        [placement1.id]: { ...placement1, suspended: true },
      },
    };
    const gs: GameState = { ...stubOnlyState, contracts: suspended };
    const ctxSuspended = makeCtx(gs, { tick: 500 });
    const ctxAllActive = makeCtx(gameStateWithContracts, { tick: 500 });

    const state = initialEconomyState();
    const { state: withSuspended } = economyRealModule.tick(state, ctxSuspended);
    const { state: withAllActive } = economyRealModule.tick(state, ctxAllActive);

    expect(withSuspended.cashCents).toBeLessThan(withAllActive.cashCents);
  });

  test('offlineRateMultiplier scales revenue (§3.2 offline accrual curve)', () => {
    const state = initialEconomyState();
    const fullRate = economyRealModule.tick(state, makeCtx(gameStateWithContracts, { tick: 500, offlineRateMultiplier: 1.0 }));
    const halfRate = economyRealModule.tick(state, makeCtx(gameStateWithContracts, { tick: 500, offlineRateMultiplier: 0.5 }));
    const zeroRate = economyRealModule.tick(state, makeCtx(gameStateWithContracts, { tick: 500, offlineRateMultiplier: 0 }));

    const fullDelta = fullRate.state.cashCents - state.cashCents;
    const halfDelta = halfRate.state.cashCents - state.cashCents;
    expect(fullDelta).toBeGreaterThan(0);
    expect(halfDelta).toBeCloseTo(fullDelta / 2, -1); // rounding tolerance
    expect(zeroRate.state.cashCents).toBe(state.cashCents);
  });
});

describe('daily lease + salary opex postings (day boundaries)', () => {
  test('no charge on a tick that is not a day boundary', () => {
    const state = initialEconomyState();
    const { state: next } = economyRealModule.tick(state, makeCtx(gameStateWithStarterRoom, { tick: TICKS_PER_DAY - 1 }));
    expect(next).toBe(state);
  });

  test('lease is charged exactly at a day-boundary tick', () => {
    const state = initialEconomyState();
    const { state: next } = economyRealModule.tick(state, makeCtx(gameStateWithStarterRoom, { tick: TICKS_PER_DAY }));
    expect(next.cashCents).toBe(state.cashCents - 15_000);
    expect(next.plHistory[0]?.leasesCents).toBe(15_000);
  });

  test('no lease charge on the same tick without a starter room present', () => {
    const state = initialEconomyState();
    const { state: next } = economyRealModule.tick(state, makeCtx(stubOnlyState, { tick: TICKS_PER_DAY }));
    expect(next).toBe(state);
  });

  // FIXED (task-B4.4-brief.md): dailySalaryCents now sums selectAllStaff's
  // full roster rather than reading only selectFounder — this proves the
  // switch didn't reintroduce a throw on an empty (founder-less) roster,
  // and that alpha's founder-only roster still posts 0 (founder salary is 0
  // by design).
  test('salary posting sums the full roster (selectAllStaff) — 0 in alpha (founder salary is 0 by design), no throw on a founder-less state', () => {
    const state = initialEconomyState();
    expect(() => economyRealModule.tick(state, makeCtx(gameStateWithStarterRoom, { tick: TICKS_PER_DAY }))).not.toThrow();
  });

  // T4.3 FOLLOW-UP ROUND (contract-deltas.md): dailyLeaseCents now sums
  // EVERY active leased room (selectLeasedRooms), not just the starter room.
  test('two leased rooms are BOTH charged daily — the lease bill is the sum, not just the starter room\'s', () => {
    const state = initialEconomyState();
    const { state: next } = economyRealModule.tick(state, makeCtx(gameStateWithTwoLeasedRooms, { tick: TICKS_PER_DAY }));
    expect(next.cashCents).toBe(state.cashCents - 15_000 - 22_000);
    expect(next.plHistory[0]?.leasesCents).toBe(15_000 + 22_000);
  });
});

// Coordinator-assigned scope addendum (task-B4.4-brief.md): B3.2's hiring
// confirmed the file-header-flagged gap — dailySalaryCents used to sum ONLY
// selectFounder, so hired staff (technician/electrician/pm, each carrying a
// real, non-zero salaryPerDayCents) never actually cost anything. Fixed to
// sum selectAllStaff's full fleet-wide roster instead. Staff records are
// hand-built plain object literals typed via GameState['workforce'] (same
// cross-domain-fixture-as-plain-literal convention this file's own header
// established for topology/assets), not imported from workforce.ts's own
// __fixtures__ or type exports — this file only takes the domain import
// allow-list's imports.
describe('dailySalaryCents sums the full staff roster (task-B4.4-brief.md, coordinator-assigned scope addendum)', () => {
  const FOUNDER_SALARY = 0; // real alpha value — founder is always free labor
  const TECHNICIAN_SALARY = 40_000;
  const ELECTRICIAN_SALARY = 45_000;
  const PM_SALARY = 50_000;

  type StaffMemberLike = GameState['workforce']['staff'][StaffId];

  function workforceWithRoster(members: StaffMemberLike[]): GameState['workforce'] {
    const staff: GameState['workforce']['staff'] = {};
    for (const member of members) staff[member.id] = member;
    return {
      staff,
      queue: [],
      history: {},
      blueprints: [],
      contractorAutoEscalate: initialWorkforceState().contractorAutoEscalate,
      parts: {},
      partsOrdersInFlight: {},
    };
  }

  const founder: StaffMemberLike = {
    id: staffId('staff-founder'),
    name: 'Founder',
    role: 'founder',
    skill: 3,
    siteId: SITE_A,
    salaryPerDayCents: FOUNDER_SALARY,
    jobsCompleted: 0,
  };
  const technician: StaffMemberLike = {
    id: staffId('staff-tech-1'),
    name: 'Technician',
    role: 'technician',
    skill: 1,
    siteId: SITE_A,
    salaryPerDayCents: TECHNICIAN_SALARY,
    jobsCompleted: 0,
  };
  const electrician: StaffMemberLike = {
    id: staffId('staff-electrician-1'),
    name: 'Electrician',
    role: 'electrician',
    skill: 1,
    siteId: SITE_A,
    salaryPerDayCents: ELECTRICIAN_SALARY,
    jobsCompleted: 0,
  };
  const pm: StaffMemberLike = {
    id: staffId('staff-pm-1'),
    name: 'PM',
    role: 'pm',
    skill: 1,
    siteId: SITE_A,
    salaryPerDayCents: PM_SALARY,
    jobsCompleted: 0,
  };

  test('a founder-only roster posts exactly the founder salary (unchanged behavior from the pre-fix selectFounder-only read)', () => {
    const gs: GameState = { ...gameStateWithStarterRoom, workforce: workforceWithRoster([founder]) };
    const state = initialEconomyState();
    const { state: next } = economyRealModule.tick(state, makeCtx(gs, { tick: TICKS_PER_DAY }));
    expect(next.cashCents).toBe(state.cashCents - 15_000 - FOUNDER_SALARY);
  });

  test('founder + technician + electrician + pm posts the exact sum of all four roles\' rates', () => {
    const gs: GameState = { ...gameStateWithStarterRoom, workforce: workforceWithRoster([founder, technician, electrician, pm]) };
    const state = initialEconomyState();
    const expectedSalary = FOUNDER_SALARY + TECHNICIAN_SALARY + ELECTRICIAN_SALARY + PM_SALARY;

    const { state: next } = economyRealModule.tick(state, makeCtx(gs, { tick: TICKS_PER_DAY }));

    expect(next.cashCents).toBe(state.cashCents - 15_000 - expectedSalary);
  });

  test('salariesCents P&L line and cash agree with the full-roster sum, through closeMonth', () => {
    const gs: GameState = { ...gameStateWithStarterRoom, workforce: workforceWithRoster([founder, technician, electrician, pm]) };
    const expectedSalary = FOUNDER_SALARY + TECHNICIAN_SALARY + ELECTRICIAN_SALARY + PM_SALARY;

    let state = initialEconomyState();
    ({ state } = economyRealModule.tick(state, makeCtx(gs, { tick: TICKS_PER_DAY })));
    expect(state.spendThisMonthCents.salaries).toBe(expectedSalary);

    // TICKS_PER_MONTH (30 * TICKS_PER_DAY) is ITSELF a day boundary, so this
    // second tick() call posts one MORE day's salary before closeMonth reads
    // spendThisMonthCents.salaries — same reason the existing "closes the
    // open month" test above seeds spendThisMonthCents directly rather than
    // ticking twice. Expect exactly 2 days' worth on the closed line.
    const { state: closed } = economyRealModule.tick(state, makeCtx(gs, { tick: TICKS_PER_MONTH }));
    expect(closed.plHistory[0]?.salariesCents).toBe(2 * expectedSalary);
  });

  test('advanceContinuous sums the full roster too, across a multi-day jump', () => {
    const gs: GameState = { ...gameStateWithStarterRoom, workforce: workforceWithRoster([founder, technician, electrician, pm]) };
    const expectedSalary = FOUNDER_SALARY + TECHNICIAN_SALARY + ELECTRICIAN_SALARY + PM_SALARY;
    const state = initialEconomyState();

    // FIXED (1.0 C0.2, daysCrossedIn exclusive-of-toTick): a span ending
    // EXACTLY on a day boundary (3 * TICKS_PER_DAY here) charges only the 2
    // FULLY-CONTAINED days — the boundary at toTick itself is deferred to
    // whichever discrete tick() call a real catchup.ts caller always makes
    // immediately afterward at that exact tick (economy.ts's daysCrossedIn
    // doc comment). Direct calls like this one, with no such follow-up
    // tick(), correctly see 2, not 3.
    const jumped = economyRealModule.advanceContinuous(state, 0, 3 * TICKS_PER_DAY, makeCtx(gs));

    expect(state.cashCents - jumped.cashCents).toBe(2 * (15_000 + expectedSalary));
    expect(jumped.spendThisMonthCents.salaries).toBe(2 * expectedSalary);
  });
});

describe('§5.3 negative-cash interval tracking', () => {
  test('crossing negative sets negativeCashSinceTick to the crossing tick', () => {
    const state: EconomyState = { ...initialEconomyState(), cashCents: -500 };
    const { state: next } = economyRealModule.tick(state, makeCtx(stubOnlyState, { tick: 7000 }));
    expect(next.negativeCashSinceTick).toBe(7000);
  });

  test('a broken streak (cash recovers) resets negativeCashSinceTick to null', () => {
    const state: EconomyState = { ...initialEconomyState(), cashCents: 100, negativeCashSinceTick: 7000 };
    const { state: next } = economyRealModule.tick(state, makeCtx(stubOnlyState, { tick: 7500 }));
    expect(next.negativeCashSinceTick).toBeNull();
  });

  test('a continuing streak does not move negativeCashSinceTick', () => {
    const state: EconomyState = { ...initialEconomyState(), cashCents: -500, negativeCashSinceTick: 7000 };
    const { state: next } = economyRealModule.tick(state, makeCtx(stubOnlyState, { tick: 7050 }));
    expect(next.negativeCashSinceTick).toBe(7000);
  });
});

describe('§5.3 forced abandonment on 24h continuous negative cash', () => {
  test('fires topology.roomAbandonForced + incident.recorded (budget.breach) on the exact crossing tick, past the 21-day exemption window', () => {
    const since = 1_800_000; // ~day 20.8 — crossing tick lands well past day 21
    const crossingTick = since + BALANCE.abandonment.negativeCashSeconds;
    const state: EconomyState = { ...initialEconomyState(), cashCents: -1, negativeCashSinceTick: since };

    const { events } = economyRealModule.tick(state, makeCtx(gameStateWithStarterRoom, { tick: crossingTick }));

    expect(events).toContainEqual({ kind: 'topology.roomAbandonForced', roomId: ROOM_STARTER });
    expect(events).toContainEqual({
      kind: 'incident.recorded',
      siteId: SITE_A,
      incidentKind: 'budget.breach',
      severity: 'breach',
      refId: ROOM_STARTER,
      atTick: crossingTick,
    });
  });

  // T4.3 FOLLOW-UP ROUND (contract-deltas.md): applyNegativeCashTracking now
  // iterates every active leased room (selectLeasedRooms), not just the
  // starter room — both of a two-leased-room fleet get forced-abandoned.
  test('two leased rooms: forced abandonment hits BOTH, past the 21-day exemption', () => {
    const since = 1_800_000; // ~day 20.8 — crossing tick lands well past day 21
    const crossingTick = since + BALANCE.abandonment.negativeCashSeconds;
    const state: EconomyState = { ...initialEconomyState(), cashCents: -1, negativeCashSinceTick: since };

    const { events } = economyRealModule.tick(state, makeCtx(gameStateWithTwoLeasedRooms, { tick: crossingTick }));

    const abandonEvents = events.filter((e) => e.kind === 'topology.roomAbandonForced');
    expect(abandonEvents).toContainEqual({ kind: 'topology.roomAbandonForced', roomId: ROOM_STARTER });
    expect(abandonEvents).toContainEqual({ kind: 'topology.roomAbandonForced', roomId: ROOM_SECOND });
    expect(abandonEvents).toHaveLength(2);
    expect(events).toContainEqual({
      kind: 'incident.recorded',
      siteId: SITE_A,
      incidentKind: 'budget.breach',
      severity: 'breach',
      refId: ROOM_SECOND,
      atTick: crossingTick,
    });
  });

  // Distinguishes "the exemption is named for the starter room specifically"
  // (design §5.3) from "leased rooms in general get a 21-day grace period" —
  // only the former is true.
  test('inside the starter room\'s 21-day exemption window, a NON-starter leased room still gets forced-abandoned', () => {
    const crossingTick = 20 * TICKS_PER_DAY + 1000; // inside the starter's exemption window
    const since = crossingTick - BALANCE.abandonment.negativeCashSeconds;
    const state: EconomyState = { ...initialEconomyState(), cashCents: -1, negativeCashSinceTick: since };

    const { events } = economyRealModule.tick(state, makeCtx(gameStateWithTwoLeasedRooms, { tick: crossingTick }));

    expect(events.some((e) => e.kind === 'topology.roomAbandonForced' && e.roomId === ROOM_STARTER)).toBe(false); // starter still exempt
    expect(events.some((e) => e.kind === 'topology.roomAbandonForced' && e.roomId === ROOM_SECOND)).toBe(true); // no exemption for non-starter
  });

  test('does not re-fire on the tick after the crossing tick, while still negative', () => {
    const since = 1_800_000;
    const crossingTick = since + BALANCE.abandonment.negativeCashSeconds;
    const atCrossing: EconomyState = { ...initialEconomyState(), cashCents: -1, negativeCashSinceTick: since };
    const { events: crossingEvents } = economyRealModule.tick(atCrossing, makeCtx(gameStateWithStarterRoom, { tick: crossingTick }));
    expect(crossingEvents.length).toBeGreaterThan(0);

    const dayAfter: EconomyState = { ...initialEconomyState(), cashCents: -1, negativeCashSinceTick: since };
    const { events: laterEvents } = economyRealModule.tick(dayAfter, makeCtx(gameStateWithStarterRoom, { tick: crossingTick + 1 }));
    expect(laterEvents).toEqual([]);
  });

  test('no abandonment fires if cash recovers before the 24h threshold', () => {
    const state: EconomyState = { ...initialEconomyState(), cashCents: 1, negativeCashSinceTick: null };
    const { events } = economyRealModule.tick(state, makeCtx(gameStateWithStarterRoom, { tick: 2_000_000 }));
    expect(events).toEqual([]);
  });

  describe('starter-room 21-day exemption (named test, task-T4.3-brief.md: "day 20 no-abandon / day 22 abandon")', () => {
    test('day 20: streak crosses 24h while still inside the 21-day exemption window — no abandonment', () => {
      const crossingTick = 20 * TICKS_PER_DAY + 1000;
      const since = crossingTick - BALANCE.abandonment.negativeCashSeconds;
      const state: EconomyState = { ...initialEconomyState(), cashCents: -1, negativeCashSinceTick: since };

      const { events } = economyRealModule.tick(state, makeCtx(gameStateWithStarterRoom, { tick: crossingTick }));

      expect(events).toEqual([]);
    });

    test('day 22: identical streak shape, but the exemption has expired — abandons', () => {
      const crossingTick = 22 * TICKS_PER_DAY + 1000;
      const since = crossingTick - BALANCE.abandonment.negativeCashSeconds;
      const state: EconomyState = { ...initialEconomyState(), cashCents: -1, negativeCashSinceTick: since };

      const { events } = economyRealModule.tick(state, makeCtx(gameStateWithStarterRoom, { tick: crossingTick }));

      expect(events.some((e) => e.kind === 'topology.roomAbandonForced')).toBe(true);
    });
  });
});

describe('economy.spendRequested handshake (§5.4)', () => {
  function stateWithFreightSpend(spent: number): EconomyState {
    return { ...initialEconomyState(), spendThisMonthCents: { ...ZEROED_SPEND, freight: spent } };
  }

  test('online always authorizes, even over cap, and companion-emits incident.recorded (budget.breach)', () => {
    // freight cap at 0 trailing revenue = general $1k floor = 100_000.
    const state = stateWithFreightSpend(90_000);
    const event: DomainEvent = { kind: 'economy.spendRequested', category: 'freight', amountCents: 20_000, refId: 'wo-online' };
    const { state: next, events } = economyRealModule.applyEvent(state, event, makeCtx(stubOnlyState, { isCatchUp: false }));

    expect(events[0]).toEqual({ kind: 'economy.spendAuthorized', category: 'freight', amountCents: 20_000, refId: 'wo-online' });
    expect(events.some((e) => e.kind === 'incident.recorded' && e.incidentKind === 'budget.breach' && e.refId === 'wo-online')).toBe(true);
    expect(next.cashCents).toBe(state.cashCents - 20_000);
    expect(next.spendThisMonthCents.freight).toBe(110_000);
  });

  test('online under cap authorizes with no breach incident', () => {
    const state = stateWithFreightSpend(10_000);
    const event: DomainEvent = { kind: 'economy.spendRequested', category: 'freight', amountCents: 20_000, refId: 'wo-under' };
    const { events } = economyRealModule.applyEvent(state, event, makeCtx(stubOnlyState, { isCatchUp: false }));

    expect(events).toEqual([{ kind: 'economy.spendAuthorized', category: 'freight', amountCents: 20_000, refId: 'wo-under' }]);
  });

  test('offline/automated hard-rejects above cap — no ledger change, spendRejected + incident.recorded', () => {
    const state = stateWithFreightSpend(90_000);
    const event: DomainEvent = { kind: 'economy.spendRequested', category: 'freight', amountCents: 20_000, refId: 'wo-offline' };
    const { state: next, events } = economyRealModule.applyEvent(state, event, makeCtx(stubOnlyState, { isCatchUp: true }));

    // stubOnlyState has no sites, so the breach incident falls back to the
    // documented sentinel site id (domains/economy.ts's FLEET_WIDE_SITE_ID).
    expect(events).toEqual([
      { kind: 'economy.spendRejected', category: 'freight', amountCents: 20_000, refId: 'wo-offline' },
      { kind: 'incident.recorded', siteId: siteId('fleet-wide'), incidentKind: 'budget.breach', severity: 'breach', refId: 'wo-offline', atTick: 0 },
    ]);
    expect(next).toBe(state);
  });

  test('offline within cap still authorizes normally, no incident', () => {
    const state = stateWithFreightSpend(10_000);
    const event: DomainEvent = { kind: 'economy.spendRequested', category: 'freight', amountCents: 20_000, refId: 'wo-offline-ok' };
    const { state: next, events } = economyRealModule.applyEvent(state, event, makeCtx(stubOnlyState, { isCatchUp: true }));

    expect(events).toEqual([{ kind: 'economy.spendAuthorized', category: 'freight', amountCents: 20_000, refId: 'wo-offline-ok' }]);
    expect(next.spendThisMonthCents.freight).toBe(30_000);
  });

  test('R11: the fleet-wide cap is shared regardless of which site nominally requested the spend', () => {
    const ctx = makeCtx(stubOnlyState, { isCatchUp: true });
    let state = initialEconomyState(); // freight cap = 100_000

    const first = economyRealModule.applyEvent(state, { kind: 'economy.spendRequested', category: 'freight', amountCents: 60_000, refId: 'site-a-wo-1' }, ctx);
    expect(first.events[0]?.kind).toBe('economy.spendAuthorized');
    state = first.state;

    // A second, unrelated "site"'s work order draws against the SAME pool —
    // 60_000 + 60_000 = 120_000 > 100_000, so it's rejected even though
    // neither request alone would have breached the cap.
    const second = economyRealModule.applyEvent(state, { kind: 'economy.spendRequested', category: 'freight', amountCents: 60_000, refId: 'site-b-wo-1' }, ctx);
    expect(second.events[0]?.kind).toBe('economy.spendRejected');
  });

  test('a negative-amount credit is always authorized offline, even with the category envelope already exhausted (coordinator addendum)', () => {
    const state: EconomyState = { ...initialEconomyState(), cashCents: 1000, spendThisMonthCents: { ...ZEROED_SPEND, capex: 10_000_000 } };
    const event: DomainEvent = { kind: 'economy.spendRequested', category: 'capex', amountCents: -50_000, refId: 'resell-1' };
    const { state: next, events } = economyRealModule.applyEvent(state, event, makeCtx(stubOnlyState, { isCatchUp: true }));

    expect(events).toEqual([{ kind: 'economy.spendAuthorized', category: 'capex', amountCents: -50_000, refId: 'resell-1' }]);
    expect(next.cashCents).toBe(1000 + 50_000);
    expect(next.spendThisMonthCents.capex).toBe(10_000_000); // untouched
  });

  test('a negative-amount credit online is also always authorized and never flags a breach', () => {
    const state: EconomyState = { ...initialEconomyState(), spendThisMonthCents: { ...ZEROED_SPEND, capex: 10_000_000 } };
    const event: DomainEvent = { kind: 'economy.spendRequested', category: 'capex', amountCents: -1, refId: 'resell-2' };
    const { events } = economyRealModule.applyEvent(state, event, makeCtx(stubOnlyState, { isCatchUp: false }));
    expect(events).toEqual([{ kind: 'economy.spendAuthorized', category: 'capex', amountCents: -1, refId: 'resell-2' }]);
  });

  test('any other event kind is a no-op', () => {
    const state = initialEconomyState();
    const { state: next, events } = economyRealModule.applyEvent(state, { kind: 'milestone.reached', milestone: 'firstRackPost' }, makeCtx(stubOnlyState));
    expect(next).toBe(state);
    expect(events).toEqual([]);
  });
});

describe('indexed repairs/maintenance floor (§5.4, mixed-tier fleets)', () => {
  test('a G1-only fleet: floor binds at $3k (300_000), the repairsFloorCents constant', () => {
    const g1Assets: GameState['assets'] = {
      racks: {
        [rackId('rack-g1-1')]: {
          id: rackId('rack-g1-1'),
          tier: 'G1',
          condition: 90,
          ageTicks: 0,
          purchaseCents: BALANCE.tiers.G1.costCents,
          purchasedAtTick: 0,
          location: { kind: 'storage', siteId: SITE_A },
          online: true,
          scheduledFailure: null,
          history: [],
        },
      },
      coolingUnits: {},
      tools: {},
      preventedFailureCount: 0,
      unlockedTiers: ['AC1', 'G1'],
      lifetimeAggregates: { failures: 0, repairs: 0, maintenances: 0 },
      overTempRooms: {},
      nextAssetSeq: 1,
      generationLaunches: { fired: [] },
    };
    const gs: GameState = { ...stubOnlyState, assets: g1Assets, economy: { ...initialEconomyState(), trailing30dRevenueCents: 0 } };
    expect(selectEffectiveEnvelopeCap(gs, 'repairs')).toBe(300_000);
  });

  test('a synthetic G2 fleet: floor rises to $9k (900_000), G2s own repair cost', () => {
    const g2Assets: GameState['assets'] = {
      racks: {
        [rackId('rack-g2-1')]: {
          id: rackId('rack-g2-1'),
          tier: 'G2',
          condition: 90,
          ageTicks: 0,
          purchaseCents: BALANCE.tiers.G2.costCents,
          purchasedAtTick: 0,
          location: { kind: 'storage', siteId: SITE_A },
          online: true,
          scheduledFailure: null,
          history: [],
        },
      },
      coolingUnits: {},
      tools: {},
      preventedFailureCount: 0,
      unlockedTiers: ['AC1', 'G1', 'G2'],
      lifetimeAggregates: { failures: 0, repairs: 0, maintenances: 0 },
      overTempRooms: {},
      nextAssetSeq: 1,
      generationLaunches: { fired: [] },
    };
    const gs: GameState = { ...stubOnlyState, assets: g2Assets, economy: { ...initialEconomyState(), trailing30dRevenueCents: 0 } };
    expect(selectEffectiveEnvelopeCap(gs, 'repairs')).toBe(900_000);
    expect(selectEffectiveEnvelopeCap(gs, 'maintenance')).toBe(900_000);
  });
});

describe('monthly P&L rollup + envelope recompute', () => {
  test('closes the open month, appends a fresh one, snapshots trailing30dRevenueCents, resets spendThisMonthCents', () => {
    const seeded: EconomyState = {
      ...initialEconomyState(),
      spendThisMonthCents: { repairs: 1000, maintenance: 2000, freight: 3000, contractors: 4000, capex: 5000, salaries: 6000 },
      plHistory: [{ monthIndex: 0, revenueCents: 500_000, powerCents: 80_000, leasesCents: 450_000, salariesCents: 0, maintenanceCents: 0, repairsCents: 0, freightCents: 0, contractorCents: 0, depreciationCents: 0, drPaymentsCents: 0 }],
    };

    const { state: next } = economyRealModule.tick(seeded, makeCtx(stubOnlyState, { tick: TICKS_PER_MONTH }));

    expect(next.plHistory).toHaveLength(2);
    expect(next.plHistory[0]).toEqual({
      monthIndex: 0,
      revenueCents: 500_000,
      powerCents: 80_000,
      leasesCents: 450_000,
      salariesCents: 6000,
      maintenanceCents: 2000,
      repairsCents: 1000,
      freightCents: 3000,
      contractorCents: 4000,
      depreciationCents: 0,
      drPaymentsCents: 0,
    });
    expect(next.plHistory[1]).toEqual({ monthIndex: 1, revenueCents: 0, powerCents: 0, leasesCents: 0, salariesCents: 0, maintenanceCents: 0, repairsCents: 0, freightCents: 0, contractorCents: 0, depreciationCents: 0, drPaymentsCents: 0 });
    expect(next.trailing30dRevenueCents).toBe(500_000);
    expect(next.spendThisMonthCents).toEqual(ZEROED_SPEND);
  });

  test('does not close the month early — no rollup on a non-boundary tick', () => {
    const state = initialEconomyState();
    const { state: next } = economyRealModule.tick(state, makeCtx(stubOnlyState, { tick: TICKS_PER_MONTH - 1 }));
    expect(next.plHistory).toHaveLength(1);
  });
});

describe('economy.drPaymentEarned (Beta B0.2 DR-payment scaffold)', () => {
  test('credits cash exactly by amountCents and posts the drPaymentsCents P&L line on the live (open) month', () => {
    const state = initialEconomyState();
    const event: DomainEvent = { kind: 'economy.drPaymentEarned', siteId: SITE_A, amountCents: 45_000 };

    const { state: next, events } = economyRealModule.applyEvent(state, event, makeCtx(stubOnlyState));

    expect(next.cashCents).toBe(state.cashCents + 45_000);
    expect(next.plHistory[0]?.drPaymentsCents).toBe(45_000);
    expect(events).toEqual([]);
  });

  test('accumulates across multiple drPaymentEarned events within the same open month', () => {
    const state = initialEconomyState();
    const ctx = makeCtx(stubOnlyState);
    const first = economyRealModule.applyEvent(state, { kind: 'economy.drPaymentEarned', siteId: SITE_A, amountCents: 10_000 }, ctx);
    const second = economyRealModule.applyEvent(first.state, { kind: 'economy.drPaymentEarned', siteId: SITE_A, amountCents: 25_000 }, ctx);

    expect(second.state.cashCents).toBe(state.cashCents + 35_000);
    expect(second.state.plHistory[0]?.drPaymentsCents).toBe(35_000);
  });
});

describe('economy.spendRefunded (1.0 C0.2 refund scaffold — Beta debt)', () => {
  test('credits cash exactly by amountCents (the inverse of spendRequested\'s debit)', () => {
    const state: EconomyState = { ...initialEconomyState(), spendThisMonthCents: { ...ZEROED_SPEND, freight: 20_000 } };
    const event: DomainEvent = { kind: 'economy.spendRefunded', category: 'freight', amountCents: 5_000, refId: 'wo-refund-1' };

    const { state: next, events } = economyRealModule.applyEvent(state, event, makeCtx(stubOnlyState));

    expect(next.cashCents).toBe(state.cashCents + 5_000);
    expect(events).toEqual([]);
  });

  test('decrements spendThisMonthCents[category] by amountCents — the inverse of spendRequested\'s increment', () => {
    const state: EconomyState = { ...initialEconomyState(), spendThisMonthCents: { ...ZEROED_SPEND, freight: 20_000 } };
    const event: DomainEvent = { kind: 'economy.spendRefunded', category: 'freight', amountCents: 5_000, refId: 'wo-refund-2' };

    const { state: next } = economyRealModule.applyEvent(state, event, makeCtx(stubOnlyState));

    expect(next.spendThisMonthCents.freight).toBe(15_000);
    // every OTHER category's accumulator stays untouched.
    expect(next.spendThisMonthCents.repairs).toBe(0);
  });

  // Recorded decision (task-C0.2-brief.md): a refund for a charge posted in
  // an EARLIER (already-closed) month still decrements the CURRENT live
  // month's spendThisMonthCents[category] — floored at 0, never negative in
  // storage (a "spent so far" cap-tracking accumulator going negative isn't
  // meaningful) — so a refund exceeding this month's own spend in that
  // category simply zeroes out this month's contribution to that category's
  // eventual P&L line via closeMonth's existing mapping, rather than
  // borrowing against a month that already closed.
  test('floors spendThisMonthCents[category] at 0 — a refund larger than this month\'s own spend in that category never goes negative', () => {
    const state: EconomyState = { ...initialEconomyState(), spendThisMonthCents: { ...ZEROED_SPEND, freight: 3_000 } };
    const event: DomainEvent = { kind: 'economy.spendRefunded', category: 'freight', amountCents: 10_000, refId: 'wo-refund-cross-month' };

    const { state: next } = economyRealModule.applyEvent(state, event, makeCtx(stubOnlyState));

    expect(next.cashCents).toBe(state.cashCents + 10_000); // cash still credited in full
    expect(next.spendThisMonthCents.freight).toBe(0); // floored, not -7_000
  });

  test('the eventual P&L line reflects the refund via the SAME closeMonth mapping spendRequested already posts through — no separate write path', () => {
    const state: EconomyState = { ...initialEconomyState(), spendThisMonthCents: { ...ZEROED_SPEND, repairs: 25_000 } };
    const refunded = economyRealModule.applyEvent(
      state,
      { kind: 'economy.spendRefunded', category: 'repairs', amountCents: 10_000, refId: 'wo-refund-3' },
      makeCtx(stubOnlyState),
    ).state;

    const { state: closed } = economyRealModule.tick(refunded, makeCtx(stubOnlyState, { tick: TICKS_PER_MONTH }));
    expect(closed.plHistory[0]?.repairsCents).toBe(15_000);
  });

  test('accumulates across multiple refund events within the same open month', () => {
    const state: EconomyState = { ...initialEconomyState(), spendThisMonthCents: { ...ZEROED_SPEND, contractors: 30_000 } };
    const ctx = makeCtx(stubOnlyState);
    const first = economyRealModule.applyEvent(state, { kind: 'economy.spendRefunded', category: 'contractors', amountCents: 4_000, refId: 'wo-r1' }, ctx);
    const second = economyRealModule.applyEvent(first.state, { kind: 'economy.spendRefunded', category: 'contractors', amountCents: 6_000, refId: 'wo-r2' }, ctx);

    expect(second.state.cashCents).toBe(state.cashCents + 10_000);
    expect(second.state.spendThisMonthCents.contractors).toBe(20_000);
  });
});

// task-B4.4-brief.md Part 1 — "verification with teeth": synthetic
// authorized spends proving category 'contractors' -> contractorCents,
// 'freight' -> freightCents, 'repairs' -> repairsCents at authorization
// (spendThisMonthCents, the live per-category accumulator), and that the
// month-close rollup (closeMonth) carries each category's accumulator
// through to its OWN named MonthlyPL field with no cross-contamination and
// no silent drop. applyEvent's economy.spendRequested handler is written
// generically over `category` (no per-category branching at all — see
// economy.ts's own applyEvent) — these tests are the actual proof that
// genericity doesn't hide a per-category gap, not just an inference from
// reading the code.
describe('category -> P&L line crediting verification (task-B4.4-brief.md, Part 1)', () => {
  function authorize(state: EconomyState, category: EnvelopeCategory, amountCents: number, refId: string): EconomyState {
    const event: DomainEvent = { kind: 'economy.spendRequested', category, amountCents, refId };
    return economyRealModule.applyEvent(state, event, makeCtx(stubOnlyState, { isCatchUp: false })).state;
  }

  test("'contractors' spend authorizes into spendThisMonthCents.contractors and carries through closeMonth into contractorCents, exactly", () => {
    const authorized = authorize(initialEconomyState(), 'contractors', 37_500, 'wo-contractors-1');
    expect(authorized.spendThisMonthCents.contractors).toBe(37_500);
    // every OTHER category's accumulator stays untouched — proves this
    // isn't accidentally crediting a sibling field too.
    expect(authorized.spendThisMonthCents.freight).toBe(0);
    expect(authorized.spendThisMonthCents.repairs).toBe(0);

    const { state: closed } = economyRealModule.tick(authorized, makeCtx(stubOnlyState, { tick: TICKS_PER_MONTH }));
    expect(closed.plHistory[0]?.contractorCents).toBe(37_500);
    expect(closed.plHistory[0]?.freightCents).toBe(0);
    expect(closed.plHistory[0]?.repairsCents).toBe(0);
  });

  test("'freight' spend authorizes into spendThisMonthCents.freight and carries through closeMonth into freightCents, exactly", () => {
    const authorized = authorize(initialEconomyState(), 'freight', 21_000, 'wo-freight-1');
    expect(authorized.spendThisMonthCents.freight).toBe(21_000);

    const { state: closed } = economyRealModule.tick(authorized, makeCtx(stubOnlyState, { tick: TICKS_PER_MONTH }));
    expect(closed.plHistory[0]?.freightCents).toBe(21_000);
  });

  test("'repairs' spend authorizes into spendThisMonthCents.repairs and carries through closeMonth into repairsCents, exactly", () => {
    const authorized = authorize(initialEconomyState(), 'repairs', 64_200, 'wo-repairs-1');
    expect(authorized.spendThisMonthCents.repairs).toBe(64_200);

    const { state: closed } = economyRealModule.tick(authorized, makeCtx(stubOnlyState, { tick: TICKS_PER_MONTH }));
    expect(closed.plHistory[0]?.repairsCents).toBe(64_200);
  });

  test('all three categories authorized together in the same month each land on their OWN P&L line, spendThisMonthCents agreeing with the line per category', () => {
    let state = initialEconomyState();
    state = authorize(state, 'contractors', 12_000, 'wo-c');
    state = authorize(state, 'freight', 8_000, 'wo-f');
    state = authorize(state, 'repairs', 55_000, 'wo-r');
    // A second authorization on the SAME category accumulates rather than
    // overwriting.
    state = authorize(state, 'contractors', 3_000, 'wo-c2');

    expect(state.spendThisMonthCents.contractors).toBe(15_000);
    expect(state.spendThisMonthCents.freight).toBe(8_000);
    expect(state.spendThisMonthCents.repairs).toBe(55_000);

    const { state: closed } = economyRealModule.tick(state, makeCtx(stubOnlyState, { tick: TICKS_PER_MONTH }));
    expect(closed.plHistory[0]?.contractorCents).toBe(state.spendThisMonthCents.contractors);
    expect(closed.plHistory[0]?.freightCents).toBe(state.spendThisMonthCents.freight);
    expect(closed.plHistory[0]?.repairsCents).toBe(state.spendThisMonthCents.repairs);
  });
});

describe('economy migrations[1] (v1 -> v2, Beta B0.2)', () => {
  test('fills drPaymentsCents: 0 on every plHistory entry (closed months and the live month) of a v1 slice', () => {
    const migration = economyRealModule.migrations?.[1];
    expect(migration).toBeDefined();
    if (!migration) return;

    const v1Slice = {
      ...initialEconomyState(),
      plHistory: [
        { monthIndex: 0, revenueCents: 100, powerCents: 10, leasesCents: 5, salariesCents: 0, maintenanceCents: 0, repairsCents: 0, freightCents: 0, contractorCents: 0, depreciationCents: 0 },
        { monthIndex: 1, revenueCents: 200, powerCents: 20, leasesCents: 10, salariesCents: 0, maintenanceCents: 0, repairsCents: 0, freightCents: 0, contractorCents: 0, depreciationCents: 0 },
      ],
    };

    const migrated = migration(v1Slice) as EconomyState;

    expect(migrated.plHistory).toHaveLength(2);
    expect(migrated.plHistory[0]?.drPaymentsCents).toBe(0);
    expect(migrated.plHistory[1]?.drPaymentsCents).toBe(0);
    // Every other field survives untouched.
    expect(migrated.plHistory[0]?.revenueCents).toBe(100);
    expect(migrated.plHistory[1]?.revenueCents).toBe(200);
    expect(migrated.cashCents).toBe(v1Slice.cashCents);
  });
});

describe('applyAction budget.setEnvelope (§5.4)', () => {
  const validShares: Record<EnvelopeCategory, number> = {
    repairs: 0.2,
    maintenance: 0.2,
    freight: 0.1,
    contractors: 0.1,
    capex: 0.2,
    salaries: 0.2,
  };

  test('accepts shares summing to exactly 1.0', () => {
    const state = initialEconomyState();
    const { state: next } = economyRealModule.applyAction(state, { kind: 'budget.setEnvelope', shares: validShares }, makeCtx(stubOnlyState));
    for (const category of Object.keys(validShares) as EnvelopeCategory[]) {
      expect(next.envelopes[category].shareOfFleetTrailing30dRevenue).toBe(validShares[category]);
    }
  });

  test('accepts shares within 1e-9 of 1.0 (floating-point tolerance)', () => {
    const state = initialEconomyState();
    const almostOne: Record<EnvelopeCategory, number> = { ...validShares, salaries: 0.2 + 1e-10 };
    const { state: next } = economyRealModule.applyAction(state, { kind: 'budget.setEnvelope', shares: almostOne }, makeCtx(stubOnlyState));
    expect(next.envelopes.salaries.shareOfFleetTrailing30dRevenue).toBe(almostOne.salaries);
  });

  test('rejects shares that do not sum to 1.0 — no-op', () => {
    const state = initialEconomyState();
    const badShares: Record<EnvelopeCategory, number> = { ...validShares, salaries: 0.5 }; // sums to 1.3
    const { state: next } = economyRealModule.applyAction(state, { kind: 'budget.setEnvelope', shares: badShares }, makeCtx(stubOnlyState));
    expect(next).toBe(state);
  });
});

// T4.3 FOLLOW-UP ROUND (contract-deltas.md): exactRevenueCentsOverRange
// (advanceContinuous's revenue path) derives its shared per-cycle length
// from BALANCE.patterns.inference.length and throws at module load if
// patterns.batch doesn't match it — a mixed-archetype fleet would silently
// miscompute revenue the moment these diverge, since the loop assumes ONE
// shared cycle length across every archetype it iterates. This test gives
// that invariant its own readable, targeted failure rather than relying on
// some unrelated test incidentally importing economy.ts and blowing up on
// the module-load assertion.
describe('exactRevenueCentsOverRange cycle-length invariant (T4.3 follow-up round)', () => {
  test('BALANCE.patterns.inference and BALANCE.patterns.batch share the same cycle length', () => {
    expect(BALANCE.patterns.batch.length).toBe(BALANCE.patterns.inference.length);
  });
});

describe('advanceContinuous (exact aggregates, not averaged)', () => {
  test('a no-op range (toTick <= fromTick) returns the exact same reference', () => {
    const state = initialEconomyState();
    expect(economyRealModule.advanceContinuous(state, 100, 100, makeCtx(stubOnlyState))).toBe(state);
    expect(economyRealModule.advanceContinuous(state, 100, 50, makeCtx(stubOnlyState))).toBe(state);
  });

  test('matches tick()-by-tick simulation within per-tick rounding tolerance over 120 ticks (2 full 60-tick pattern cycles) of revenue', () => {
    // Not exact-to-the-cent by design: tick()-by-tick rounds 120 times (once
    // per tick), while advanceContinuous sums the exact (unrounded) total
    // and rounds ONCE — that's the whole point of "exact aggregates, not
    // averaged" (design §3.2): fewer roundings, not a coarse approximation.
    // The two are expected to be within a few cents of each other over 120
    // ticks, never drifting further apart as the range grows (bounded by
    // per-tick rounding, not by elapsed time).
    const state = initialEconomyState();
    const ctx = makeCtx(gameStateWithContracts, { tick: 0 });

    let stepped = state;
    for (let t = 0; t < 120; t++) {
      stepped = economyRealModule.tick(stepped, makeCtx(gameStateWithContracts, { tick: t })).state;
    }

    const jumped = economyRealModule.advanceContinuous(state, 0, 120, ctx);
    expect(jumped.cashCents).toBeGreaterThan(state.cashCents); // real revenue accrued
    expect(Math.abs(jumped.cashCents - stepped.cashCents)).toBeLessThanOrEqual(10);
  });

  test('folds every FULLY-CONTAINED day-boundary lease charge across a multi-day jump (1.0 C0.2: exclusive of toTick)', () => {
    // A span ending exactly at 3 * TICKS_PER_DAY only fully contains 2 day
    // boundaries — the one exactly AT toTick is deferred to a follow-up
    // discrete tick() (see daysCrossedIn's doc comment; no such call
    // happens in this direct, standalone invocation).
    const state = initialEconomyState();
    const jumped = economyRealModule.advanceContinuous(state, 0, 3 * TICKS_PER_DAY, makeCtx(gameStateWithStarterRoom));
    expect(jumped.cashCents).toBe(state.cashCents - 2 * 15_000);
  });

  // task-I2-report.md finding: advanceContinuous moved cashCents for
  // revenue/power/leases but never called creditLiveMonth, so a catch-up
  // jump's accrual was invisible to plHistory's open month — selectMonthlyPL
  // would under-report for any offline-jumped period. Fixed to mirror
  // tick()'s own creditLiveMonth calls; these assert the open month's
  // revenue/power/lease fields now move exactly in step with cashCents.
  test('credits the open plHistory month (revenue/power) exactly in step with cashCents', () => {
    const state = initialEconomyState();
    const ctx = makeCtx(gameStateWithContracts, { tick: 0 });

    const jumped = economyRealModule.advanceContinuous(state, 0, 120, ctx);

    expect(jumped.plHistory[0]?.revenueCents).toBeGreaterThan(0);
    const cashDelta = jumped.cashCents - state.cashCents;
    const plDelta = (jumped.plHistory[0]?.revenueCents ?? 0) - (jumped.plHistory[0]?.powerCents ?? 0);
    expect(plDelta).toBe(cashDelta);
  });

  test('credits the open plHistory month (leases) exactly across a multi-day jump (1.0 C0.2: exclusive of toTick)', () => {
    const state = initialEconomyState();
    const jumped = economyRealModule.advanceContinuous(state, 0, 3 * TICKS_PER_DAY, makeCtx(gameStateWithStarterRoom));
    expect(jumped.plHistory[0]?.leasesCents).toBe(2 * 15_000);
  });

  test('offlineRateMultiplier scales the aggregate the same way tick() does', () => {
    // Span width 2 * TICKS_PER_DAY so the ONE day boundary being tested
    // (at TICKS_PER_DAY) is strictly inside [fromTick, toTick), not sitting
    // exactly at toTick itself — daysCrossedIn is now exclusive of toTick
    // (1.0 C0.2), so a span ending exactly at TICKS_PER_DAY would (correctly)
    // charge zero here, same reason the "folds every FULLY-CONTAINED
    // day-boundary" test above lost its 3rd day.
    const state = initialEconomyState();
    const full = economyRealModule.advanceContinuous(state, 0, 2 * TICKS_PER_DAY, makeCtx(gameStateWithStarterRoom, { offlineRateMultiplier: 1.0 }));
    const half = economyRealModule.advanceContinuous(state, 0, 2 * TICKS_PER_DAY, makeCtx(gameStateWithStarterRoom, { offlineRateMultiplier: 0.5 }));
    expect(state.cashCents - full.cashCents).toBe(15_000);
    expect(state.cashCents - half.cashCents).toBe(7500);
  });

  test('sets negativeCashSinceTick when the jump ends negative and it was not already tracked', () => {
    const state: EconomyState = { ...initialEconomyState(), cashCents: -1_000_000 };
    const jumped = economyRealModule.advanceContinuous(state, 500, 1000, makeCtx(stubOnlyState));
    expect(jumped.negativeCashSinceTick).toBe(500);
  });

  test('clears negativeCashSinceTick when the jump ends non-negative', () => {
    const state: EconomyState = { ...initialEconomyState(), cashCents: 10, negativeCashSinceTick: 100 };
    const jumped = economyRealModule.advanceContinuous(state, 500, 1000, makeCtx(stubOnlyState));
    expect(jumped.negativeCashSinceTick).toBeNull();
  });
});

describe('nextScheduledEventTick', () => {
  // T4.3 FOLLOW-UP ROUND (contract-deltas.md): every candidate is + 1 —
  // catchup.ts's event-jump loop calls the discrete tick() with
  // ctx.tick = toTick − 1, so the candidate returned here has to be one
  // tick AHEAD of the tick the strict-equality check actually fires on, or
  // the jump lands exactly one tick short and the transition is silently
  // skipped (economy.ts's file-header note 5).
  test('with a fresh game (now = 0) and no negative-cash streak, the day boundary wins — it is always sooner than a month away', () => {
    const state = initialEconomyState(); // plHistory has 1 (open) entry
    expect(economyRealModule.nextScheduledEventTick(state, 0)).toBe(TICKS_PER_DAY + 1);
  });

  // now = TICKS_PER_MONTH − 1 (the last tick of month 0) — a month is
  // exactly 30 days, so the next day boundary and the next month boundary
  // are the SAME real tick here, isolating the month-boundary formula
  // itself from the day-boundary candidate that would otherwise dominate
  // (previous test) at an earlier `now`.
  test('on the final tick of a month, the (coinciding) day and month boundaries both return plHistory.length * TICKS_PER_MONTH, plus 1', () => {
    const state = initialEconomyState(); // plHistory has 1 (open) entry
    expect(economyRealModule.nextScheduledEventTick(state, TICKS_PER_MONTH - 1)).toBe(TICKS_PER_MONTH + 1);
  });

  test('after N closed months, on the final tick of that Nth month, returns (N+1) * TICKS_PER_MONTH, plus 1', () => {
    const zeroedMonth = (monthIndex: number) => ({
      monthIndex,
      revenueCents: 0,
      powerCents: 0,
      leasesCents: 0,
      salariesCents: 0,
      maintenanceCents: 0,
      repairsCents: 0,
      freightCents: 0,
      contractorCents: 0,
      depreciationCents: 0,
      drPaymentsCents: 0,
    });
    const state: EconomyState = {
      ...initialEconomyState(),
      plHistory: [zeroedMonth(0), zeroedMonth(1), zeroedMonth(2)],
    };
    expect(economyRealModule.nextScheduledEventTick(state, 3 * TICKS_PER_MONTH - 1)).toBe(3 * TICKS_PER_MONTH + 1);
  });

  test('a near-term negative-cash deadline wins over both the month boundary and the day boundary, plus 1', () => {
    // The streak started on the PREVIOUS calendar day (tick 50_000, day 0)
    // relative to `now` (tick 100_000, day 1) — its 24h deadline
    // (50_000 + negativeCashSeconds) lands before `now`'s own next day
    // boundary (day 2's start), so it wins despite the day-boundary
    // candidate now always being in play.
    const state: EconomyState = { ...initialEconomyState(), negativeCashSinceTick: 50_000 };
    expect(economyRealModule.nextScheduledEventTick(state, 100_000)).toBe(50_000 + BALANCE.abandonment.negativeCashSeconds + 1);
  });

  describe('1.0 C0.2 — day-boundary candidate', () => {
    test('returns the smallest multiple of TICKS_PER_DAY strictly greater than `now`, plus 1', () => {
      const state = initialEconomyState();
      expect(economyRealModule.nextScheduledEventTick(state, 50_000)).toBe(TICKS_PER_DAY + 1);
      expect(economyRealModule.nextScheduledEventTick(state, TICKS_PER_DAY)).toBe(2 * TICKS_PER_DAY + 1);
      expect(economyRealModule.nextScheduledEventTick(state, TICKS_PER_DAY + 1)).toBe(2 * TICKS_PER_DAY + 1);
    });

    test('never returns a candidate <= now, even right at a day boundary', () => {
      const state = initialEconomyState();
      // now = TICKS_PER_DAY (exactly day 1's boundary) — the NEXT one
      // (day 2's), not day 1's own boundary again, per the "> now" contract.
      expect(economyRealModule.nextScheduledEventTick(state, TICKS_PER_DAY)).toBe(2 * TICKS_PER_DAY + 1);
    });
  });
});
