// Beta BI1 pairwise (arch §4: power<->contracts<->economy) — the DR-payment
// seam none of the existing pairwise files check as ONE combined chain:
// power-contracts.sla.test.ts proves an active DR interval never opens a
// contracts outage (curtailment isn't downtime); power-catchup.test.ts
// proves catchUp()'s drPaymentsCents matches an equal number of live tick()
// calls. Neither asserts economy's OWN P&L crediting is internally
// consistent (cash moves by exactly what plHistory records, drPaymentsCents
// included) at the same time the contract stays genuinely SLA-clean — the
// full "curtail -> exempt (no outage) -> payment -> P&L" chain the brief
// calls for. Reconciliation here follows the identical cash-equation
// discipline tests/integration/tick-pipeline.test.ts uses (revenue - power -
// leases - tracked-expenses === Δcash), extended with drPaymentsCents as an
// explicit additional term — this span never crosses a day boundary (no
// lease/salary postings), so that term is provably zero and dropped.
import { describe, expect, test } from 'vitest';
import { BALANCE } from '@core/balance';
import { catchUp } from '@core/catchup';
import type { DrInterval } from '@core/domains/power';
import { gameStateMinimal, MINIMAL_CONTRACT_ID, MINIMAL_SITE_ID } from '@core/fixtures/gameState.minimal';
import { tick } from '@core/reducer';
import type { GameState } from '@core/types';
import { must } from './testUtil';

const REALISTIC_NOW_TICK = 100_000; // same "not tick 0" rationale as power-contracts.sla.test.ts

function stateWithInterval(durationTicks: number): GameState {
  const interval: DrInterval = {
    id: 'dr-pairwise-payment',
    siteId: MINIMAL_SITE_ID,
    startTick: REALISTIC_NOW_TICK,
    durationTicks,
    curtailFraction: BALANCE.dr.curtailFraction,
    paymentCentsPerMWhAvoided: BALANCE.dr.paymentCentsPerMWhAvoided,
  };
  return {
    ...gameStateMinimal,
    meta: { ...gameStateMinimal.meta, tick: REALISTIC_NOW_TICK },
    power: { ...gameStateMinimal.power, drCurtailment: [interval] },
  };
}

// Neither a day (TICKS_PER_DAY=86_400) nor month boundary is crossed by this
// span starting at REALISTIC_NOW_TICK — no lease/salary postings, no
// month-close re-basing, keeping the cash-equation reconciliation exact
// against JUST revenue/power/drPayments (same simplification tick-pipeline's
// own file header documents for its no-boundary-crossed run).
function assertCashEquationWithDrPayments(before: GameState, after: GameState): void {
  const beforeMonth = must(before.economy.plHistory.at(-1), 'before plHistory open month');
  const afterMonth = must(after.economy.plHistory.at(-1), 'after plHistory open month');
  expect(after.economy.plHistory.length).toBe(before.economy.plHistory.length); // no month boundary crossed

  const revenueDelta = afterMonth.revenueCents - beforeMonth.revenueCents;
  const powerDelta = afterMonth.powerCents - beforeMonth.powerCents;
  const drPaymentsDelta = afterMonth.drPaymentsCents - beforeMonth.drPaymentsCents;
  const expectedCashDelta = revenueDelta - powerDelta + drPaymentsDelta;
  const actualCashDelta = after.economy.cashCents - before.economy.cashCents;

  expect(actualCashDelta).toBeCloseTo(expectedCashDelta, 6);
}

describe('power <-> contracts <-> economy: a DR interval curtails without opening any SLA outage, and its end pays economy — cash and the drPaymentsCents P&L line move in exact lockstep (arch §4 pairwise)', () => {
  test('live tick()-by-tick over the whole interval: contract stays healthy throughout, and the cash equation (including drPaymentsCents) reconciles exactly', () => {
    const durationTicks = 2_000; // > BALANCE.dr.durationTicks.max (7_200)? no — comfortably within [min,max] window shape but long enough that the interval fully closes within this run
    const state = stateWithInterval(durationTicks);
    const totalTicks = durationTicks + 200; // past the interval's own end, margin for the payment tick itself

    let fine = state;
    for (let i = 0; i < totalTicks; i++) fine = tick(fine);

    const contract = fine.contracts.active[MINIMAL_CONTRACT_ID];
    expect(contract?.outages).toHaveLength(0); // curtailment never suspends a placement
    expect(contract?.breaches).toBe(0);

    const drPaymentsCents = must(fine.economy.plHistory.at(-1), 'open month after fine run').drPaymentsCents;
    expect(drPaymentsCents).toBeGreaterThan(0); // sanity: the interval actually paid something, not a vacuous 0

    assertCashEquationWithDrPayments(state, fine);
  });

  test('a real catchUp() spanning the identical interval reproduces the same contract-health + cash-equation outcome (coarse ≡ fine, arch §2.6)', () => {
    const durationTicks = 2_000;
    const state = stateWithInterval(durationTicks);
    const totalTicks = durationTicks + 200;

    const { state: coarse } = catchUp(state, totalTicks);

    const contract = coarse.contracts.active[MINIMAL_CONTRACT_ID];
    expect(contract?.outages).toHaveLength(0);
    expect(contract?.breaches).toBe(0);

    const drPaymentsCents = must(coarse.economy.plHistory.at(-1), 'open month after catchUp').drPaymentsCents;
    expect(drPaymentsCents).toBeGreaterThan(0);

    assertCashEquationWithDrPayments(state, coarse);

    // Cross-check against the fine run above rather than re-deriving an
    // independent numeric oracle for the avoided-energy formula itself
    // (power-catchup.test.ts already owns that exactness proof) — this
    // file's own job is the THREE-domain chain (power curtails -> contracts
    // stays clean -> economy's cash AND P&L move together), not re-deriving
    // power's billing math from scratch.
    let fine = state;
    for (let i = 0; i < totalTicks; i++) fine = tick(fine);
    expect(coarse.economy.cashCents).toBeCloseTo(fine.economy.cashCents, 6);
    expect(drPaymentsCents).toBeCloseTo(must(fine.economy.plHistory.at(-1), 'open month after fine run').drPaymentsCents, 6);
  });
});
