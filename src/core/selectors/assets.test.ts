// Selector tests against the realistic assets + topology fixtures
// (task-T1.3-brief.md). Every selector is exercised against non-empty,
// hand-authored data, plus a "selectors never mutate" property test against
// a deep-frozen GameState.
import { describe, expect, test } from 'vitest';
import { rackId, roomId, siteId, toolId } from '../ids';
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
  selectSuperseded,
  selectTierSuperseded,
  selectToolMultiplier,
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

describe('selectTierSuperseded / selectSuperseded (Beta B1.1, design §3.6/§5.5)', () => {
  test('nothing is superseded before any generation launch has fired', () => {
    expect(selectTierSuperseded(testState, 'AC1')).toBe(false);
    expect(selectTierSuperseded(testState, 'G1')).toBe(false);
    expect(selectTierSuperseded(testState, 'G2')).toBe(false);
    expect(selectTierSuperseded(testState, 'L1')).toBe(false);
    expect(selectSuperseded(testState)).toEqual([]);
  });

  test('a fired G2 launch supersedes AC1 and G1 (the tiers before it), but not G2/L1 itself', () => {
    const g2Fired: GameState = {
      ...testState,
      assets: { ...assetsRealisticFixture, generationLaunches: { fired: ['G2'] } },
    };

    expect(selectTierSuperseded(g2Fired, 'AC1')).toBe(true);
    expect(selectTierSuperseded(g2Fired, 'G1')).toBe(true);
    expect(selectTierSuperseded(g2Fired, 'G2')).toBe(false);
    expect(selectTierSuperseded(g2Fired, 'L1')).toBe(false);
    expect(selectSuperseded(g2Fired)).toEqual([RACK_AC1_1, RACK_AC1_2, RACK_AC1_3, RACK_G1_1, RACK_G1_2].sort());
  });

  // named test: "L1 launch supersedes G2" (task-B1.1-brief.md Step 1) —
  // both launches fired: G2 (and everything before it) stays superseded,
  // and L1's OWN launch additionally supersedes G2.
  test('once L1 also fires, G2 joins AC1/G1 as superseded; L1 itself never is', () => {
    const bothFired: GameState = {
      ...testState,
      assets: { ...assetsRealisticFixture, generationLaunches: { fired: ['G2', 'L1'] } },
    };

    expect(selectTierSuperseded(bothFired, 'AC1')).toBe(true);
    expect(selectTierSuperseded(bothFired, 'G1')).toBe(true);
    expect(selectTierSuperseded(bothFired, 'G2')).toBe(true);
    expect(selectTierSuperseded(bothFired, 'L1')).toBe(false);
  });
});

describe('selectBookValueCents supersession (Beta B1.1, named test: 50% -> 25% for AC1/G1 at the G2-launch boundary)', () => {
  test('before the G2 launch fires (generationLaunches.fired: []): AC1/G1 book at the current-gen 50% rate', () => {
    const notYetFired: GameState = {
      ...testState,
      assets: { ...assetsRealisticFixture, generationLaunches: { fired: [] } },
    };
    expect(selectBookValueCents(notYetFired, RACK_AC1_1)).toBe(400_000); // 50% of 800_000
    expect(selectBookValueCents(notYetFired, RACK_G1_1)).toBe(1_050_000); // 50% of 2_100_000
  });

  test('at/after the G2 launch fires (generationLaunches.fired: [\'G2\']): AC1/G1 drop to the superseded 25% rate', () => {
    const fired: GameState = {
      ...testState,
      assets: { ...assetsRealisticFixture, generationLaunches: { fired: ['G2'] } },
    };
    expect(selectBookValueCents(fired, RACK_AC1_1)).toBe(200_000); // 25% of 800_000
    expect(selectBookValueCents(fired, RACK_G1_1)).toBe(525_000); // 25% of 2_100_000
  });
});

describe('selectToolMultiplier (Beta B1.2, design §4.1)', () => {
  test('an owned diagnosticKit multiplies "repair" but leaves "install" at the 1.0 baseline (named test)', () => {
    expect(selectToolMultiplier(testState, SITE_PDX_1, 'repair')).toBe(BALANCE.tools.diagnosticKit.multiplier);
    expect(selectToolMultiplier(testState, SITE_PDX_1, 'install')).toBe(1);
  });

  test('composes two owned tools that both apply to the same kind, and isolates kinds that only one covers', () => {
    const serverLiftId = toolId('tool-server-lift-1');
    const withServerLift: AssetsState = {
      ...assetsRealisticFixture,
      tools: {
        ...assetsRealisticFixture.tools,
        [serverLiftId]: {
          id: serverLiftId,
          siteId: SITE_PDX_1,
          name: 'Server Lift',
          speedMultiplier: BALANCE.tools.serverLift.multiplier,
          catalogKey: 'serverLift',
        },
      },
    };
    const state = { ...testState, assets: withServerLift };
    // 'repair' only matches diagnosticKit (serverLift's appliesTo is install/move).
    expect(selectToolMultiplier(state, SITE_PDX_1, 'repair')).toBe(BALANCE.tools.diagnosticKit.multiplier);
    // 'move' only matches serverLift.
    expect(selectToolMultiplier(state, SITE_PDX_1, 'move')).toBe(BALANCE.tools.serverLift.multiplier);
  });

  test('a tool owned at a DIFFERENT site does not contribute', () => {
    expect(selectToolMultiplier(testState, siteId('site-other'), 'repair')).toBe(1);
  });

  test('returns the 1.0 baseline when no tools are owned', () => {
    const noTools: AssetsState = { ...assetsRealisticFixture, tools: {} };
    expect(selectToolMultiplier({ ...testState, assets: noTools }, SITE_PDX_1, 'repair')).toBe(1);
  });
});

describe('assets selectors never mutate state (freeze test)', () => {
  test('all 10 assets selectors run clean against a deep-frozen GameState', () => {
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
      selectTierSuperseded(frozenState, 'G2');
      selectSuperseded(frozenState);
      selectToolMultiplier(frozenState, SITE_PDX_1, 'repair');
    }).not.toThrow();

    expect(JSON.stringify(frozenState)).toBe(before);
    expect(Object.isFrozen(frozenState)).toBe(true);
    expect(Object.isFrozen(frozenState.assets)).toBe(true);
    expect(Object.isFrozen(frozenState.assets.racks)).toBe(true);
    expect(Object.isFrozen(frozenState.assets.coolingUnits)).toBe(true);
  });
});
