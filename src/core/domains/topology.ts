// Site/Room/Row/RackSlot structure (arch §1.2, task-T1.1-brief.md). Real
// interfaces + the row.leaseOpen/room.lease/room.purchase/room.build/
// room.abandon action union — T1.2/T5.1 implement the reducer that
// interprets these; this file only defines the shapes and state.
import type { RoomId, RowId, SiteId, SlotId, RackId } from '../ids';

export interface Site {
  id: SiteId;
  name: string;
  feedCapacityMW: number;
  feedUpgradesPurchased: 0 | 1 | 2;
}

export interface Room {
  id: RoomId;
  siteId: SiteId;
  acquisition: 'leased' | 'purchased' | 'built';
  leasePerDayCents: number; // 0 unless leased
  floorPositions: number; // 10 for site-1 rooms (balance.site1)
  status: 'active' | 'underConstruction' | 'abandoned';
  openedAtTick: number;
  isStarterRoom: boolean; // drives §5.3 21-day abandonment exemption
}

export interface Row {
  id: RowId;
  roomId: RoomId;
  floorPosition: number;
  breakerLimitMW: number;
  breakerUpgrade: 'none' | 'g2' | 'l1';
  energized: boolean; // false until electricalFitOut completes
}

export interface Slot {
  id: SlotId;
  rowId: RowId;
  rackId: RackId | null;
}

export interface TopologyState {
  sites: Record<SiteId, Site>;
  rooms: Record<RoomId, Room>;
  rows: Record<RowId, Row>;
  slots: Record<SlotId, Slot>;
}

export function initialTopologyState(): TopologyState {
  return { sites: {}, rooms: {}, rows: {}, slots: {} };
}

export type TopologyAction =
  | { kind: 'row.leaseOpen'; roomId: RoomId } // opens a new row (fit-out work order is enqueued by workforce; this action creates row entity un-energized)
  | { kind: 'room.lease'; siteId: SiteId }
  | { kind: 'room.purchase'; siteId: SiteId } // instant, acquisition 'purchased', no rent — REAL + unit-tested, UI never dispatches in alpha (arch §6)
  | { kind: 'room.build'; siteId: SiteId } // creates room status 'underConstruction'; comes online via construction.completed — REAL + unit-tested, UI-unreachable in alpha
  | { kind: 'room.abandon'; roomId: RoomId };
