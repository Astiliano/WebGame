// Hand-authored realistic PowerState fixture (task-T2.1-brief.md). Draws
// match the topology fixture's ids and breaker limits: row 1 (row-pdx-1-1)
// drawing 7.2 of its 13MW breaker limit, row 2 (row-pdx-1-2) tripped at 0MW,
// the starter room's cooling equipment drawing 3.1MW facility power, one
// active surge window, and a non-zero cumulative billed total.
import { placementId } from '../../ids';
import type { PowerState } from '../power';
import { ROOM_PDX_1_STARTER, ROW_PDX_1_1, ROW_PDX_1_2 } from './topology.realistic';

export const FIXTURE_SURGE_PLACEMENT_ID = placementId('placement-pdx-1-1-surge');
export const FIXTURE_SURGE_STARTED_AT_TICK = 120;

export const powerRealisticFixture: PowerState = {
  rowDraw: {
    [ROW_PDX_1_1]: { instantaneousMW: 7.2, breakerTripped: false },
    [ROW_PDX_1_2]: { instantaneousMW: 0, breakerTripped: true },
  },
  facilityDraw: {
    [ROOM_PDX_1_STARTER]: 3.1,
  },
  siteBrownoutUntilTick: {},
  surges: [{ placementId: FIXTURE_SURGE_PLACEMENT_ID, startedAtTick: FIXTURE_SURGE_STARTED_AT_TICK }],
  energyBilledWhCents: 428_400,
  drCurtailment: [],
};
