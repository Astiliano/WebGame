// Hand-authored realistic ThermalState fixture (task-T2.3-brief.md). The
// starter room (room-pdx-1-starter, matching the topology/power fixtures)
// is mid-over-temp with its cooling partially throttled — a non-trivial,
// non-default snapshot that exercises selectRoomOverTemp/selectRoomTempC
// against real data rather than every field's ambient/1.0 default.
import type { ThermalState } from '../thermal';
import { ROOM_PDX_1_STARTER } from './topology.realistic';

export const thermalRealisticFixture: ThermalState = {
  roomTempC: { [ROOM_PDX_1_STARTER]: 28.5 },
  overTemp: { [ROOM_PDX_1_STARTER]: true },
  coolingThrottle: { [ROOM_PDX_1_STARTER]: 0.85 },
};
