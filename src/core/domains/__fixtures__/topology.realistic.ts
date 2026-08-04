// A realistic, hand-authored TopologyState (task-T1.1-brief.md) — 1 site
// (PDX-1, 30MW feed), 1 active leased starter room (10 floor positions,
// 15_000¢/day), 3 rows (2 energized @13MW, 1 not), 15 slots, 5 occupied by
// rack ids matching the assets.realistic fixture ('rack-ac1-1..3',
// 'rack-g1-1..2'). Exercises every topology selector against concrete,
// non-empty data.
import { rackId, roomId, rowId, siteId, slotId } from '../../ids';
import type { Room, Row, Site, Slot, TopologyState } from '../topology';

export const SITE_PDX_1 = siteId('site-pdx-1');
export const ROOM_PDX_1_STARTER = roomId('room-pdx-1-starter');
export const ROW_PDX_1_1 = rowId('row-pdx-1-1');
export const ROW_PDX_1_2 = rowId('row-pdx-1-2');
export const ROW_PDX_1_3 = rowId('row-pdx-1-3');

const site: Site = {
  id: SITE_PDX_1,
  name: 'PDX-1',
  feedCapacityMW: 30,
  feedUpgradesPurchased: 0,
};

const starterRoom: Room = {
  id: ROOM_PDX_1_STARTER,
  siteId: SITE_PDX_1,
  acquisition: 'leased',
  leasePerDayCents: 15_000,
  floorPositions: 10,
  status: 'active',
  openedAtTick: 0,
  isStarterRoom: true,
  facilityFeedCapacityMW: 6, // review round 1 fix — matches BALANCE.site1.roomFacilityFeedMW
};

const rowEnergized1: Row = {
  id: ROW_PDX_1_1,
  roomId: ROOM_PDX_1_STARTER,
  floorPosition: 1,
  breakerLimitMW: 13,
  breakerUpgrade: 'none',
  energized: true,
};

const rowEnergized2: Row = {
  id: ROW_PDX_1_2,
  roomId: ROOM_PDX_1_STARTER,
  floorPosition: 2,
  breakerLimitMW: 13,
  breakerUpgrade: 'none',
  energized: true,
};

const rowUnenergized3: Row = {
  id: ROW_PDX_1_3,
  roomId: ROOM_PDX_1_STARTER,
  floorPosition: 3,
  breakerLimitMW: 13,
  breakerUpgrade: 'none',
  energized: false,
};

// Row 1 is fully occupied by the 5 racks named in assets.realistic. Rows 2
// and 3 are open (rackId: null).
const row1Slots: Slot[] = [
  { id: slotId('slot-row-pdx-1-1-1'), rowId: ROW_PDX_1_1, rackId: rackId('rack-ac1-1') },
  { id: slotId('slot-row-pdx-1-1-2'), rowId: ROW_PDX_1_1, rackId: rackId('rack-ac1-2') },
  { id: slotId('slot-row-pdx-1-1-3'), rowId: ROW_PDX_1_1, rackId: rackId('rack-ac1-3') },
  { id: slotId('slot-row-pdx-1-1-4'), rowId: ROW_PDX_1_1, rackId: rackId('rack-g1-1') },
  { id: slotId('slot-row-pdx-1-1-5'), rowId: ROW_PDX_1_1, rackId: rackId('rack-g1-2') },
];

const row2Slots: Slot[] = [
  { id: slotId('slot-row-pdx-1-2-1'), rowId: ROW_PDX_1_2, rackId: null },
  { id: slotId('slot-row-pdx-1-2-2'), rowId: ROW_PDX_1_2, rackId: null },
  { id: slotId('slot-row-pdx-1-2-3'), rowId: ROW_PDX_1_2, rackId: null },
  { id: slotId('slot-row-pdx-1-2-4'), rowId: ROW_PDX_1_2, rackId: null },
  { id: slotId('slot-row-pdx-1-2-5'), rowId: ROW_PDX_1_2, rackId: null },
];

const row3Slots: Slot[] = [
  { id: slotId('slot-row-pdx-1-3-1'), rowId: ROW_PDX_1_3, rackId: null },
  { id: slotId('slot-row-pdx-1-3-2'), rowId: ROW_PDX_1_3, rackId: null },
  { id: slotId('slot-row-pdx-1-3-3'), rowId: ROW_PDX_1_3, rackId: null },
  { id: slotId('slot-row-pdx-1-3-4'), rowId: ROW_PDX_1_3, rackId: null },
  { id: slotId('slot-row-pdx-1-3-5'), rowId: ROW_PDX_1_3, rackId: null },
];

export const realisticTopologyFixture: TopologyState = {
  sites: { [SITE_PDX_1]: site },
  rooms: { [ROOM_PDX_1_STARTER]: starterRoom },
  rows: {
    [ROW_PDX_1_1]: rowEnergized1,
    [ROW_PDX_1_2]: rowEnergized2,
    [ROW_PDX_1_3]: rowUnenergized3,
  },
  slots: Object.fromEntries(
    [...row1Slots, ...row2Slots, ...row3Slots].map((slot) => [slot.id, slot]),
  ),
};
