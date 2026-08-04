// Rack/AssetEvent/CoolingUnit/Tool entity registry (arch §1.2,
// task-T1.3-brief.md). Real interfaces — Track 1's rack/cooling/tool state
// and the rack.purchase/rack.resell/rack.move/cooling.purchase action
// union. T1.4 implements the reducer that interprets these; this file only
// defines the shapes, state, and action union.
import type { HardwareTier } from '../domain-types';
import type { CoolingUnitId, RackId, RoomId, SiteId, SlotId, ToolId } from '../ids';

export interface AssetEvent {
  atTick: number;
  kind: 'installed' | 'failed' | 'repaired' | 'maintained' | 'moved' | 'resold';
}

export interface Rack {
  id: RackId;
  tier: HardwareTier;
  condition: number; // 0..100
  ageTicks: number;
  purchaseCents: number;
  purchasedAtTick: number;
  location: { kind: 'slot'; slotId: SlotId } | { kind: 'storage'; siteId: SiteId };
  online: boolean; // false while failed / being moved / uninstalled
  scheduledFailure: { dueTick: number; warnAtTick: number } | null; // §3.8 Signals warning window
  history: AssetEvent[]; // rolling 50 (retentionPolicy)
}

// cooling fails like any asset (design §3.5/§3.8)
export interface CoolingUnit {
  id: CoolingUnitId;
  roomId: RoomId;
  floorPosition: number;
  ratingMW: number;
  condition: number;
  online: boolean;
  scheduledFailure: { dueTick: number; warnAtTick: number } | null;
  history: AssetEvent[];
}

export interface Tool {
  id: ToolId;
  siteId: SiteId;
  name: string;
  speedMultiplier: number;
}

export interface AssetsState {
  racks: Record<RackId, Rack>;
  coolingUnits: Record<CoolingUnitId, CoolingUnit>;
  tools: Record<ToolId, Tool>;
  preventedFailureCount: number; // arch §1.2 — sole owner
  unlockedTiers: HardwareTier[]; // ['AC1'] at start; G1 unlock is a purchase-gate flag
  lifetimeAggregates: { failures: number; repairs: number; maintenances: number };
}

export function initialAssetsState(): AssetsState {
  return {
    racks: {},
    coolingUnits: {},
    tools: {},
    preventedFailureCount: 0,
    unlockedTiers: ['AC1'],
    lifetimeAggregates: { failures: 0, repairs: 0, maintenances: 0 },
  };
}

export type AssetsAction =
  | { kind: 'rack.purchase'; tier: HardwareTier; siteId: SiteId }
  | { kind: 'rack.resell'; rackId: RackId }
  | { kind: 'rack.move'; rackId: RackId; toSlotId: SlotId } // enqueue is workforce's; this validates + marks pending
  | { kind: 'cooling.purchase'; roomId: RoomId };
