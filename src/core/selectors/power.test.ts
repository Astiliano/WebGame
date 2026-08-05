// Selector tests against the realistic power + topology fixtures
// (task-T2.1-brief.md). Every selector is exercised against non-empty,
// hand-authored data, plus a "selectors never mutate" property test against
// a deep-frozen GameState.
import { describe, expect, test } from 'vitest';
import { BALANCE } from '../balance';
import { makeTickContext } from '../reducer';
import { coolingUnitId, roomId, rowId, siteId } from '../ids';
import { powerRealModule } from '../domains/power';
import type { CoolingUnit } from '../domains/assets';
import type { DrInterval, PowerState } from '../domains/power';
import {
  FIXTURE_SURGE_PLACEMENT_ID,
  FIXTURE_SURGE_STARTED_AT_TICK,
  powerRealisticFixture,
} from '../domains/__fixtures__/power.realistic';
import { ROOM_PDX_1_STARTER, ROW_PDX_1_1, ROW_PDX_1_2, SITE_PDX_1, realisticTopologyFixture } from '../domains/__fixtures__/topology.realistic';
import type { TopologyState } from '../domains/topology';
import { gameStateMinimal, MINIMAL_CONTRACT_ID, MINIMAL_ROOM_ID, MINIMAL_ROW_ID, MINIMAL_SITE_ID } from '../fixtures/gameState.minimal';
import { stubOnlyState } from '../fixtures/gameState.stubOnly';
import type { GameState } from '../types';
import {
  selectBreakerTripped,
  selectCurrentRateCentsPerMWh,
  selectDrIntervals,
  selectExactPowerCostCentsForRange,
  selectFacilityDraw,
  selectPUE,
  selectRowITDraw,
  selectSiteBrownedOut,
  selectSiteDraw,
} from './power';

function deepFreeze<T>(value: T): T {
  if (value !== null && (typeof value === 'object' || typeof value === 'function')) {
    for (const key of Object.getOwnPropertyNames(value)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
    Object.freeze(value);
  }
  return value;
}

const testState: GameState = { ...stubOnlyState, topology: realisticTopologyFixture, power: powerRealisticFixture };

describe('power selectors (task-T2.1-brief.md)', () => {
  test("selectRowITDraw returns row-pdx-1-1's instantaneous draw (7.2 of 13MW)", () => {
    expect(selectRowITDraw(testState, ROW_PDX_1_1)).toBe(7.2);
  });

  test('selectRowITDraw returns 0 for the tripped row-pdx-1-2', () => {
    expect(selectRowITDraw(testState, ROW_PDX_1_2)).toBe(0);
  });

  test('selectRowITDraw returns 0 for an unknown row', () => {
    expect(selectRowITDraw(testState, rowId('row-does-not-exist'))).toBe(0);
  });

  test("selectFacilityDraw returns the starter room's cooling draw (3.1MW)", () => {
    expect(selectFacilityDraw(testState, ROOM_PDX_1_STARTER)).toBe(3.1);
  });

  test('selectFacilityDraw returns 0 for an unknown room', () => {
    expect(selectFacilityDraw(testState, roomId('room-does-not-exist'))).toBe(0);
  });

  test('selectSiteDraw sums correctly across the fixture (7.2 IT + 0 IT + 3.1 facility = 10.3)', () => {
    expect(selectSiteDraw(testState, SITE_PDX_1)).toBeCloseTo(10.3);
  });

  test('selectSiteDraw returns 0 for a site with no rooms', () => {
    expect(selectSiteDraw(testState, siteId('site-does-not-exist'))).toBe(0);
  });

  test('selectBreakerTripped both rows: false for row-pdx-1-1, true for row-pdx-1-2', () => {
    expect(selectBreakerTripped(testState, ROW_PDX_1_1)).toBe(false);
    expect(selectBreakerTripped(testState, ROW_PDX_1_2)).toBe(true);
  });

  test('selectBreakerTripped returns false for an unknown row', () => {
    expect(selectBreakerTripped(testState, rowId('row-does-not-exist'))).toBe(false);
  });

  test('selectDrIntervals returns empty readonly (alpha: flat $80/MWh, no DR)', () => {
    const result = selectDrIntervals(testState);
    expect(result).toEqual([]);
    expect(Array.isArray(result)).toBe(true);
  });
});

describe('selectPUE', () => {
  test('PUE math: IT 10MW + facility 2MW draw ⇒ 1.2', () => {
    const site = siteId('site-pue-math');
    const room = roomId('room-pue-math');
    const row = rowId('row-pue-math');
    const topology: TopologyState = {
      sites: { [site]: { id: site, name: 'PUE Math', feedCapacityMW: 30, feedUpgradesPurchased: 0 } },
      rooms: {
        [room]: {
          id: room,
          siteId: site,
          acquisition: 'leased',
          leasePerDayCents: 0,
          floorPositions: 10,
          status: 'active',
          openedAtTick: 0,
          isStarterRoom: false,
          facilityFeedCapacityMW: 1000,
        },
      },
      rows: { [row]: { id: row, roomId: room, floorPosition: 1, breakerLimitMW: 13, breakerUpgrade: 'none', energized: true } },
      slots: {},
    };
    const power: PowerState = {
      rowDraw: { [row]: { instantaneousMW: 10, breakerTripped: false } },
      facilityDraw: { [room]: 2 },
      siteBrownoutUntilTick: {},
      surges: [],
      energyBilledCents: 0,
      drCurtailment: [],
    };
    const state: GameState = { ...stubOnlyState, topology, power };

    expect(selectPUE(state, site)).toBeCloseTo(1.2);
  });

  test('PUE guards IT === 0 by returning 1.0 (facility draw with no IT load)', () => {
    const site = siteId('site-pue-zero');
    const room = roomId('room-pue-zero');
    const topology: TopologyState = {
      sites: { [site]: { id: site, name: 'PUE Zero', feedCapacityMW: 30, feedUpgradesPurchased: 0 } },
      rooms: {
        [room]: {
          id: room,
          siteId: site,
          acquisition: 'leased',
          leasePerDayCents: 0,
          floorPositions: 10,
          status: 'active',
          openedAtTick: 0,
          isStarterRoom: false,
          facilityFeedCapacityMW: 1000,
        },
      },
      rows: {},
      slots: {},
    };
    const power: PowerState = {
      rowDraw: {},
      facilityDraw: { [room]: 5 },
      siteBrownoutUntilTick: {},
      surges: [],
      energyBilledCents: 0,
      drCurtailment: [],
    };
    const state: GameState = { ...stubOnlyState, topology, power };

    expect(selectPUE(state, site)).toBe(1.0);
  });

  test('selectPUE guards IT === 0 by returning 1.0 for a site with no rooms at all', () => {
    expect(selectPUE(stubOnlyState, siteId('site-does-not-exist'))).toBe(1.0);
  });
});

describe('selectSiteBrownedOut', () => {
  const site = siteId('site-brownout-test');
  const power: PowerState = {
    rowDraw: {},
    facilityDraw: {},
    siteBrownoutUntilTick: { [site]: 100 },
    surges: [],
    energyBilledCents: 0,
    drCurtailment: [],
  };
  const state: GameState = { ...stubOnlyState, power };

  test('boundary: true just under (tick 99 < untilTick 100)', () => {
    expect(selectSiteBrownedOut(state, site, 99)).toBe(true);
  });

  test('boundary: false exactly at (tick 100 === untilTick 100)', () => {
    expect(selectSiteBrownedOut(state, site, 100)).toBe(false);
  });

  test('boundary: false just over (tick 101 > untilTick 100)', () => {
    expect(selectSiteBrownedOut(state, site, 101)).toBe(false);
  });

  test('false when siteBrownoutUntilTick is absent/0 (no brownout)', () => {
    expect(selectSiteBrownedOut(testState, SITE_PDX_1, 0)).toBe(false);
    expect(selectSiteBrownedOut(testState, SITE_PDX_1, 999)).toBe(false);
  });
});

describe('selectCurrentRateCentsPerMWh (task-B2.1-brief.md, §3.4 time-of-day pricing)', () => {
  // Rate doesn't depend on GameState content, only `tick` + BALANCE.tod —
  // any valid state works here.
  const state = testState;

  test('13:59:59 (tick 50399) -> baseline 1.0x = 8000 cents/MWh', () => {
    expect(selectCurrentRateCentsPerMWh(state, 13 * 3600 + 3599)).toBe(8000);
  });

  test('14:00:00 (tick 50400) -> peak 1.35x = 10800 cents/MWh', () => {
    expect(selectCurrentRateCentsPerMWh(state, 14 * 3600)).toBe(10800);
  });

  test('19:59:59 (tick 71999) -> still peak 1.35x = 10800 cents/MWh', () => {
    expect(selectCurrentRateCentsPerMWh(state, 19 * 3600 + 3599)).toBe(10800);
  });

  test('20:00:00 (tick 72000) -> back to baseline 1.0x = 8000 cents/MWh', () => {
    expect(selectCurrentRateCentsPerMWh(state, 20 * 3600)).toBe(8000);
  });

  test('midnight (tick 0) -> off-peak 0.8x = 6400 cents/MWh', () => {
    expect(selectCurrentRateCentsPerMWh(state, 0)).toBe(6400);
  });

  test('05:59:59 (tick 21599), still off-peak; 06:00:00 (tick 21600), back to baseline', () => {
    expect(selectCurrentRateCentsPerMWh(state, 5 * 3600 + 3599)).toBe(6400);
    expect(selectCurrentRateCentsPerMWh(state, 6 * 3600)).toBe(8000);
  });

  test('rate repeats identically on day 2 (tick + 86400)', () => {
    expect(selectCurrentRateCentsPerMWh(state, 14 * 3600 + 86_400)).toBe(10800);
  });
});

// task-BI0 (B4.4 review finding, "Added scope"): selectExactPowerCostCentsForRange
// used to be a line-identical reimplementation of domains/power.ts's own
// advanceContinuous billing math, with nothing enforcing the two stayed in
// lockstep. Both now consume the SAME exported pure helpers
// (billingSegmentsForSite, jitterMultiplier, exactPeriodicEnergyCentsOverSegments,
// facilityEnergyCentsOverSegments) — this pins that agreement directly
// (selector vs. domain, not routed through economy.ts's own separate
// per-tick-rounding pipeline the B4.4 pairwise test already covers) across a
// fixed set of adversarial spans: ToD band edges (peak/off-peak/baseline
// boundaries), DR interval overlaps (before/during/straddling/after), and
// pattern-cycle remainders (sub-cycle, exactly one cycle, over one cycle,
// multi-day). A fixed list, not randomized — deterministic and exhaustive
// enough to catch a real divergence.
describe('selectExactPowerCostCentsForRange ≡ domains/power.ts\'s advanceContinuous (task-BI0, B4.4 review finding)', () => {
  const contract = gameStateMinimal.contracts.active[MINIMAL_CONTRACT_ID];
  if (!contract) throw new Error('MINIMAL_CONTRACT_ID missing from gameStateMinimal fixture');

  // Scaled up from the starter contract's tiny 0.3MW draw (same rationale as
  // tests/integration/pairwise/power-economy.billing.test.ts's bigDrawState:
  // comfortably under the starter row's breaker limit, but well clear of
  // any incidental precision noise).
  const bigDrawGameState: GameState = {
    ...gameStateMinimal,
    contracts: {
      ...gameStateMinimal.contracts,
      active: {
        ...gameStateMinimal.contracts.active,
        [MINIMAL_CONTRACT_ID]: { ...contract, offer: { ...contract.offer, maxDrawMW: 8 } },
      },
    },
  };

  const FACILITY_COOLING_UNIT = coolingUnitId('cooling-reconciliation-fixture');
  const facilityDrawState: GameState = {
    ...bigDrawGameState,
    assets: {
      ...bigDrawGameState.assets,
      coolingUnits: {
        [FACILITY_COOLING_UNIT]: {
          id: FACILITY_COOLING_UNIT,
          roomId: MINIMAL_ROOM_ID,
          floorPosition: 1,
          ratingMW: 2,
          condition: 100,
          online: true,
          scheduledFailure: null,
          history: [],
        } satisfies CoolingUnit,
      },
    },
  };

  const drInterval: DrInterval = {
    id: 'dr-reconciliation-fixture',
    siteId: MINIMAL_SITE_ID,
    startTick: 1000,
    durationTicks: 500, // active [1000, 1500)
    curtailFraction: BALANCE.dr.curtailFraction,
    paymentCentsPerMWhAvoided: BALANCE.dr.paymentCentsPerMWhAvoided,
  };
  const withDrState: GameState = { ...facilityDrawState, power: { ...facilityDrawState.power, drCurtailment: [drInterval] } };

  // [fromTick, toTick) adversarial spans: ToD band edges, DR overlaps
  // (before/fully-inside/straddling-the-end/after), and cycle remainders
  // (sub-cycle, exactly one cycle, one-cycle-plus-remainder, multi-day).
  const ADVERSARIAL_SPANS: [number, number][] = [
    [0, 30], // sub-cycle remainder-only, off-peak band
    [3595, 3605], // straddles the off-peak/baseline hour boundary (3600), sub-cycle
    [0, 3600], // exactly 60 pattern cycles, one full hour
    [50_395, 50_405], // straddles the baseline/peak boundary (50_400 = 14:00)
    [71_995, 72_005], // straddles the peak/baseline boundary (72_000 = 20:00)
    [900, 1100], // straddles the DR interval's OWN start (1000) — before/during
    [1450, 1550], // straddles the DR interval's OWN end (1500) — during/after
    [1000, 1500], // fully inside the DR interval
    [0, 61], // one full pattern cycle (60) plus a 1-tick remainder
    [80_000, 90_000], // multi-hour span crossing the day boundary (86_400)
  ];

  test.each(ADVERSARIAL_SPANS)('span [%d, %d): selector and domain agree to the cent, with and without an active DR interval', (fromTick, toTick) => {
    for (const state of [facilityDrawState, withDrState]) {
      const ctx = makeTickContext(state);
      const domainDelta = powerRealModule.advanceContinuous(state.power, fromTick, toTick, ctx).energyBilledCents - state.power.energyBilledCents;
      const selectorValue = selectExactPowerCostCentsForRange(state, fromTick, toTick);
      expect(selectorValue).toBeCloseTo(domainDelta, 6);
    }
  });

  test('a tripped row contributes zero to both the selector and the domain identically', () => {
    const trippedState: GameState = {
      ...facilityDrawState,
      power: { ...facilityDrawState.power, rowDraw: { [MINIMAL_ROW_ID]: { instantaneousMW: 0, breakerTripped: true } } },
    };
    const ctx = makeTickContext(trippedState);

    // Only the facility (cooling) draw remains — the tripped row's IT draw
    // is excluded by both paths' identical `rowDraw[row.id]?.breakerTripped`
    // guard.
    const domainDelta =
      powerRealModule.advanceContinuous(trippedState.power, 0, 3600, ctx).energyBilledCents - trippedState.power.energyBilledCents;
    const selectorValue = selectExactPowerCostCentsForRange(trippedState, 0, 3600);
    expect(domainDelta).toBeGreaterThan(0); // sanity: facility draw still bills
    expect(selectorValue).toBeCloseTo(domainDelta, 6);
  });
});

describe('power fixture sanity (task-T2.1-brief.md)', () => {
  test('references the topology fixture\'s ids and carries a non-zero billed total plus one active surge', () => {
    expect(powerRealisticFixture.energyBilledCents).toBeGreaterThan(0);
    expect(powerRealisticFixture.surges).toHaveLength(1);
    expect(powerRealisticFixture.surges[0]?.placementId).toBe(FIXTURE_SURGE_PLACEMENT_ID);
    expect(powerRealisticFixture.surges[0]?.startedAtTick).toBe(FIXTURE_SURGE_STARTED_AT_TICK);
    expect(powerRealisticFixture.drCurtailment).toEqual([]);
  });
});

describe('power selectors never mutate state (freeze test)', () => {
  test('all 8 power selectors run clean against a deep-frozen GameState', () => {
    const frozenState: GameState = deepFreeze({
      ...stubOnlyState,
      topology: structuredClone(realisticTopologyFixture),
      power: structuredClone(powerRealisticFixture),
    });
    const before = JSON.stringify(frozenState);

    expect(() => {
      selectRowITDraw(frozenState, ROW_PDX_1_1);
      selectFacilityDraw(frozenState, ROOM_PDX_1_STARTER);
      selectSiteDraw(frozenState, SITE_PDX_1);
      selectPUE(frozenState, SITE_PDX_1);
      selectBreakerTripped(frozenState, ROW_PDX_1_2);
      selectSiteBrownedOut(frozenState, SITE_PDX_1, 0);
      selectDrIntervals(frozenState);
      selectCurrentRateCentsPerMWh(frozenState, 0);
    }).not.toThrow();

    expect(JSON.stringify(frozenState)).toBe(before);
    expect(Object.isFrozen(frozenState)).toBe(true);
    expect(Object.isFrozen(frozenState.power)).toBe(true);
    expect(Object.isFrozen(frozenState.power.rowDraw)).toBe(true);
    expect(Object.isFrozen(frozenState.power.surges)).toBe(true);
  });
});
