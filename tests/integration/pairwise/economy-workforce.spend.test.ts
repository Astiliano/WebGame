// I1 pairwise regression (arch §4: economy<->workforce) — the first file in
// tests/integration/pairwise/ (creates the directory).
//
// Drives the REAL reducer pipeline (@core/reducer's tick()) to prove the
// SETTLE-DEPTH-3 RULING fix (contract-deltas.md) actually closes the loop
// end-to-end, not just in workforce's own unit tests: a pending costed
// repair job's economy.spendRequested is emitted by workforce.tick()
// (depth 1), economy.applyEvent authorizes/rejects it (depth 2), and — now
// that economy.spendAuthorized/economy.spendRejected are EVENT_OWNER-routed
// to workforce instead of economy (this fix) — workforce.applyEvent
// actually receives that response and unblocks (or permanently blocks) the
// job, all within ONE tick() call. Before this fix, EVENT_OWNER routed
// these two kinds back to 'economy', whose applyEvent no-ops everything but
// economy.spendRequested itself: the job would sit at spendAuth: 'pending'
// forever — dead code, cash already deducted (or not) with no visible
// effect on the job that requested it.
//
// Integration tests are not domain files (src/core/domains/**) — imports
// are unrestricted here, unlike workforce.test.ts's own allow-listed set.
import { describe, expect, test } from 'vitest';
import { BALANCE } from '@core/balance';
import { initialEconomyState } from '@core/domains/economy';
import type { StaffMember, WorkOrder, WorkforceState } from '@core/domains/workforce';
import { stubOnlyState } from '@core/fixtures/gameState.stubOnly';
import { jobId, rackId, siteId, staffId } from '@core/ids';
import { tick } from '@core/reducer';
import type { GameState } from '@core/types';

const SITE = siteId('site-pairwise-1');
const STAFF_ID = staffId('tech-1');

function makeStaff(): StaffMember {
  return {
    id: STAFF_ID,
    name: 'Technician',
    role: 'technician',
    skill: 1,
    siteId: SITE,
    salaryPerDayCents: BALANCE.technicianSalaryPerDayCents,
    jobsCompleted: 0,
  };
}

// Shape matches what the workforce.repairJobRequested EVENT path produces
// (workforce.ts's enqueueOrder with emitSpendRequestNow: false) — pending,
// unclaimed, and NOT yet requested. This is exactly the state a real
// assets-failure event would leave behind after settling depth 1.
function makePendingRepairOrder(costCents: number): WorkOrder {
  return {
    id: jobId('job-repair-1'),
    siteId: SITE,
    payload: { kind: 'repair', targetAssetId: rackId('rack-1'), costCents },
    priorityBand: 1,
    claimedBy: null,
    progressTicks: 0,
    requiredTicks: BALANCE.laborHours.repair * 3600, // skill-1 baseline, 2h
    spendAuth: 'pending',
    dueAtTick: null,
    spendRequestedAtTick: null,
    contractor: false,
    partsBlocked: false,
  };
}

function buildState(order: WorkOrder): GameState {
  const staff = makeStaff();
  const workforce: WorkforceState = {
    staff: { [staff.id]: staff },
    queue: [order],
    history: {},
    blueprints: [],
    contractorAutoEscalate: { repairs: false, maintenance: false, freight: false, contractors: false, capex: false, salaries: false },
    parts: {},
    partsOrdersInFlight: {},
  };
  return { ...stubOnlyState, workforce };
}

describe('economy <-> workforce: spend authorization handshake through the real pipeline (arch §4 pairwise)', () => {
  test('tick 1: workforce requests and economy authorizes in the SAME settle pass (cash deducted, spendAuth flips); tick 2+: claims and progresses', () => {
    const initialCash = stubOnlyState.economy.cashCents;
    const costCents = 80_000; // well under the repairs floor cap (BALANCE.envelopes.repairsFloorCents = 300_000)
    let state = buildState(makePendingRepairOrder(costCents));

    // Tick 1 (ctx.tick = 0): workforce.tick()'s phase 0 emits
    // economy.spendRequested (depth 1). settle() routes it to
    // economy.applyEvent (depth 2), which authorizes and emits
    // economy.spendAuthorized; settle() routes THAT to workforce.applyEvent
    // (still within MAX_SETTLE_DEPTH=2) — all inside this one tick() call.
    state = tick(state);

    expect(state.economy.cashCents).toBe(initialCash - costCents);
    const job1 = state.workforce.queue[0];
    expect(job1?.spendAuth).toBe('authorized');
    expect(job1?.spendRequestedAtTick).toBe(0); // stamped at the tick the request actually fired
    expect(job1?.claimedBy).toBeNull(); // claiming happens on tick(), which already ran BEFORE settle() resolved this

    // Tick 2 (ctx.tick = 1): the job is no longer blocked, so claimJobs
    // picks it up (the lone technician at its site) and progress begins.
    state = tick(state);
    const job2 = state.workforce.queue[0];
    expect(job2?.claimedBy).toBe(STAFF_ID);
    expect(job2?.progressTicks).toBeGreaterThan(0);

    // Tick 3: progress continues.
    state = tick(state);
    const job3 = state.workforce.queue[0];
    expect(job3?.progressTicks).toBeGreaterThan(job2?.progressTicks ?? 0);
  });

  test('rejection path: a cap-exceeding cost requested offline (isCatchUp) ends spendAuth: rejected, permanently blocked — never claimed', () => {
    const initialCash = stubOnlyState.economy.cashCents;
    // Comfortably above the repairs envelope's effective cap: with a fresh
    // economy (trailing30dRevenueCents 0, no racks owned) the cap is
    // exactly the repairs floor, BALANCE.envelopes.repairsFloorCents
    // (300_000) — economy.ts's computeEffectiveEnvelopeCapCents.
    const costCents = BALANCE.envelopes.repairsFloorCents + 200_000;
    let state = buildState(makePendingRepairOrder(costCents));

    // isCatchUp: true — design §5.4: offline/automated spend requests are a
    // hard ceiling (rejected outright), unlike an online breach (authorized
    // anyway, just surfaced as a visible breach).
    state = tick(state, { isCatchUp: true });

    expect(state.economy.cashCents).toBe(initialCash); // rejected — no ledger change
    const job = state.workforce.queue[0];
    expect(job?.spendAuth).toBe('rejected');
    expect(job?.spendRequestedAtTick).toBe(0);

    // Stays blocked forever after — a rejected job is never claimable.
    state = tick(state, { isCatchUp: true });
    const jobAfter = state.workforce.queue[0];
    expect(jobAfter?.claimedBy).toBeNull();
    expect(jobAfter?.progressTicks).toBe(0);
  });
});

// Fix round 1 (coordinator-adjudicated MUST-FIX, task-B3.4-brief.md, §4.4):
// a parts.order's TWO spendRequested halves (repairs/freight) can resolve
// DIFFERENTLY offline (economy's hard cap is per-category) — the reviewer
// proved the original implementation re-requested (and re-charged) the
// already-authorized half on every retry. This end-to-end regression drives
// the REAL economy reducer (not hand-substituted events) through: an
// auto-restock order where repairs authorizes but freight is rejected
// (offline hard cap), a same-still-offline retry that must re-request ONLY
// freight — never repairs again — and a subsequent LIVE (back online) tick
// where freight finally authorizes and the delivery schedules exactly once.
describe('economy <-> workforce: parts dual-spend mixed resolution never re-charges the authorized half (fix round 1, task-B3.4-brief.md)', () => {
  const PARTS_SITE = siteId('site-pairwise-parts');

  function buildPartsState(): GameState {
    const workforce: WorkforceState = {
      staff: {},
      queue: [],
      history: {},
      blueprints: [],
      contractorAutoEscalate: { repairs: false, maintenance: false, freight: false, contractors: false, capex: false, salaries: false },
      // autoRestock enabled, stock below threshold, nothing pending/in-flight
      // yet — tick()'s own auto-restock step (workforce.ts) will place the
      // order on the very first tick.
      parts: { [PARTS_SITE]: { stock: 1, pending: [], autoRestock: true, restockThreshold: 2 } },
      partsOrdersInFlight: {},
    };
    // Repairs: trailing30dRevenueCents 0 -> cap is the repairs floor
    // (BALANCE.envelopes.repairsFloorCents, 300_000) — the auto-restock
    // batch's repairs cost (orderBatch * unitCostCents = 5 * 40_000 =
    // 200_000) comfortably fits.
    // Freight: pre-loaded spendThisMonthCents so the batch's freight cost
    // (round(orderBatch * unitCostCents * freightFeeFraction) = round(5 *
    // 40_000 * 0.1) = 20_000) pushes spendThisMonthCents.freight over its
    // own cap (BALANCE.envelopes.floorCents, 100_000) — 85_000 + 20_000 =
    // 105_000 > 100_000 — while repairs' own spendThisMonthCents starts at 0.
    const economy = {
      ...initialEconomyState(),
      spendThisMonthCents: { ...initialEconomyState().spendThisMonthCents, freight: 85_000 },
    };
    return { ...stubOnlyState, workforce, economy };
  }

  test('offline: repairs authorizes, freight rejects (real economy caps) — depot untouched, order kept tracked', () => {
    const initial = buildPartsState();
    const initialCash = initial.economy.cashCents;
    const repairsCost = BALANCE.parts.orderBatch * BALANCE.parts.unitCostCents; // 200_000
    const freightCost = Math.round(BALANCE.parts.orderBatch * BALANCE.parts.unitCostCents * BALANCE.parts.freightFeeFraction); // 20_000

    const afterTick0 = tick(initial, { isCatchUp: true });

    expect(afterTick0.economy.cashCents).toBe(initialCash - repairsCost); // ONLY repairs charged
    expect(afterTick0.economy.spendThisMonthCents.repairs).toBe(repairsCost);
    expect(afterTick0.economy.spendThisMonthCents.freight).toBe(85_000); // unchanged — freight's request was rejected, never posted
    expect(afterTick0.workforce.parts[PARTS_SITE]?.pending).toEqual([]); // no phantom delivery
    expect(Object.keys(afterTick0.workforce.partsOrdersInFlight)).toHaveLength(1); // kept tracked (the fix)

    const [refId] = Object.keys(afterTick0.workforce.partsOrdersInFlight);
    if (refId === undefined) throw new Error('expected a tracked mixed parts order');
    expect(afterTick0.workforce.partsOrdersInFlight[refId]).toMatchObject({ repairsOutcome: 'authorized', freightOutcome: 'rejected' });

    // Still offline: the NEXT tick retries ONLY the missing (freight) half —
    // repairs must never be re-requested/re-charged.
    const afterTick1 = tick(afterTick0, { isCatchUp: true });
    expect(afterTick1.economy.cashCents).toBe(initialCash - repairsCost); // still only repairs — no double-charge
    expect(afterTick1.economy.spendThisMonthCents.repairs).toBe(repairsCost); // unchanged — never re-requested
    expect(afterTick1.economy.spendThisMonthCents.freight).toBe(85_000); // rejected again offline — still unposted
    expect(afterTick1.workforce.parts[PARTS_SITE]?.pending).toEqual([]);
    expect(afterTick1.workforce.partsOrdersInFlight[refId]).toMatchObject({ repairsOutcome: 'authorized', freightOutcome: 'rejected' });

    // Back online: the SAME retry mechanism re-requests freight again, and
    // online spend always authorizes (design §5.4) — the delivery schedules
    // exactly once, against the SAME order.
    const afterTick2 = tick(afterTick1); // isCatchUp defaults false
    expect(afterTick2.economy.cashCents).toBe(initialCash - repairsCost - freightCost); // freight finally charged, exactly once
    expect(afterTick2.economy.spendThisMonthCents.repairs).toBe(repairsCost); // still never re-charged
    expect(afterTick2.economy.spendThisMonthCents.freight).toBe(85_000 + freightCost);
    expect(afterTick2.workforce.partsOrdersInFlight).toEqual({}); // settled
    expect(afterTick2.workforce.parts[PARTS_SITE]?.pending).toHaveLength(1); // exactly one delivery scheduled
    expect(afterTick2.workforce.parts[PARTS_SITE]?.pending[0]?.qty).toBe(BALANCE.parts.orderBatch);
  });
});
