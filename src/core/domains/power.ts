// Per-row/facility power draw and breaker state (arch §1.2). Minimal-but-real
// starting shape for F6 — refined additively by Track 2 as the real reducer
// lands.
import type { RoomId, RowId } from '../ids';

export interface PowerState {
  rowDraw: Record<RowId, never>;
  facilityDraw: Record<RoomId, never>;
}

export function initialPowerState(): PowerState {
  return { rowDraw: {}, facilityDraw: {} };
}

// No day-1 action kinds in F6 — Track 2 appends real variants alongside its real reducer.
export type PowerAction = never;
