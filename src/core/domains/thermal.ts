// Room heat load vs. installed cooling capacity, over-temp state (arch
// §1.2). Minimal-but-real starting shape for F6 — refined additively by
// Track 2 as the real reducer lands.
import type { RoomId } from '../ids';

export interface ThermalState {
  roomTempC: Record<RoomId, never>;
  overTemp: Record<RoomId, never>;
}

export function initialThermalState(): ThermalState {
  return { roomTempC: {}, overTemp: {} };
}

// No day-1 action kinds in F6 — Track 2 appends real variants alongside its real reducer.
export type ThermalAction = never;
