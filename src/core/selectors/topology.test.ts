// Selector tests against the realistic topology fixture (task-T1.1-brief.md).
// Every selector is exercised against non-empty, hand-authored data, plus a
// "selectors never mutate" property test against a deep-frozen GameState.
import { describe, expect, test } from 'vitest';
import { BALANCE } from '../balance';
import {
  selectAllSiteIds,
  selectFeedUpgradeState,
  selectLeasedRooms,
  selectOpenFloorPositions,
  selectRoomForRow,
  selectRoomsForSite,
  selectRowForSlot,
  selectRowsInRoom,
  selectSiteForRoom,
  selectSiteOfRack,
  selectSlotsForRow,
  selectStarterRoom,
} from './topology';
import {
  ROOM_PDX_1_STARTER,
  ROW_PDX_1_1,
  ROW_PDX_1_2,
  ROW_PDX_1_3,
  SITE_PDX_1,
  realisticTopologyFixture,
} from '../domains/__fixtures__/topology.realistic';
import type { TopologyState } from '../domains/topology';
import { stubOnlyState } from '../fixtures/gameState.stubOnly';
import { rackId, roomId, rowId, siteId, slotId } from '../ids';
import type { GameState } from '../types';

function deepFreeze<T>(value: T): T {
  if (value !== null && (typeof value === 'object' || typeof value === 'function')) {
    for (const key of Object.getOwnPropertyNames(value)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
    Object.freeze(value);
  }
  return value;
}

const testState: GameState = { ...stubOnlyState, topology: realisticTopologyFixture };

describe('topology selectors (task-T1.1-brief.md)', () => {
  test('selectAllSiteIds returns the sorted list of site ids', () => {
    expect(selectAllSiteIds(testState)).toEqual([SITE_PDX_1]);
  });

  test('selectSlotsForRow returns row 1\'s 5 occupied slots sorted by id', () => {
    const slots = selectSlotsForRow(testState, ROW_PDX_1_1);
    expect(slots.map((slot) => slot.id)).toEqual([
      'slot-row-pdx-1-1-1',
      'slot-row-pdx-1-1-2',
      'slot-row-pdx-1-1-3',
      'slot-row-pdx-1-1-4',
      'slot-row-pdx-1-1-5',
    ]);
    expect(slots.map((slot) => slot.rackId)).toEqual([
      'rack-ac1-1',
      'rack-ac1-2',
      'rack-ac1-3',
      'rack-g1-1',
      'rack-g1-2',
    ]);
  });

  test('selectSlotsForRow returns rows 2/3\'s 5 unoccupied slots each', () => {
    const row2Slots = selectSlotsForRow(testState, ROW_PDX_1_2);
    const row3Slots = selectSlotsForRow(testState, ROW_PDX_1_3);
    expect(row2Slots).toHaveLength(5);
    expect(row3Slots).toHaveLength(5);
    expect(row2Slots.every((slot) => slot.rackId === null)).toBe(true);
    expect(row3Slots.every((slot) => slot.rackId === null)).toBe(true);
  });

  test('selectSlotsForRow returns [] for an unknown row', () => {
    expect(selectSlotsForRow(testState, rowId('row-does-not-exist'))).toEqual([]);
  });

  test('selectRowForSlot resolves the owning row', () => {
    const row = selectRowForSlot(testState, slotId('slot-row-pdx-1-1-1'));
    expect(row?.id).toBe(ROW_PDX_1_1);
  });

  test('selectRowForSlot returns null for an unknown slot', () => {
    expect(selectRowForSlot(testState, slotId('slot-does-not-exist'))).toBeNull();
  });

  test('selectRoomForRow resolves the owning room', () => {
    expect(selectRoomForRow(testState, ROW_PDX_1_1)?.id).toBe(ROOM_PDX_1_STARTER);
    expect(selectRoomForRow(testState, ROW_PDX_1_3)?.id).toBe(ROOM_PDX_1_STARTER);
  });

  test('selectRoomForRow returns null for an unknown row', () => {
    expect(selectRoomForRow(testState, rowId('row-does-not-exist'))).toBeNull();
  });

  test('selectSiteForRoom resolves the owning site', () => {
    expect(selectSiteForRoom(testState, ROOM_PDX_1_STARTER)).toBe(SITE_PDX_1);
  });

  test('selectSiteForRoom returns null for an unknown room', () => {
    expect(selectSiteForRoom(testState, roomId('room-does-not-exist'))).toBeNull();
  });

  test('selectOpenFloorPositions is floorPositions minus 2x the 3 already-opened rows (design §3.5.1 row+cooling-unit pairing)', () => {
    // 10 floor positions, 3 rows opened, each row pairs with 1 cooling unit
    // (2 positions/row) -> 10 - 2*3 = 4 spare, matching the design's own
    // worked example for this exact fixture shape ("using 6 of 10... 4 spare").
    expect(selectOpenFloorPositions(testState, ROOM_PDX_1_STARTER)).toBe(4);
  });

  test('selectOpenFloorPositions returns 0 for an unknown room', () => {
    expect(selectOpenFloorPositions(testState, roomId('room-does-not-exist'))).toBe(0);
  });

  test('selectRowsInRoom returns all 3 rows sorted by id', () => {
    const rows = selectRowsInRoom(testState, ROOM_PDX_1_STARTER);
    expect(rows.map((row) => row.id)).toEqual([ROW_PDX_1_1, ROW_PDX_1_2, ROW_PDX_1_3]);
    expect(rows.map((row) => row.energized)).toEqual([true, true, false]);
  });

  test('selectRowsInRoom returns [] for an unknown room', () => {
    expect(selectRowsInRoom(testState, roomId('room-does-not-exist'))).toEqual([]);
  });

  test('selectStarterRoom finds the isStarterRoom:true room', () => {
    expect(selectStarterRoom(testState)?.id).toBe(ROOM_PDX_1_STARTER);
  });

  test('selectSiteOfRack resolves through slot -> row -> room -> site', () => {
    expect(selectSiteOfRack(testState, rackId('rack-ac1-1'))).toBe(SITE_PDX_1);
    expect(selectSiteOfRack(testState, rackId('rack-ac1-2'))).toBe(SITE_PDX_1);
    expect(selectSiteOfRack(testState, rackId('rack-ac1-3'))).toBe(SITE_PDX_1);
    expect(selectSiteOfRack(testState, rackId('rack-g1-1'))).toBe(SITE_PDX_1);
    expect(selectSiteOfRack(testState, rackId('rack-g1-2'))).toBe(SITE_PDX_1);
  });

  test('selectSiteOfRack returns null for a rack that is not placed in any slot', () => {
    expect(selectSiteOfRack(testState, rackId('rack-does-not-exist'))).toBeNull();
  });
});

// T1.4 review round 1 addendum (a T4.3 review finding): economy can only
// reach the starter room today, so any OTHER leased room accrues no lease
// opex and dodges forced abandonment. Built against a dedicated multi-room,
// multi-site TopologyState (not the shared realistic fixture, which the
// rest of this file's tests — and other domains' tests — depend on staying
// single-site/single-room) so both selectors get real, non-trivial
// coverage: two sites, and a mix of leased/purchased/built/abandoned rooms.
describe('selectRoomsForSite / selectLeasedRooms (T1.4 review round 1 addendum)', () => {
  const siteA = siteId('site-multi-a');
  const siteB = siteId('site-multi-b');

  const roomLeasedActiveA1 = roomId('room-leased-active-a1');
  const roomLeasedActiveA2 = roomId('room-leased-active-a2');
  const roomPurchasedA = roomId('room-purchased-a');
  const roomLeasedAbandonedA = roomId('room-leased-abandoned-a');
  const roomLeasedActiveB = roomId('room-leased-active-b');

  const multiRoomTopology: TopologyState = {
    sites: {
      [siteA]: { id: siteA, name: 'Multi A', feedCapacityMW: 30, feedUpgradesPurchased: 0 },
      [siteB]: { id: siteB, name: 'Multi B', feedCapacityMW: 30, feedUpgradesPurchased: 0 },
    },
    rooms: {
      [roomLeasedActiveA1]: {
        id: roomLeasedActiveA1,
        siteId: siteA,
        acquisition: 'leased',
        leasePerDayCents: 15_000,
        floorPositions: 10,
        status: 'active',
        openedAtTick: 0,
        isStarterRoom: true,
        facilityFeedCapacityMW: 6,
      },
      [roomLeasedActiveA2]: {
        id: roomLeasedActiveA2,
        siteId: siteA,
        acquisition: 'leased',
        leasePerDayCents: 15_000,
        floorPositions: 10,
        status: 'active',
        openedAtTick: 100,
        isStarterRoom: false,
        facilityFeedCapacityMW: 6,
      },
      [roomPurchasedA]: {
        id: roomPurchasedA,
        siteId: siteA,
        acquisition: 'purchased',
        leasePerDayCents: 0,
        floorPositions: 10,
        status: 'active',
        openedAtTick: 200,
        isStarterRoom: false,
        facilityFeedCapacityMW: 6,
      },
      [roomLeasedAbandonedA]: {
        id: roomLeasedAbandonedA,
        siteId: siteA,
        acquisition: 'leased',
        leasePerDayCents: 15_000,
        floorPositions: 10,
        status: 'abandoned',
        openedAtTick: 300,
        isStarterRoom: false,
        facilityFeedCapacityMW: 6,
      },
      [roomLeasedActiveB]: {
        id: roomLeasedActiveB,
        siteId: siteB,
        acquisition: 'leased',
        leasePerDayCents: 15_000,
        floorPositions: 10,
        status: 'active',
        openedAtTick: 0,
        isStarterRoom: true,
        facilityFeedCapacityMW: 6,
      },
    },
    rows: {},
    slots: {},
  };
  const multiRoomState: GameState = { ...stubOnlyState, topology: multiRoomTopology };

  test('selectRoomsForSite returns only siteA\'s 4 rooms, sorted by id', () => {
    const rooms = selectRoomsForSite(multiRoomState, siteA);
    expect(rooms.map((room) => room.id)).toEqual(
      [roomLeasedActiveA1, roomLeasedActiveA2, roomPurchasedA, roomLeasedAbandonedA].sort(),
    );
  });

  test('selectRoomsForSite returns siteB\'s 1 room', () => {
    expect(selectRoomsForSite(multiRoomState, siteB).map((room) => room.id)).toEqual([roomLeasedActiveB]);
  });

  test('selectRoomsForSite returns [] for a site with no rooms', () => {
    expect(selectRoomsForSite(multiRoomState, siteId('site-does-not-exist'))).toEqual([]);
  });

  test('selectLeasedRooms returns every leased+active room across BOTH sites, excluding purchased and abandoned', () => {
    const leased = selectLeasedRooms(multiRoomState);
    expect(leased.map((room) => room.id)).toEqual([roomLeasedActiveA1, roomLeasedActiveA2, roomLeasedActiveB].sort());
    expect(leased.some((room) => room.id === roomPurchasedA)).toBe(false);
    expect(leased.some((room) => room.id === roomLeasedAbandonedA)).toBe(false);
  });

  test('selectLeasedRooms against the shared realistic fixture returns just its one starter room', () => {
    expect(selectLeasedRooms(testState).map((room) => room.id)).toEqual([ROOM_PDX_1_STARTER]);
  });

  test('selectRoomsForSite against the shared realistic fixture returns its one room', () => {
    expect(selectRoomsForSite(testState, SITE_PDX_1).map((room) => room.id)).toEqual([ROOM_PDX_1_STARTER]);
  });
});

describe('selectFeedUpgradeState (Beta B1.2, design §3.5.1)', () => {
  test('a fresh site (0 purchased) offers feedUpgrade1 next', () => {
    expect(selectFeedUpgradeState(testState, SITE_PDX_1)).toEqual({ purchased: 0, nextCostCents: BALANCE.site1.feedUpgrade1.costCents });
  });

  test('after 1 purchase, offers feedUpgrade2 next', () => {
    const oneUpgraded: TopologyState = {
      ...realisticTopologyFixture,
      sites: { [SITE_PDX_1]: { id: SITE_PDX_1, name: 'PDX-1', feedCapacityMW: 40, feedUpgradesPurchased: 1 } },
    };
    expect(selectFeedUpgradeState({ ...testState, topology: oneUpgraded }, SITE_PDX_1)).toEqual({
      purchased: 1,
      nextCostCents: BALANCE.site1.feedUpgrade2.costCents,
    });
  });

  test('after 2 purchases (max), nextCostCents is null', () => {
    const bothUpgraded: TopologyState = {
      ...realisticTopologyFixture,
      sites: { [SITE_PDX_1]: { id: SITE_PDX_1, name: 'PDX-1', feedCapacityMW: 50, feedUpgradesPurchased: 2 } },
    };
    expect(selectFeedUpgradeState({ ...testState, topology: bothUpgraded }, SITE_PDX_1)).toEqual({ purchased: 2, nextCostCents: null });
  });

  test('an unknown site reads as the 0-purchased default', () => {
    expect(selectFeedUpgradeState(testState, siteId('site-does-not-exist'))).toEqual({
      purchased: 0,
      nextCostCents: BALANCE.site1.feedUpgrade1.costCents,
    });
  });
});

describe('topology selectors never mutate state', () => {
  test('running every selector against a deep-frozen state does not throw and leaves it byte-for-byte unchanged', () => {
    const frozenState: GameState = deepFreeze({
      ...stubOnlyState,
      topology: structuredClone(realisticTopologyFixture),
    });
    const before = JSON.stringify(frozenState);

    expect(() => {
      selectAllSiteIds(frozenState);
      selectSlotsForRow(frozenState, ROW_PDX_1_1);
      selectSlotsForRow(frozenState, ROW_PDX_1_2);
      selectRowForSlot(frozenState, slotId('slot-row-pdx-1-1-1'));
      selectRoomForRow(frozenState, ROW_PDX_1_1);
      selectSiteForRoom(frozenState, ROOM_PDX_1_STARTER);
      selectOpenFloorPositions(frozenState, ROOM_PDX_1_STARTER);
      selectRowsInRoom(frozenState, ROOM_PDX_1_STARTER);
      selectStarterRoom(frozenState);
      selectSiteOfRack(frozenState, rackId('rack-ac1-1'));
      selectRoomsForSite(frozenState, SITE_PDX_1);
      selectLeasedRooms(frozenState);
      selectFeedUpgradeState(frozenState, SITE_PDX_1);
    }).not.toThrow();

    expect(JSON.stringify(frozenState)).toBe(before);
    expect(Object.isFrozen(frozenState)).toBe(true);
    expect(Object.isFrozen(frozenState.topology)).toBe(true);
    expect(Object.isFrozen(frozenState.topology.sites)).toBe(true);
    expect(Object.isFrozen(frozenState.topology.slots)).toBe(true);
  });
});
