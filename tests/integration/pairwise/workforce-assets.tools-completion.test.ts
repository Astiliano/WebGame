// I1 pairwise (arch §4: workforce<->assets) — repair/maintenance job
// completions restore the target asset's condition through the real
// settle pass (workforce.tick() completes the job and emits its
// completion sibling event; assets.applyEvent interprets it), for both
// racks and cooling units.
import { describe, expect, test } from 'vitest';
import type { CoolingUnit, Rack } from '@core/domains/assets';
import type { WorkOrder, WorkforceState } from '@core/domains/workforce';
import { MINIMAL_FOUNDER_ID, MINIMAL_RACK_ID, MINIMAL_ROOM_ID, MINIMAL_SITE_ID, gameStateMinimal } from '@core/fixtures/gameState.minimal';
import { coolingUnitId, jobId } from '@core/ids';
import { tick } from '@core/reducer';
import type { GameState } from '@core/types';
import { must } from './testUtil';

const COOLING_ID = coolingUnitId('cooling-broken');

function damagedRack(): Rack {
  return {
    ...must(gameStateMinimal.assets.racks[MINIMAL_RACK_ID], 'MINIMAL_RACK_ID'),
    condition: 40,
    online: false,
    scheduledFailure: { dueTick: 500, warnAtTick: 100 }, // a fresh failure had already been scheduled again — repairing now prevents it
    history: [{ atTick: 0, kind: 'installed' }, { atTick: 10, kind: 'failed' }],
  };
}

function damagedCoolingUnit(): CoolingUnit {
  return {
    id: COOLING_ID,
    roomId: MINIMAL_ROOM_ID,
    floorPosition: 1,
    ratingMW: 8,
    condition: 55,
    online: false,
    scheduledFailure: null,
    history: [{ atTick: 0, kind: 'installed' }, { atTick: 10, kind: 'failed' }],
  };
}

function almostDoneOrder(overrides: Partial<WorkOrder> & Pick<WorkOrder, 'id' | 'payload' | 'requiredTicks'>): WorkOrder {
  return {
    siteId: MINIMAL_SITE_ID,
    priorityBand: 0,
    claimedBy: MINIMAL_FOUNDER_ID,
    progressTicks: overrides.requiredTicks - 1,
    spendAuth: 'notRequired', // pre-authorized/free for this test — the spend handshake itself is economy-workforce.spend.test.ts's job
    dueAtTick: null,
    spendRequestedAtTick: null,
    contractor: false,
    partsBlocked: false,
    ...overrides,
  };
}

describe('workforce <-> assets: repair/maintenance completion restores asset condition (arch §4 pairwise)', () => {
  test('rack repair completion: condition -> 100, back online, scheduledFailure cleared, prevented-failure counted, history updated', () => {
    const order = almostDoneOrder({
      id: jobId('job-repair-rack'),
      payload: { kind: 'repair', targetAssetId: MINIMAL_RACK_ID, costCents: 80_000 },
      requiredTicks: 7_200,
    });
    const workforce: WorkforceState = { ...gameStateMinimal.workforce, queue: [order] };
    const state: GameState = { ...gameStateMinimal, workforce, assets: { ...gameStateMinimal.assets, racks: { ...gameStateMinimal.assets.racks, [MINIMAL_RACK_ID]: damagedRack() } } };

    const next = tick(state);

    const rack = next.assets.racks[MINIMAL_RACK_ID];
    expect(rack?.condition).toBe(100);
    expect(rack?.online).toBe(true);
    expect(rack?.scheduledFailure).toBeNull();
    expect(rack?.history.at(-1)?.kind).toBe('repaired');
    expect(next.assets.preventedFailureCount).toBe(1); // repaired before dueTick 500, at tick 1 — a genuinely prevented failure
    expect(next.assets.lifetimeAggregates.repairs).toBe(1);
  });

  test('cooling unit repair completion: the same restoration, for a cooling unit', () => {
    const order = almostDoneOrder({
      id: jobId('job-repair-cooling'),
      payload: { kind: 'repair', targetAssetId: COOLING_ID, costCents: 120_000 },
      requiredTicks: 7_200,
    });
    const workforce: WorkforceState = { ...gameStateMinimal.workforce, queue: [order] };
    const state: GameState = { ...gameStateMinimal, workforce, assets: { ...gameStateMinimal.assets, coolingUnits: { [COOLING_ID]: damagedCoolingUnit() } } };

    const next = tick(state);

    const unit = next.assets.coolingUnits[COOLING_ID];
    expect(unit?.condition).toBe(100);
    expect(unit?.online).toBe(true);
    expect(unit?.history.at(-1)?.kind).toBe('repaired');
    expect(next.assets.lifetimeAggregates.repairs).toBe(1);
  });

  test('maintenance completion resets a rack’s condition and any pending scheduledFailure, without needing it to have been offline', () => {
    const healthyButAging: Rack = { ...must(gameStateMinimal.assets.racks[MINIMAL_RACK_ID], 'MINIMAL_RACK_ID'), condition: 70, scheduledFailure: { dueTick: 9_000, warnAtTick: 8_000 } };
    const order = almostDoneOrder({
      id: jobId('job-maintenance-rack'),
      payload: { kind: 'maintenance', targetAssetId: MINIMAL_RACK_ID },
      requiredTicks: 3_600,
    });
    const workforce: WorkforceState = { ...gameStateMinimal.workforce, queue: [order] };
    const state: GameState = { ...gameStateMinimal, workforce, assets: { ...gameStateMinimal.assets, racks: { ...gameStateMinimal.assets.racks, [MINIMAL_RACK_ID]: healthyButAging } } };

    const next = tick(state);

    const rack = next.assets.racks[MINIMAL_RACK_ID];
    expect(rack?.condition).toBe(100);
    expect(rack?.scheduledFailure).toBeNull();
    expect(rack?.online).toBe(true); // maintenance never took it offline in the first place
    expect(next.assets.lifetimeAggregates.maintenances).toBe(1);
  });

  test('a repair completing AFTER its own scheduled dueTick does not count as prevented', () => {
    const alreadyDue: Rack = { ...damagedRack(), scheduledFailure: { dueTick: 0, warnAtTick: -300 } }; // due at/before "now"
    const order = almostDoneOrder({
      id: jobId('job-repair-late'),
      payload: { kind: 'repair', targetAssetId: MINIMAL_RACK_ID, costCents: 80_000 },
      requiredTicks: 7_200,
    });
    const workforce: WorkforceState = { ...gameStateMinimal.workforce, queue: [order] };
    const state: GameState = { ...gameStateMinimal, workforce, assets: { ...gameStateMinimal.assets, racks: { ...gameStateMinimal.assets.racks, [MINIMAL_RACK_ID]: alreadyDue } } };

    const next = tick(state);
    expect(next.assets.preventedFailureCount).toBe(0);
  });
});
