// Selector tests against the realistic assets + topology fixtures
// (task-T1.3-brief.md). Every selector is exercised against non-empty,
// hand-authored data, plus a "selectors never mutate" property test against
// a deep-frozen GameState.
import { describe, expect, test } from 'vitest';
import { rackId, roomId, siteId } from '../ids';
import { BALANCE } from '../balance';
import type { AssetsState } from '../domains/assets';
import {
  COOLING_UNIT_1,
  COOLING_UNIT_2,
  RACK_AC1_1,
  RACK_AC1_2,
  RACK_AC1_3,
  RACK_AC1_3_SCHEDULED_FAILURE,
  RACK_G1_1,
  RACK_G1_2,
  TOOL_DIAGNOSTIC_KIT,
  assetsRealisticFixture,
  coolingUnit2,
  rackAc1_3,
  rackG1_1,
} from '../domains/__fixtures__/assets.realistic';
import { ROOM_PDX_1_STARTER, SITE_PDX_1, realisticTopologyFixture } from '../domains/__fixtures__/topology.realistic';
import { stubOnlyState } from '../fixtures/gameState.stubOnly';
import type { GameState } from '../types';
import {
  selectBookValueCents,
  selectCoolingCapacityMW,
  selectHazardousRacks,
  selectHighestOwnedTier,
  selectHighestTopTierRepairCostCents,
  selectOnlineRacksInRoom,
  selectPreventedFailureCount,
  selectRack,
} from './assets';

function deepFreeze<T>(value: T): T {
  if (value !== null && (typeof value === 'object' || typeof value === 'function')) {
    for (const key of Object.getOwnPropertyNames(value)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
    Object.freeze(value);
  }
  return value;
}

const testState: GameState = {
  ...stubOnlyState,
  topology: realisticTopologyFixture,
  assets: assetsRealisticFixture,
};

describe('assets fixture sanity (task-T1.3-brief.md)', () => {
  test('has 3 AC1 + 2 G1 racks at the documented conditions', () => {
    expect(assetsRealisticFixture.racks[RACK_AC1_1]?.condition).toBe(92);
    expect(assetsRealisticFixture.racks[RACK_AC1_2]?.condition).toBe(88);
    expect(assetsRealisticFixture.racks[RACK_AC1_3]?.condition).toBe(71);
    expect(assetsRealisticFixture.racks[RACK_G1_1]?.condition).toBe(97);
    expect(assetsRealisticFixture.racks[RACK_G1_2]?.condition).toBe(95);
  });

  test('has 2 cooling units (8MW / 10MW) and 1 diagnostic-kit tool', () => {
    expect(assetsRealisticFixture.coolingUnits[COOLING_UNIT_1]?.ratingMW).toBe(8);
    expect(assetsRealisticFixture.coolingUnits[COOLING_UNIT_2]?.ratingMW).toBe(10);
    expect(Object.keys(assetsRealisticFixture.tools)).toEqual([TOOL_DIAGNOSTIC_KIT]);
  });

  test('preventedFailureCount is 1, unlockedTiers is [AC1, G1]', () => {
    expect(assetsRealisticFixture.preventedFailureCount).toBe(1);
    expect(assetsRealisticFixture.unlockedTiers).toEqual(['AC1', 'G1']);
  });

  test('rack-ac1-3 carries the fixture\'s one scheduledFailure', () => {
    expect(assetsRealisticFixture.racks[RACK_AC1_3]?.scheduledFailure).toEqual(RACK_AC1_3_SCHEDULED_FAILURE);
    for (const id of [RACK_AC1_1, RACK_AC1_2, RACK_G1_1, RACK_G1_2] as const) {
      expect(assetsRealisticFixture.racks[id]?.scheduledFailure).toBeNull();
    }
  });
});

describe('selectRack', () => {
  test('returns the rack for a known id', () => {
    expect(selectRack(testState, RACK_G1_1)?.tier).toBe('G1');
  });

  test('returns null for an unknown id', () => {
    expect(selectRack(testState, rackId('rack-does-not-exist'))).toBeNull();
  });
});

describe('selectHighestTopTierRepairCostCents (named test, task-T1.3-brief.md)', () => {
  test('=== 210_000 over the AC1+G1 fixture (G1 repair cost, §3.8)', () => {
    expect(selectHighestTopTierRepairCostCents(testState)).toBe(210_000);
    expect(selectHighestTopTierRepairCostCents(testState)).toBe(BALANCE.tiers.G1.repairCostCents);
  });

  test('returns 0 when no racks are owned', () => {
    const empty: AssetsState = { ...assetsRealisticFixture, racks: {} };
    expect(selectHighestTopTierRepairCostCents({ ...testState, assets: empty })).toBe(0);
  });
});

describe('selectHighestOwnedTier (§3.7 tier-ceiling input, task-B4.1-brief.md)', () => {
  test('the AC1+G1 fixture reports G1 as the highest owned tier', () => {
    expect(selectHighestOwnedTier(testState)).toBe('G1');
  });

  test('returns null when no racks are owned', () => {
    const empty: AssetsState = { ...assetsRealisticFixture, racks: {} };
    expect(selectHighestOwnedTier({ ...testState, assets: empty })).toBeNull();
  });

  test('a rack sitting in warehouse storage (not installed) still counts as owned', () => {
    const withStoredL1: AssetsState = {
      ...assetsRealisticFixture,
      racks: {
        ...assetsRealisticFixture.racks,
        [rackId('rack-l1-storage-test')]: {
          id: rackId('rack-l1-storage-test'),
          tier: 'L1',
          condition: 50,
          ageTicks: 0,
          purchaseCents: BALANCE.tiers.L1.costCents,
          purchasedAtTick: 0,
          location: { kind: 'storage', siteId: siteId('site-pdx-1') },
          online: false,
          scheduledFailure: null,
          history: [],
        },
      },
    };
    expect(selectHighestOwnedTier({ ...testState, assets: withStoredL1 })).toBe('L1');
  });
});

describe('selectBookValueCents (named test, task-T1.3-brief.md)', () => {
  test('a G1 rack === 1_050_000 (50% current-gen of the 2_100_000 purchase price)', () => {
    expect(selectBookValueCents(testState, RACK_G1_1)).toBe(1_050_000);
  });

  test('an AC1 rack is 50% of its 800_000 purchase price', () => {
    expect(selectBookValueCents(testState, RACK_AC1_1)).toBe(400_000);
  });

  test('returns 0 for an unknown rack', () => {
    expect(selectBookValueCents(testState, rackId('rack-does-not-exist'))).toBe(0);
  });
});

describe('selectCoolingCapacityMW (named test, task-T1.3-brief.md)', () => {
  test('sums only online units: fixture default has cooling-2 offline ⇒ 8', () => {
    expect(selectCoolingCapacityMW(testState, ROOM_PDX_1_STARTER)).toBe(8);
  });

  test('flipping cooling-2 online sums both ⇒ 18', () => {
    const bothOnline: AssetsState = {
      ...assetsRealisticFixture,
      coolingUnits: {
        ...assetsRealisticFixture.coolingUnits,
        [COOLING_UNIT_2]: { ...coolingUnit2, online: true },
      },
    };
    expect(selectCoolingCapacityMW({ ...testState, assets: bothOnline }, ROOM_PDX_1_STARTER)).toBe(18);
  });

  test('returns 0 for a room with no cooling units', () => {
    expect(selectCoolingCapacityMW(testState, roomId('room-does-not-exist'))).toBe(0);
  });
});

describe('selectPreventedFailureCount (named test, task-T1.3-brief.md)', () => {
  test('=== 1 from fixture', () => {
    expect(selectPreventedFailureCount(testState, SITE_PDX_1)).toBe(1);
  });
});

describe('selectOnlineRacksInRoom', () => {
  test('returns all 5 fixture racks (all online, all in the starter room)', () => {
    expect(selectOnlineRacksInRoom(testState, ROOM_PDX_1_STARTER)).toEqual(
      [RACK_AC1_1, RACK_AC1_2, RACK_AC1_3, RACK_G1_1, RACK_G1_2].sort(),
    );
  });

  test('excludes a rack once it goes offline', () => {
    const oneOffline: AssetsState = {
      ...assetsRealisticFixture,
      racks: { ...assetsRealisticFixture.racks, [RACK_G1_1]: { ...rackG1_1, online: false } },
    };
    expect(selectOnlineRacksInRoom({ ...testState, assets: oneOffline }, ROOM_PDX_1_STARTER)).toEqual(
      [RACK_AC1_1, RACK_AC1_2, RACK_AC1_3, RACK_G1_2].sort(),
    );
  });

  test('returns [] for a room with no racks', () => {
    expect(selectOnlineRacksInRoom(testState, roomId('room-does-not-exist'))).toEqual([]);
  });
});

describe('selectHazardousRacks', () => {
  test('the fixture default has no hazardous racks (lowest condition 71 is above the 60 knee)', () => {
    expect(selectHazardousRacks(testState)).toEqual([]);
  });

  test('a rack under the condition knee (60) is hazardous', () => {
    const lowCondition: AssetsState = {
      ...assetsRealisticFixture,
      racks: { ...assetsRealisticFixture.racks, [RACK_AC1_3]: { ...rackAc1_3, condition: 55 } },
    };
    expect(selectHazardousRacks({ ...testState, assets: lowCondition })).toEqual([RACK_AC1_3]);
  });

  test('a rack in storage (no slot) is only hazardous via condition, never over-temp', () => {
    const stored: AssetsState = {
      ...assetsRealisticFixture,
      racks: {
        ...assetsRealisticFixture.racks,
        [RACK_AC1_3]: { ...rackAc1_3, condition: 55, location: { kind: 'storage', siteId: SITE_PDX_1 } },
      },
    };
    expect(selectHazardousRacks({ ...testState, assets: stored })).toEqual([RACK_AC1_3]);
  });
});

describe('assets selectors never mutate state (freeze test)', () => {
  test('all 7 assets selectors run clean against a deep-frozen GameState', () => {
    const frozenState: GameState = deepFreeze({
      ...stubOnlyState,
      topology: structuredClone(realisticTopologyFixture),
      assets: structuredClone(assetsRealisticFixture),
    });
    const before = JSON.stringify(frozenState);

    expect(() => {
      selectRack(frozenState, RACK_AC1_1);
      selectHazardousRacks(frozenState);
      selectPreventedFailureCount(frozenState, SITE_PDX_1);
      selectHighestTopTierRepairCostCents(frozenState);
      selectBookValueCents(frozenState, RACK_G1_1);
      selectCoolingCapacityMW(frozenState, ROOM_PDX_1_STARTER);
      selectOnlineRacksInRoom(frozenState, ROOM_PDX_1_STARTER);
    }).not.toThrow();

    expect(JSON.stringify(frozenState)).toBe(before);
    expect(Object.isFrozen(frozenState)).toBe(true);
    expect(Object.isFrozen(frozenState.assets)).toBe(true);
    expect(Object.isFrozen(frozenState.assets.racks)).toBe(true);
    expect(Object.isFrozen(frozenState.assets.coolingUnits)).toBe(true);
  });
});
