// Selector tests for thermal (task-T2.3-brief.md): heat load (Σ rack draw ×
// tier heatRatio, including the L1 0.6 ratio), room temp/over-temp reads,
// and the stranded-capacity binding-constraint classifier in both
// directions — plus a selectors-never-mutate freeze test.
import { describe, expect, test } from 'vitest';
import { AMBIENT_ROOM_TEMP_C } from '../domains/thermal';
import { thermalRealisticFixture } from '../domains/__fixtures__/thermal.realistic';
import { ROOM_PDX_1_STARTER, realisticTopologyFixture } from '../domains/__fixtures__/topology.realistic';
import { stubOnlyState } from '../fixtures/gameState.stubOnly';
import { coolingUnitId, rackId, roomId, rowId, siteId, slotId } from '../ids';
import type { GameState } from '../types';
import { selectHeatLoadMW, selectRoomOverTemp, selectRoomTempC, selectStrandedCapacity } from './thermal';

function deepFreeze<T>(value: T): T {
  if (value !== null && (typeof value === 'object' || typeof value === 'function')) {
    for (const key of Object.getOwnPropertyNames(value)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
    Object.freeze(value);
  }
  return value;
}

const SITE = siteId('site-1');
const ROOM = roomId('room-1');
const ROW = rowId('row-1');

// One site/room/row with a caller-supplied list of (tier, online) racks in
// its slots, a controlled row draw, breaker limit, and cooling capacity —
// everything selectHeatLoadMW/selectStrandedCapacity read.
function makeState(config: {
  racks?: { tier: 'AC1' | 'G1' | 'G2' | 'L1'; online?: boolean }[];
  rowInstantaneousMW?: number;
  breakerLimitMW?: number;
  breakerTripped?: boolean;
  coolingRatingMW?: number;
  coolingOnline?: boolean;
}): GameState {
  const racks = config.racks ?? [{ tier: 'AC1' }];
  const slots: GameState['topology']['slots'] = {};
  const rackEntries: GameState['assets']['racks'] = {};

  racks.forEach((r, i) => {
    const slotId_ = slotId(`slot-${String(i)}`);
    const rackId_ = rackId(`rack-${String(i)}`);
    slots[slotId_] = { id: slotId_, rowId: ROW, rackId: rackId_ };
    rackEntries[rackId_] = {
      id: rackId_,
      tier: r.tier,
      condition: 100,
      ageTicks: 0,
      purchaseCents: 0,
      purchasedAtTick: 0,
      location: { kind: 'slot', slotId: slotId_ },
      online: r.online ?? true,
      scheduledFailure: null,
      history: [],
    };
  });

  const topology: GameState['topology'] = {
    sites: { [SITE]: { id: SITE, name: 'Test', feedCapacityMW: 1000, feedUpgradesPurchased: 0 } },
    rooms: {
      [ROOM]: {
        id: ROOM,
        siteId: SITE,
        acquisition: 'leased',
        leasePerDayCents: 0,
        floorPositions: 10,
        status: 'active',
        openedAtTick: 0,
        isStarterRoom: true,
        facilityFeedCapacityMW: 1000,
      },
    },
    rows: {
      [ROW]: { id: ROW, roomId: ROOM, floorPosition: 1, breakerLimitMW: config.breakerLimitMW ?? 13, breakerUpgrade: 'none', energized: true },
    },
    slots,
  };

  const assets: GameState['assets'] = {
    racks: rackEntries,
    coolingUnits: {
      [coolingUnitId('cooling-0')]: {
        id: coolingUnitId('cooling-0'),
        roomId: ROOM,
        floorPosition: 1,
        ratingMW: config.coolingRatingMW ?? 0,
        condition: 100,
        online: config.coolingOnline ?? true,
        scheduledFailure: null,
        history: [],
      },
    },
    tools: {},
    preventedFailureCount: 0,
    unlockedTiers: ['AC1'],
    lifetimeAggregates: { failures: 0, repairs: 0, maintenances: 0 },
    overTempRooms: {},
    nextAssetSeq: 1,
    generationLaunches: { fired: [] },
  };

  const power: GameState['power'] = {
    rowDraw: { [ROW]: { instantaneousMW: config.rowInstantaneousMW ?? 0, breakerTripped: config.breakerTripped ?? false } },
    facilityDraw: {},
    siteBrownoutUntilTick: {},
    surges: [],
    energyBilledCents: 0,
    drCurtailment: [],
  };

  return { ...stubOnlyState, topology, assets, power };
}

describe('selectRoomTempC / selectRoomOverTemp (task-T2.3-brief.md)', () => {
  test('default to ambient 22°C and not-over-temp for a room with no thermal record', () => {
    expect(selectRoomTempC(stubOnlyState, ROOM_PDX_1_STARTER)).toBe(AMBIENT_ROOM_TEMP_C);
    expect(selectRoomOverTemp(stubOnlyState, ROOM_PDX_1_STARTER)).toBe(false);
  });

  test('reads the realistic fixture’s over-temp starter room', () => {
    const state: GameState = { ...stubOnlyState, topology: realisticTopologyFixture, thermal: thermalRealisticFixture };
    expect(selectRoomTempC(state, ROOM_PDX_1_STARTER)).toBe(28.5);
    expect(selectRoomOverTemp(state, ROOM_PDX_1_STARTER)).toBe(true);
  });
});

describe('selectHeatLoadMW (task-T2.3-brief.md)', () => {
  test('heat load = draw × heatRatio for a single-tier row (AC1, heatRatio 1.0)', () => {
    const state = makeState({ racks: [{ tier: 'AC1' }], rowInstantaneousMW: 5 });
    expect(selectHeatLoadMW(state, ROOM)).toBeCloseTo(5 * 1.0, 9);
  });

  test('L1’s 0.6 heatRatio applies even though L1 is post-alpha (the domain doesn’t branch on tier)', () => {
    const state = makeState({ racks: [{ tier: 'L1' }], rowInstantaneousMW: 5 });
    expect(selectHeatLoadMW(state, ROOM)).toBeCloseTo(5 * 0.6, 9);
  });

  test('a row’s draw is apportioned evenly across its online racks before applying each one’s heatRatio', () => {
    // 2 AC1 (ratio 1.0) + 1 L1 (ratio 0.6), 6MW row draw -> 2MW/rack share.
    const state = makeState({ racks: [{ tier: 'AC1' }, { tier: 'AC1' }, { tier: 'L1' }], rowInstantaneousMW: 6 });
    const expected = 2 * 1.0 + 2 * 1.0 + 2 * 0.6;
    expect(selectHeatLoadMW(state, ROOM)).toBeCloseTo(expected, 9);
  });

  test('offline racks are excluded from both the draw apportionment and the heat sum', () => {
    const state = makeState({ racks: [{ tier: 'AC1' }, { tier: 'AC1', online: false }], rowInstantaneousMW: 4 });
    // Only 1 online rack -> its full share is the whole row draw.
    expect(selectHeatLoadMW(state, ROOM)).toBeCloseTo(4 * 1.0, 9);
  });

  test('returns 0 for a room with no rows/racks', () => {
    expect(selectHeatLoadMW(stubOnlyState, roomId('room-does-not-exist'))).toBe(0);
  });
});

describe('selectStrandedCapacity (task-T2.3-brief.md)', () => {
  test('binding constraint is cooling when cooling headroom (1MW) is smaller than breaker headroom (3MW)', () => {
    // AC1 (heatRatio 1.0), breakerLimit 13, draw 10 -> power headroom
    // 13-10 = 3MW; heatLoad = 10×1.0 = 10MW, coolingCapacity 11 -> cooling
    // headroom 11-10 = 1MW. min(3, 1) = 1, binding = cooling.
    const state = makeState({ racks: [{ tier: 'AC1' }], rowInstantaneousMW: 10, breakerLimitMW: 13, coolingRatingMW: 11 });
    const result = selectStrandedCapacity(state, ROOM);
    expect(result.bindingConstraint).toBe('cooling');
    expect(result.strandedMW).toBeCloseTo(1, 9);
  });

  test('binding constraint is power when breaker headroom (1MW) is smaller than cooling headroom (3MW)', () => {
    // breakerLimit 13, draw 12 -> power headroom 13-12 = 1MW; heatLoad =
    // 12×1.0 = 12MW, coolingCapacity 15 -> cooling headroom 15-12 = 3MW.
    // min(1, 3) = 1, binding = power.
    const state = makeState({ racks: [{ tier: 'AC1' }], rowInstantaneousMW: 12, breakerLimitMW: 13, coolingRatingMW: 15 });
    const result = selectStrandedCapacity(state, ROOM);
    expect(result.bindingConstraint).toBe('power');
    expect(result.strandedMW).toBeCloseTo(1, 9);
  });

  test('a tripped row contributes 0 power headroom, not its (stale) breaker limit', () => {
    const state = makeState({ racks: [{ tier: 'AC1' }], rowInstantaneousMW: 20, breakerLimitMW: 13, breakerTripped: true, coolingRatingMW: 100 });
    const result = selectStrandedCapacity(state, ROOM);
    expect(result.strandedMW).toBe(0);
    expect(result.bindingConstraint).toBe('power');
  });
});

describe('thermal selectors never mutate state (freeze test)', () => {
  test('all 4 thermal selectors run clean against a deep-frozen GameState', () => {
    const frozenState: GameState = deepFreeze({
      ...stubOnlyState,
      topology: structuredClone(realisticTopologyFixture),
      thermal: structuredClone(thermalRealisticFixture),
    });
    const before = JSON.stringify(frozenState);

    expect(() => {
      selectRoomTempC(frozenState, ROOM_PDX_1_STARTER);
      selectRoomOverTemp(frozenState, ROOM_PDX_1_STARTER);
      selectHeatLoadMW(frozenState, ROOM_PDX_1_STARTER);
      selectStrandedCapacity(frozenState, ROOM_PDX_1_STARTER);
    }).not.toThrow();

    expect(JSON.stringify(frozenState)).toBe(before);
    expect(Object.isFrozen(frozenState)).toBe(true);
    expect(Object.isFrozen(frozenState.thermal)).toBe(true);
  });
});
