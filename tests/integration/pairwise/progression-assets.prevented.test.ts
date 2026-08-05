// I1 pairwise (arch §4: progression->assets) — progression is a pure
// tick-poll domain (never event-reactive, task-T6.3-brief.md) that reads
// OTHER domains' state via ctx.prevState — the frozen PRE-tick snapshot.
// So a repair completing THIS tick (which bumps assets.preventedFailureCount
// 0->1 within THIS tick's own settle pass) is invisible to progression's
// OWN tick() call, which already ran against the snapshot from BEFORE that
// change — the milestone can only fire the NEXT tick, once
// ctx.prevState finally reflects it. This is the exact "one tick late"
// mechanic this pair exists to prove end-to-end, not just assert as prose.
import { describe, expect, test } from 'vitest';
import type { Rack } from '@core/domains/assets';
import type { WorkOrder } from '@core/domains/workforce';
import { MINIMAL_FOUNDER_ID, MINIMAL_RACK_ID, MINIMAL_SITE_ID, gameStateMinimal } from '@core/fixtures/gameState.minimal';
import { jobId } from '@core/ids';
import { tick } from '@core/reducer';
import type { GameState } from '@core/types';
import { must } from './testUtil';

function stateWithRepairAboutToComplete(): GameState {
  const rack: Rack = {
    ...must(gameStateMinimal.assets.racks[MINIMAL_RACK_ID], 'MINIMAL_RACK_ID'),
    condition: 40,
    online: false,
    scheduledFailure: { dueTick: 5_000, warnAtTick: 4_000 }, // due well in the future — repairing now genuinely prevents it
  };
  const order: WorkOrder = {
    id: jobId('job-repair-progression-test'),
    siteId: MINIMAL_SITE_ID,
    payload: { kind: 'repair', targetAssetId: MINIMAL_RACK_ID, costCents: 80_000 },
    priorityBand: 0,
    claimedBy: MINIMAL_FOUNDER_ID,
    progressTicks: 7_199,
    requiredTicks: 7_200,
    spendAuth: 'notRequired',
    dueAtTick: null,
    spendRequestedAtTick: null,
    contractor: false,
    partsBlocked: false,
  };
  return {
    ...gameStateMinimal,
    workforce: { ...gameStateMinimal.workforce, queue: [order] },
    assets: { ...gameStateMinimal.assets, racks: { ...gameStateMinimal.assets.racks, [MINIMAL_RACK_ID]: rack } },
  };
}

describe('progression -> assets: preventedFailureCount 0->1 fires firstPreventedFailure the NEXT tick (arch §4 pairwise)', () => {
  test('the completing tick itself: assets records the prevented failure, but progression has not seen it yet', () => {
    const next = tick(stateWithRepairAboutToComplete());

    expect(next.assets.preventedFailureCount).toBe(1); // assets' own settle-pass change, same tick
    expect(next.progression.milestones.firstPreventedFailure).toBeNull(); // progression's tick() already ran against the PRE-change snapshot
  });

  test('the following tick: progression finally observes it and fires milestone.reached', () => {
    const afterRepair = tick(stateWithRepairAboutToComplete());
    const afterPoll = tick(afterRepair);

    // Milestones stamp ctx.tick — the tick BEFORE increment (afterRepair's
    // own meta.tick, the value `tick()`'s second call read as "now"), not
    // the resulting afterPoll.meta.tick (one higher).
    expect(afterPoll.progression.milestones.firstPreventedFailure).toBe(afterRepair.meta.tick);
  });

  test('the milestone never re-fires on subsequent ticks once recorded', () => {
    let state = tick(stateWithRepairAboutToComplete());
    state = tick(state);
    const firstRecordedAt = state.progression.milestones.firstPreventedFailure;
    expect(firstRecordedAt).not.toBeNull();

    state = tick(state);
    state = tick(state);
    expect(state.progression.milestones.firstPreventedFailure).toBe(firstRecordedAt);
  });

  test('with no prevented failure at all, the milestone stays null indefinitely', () => {
    let state = gameStateMinimal; // scheduledFailure: null — nothing to prevent
    for (let i = 0; i < 10; i++) state = tick(state);
    expect(state.progression.milestones.firstPreventedFailure).toBeNull();
    expect(state.assets.preventedFailureCount).toBe(0);
  });
});
