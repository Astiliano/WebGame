// Hand-authored realistic AssetsState fixture (task-T1.3-brief.md). 3x AC1
// racks (condition 92/88/71) + 2x G1 racks (condition 97/95), located in the
// topology fixture's row-1 occupied slots ('rack-ac1-1..3' / 'rack-g1-1..2'
// match slot-row-pdx-1-1-1..5) — the ids the contracts/workforce fixtures
// also reference. 2 cooling units (8MW online, 10MW offline — the offline
// one exists so selectCoolingCapacityMW's fixture default is the
// "not all capacity is available" case; tests flip it back online to cover
// the summed-both-online case too). 1 diagnostic-kit tool,
// preventedFailureCount 1, unlockedTiers ['AC1','G1'], and rack-ac1-3 (the
// lowest-condition AC1) carries the fixture's one scheduledFailure.
import { coolingUnitId, rackId, slotId, toolId } from '../../ids';
import type { AssetsState, CoolingUnit, Rack, Tool } from '../assets';
import { BALANCE } from '../../balance';
import { ROOM_PDX_1_STARTER, SITE_PDX_1 } from './topology.realistic';

export const RACK_AC1_1 = rackId('rack-ac1-1');
export const RACK_AC1_2 = rackId('rack-ac1-2');
export const RACK_AC1_3 = rackId('rack-ac1-3');
export const RACK_G1_1 = rackId('rack-g1-1');
export const RACK_G1_2 = rackId('rack-g1-2');

export const COOLING_UNIT_1 = coolingUnitId('cooling-pdx-1-1');
export const COOLING_UNIT_2 = coolingUnitId('cooling-pdx-1-2');

export const TOOL_DIAGNOSTIC_KIT = toolId('tool-diagnostic-kit-1');

// rack-ac1-3's pending failure window (§3.8 Signals warning) — dueTick/warnAtTick
// are arbitrary-but-ordered fixture values, not tied to any particular "now".
export const RACK_AC1_3_SCHEDULED_FAILURE = { dueTick: 14_400, warnAtTick: 13_500 };

export const rackAc1_1: Rack = {
  id: RACK_AC1_1,
  tier: 'AC1',
  condition: 92,
  ageTicks: 43_200,
  purchaseCents: BALANCE.tiers.AC1.costCents,
  purchasedAtTick: 0,
  location: { kind: 'slot', slotId: slotId('slot-row-pdx-1-1-1') },
  online: true,
  scheduledFailure: null,
  history: [{ atTick: 0, kind: 'installed' }],
};

export const rackAc1_2: Rack = {
  id: RACK_AC1_2,
  tier: 'AC1',
  condition: 88,
  ageTicks: 43_200,
  purchaseCents: BALANCE.tiers.AC1.costCents,
  purchasedAtTick: 0,
  location: { kind: 'slot', slotId: slotId('slot-row-pdx-1-1-2') },
  online: true,
  scheduledFailure: null,
  history: [{ atTick: 0, kind: 'installed' }],
};

export const rackAc1_3: Rack = {
  id: RACK_AC1_3,
  tier: 'AC1',
  condition: 71,
  ageTicks: 64_800,
  purchaseCents: BALANCE.tiers.AC1.costCents,
  purchasedAtTick: 0,
  location: { kind: 'slot', slotId: slotId('slot-row-pdx-1-1-3') },
  online: true,
  scheduledFailure: RACK_AC1_3_SCHEDULED_FAILURE,
  history: [
    { atTick: 0, kind: 'installed' },
    { atTick: 21_600, kind: 'maintained' },
  ],
};

export const rackG1_1: Rack = {
  id: RACK_G1_1,
  tier: 'G1',
  condition: 97,
  ageTicks: 7_200,
  purchaseCents: BALANCE.tiers.G1.costCents,
  purchasedAtTick: 36_000,
  location: { kind: 'slot', slotId: slotId('slot-row-pdx-1-1-4') },
  online: true,
  scheduledFailure: null,
  history: [{ atTick: 36_000, kind: 'installed' }],
};

export const rackG1_2: Rack = {
  id: RACK_G1_2,
  tier: 'G1',
  condition: 95,
  ageTicks: 7_200,
  purchaseCents: BALANCE.tiers.G1.costCents,
  purchasedAtTick: 36_000,
  location: { kind: 'slot', slotId: slotId('slot-row-pdx-1-1-5') },
  online: true,
  scheduledFailure: null,
  history: [{ atTick: 36_000, kind: 'installed' }],
};

export const coolingUnit1: CoolingUnit = {
  id: COOLING_UNIT_1,
  roomId: ROOM_PDX_1_STARTER,
  floorPosition: 1,
  ratingMW: 8,
  condition: 90,
  online: true,
  scheduledFailure: null,
  history: [{ atTick: 0, kind: 'installed' }],
};

export const coolingUnit2: CoolingUnit = {
  id: COOLING_UNIT_2,
  roomId: ROOM_PDX_1_STARTER,
  floorPosition: 2,
  ratingMW: 10,
  condition: 85,
  online: false,
  scheduledFailure: null,
  history: [
    { atTick: 0, kind: 'installed' },
    { atTick: 28_800, kind: 'failed' },
  ],
};

export const diagnosticKit: Tool = {
  id: TOOL_DIAGNOSTIC_KIT,
  siteId: SITE_PDX_1,
  name: 'Diagnostic Kit',
  speedMultiplier: 1.25,
  catalogKey: 'diagnosticKit',
};

export const assetsRealisticFixture: AssetsState = {
  racks: {
    [RACK_AC1_1]: rackAc1_1,
    [RACK_AC1_2]: rackAc1_2,
    [RACK_AC1_3]: rackAc1_3,
    [RACK_G1_1]: rackG1_1,
    [RACK_G1_2]: rackG1_2,
  },
  coolingUnits: {
    [COOLING_UNIT_1]: coolingUnit1,
    [COOLING_UNIT_2]: coolingUnit2,
  },
  tools: {
    [TOOL_DIAGNOSTIC_KIT]: diagnosticKit,
  },
  preventedFailureCount: 1,
  unlockedTiers: ['AC1', 'G1'],
  lifetimeAggregates: { failures: 1, repairs: 0, maintenances: 1 },
  // Additive (task-T1.4-brief.md) — nothing over-temp in this fixture; the
  // next purchase would mint rack-g1-3/cooling-3 (5 racks + 2 cooling units
  // already hand-authored above).
  overTempRooms: {},
  nextAssetSeq: 6,
  // Additive (Beta B1.1) — no generation launch has fired against this
  // fixture; every rack books at the current-gen (50%) rate by default.
  generationLaunches: { fired: [] },
};
