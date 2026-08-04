// Hand-authored realistic EconomyState fixture (task-T4.3-brief.md).
// trailing30dRevenueCents $20,000; 6 envelopes at the domain's default
// shares; spendThisMonthCents deliberately breaches exactly one category
// (repairs) and stays under cap for the other five, so
// selectEnvelopeBreached has both a true and a false case to exercise.
// plHistory carries one closed month (month 0) plus the live in-progress
// month (month 1) — see economy.ts's "live current-month accumulator" note.
import type { EconomyState } from '../economy';

export const economyRealisticFixture: EconomyState = {
  cashCents: 12_345_000, // $123,450
  envelopes: {
    repairs: { shareOfFleetTrailing30dRevenue: 0.15, floorCents: 300_000 },
    maintenance: { shareOfFleetTrailing30dRevenue: 0.1, floorCents: 300_000 },
    freight: { shareOfFleetTrailing30dRevenue: 0.05, floorCents: 100_000 },
    contractors: { shareOfFleetTrailing30dRevenue: 0.1, floorCents: 100_000 },
    capex: { shareOfFleetTrailing30dRevenue: 0.35, floorCents: 100_000 },
    salaries: { shareOfFleetTrailing30dRevenue: 0.25, floorCents: 100_000 },
  },
  trailing30dRevenueCents: 2_000_000, // $20,000
  plHistory: [
    {
      monthIndex: 0,
      revenueCents: 1_800_000,
      powerCents: 300_000,
      leasesCents: 450_000,
      salariesCents: 0,
      maintenanceCents: 50_000,
      repairsCents: 80_000,
      freightCents: 0,
      contractorCents: 0,
      depreciationCents: 0,
      drPaymentsCents: 0,
    },
    {
      // Month 1: still open/in-progress (the live accumulator) — smaller
      // running totals than the closed month 0, consistent with "less time
      // has elapsed so far this month."
      monthIndex: 1,
      revenueCents: 900_000,
      powerCents: 150_000,
      leasesCents: 225_000,
      salariesCents: 0,
      maintenanceCents: 0,
      repairsCents: 0,
      freightCents: 0,
      contractorCents: 0,
      depreciationCents: 0,
      drPaymentsCents: 0,
    },
  ],
  negativeCashSinceTick: null,
  spendThisMonthCents: {
    // cap = max(0.15 × 2_000_000, 300_000) = 300_000 — 350_000 > cap: BREACHED.
    repairs: 350_000,
    // cap = max(0.10 × 2_000_000, 300_000) = 300_000 — under.
    maintenance: 50_000,
    // cap = max(0.05 × 2_000_000, 100_000) = 100_000 — under.
    freight: 20_000,
    // cap = max(0.10 × 2_000_000, 100_000) = 200_000 — under.
    contractors: 50_000,
    // cap = max(0.35 × 2_000_000, 100_000) = 700_000 — under.
    capex: 100_000,
    // cap = max(0.25 × 2_000_000, 100_000) = 500_000 — under.
    salaries: 0,
  },
};
