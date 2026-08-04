// Per-row/facility power draw, breaker, surge, and billing state (arch §3.4,
// task-T2.1-brief.md). Real PowerState — T2.2 implements the reducer that
// mutates it (pattern/surge/trip/billing logic); this task only defines the
// shape, a realistic fixture, and read-only selectors.
import type { PlacementId, RoomId, RowId, SiteId } from '../ids';

export interface RowPower {
  instantaneousMW: number;
  breakerTripped: boolean;
}

// 115% draw for 5 ticks opens a surge window (§3.4).
export interface SurgeWindow {
  placementId: PlacementId;
  startedAtTick: number;
}

export interface PowerState {
  rowDraw: Record<RowId, RowPower>;
  facilityDraw: Record<RoomId, number>; // cooling equipment draw (§3.4)
  siteBrownoutUntilTick: Record<SiteId, number>; // 0 = none; brownout = 60 ticks (§3.4)
  surges: SurgeWindow[];
  energyBilledWhCents: number; // cumulative billed cost (exact aggregate)
  drCurtailment: never[]; // type-real, always empty in alpha (arch §6 / global-constraints.md: flat $80/MWh, no DR)
}

export function initialPowerState(): PowerState {
  return {
    rowDraw: {},
    facilityDraw: {},
    siteBrownoutUntilTick: {},
    surges: [],
    energyBilledWhCents: 0,
    drCurtailment: [],
  };
}

// T2.2 implements the reducer that interprets this; this task only defines the shape.
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- single-variant discriminated union today, same `type <Domain>Action = ...` convention as every other domain (topology.ts, workforce.ts); the rule only flags it while there's exactly one member.
export type PowerAction = { kind: 'breaker.reset'; rowId: RowId };
