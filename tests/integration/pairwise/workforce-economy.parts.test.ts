// Beta BI1 pairwise (arch §4: workforce<->economy, extending
// economy-workforce.spend.test.ts's own spend-handshake regression to the
// B3.4 parts-depot machinery that handshake now also gates): a stockout on a
// site's parts depot auto-places a dual-spend order (repairs + freight, both
// authorized online-equivalent since the batch comfortably fits under both
// envelope floors), the freight leg schedules a real arrival, and — driven
// through a REAL catchUp() span, not hand-substituted domain calls — the
// arrival resolves into stock, partsBlocked flips back off, and the
// previously-stuck repair job is claimed and starts progressing again. This
// is the "stockout -> order -> freight -> arrival -> repair unblocks" seam
// none of the existing pairwise/unit tests drive end to end through the real
// pipeline (workforce.test.ts's own parts tests call tickImpl/applyEvent
// directly; economy-workforce.spend.test.ts's parts describe block proves
// the dual-spend RESOLUTION handshake but never carries a job all the way to
// claiming/progress once parts actually arrive).
import { describe, expect, test } from 'vitest';
import { BALANCE } from '@core/balance';
import { catchUp } from '@core/catchup';
import type { PartsDepot, WorkOrder, WorkforceState } from '@core/domains/workforce';
import { gameStateMinimal, MINIMAL_FOUNDER_ID, MINIMAL_RACK_ID, MINIMAL_SITE_ID } from '@core/fixtures/gameState.minimal';
import { apply, modules, tick } from '@core/reducer';
import type { GameState } from '@core/types';
import { must } from './testUtil';

const REPAIR_COST_CENTS = 80_000; // comfortably under the repairs floor (BALANCE.envelopes.repairsFloorCents = 300_000)

function stockoutState(): GameState {
  const depot: PartsDepot = { stock: 0, pending: [], autoRestock: true, restockThreshold: 2 };
  const workforce: WorkforceState = { ...gameStateMinimal.workforce, parts: { [MINIMAL_SITE_ID]: depot } };
  return { ...gameStateMinimal, workforce };
}

describe('workforce <-> economy: parts stockout -> auto-order -> freight -> real catchUp() arrival -> repair unblocks (arch §4 pairwise)', () => {
  test('a stock-0 repair job stays partsBlocked and unclaimed through the auto-order + freight window, then a real catchUp() spanning the arrival unblocks and progresses it', () => {
    const enqueued = apply(stockoutState(), {
      kind: 'job.enqueue',
      payload: { kind: 'repair', targetAssetId: MINIMAL_RACK_ID, costCents: REPAIR_COST_CENTS },
      siteId: MINIMAL_SITE_ID,
    });
    const enqueuedOrder = must(enqueued.workforce.queue[0], 'the enqueued repair order');
    expect(enqueuedOrder.spendAuth).toBe('authorized'); // job.enqueue's own spend resolves same call (online, always authorized)

    // The FIRST live tick() after enqueue: recomputePartsBlocked sees stock 0
    // -> flips partsBlocked true (blocking claimJobs); autoRestockStep (same
    // tick, no in-flight order yet) places the dual-spend order; both halves
    // authorize in this same tick (online spend always authorizes) and the
    // freight leg schedules a real arrival.
    const afterOrderTick = tick(enqueued);
    const orderAfterTick = must(
      afterOrderTick.workforce.queue.find((o) => o.id === enqueuedOrder.id),
      'the repair order after the ordering tick',
    );
    expect(orderAfterTick.partsBlocked).toBe(true);
    expect(orderAfterTick.claimedBy).toBeNull();
    expect(Object.keys(afterOrderTick.workforce.partsOrdersInFlight)).toHaveLength(0); // both halves already resolved this same tick
    const depot = must(afterOrderTick.workforce.parts[MINIMAL_SITE_ID], 'MINIMAL_SITE_ID parts depot');
    expect(depot.stock).toBe(0);
    expect(depot.pending).toHaveLength(1);
    const arrivesAtTick = depot.pending[0]?.arrivesAtTick;
    // createPartsOrder stamps `orderedAtTick: ctx.tick`, and ctx.tick during
    // this whole tick() call is the PRE-increment tick (enqueued.meta.tick,
    // reducer.ts's makeTickContext(state, ...) reads ctx.tick off the
    // pre-tick snapshot) — one less than afterOrderTick.meta.tick itself.
    expect(arrivesAtTick).toBe(enqueued.meta.tick + BALANCE.parts.freightTicks);

    // spendThisMonthCents (not raw cashCents) is the right comparison here —
    // this same tick ALSO accrues its own small revenue/power-cost delta
    // (gameStateMinimal's active placement draws and earns every tick,
    // economy.ts's tickRevenueCents/tickPowerCostCents), which would make a
    // raw cashCents comparison flaky by a cent or two for reasons unrelated
    // to parts spend entirely.
    const repairsCost = BALANCE.parts.orderBatch * BALANCE.parts.unitCostCents;
    const freightCost = Math.round(BALANCE.parts.orderBatch * BALANCE.parts.unitCostCents * BALANCE.parts.freightFeeFraction);
    expect(afterOrderTick.economy.spendThisMonthCents.repairs - enqueued.economy.spendThisMonthCents.repairs).toBe(repairsCost);
    expect(afterOrderTick.economy.spendThisMonthCents.freight - enqueued.economy.spendThisMonthCents.freight).toBe(freightCost);

    // Real catchUp() spanning well past the arrival — the arrival's own
    // dueAtTick+1 candidate (nextScheduledEventTickImpl) must actually wake
    // catchup.ts's event-jump loop for stock to resolve mid-jump, not just at
    // the next live tick().
    const { state: after } = catchUp(afterOrderTick, BALANCE.parts.freightTicks + 2_000);

    const finalDepot = must(after.workforce.parts[MINIMAL_SITE_ID], 'MINIMAL_SITE_ID parts depot after catchUp');
    expect(finalDepot.pending).toEqual([]); // arrival resolved into stock
    expect(finalDepot.stock).toBeGreaterThanOrEqual(0);

    const orderAfterCatchUp = must(
      after.workforce.queue.find((o) => o.id === enqueuedOrder.id),
      'the repair order after catchUp',
    );
    expect(orderAfterCatchUp.partsBlocked).toBe(false); // unblocked once parts arrived
    expect(orderAfterCatchUp.claimedBy).toBe(MINIMAL_FOUNDER_ID); // the founder is the only staff in this fixture
    expect(orderAfterCatchUp.progressTicks).toBeGreaterThan(0); // and has actually started working it
  });

  test('a real catchUp() lands a discrete tick() call at exactly the freight arrival tick (nextScheduledEventTickImpl candidate is load-bearing)', () => {
    const enqueued = apply(stockoutState(), {
      kind: 'job.enqueue',
      payload: { kind: 'repair', targetAssetId: MINIMAL_RACK_ID, costCents: REPAIR_COST_CENTS },
      siteId: MINIMAL_SITE_ID,
    });
    const afterOrderTick = tick(enqueued);
    const depot = must(afterOrderTick.workforce.parts[MINIMAL_SITE_ID], 'depot after ordering tick');
    const arrivesAtTick = must(depot.pending[0], 'the scheduled freight delivery').arrivesAtTick;

    const observedTicks: number[] = [];
    const registry = {
      ...modules,
      workforce: {
        ...modules.workforce,
        tick: (state: GameState['workforce'], ctx: Parameters<(typeof modules)['workforce']['tick']>[1]) => {
          observedTicks.push(ctx.tick);
          return modules.workforce.tick(state, ctx);
        },
      },
    };

    // Past BALANCE.catchup.fineResolutionSeconds (3600) so the discrete
    // arrival lands via the event-jump loop, not the trivially-always-real
    // fine-resolution window — matching power-catchup.test.ts's own "wakes
    // at DR interval START" precedent for the same class of regression.
    const awaySeconds = arrivesAtTick - afterOrderTick.meta.tick + 5_000;
    catchUp(afterOrderTick, awaySeconds, registry);

    expect(observedTicks).toContain(arrivesAtTick);
  });

  // Fixture sanity for the fix-round regression already covered by
  // economy-workforce.spend.test.ts's own "parts dual-spend mixed
  // resolution" describe block (not re-proven here): this file only carries
  // the CLEAN both-authorize path all the way to a claimed, progressing job,
  // the one seam that describe block's own fixture (no staff at all) can't
  // reach.
  test('sanity: with autoRestock disabled, a stock-0 repair job simply stays blocked forever (no order ever placed) — proves the unblock above isn\'t vacuous', () => {
    const depot: PartsDepot = { stock: 0, pending: [], autoRestock: false, restockThreshold: 2 };
    const workforce: WorkforceState = { ...gameStateMinimal.workforce, parts: { [MINIMAL_SITE_ID]: depot } };
    const state: GameState = { ...gameStateMinimal, workforce };

    const enqueued = apply(state, {
      kind: 'job.enqueue',
      payload: { kind: 'repair', targetAssetId: MINIMAL_RACK_ID, costCents: REPAIR_COST_CENTS },
      siteId: MINIMAL_SITE_ID,
    });
    const orderId: WorkOrder['id'] = must(enqueued.workforce.queue[0], 'enqueued order').id;

    const { state: after } = catchUp(enqueued, BALANCE.parts.freightTicks + 2_000);
    const order = must(
      after.workforce.queue.find((o) => o.id === orderId),
      'the order after catchUp with autoRestock disabled',
    );
    expect(order.partsBlocked).toBe(true);
    expect(order.claimedBy).toBeNull();
    expect(after.workforce.parts[MINIMAL_SITE_ID]?.pending).toEqual([]);
  });
});
