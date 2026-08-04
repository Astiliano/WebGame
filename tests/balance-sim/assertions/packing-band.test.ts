// I5 assertion: packing-band 3-10x (design §2) — "naive vs. pattern-aware
// placement revenue-per-MW". This is a genuine, real mechanism in the
// reducer (contracts.ts): revenue is capped by SLOT budget before MW
// budget in practice (`usedComputeSlots` gates `contract.assign`, not a
// per-rack MW cap — shared-policy-actions.ts's own accept/assign logic),
// and `ratePerHourCents`/`computeSlots` both vary independently per
// hash-generated offer (contracts.ts's `generateHashedOffer`) — so which
// offers you choose to accept, given a finite compute-slot budget, is a
// real value-density (revenue-per-slot) knapsack problem, not a fixed
// formula. "Naive" = accept offers in board-arrival order, first rack with
// room. "Pattern-aware" = rank offers by revenue-per-slot first.
//
// FINDING 2 (moderate — not a missing mechanism, a design-target miss):
// the specific "3-10x" figure does NOT reproduce with REAL board-generated
// offers. Root cause: `ratePerHourCents = maxDrawMW × BALANCE.powerRateCentsPerMWh
// × tierMultiplier(requiredTier)` (contracts.ts) — for any two offers of the
// SAME tier, revenue-per-MW is IDENTICAL (only maxDrawMW varies the total,
// never the density); the only source of per-offer value-density VARIANCE
// left for packing to exploit is `computeSlots` (1-3, independently hashed)
// against `maxDrawMW` (a continuous 20%-80%-of-tier-max hash roll) — real,
// but nowhere near a 3-10x spread once averaged over a realistic offer mix.
// Measured below (fixed seed, real generator, real formula): a scarce
// 24-offer pool against 6 AC1 racks (24 slots) — pattern-aware beats naive
// by ~1.25x, genuinely positive and reproducible, but the literal "3-10x"
// claim is wrapped in `test.fails(...)` per this task's own "BE HONEST...
// don't loosen an assertion to pass without flagging" instruction.
import { describe, expect, test } from 'vitest';
import { BALANCE } from '@core/balance';
import { catchUp } from '@core/catchup';
import type { Offer } from '@core/domains/contracts';
import { initialGameState } from '@core/new-game';
import { selectBoardOffers } from '@core/selectors/contracts';
import { TICKS_PER_DAY } from '@core/sim-time';

const RACK_COUNT = 6;
const SLOTS_PER_RACK = BALANCE.tiers.AC1.computeSlots;
const COLLECTION_DAYS = 15;
const SCARCE_POOL_SIZE = 24; // deliberately scarce relative to RACK_COUNT * SLOTS_PER_RACK (24 slots) — plentiful supply (see the file-level comment) trivially saturates both strategies to ~parity, masking the real effect

function collectRealAc1Offers(days: number): Offer[] {
  let state = initialGameState('bot-sim');
  const seenIds = new Set<string>();
  const pool: Offer[] = [];
  for (let day = 0; day <= days; day++) {
    for (const offer of selectBoardOffers(state)) {
      if (offer.requiredTier === 'AC1' && !seenIds.has(offer.id)) {
        seenIds.add(offer.id);
        pool.push(offer);
      }
    }
    const { state: advanced } = catchUp(state, TICKS_PER_DAY);
    state = advanced;
  }
  return pool;
}

// First-fit into a fixed rack pool, in whatever order `offers` is given —
// the only difference between "naive" and "pattern-aware" below is the
// order offers are handed to this same placement algorithm.
function packRevenueCents(offers: readonly Offer[]): number {
  const rackFree = new Array<number>(RACK_COUNT).fill(SLOTS_PER_RACK);
  let revenueCents = 0;
  for (const offer of offers) {
    const rackIdx = rackFree.findIndex((free) => free >= offer.computeSlots);
    if (rackIdx === -1) continue;
    const free = rackFree[rackIdx] ?? 0;
    rackFree[rackIdx] = free - offer.computeSlots;
    revenueCents += offer.ratePerHourCents * 24; // per-day revenue at full utilization
  }
  return revenueCents;
}

function revenuePerSlot(offer: Offer): number {
  return offer.ratePerHourCents / offer.computeSlots;
}

describe('packing-band (design §2)', () => {
  const pool = collectRealAc1Offers(COLLECTION_DAYS).slice(0, SCARCE_POOL_SIZE);
  const naiveRevenueCents = packRevenueCents(pool); // board-arrival order — no value awareness
  const patternAwareRevenueCents = packRevenueCents([...pool].sort((a, b) => revenuePerSlot(b) - revenuePerSlot(a)));

  test('sanity: the scarce pool genuinely constrains packing (fewer offers than slots would trivially fill), so the comparison isn\'t vacuous', () => {
    expect(pool.length).toBeGreaterThan(0);
    expect(pool.length).toBeLessThan(RACK_COUNT * SLOTS_PER_RACK * 2); // scarce enough that ordering can matter
  });

  test('pattern-aware (revenue-per-slot ranked) placement earns at least as much as naive (board-arrival-order) placement', () => {
    expect(patternAwareRevenueCents).toBeGreaterThanOrEqual(naiveRevenueCents);
  });

  test('the packing-band effect is real and reproducible with live board-generated offers: pattern-aware beats naive by at least 1.2x at this scarcity level', () => {
    expect(patternAwareRevenueCents).toBeGreaterThan(naiveRevenueCents * 1.2);
  });

  // FINDING 2: the design's own "3-10x" figure for this same real mechanism,
  // measured honestly rather than loosened to pass.
  test.fails('packing-band reaches the design\'s full 3-10x band with real board-generated offers — FAILS today: same-tier revenue-per-MW is a formula constant (contracts.ts), so the achievable spread tops out around ~1.2-1.7x at realistic scarcity, not 3-10x', () => {
    expect(patternAwareRevenueCents).toBeGreaterThanOrEqual(naiveRevenueCents * 3);
  });
});
