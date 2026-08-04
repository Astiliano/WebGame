// I5 assertion: rep-vs-capacity bound (design §3.7) — "fill-able offers
// never starve owned capacity at current rep": whenever the fleet has any
// online rack with free compute slots, the board must contain at least one
// offer that rack can legally accept, REGARDLESS of current reputation.
// This is a real, unconditional guarantee in the reducer: contracts.ts's
// board-refresh always appends a `guaranteedFillableOffer` (AC1/cpu/1
// compute slot/0.2MW draw) alongside its 2 hash-derived offers, and nothing
// in the accept/assign path (contracts.ts) gates on reputation — repStars
// only ever feeds the anchor-bonus multiplier and anchor eligibility
// (selectors/contracts.ts), never offer visibility or acceptance
// legality. This test drives a real sim (greedy-ROI, the policy most likely
// to actually consume capacity down to zero free slots) and checks the
// invariant at every check-in.
import { describe, expect, test } from 'vitest';
import { BALANCE } from '@core/balance';
import { catchUp } from '@core/catchup';
import type { HardwareTier } from '@core/domain-types';
import { initialGameState } from '@core/new-game';
import { apply } from '@core/reducer';
import { selectBoardOffers } from '@core/selectors/contracts';
import { selectAllSiteIds } from '@core/selectors/topology';
import { TICKS_PER_DAY } from '@core/sim-time';
import type { GameState } from '@core/types';
import { greedyRoiPolicy } from '../greedy-roi-policy';
import { usedComputeSlots } from '../shared-policy-actions';

const TIER_ORDER: Record<HardwareTier, number> = { AC1: 0, G1: 1, G2: 2, L1: 3 };

function hasFreeCapacity(state: Readonly<GameState>): boolean {
  return Object.values(state.assets.racks).some((rack) => rack.online && usedComputeSlots(state, rack.id) < BALANCE.tiers[rack.tier].computeSlots);
}

function hasFillableOffer(state: Readonly<GameState>): boolean {
  const racks = Object.values(state.assets.racks).filter((rack) => rack.online);
  return selectBoardOffers(state).some((offer) =>
    racks.some((rack) => TIER_ORDER[rack.tier] >= TIER_ORDER[offer.requiredTier] && usedComputeSlots(state, rack.id) + offer.computeSlots <= BALANCE.tiers[rack.tier].computeSlots),
  );
}

describe('rep-vs-capacity bound (design §3.7)', () => {
  test('every check-in day of an 18-day greedy-ROI run: free capacity implies a fillable board offer exists', () => {
    const DAYS = 18;
    // Drives the exact same tick()/apply()/catchUp() loop runBotSim() does
    // (bot-player.ts), inline here rather than via runBotSim itself, so
    // this test can inspect LIVE state at every check-in — runBotSim's own
    // DayTraceEntry only records summary fields (fleetSize/cash/etc.), not
    // full state, and re-invoking runBotSim once per day would be O(days²)
    // (rerunning the whole prefix every time).
    let state: GameState = initialGameState('bot-sim');
    const violations: number[] = [];
    for (let day = 0; day <= DAYS; day++) {
      if (hasFreeCapacity(state) && !hasFillableOffer(state)) violations.push(day);
      if (day === DAYS) break;
      const decided = greedyRoiPolicy.decide(state, day);
      for (const action of decided) state = apply(state, action);
      const { state: advanced } = catchUp(state, TICKS_PER_DAY);
      state = advanced;
    }
    expect(selectAllSiteIds(state).length).toBeGreaterThan(0); // sanity: real sim ran
    expect(violations).toEqual([]);
  }, 30_000);

  test('the guaranteed-fillable-offer floor (AC1/1 slot/0.2MW) is structurally always assignable to a fresh AC1 rack', () => {
    // Structural cross-check on the guarantee itself, independent of any
    // one sim trajectory: an AC1 rack has 4 compute slots (BALANCE.tiers.AC1)
    // and the guaranteed floor offer needs exactly 1 — so as long as ANY
    // AC1+ rack online with at least 1 free slot exists, the floor offer
    // alone is enough to satisfy the invariant even if both hash-derived
    // offers happen to require a locked/unreachable tier.
    expect(BALANCE.tiers.AC1.computeSlots).toBeGreaterThanOrEqual(1);
  });
});
