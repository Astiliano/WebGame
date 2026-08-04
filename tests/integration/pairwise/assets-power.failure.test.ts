// I1 pairwise (arch §4: assets<->power) — the arch §2.5 "rack fails" row,
// end-to-end: assets.tick() rolling a scheduled failure due THIS tick must,
// in the SAME settle pass, (1) flip the rack offline in assets, (2) zero
// its row's draw in power via power.rackDrawZeroed, (3) enqueue a repair
// WorkOrder in workforce via workforce.repairJobRequested, and (4) record a
// breach incident — three distinctly-owned depth-1 emissions from one
// tick(), never a chained/dual-consumed event (arch §2.10's own framing of
// this exact row).
import { describe, expect, test } from 'vitest';
import { BALANCE } from '@core/balance';
import type { Rack } from '@core/domains/assets';
import {
  MINIMAL_RACK_ID,
  MINIMAL_ROW_ID,
  MINIMAL_SITE_ID,
  gameStateMinimal,
} from '@core/fixtures/gameState.minimal';
import { tick } from '@core/reducer';
import type { GameState } from '@core/types';
import { must } from './testUtil';

function withScheduledFailureDueNow(): GameState {
  const rack: Rack = {
    ...must(gameStateMinimal.assets.racks[MINIMAL_RACK_ID], 'MINIMAL_RACK_ID in the minimal fixture'),
    scheduledFailure: { dueTick: 0, warnAtTick: -300 }, // already past its warn window — only the due-tick branch fires this call
  };
  return { ...gameStateMinimal, assets: { ...gameStateMinimal.assets, racks: { ...gameStateMinimal.assets.racks, [MINIMAL_RACK_ID]: rack } } };
}

describe('assets <-> power: rack failure fans out in one settle pass (arch §2.5/§2.10 pairwise)', () => {
  test('rack goes offline in assets, its row draw zeroes in power, a repair job is enqueued in workforce, and a breach incident is recorded — all same tick()', () => {
    const state = withScheduledFailureDueNow();
    const next = tick(state);

    // 1. assets: offline, scheduledFailure cleared, history records it.
    const rack = next.assets.racks[MINIMAL_RACK_ID];
    expect(rack?.online).toBe(false);
    expect(rack?.scheduledFailure).toBeNull();
    expect(rack?.history.at(-1)).toEqual({ atTick: 0, kind: 'failed' });

    // 2. power: the row's only rack was drawing — the settle-pass
    // power.rackDrawZeroed correction brings its instantaneousMW to 0 THIS
    // tick, not one tick later (the whole point of the same-tick sibling).
    expect(next.power.rowDraw[MINIMAL_ROW_ID]?.instantaneousMW).toBe(0);

    // 3. workforce: a pending repair job for this exact rack, at the
    // documented AC1 repair cost, blocked (SETTLE-DEPTH-3 RULING) until
    // its own tick() requests spend next tick.
    expect(next.workforce.queue).toHaveLength(1);
    const job = next.workforce.queue[0];
    expect(job?.payload).toEqual({ kind: 'repair', targetAssetId: MINIMAL_RACK_ID, costCents: BALANCE.tiers.AC1.repairCostCents });
    expect(job?.spendAuth).toBe('pending');
    expect(job?.spendRequestedAtTick).toBeNull(); // deferred to next tick(), not this settle pass
    expect(job?.priorityBand).toBe(1); // not an anchor rack in this fixture

    // 4. incidents: a breach-severity rack.failed incident, active.
    const incident = next.incidents.feed.find((i) => i.kind === 'rack.failed' && i.refId === MINIMAL_RACK_ID);
    expect(incident?.severity).toBe('breach');
    expect(incident?.status).toBe('active');
    expect(incident?.siteId).toBe(MINIMAL_SITE_ID);
  });

  test('assets.lifetimeAggregates.failures increments exactly once for the one rack that failed', () => {
    const state = withScheduledFailureDueNow();
    const next = tick(state);
    expect(next.assets.lifetimeAggregates.failures).toBe(1);
  });

  test('the next tick, workforce actually requests the spend (deferred emission fires, blocking the job stays consistent)', () => {
    const state = withScheduledFailureDueNow();
    const afterFailure = tick(state);
    const afterRequest = tick(afterFailure);

    const job = afterRequest.workforce.queue[0];
    expect(job?.spendRequestedAtTick).toBe(1); // requested at tick 1, the tick after the tick-0 failure
    // Cash at game start comfortably covers an AC1 repair — authorized in
    // the same settle pass workforce's own request fires in.
    expect(job?.spendAuth).toBe('authorized');
  });

  test('a rack with no scheduled failure due yet is untouched — no false-positive fan-out', () => {
    const next = tick(gameStateMinimal); // scheduledFailure: null in the plain fixture
    expect(next.assets.racks[MINIMAL_RACK_ID]?.online).toBe(true);
    expect(next.workforce.queue).toHaveLength(0);
    expect(next.incidents.feed).toHaveLength(0);
  });
});
