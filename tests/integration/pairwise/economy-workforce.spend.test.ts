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
