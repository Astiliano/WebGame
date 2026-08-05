// I1 pairwise (arch §4: workforce->topology) — the two workforce job kinds
// that mutate topology directly on completion, through the real settle
// pass: install (slot occupancy) and electricalFitOut (row energizing).
// topology-assets.install-move.test.ts already covers install's asset-side
// effects in depth — this file's focus is topology's own state.
import { describe, expect, test } from 'vitest';
import { BALANCE } from '@core/balance';
import type { Row } from '@core/domains/topology';
import type { Rack } from '@core/domains/assets';
import type { WorkOrder } from '@core/domains/workforce';
import {
  MINIMAL_FOUNDER_ID,
  MINIMAL_ROOM_ID,
  MINIMAL_SITE_ID,
  gameStateMinimal,
} from '@core/fixtures/gameState.minimal';
import { jobId, rackId, rowId, slotId } from '@core/ids';
import { tick } from '@core/reducer';
import type { GameState } from '@core/types';

function almostDoneOrder(overrides: Partial<WorkOrder> & Pick<WorkOrder, 'id' | 'payload' | 'requiredTicks' | 'siteId'>): WorkOrder {
  return {
    priorityBand: 1,
    claimedBy: MINIMAL_FOUNDER_ID,
    progressTicks: overrides.requiredTicks - 1,
    spendAuth: 'notRequired',
    dueAtTick: null,
    spendRequestedAtTick: null,
    contractor: false,
    partsBlocked: false,
    ...overrides,
  };
}

describe('workforce -> topology: install/electricalFitOut completions (arch §4 pairwise)', () => {
  test('install completion occupies the target slot in real topology state', () => {
    const newRackId = rackId('rack-install-target');
    const targetSlotId = slotId(`site-pdx-1-room-1-row-1-slot-2`);
    const newRack: Rack = {
      id: newRackId,
      tier: 'AC1',
      condition: 100,
      ageTicks: 0,
      purchaseCents: BALANCE.tiers.AC1.costCents,
      purchasedAtTick: 0,
      location: { kind: 'storage', siteId: MINIMAL_SITE_ID },
      online: false,
      scheduledFailure: null,
      history: [],
    };
    const order = almostDoneOrder({
      id: jobId('job-install-topology-test'),
      siteId: MINIMAL_SITE_ID,
      payload: { kind: 'install', rackId: newRackId, slotId: targetSlotId },
      requiredTicks: 5_400,
    });
    const state: GameState = {
      ...gameStateMinimal,
      workforce: { ...gameStateMinimal.workforce, queue: [order] },
      assets: { ...gameStateMinimal.assets, racks: { ...gameStateMinimal.assets.racks, [newRackId]: newRack } },
    };

    const next = tick(state);
    expect(next.topology.slots[targetSlotId]?.rackId).toBe(newRackId);
  });

  test('electricalFitOut completion energizes the target row', () => {
    const unenergizedRowId = rowId('row-fitout-test');
    const unenergizedRow: Row = {
      id: unenergizedRowId,
      roomId: MINIMAL_ROOM_ID,
      floorPosition: 2,
      breakerLimitMW: BALANCE.site1.rowBreakerMW,
      breakerUpgrade: 'none',
      energized: false,
    };
    const order = almostDoneOrder({
      id: jobId('job-fitout-test'),
      siteId: MINIMAL_SITE_ID,
      payload: { kind: 'electricalFitOut', rowId: unenergizedRowId },
      requiredTicks: 10_800,
    });
    const state: GameState = {
      ...gameStateMinimal,
      workforce: { ...gameStateMinimal.workforce, queue: [order] },
      topology: { ...gameStateMinimal.topology, rows: { ...gameStateMinimal.topology.rows, [unenergizedRowId]: unenergizedRow } },
    };

    expect(state.topology.rows[unenergizedRowId]?.energized).toBe(false);
    const next = tick(state);
    expect(next.topology.rows[unenergizedRowId]?.energized).toBe(true);
  });

  test('two different completions (install + electricalFitOut) in the same settle pass both land correctly, without interference', () => {
    const newRackId = rackId('rack-install-target-2');
    const targetSlotId = slotId(`site-pdx-1-room-1-row-1-slot-3`);
    const unenergizedRowId = rowId('row-fitout-test-2');
    const newRack: Rack = {
      id: newRackId,
      tier: 'AC1',
      condition: 100,
      ageTicks: 0,
      purchaseCents: BALANCE.tiers.AC1.costCents,
      purchasedAtTick: 0,
      location: { kind: 'storage', siteId: MINIMAL_SITE_ID },
      online: false,
      scheduledFailure: null,
      history: [],
    };
    const unenergizedRow: Row = {
      id: unenergizedRowId,
      roomId: MINIMAL_ROOM_ID,
      floorPosition: 2,
      breakerLimitMW: BALANCE.site1.rowBreakerMW,
      breakerUpgrade: 'none',
      energized: false,
    };
    const installOrder = almostDoneOrder({
      id: jobId('job-install-combo'),
      siteId: MINIMAL_SITE_ID,
      payload: { kind: 'install', rackId: newRackId, slotId: targetSlotId },
      requiredTicks: 5_400,
    });
    const fitOutOrder = almostDoneOrder({
      id: jobId('job-fitout-combo'),
      siteId: MINIMAL_SITE_ID,
      payload: { kind: 'electricalFitOut', rowId: unenergizedRowId },
      requiredTicks: 10_800,
    });
    const state: GameState = {
      ...gameStateMinimal,
      workforce: { ...gameStateMinimal.workforce, queue: [installOrder, fitOutOrder] },
      assets: { ...gameStateMinimal.assets, racks: { ...gameStateMinimal.assets.racks, [newRackId]: newRack } },
      topology: { ...gameStateMinimal.topology, rows: { ...gameStateMinimal.topology.rows, [unenergizedRowId]: unenergizedRow } },
    };

    const next = tick(state);
    expect(next.topology.slots[targetSlotId]?.rackId).toBe(newRackId);
    expect(next.topology.rows[unenergizedRowId]?.energized).toBe(true);
    expect(next.workforce.queue).toHaveLength(0);
  });
});
