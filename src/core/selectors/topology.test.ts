// Selector tests against the realistic topology fixture (task-T1.1-brief.md).
// Every selector is exercised against non-empty, hand-authored data, plus a
// "selectors never mutate" property test against a deep-frozen GameState.
import { describe, expect, test } from 'vitest';
import {
  selectAllSiteIds,
  selectOpenFloorPositions,
  selectRoomForRow,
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
import { stubOnlyState } from '../fixtures/gameState.stubOnly';
import { rackId, roomId, rowId, slotId } from '../ids';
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
    }).not.toThrow();

    expect(JSON.stringify(frozenState)).toBe(before);
    expect(Object.isFrozen(frozenState)).toBe(true);
    expect(Object.isFrozen(frozenState.topology)).toBe(true);
    expect(Object.isFrozen(frozenState.topology.sites)).toBe(true);
    expect(Object.isFrozen(frozenState.topology.slots)).toBe(true);
  });
});
