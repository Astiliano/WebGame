// Site/Room/Row/RackSlot structure (arch §1.2). Minimal-but-real starting
// shape for F6 — refined additively by Track 1 as the real reducer lands.
import type { RoomId, RowId, SiteId, SlotId } from '../ids';

export interface TopologyState {
  sites: Record<SiteId, never>;
  rooms: Record<RoomId, never>;
  rows: Record<RowId, never>;
  slots: Record<SlotId, never>;
}

export function initialTopologyState(): TopologyState {
  return { sites: {}, rooms: {}, rows: {}, slots: {} };
}

// No day-1 action kinds in F6 — Track 1 appends real variants (e.g. 'rack.install',
// 'row.leaseOpen', arch §2.4) alongside its real reducer.
export type TopologyAction = never;
