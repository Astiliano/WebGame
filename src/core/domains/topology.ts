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

// Placeholder shapes (task-F9-brief.md) — src/core/selectors/topology.ts's
// frozen signatures need concrete named types to reference without
// inventing the real shape ahead of Track 1's reducer. Track 1 replaces
// (additive) these with the plan's real interfaces; the selector
// signatures that reference them do not change.
export interface Slot {
  readonly __pending?: never;
}

export interface Row {
  readonly __pending?: never;
}

export interface Room {
  readonly __pending?: never;
}
