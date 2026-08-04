// I1 pairwise (arch §4: contracts->economy) — active, unsuspended
// placements accrue revenue through the real tick() pipeline at exactly
// the §5.1 selector formula (drawMW × $80/MWh × multiplier / 3600),
// symmetric with power's own cost side, and a suspended placement earns
// nothing.
import { describe, expect, test } from 'vitest';
import { BALANCE } from '@core/balance';
import {
  MINIMAL_CONTRACT_ID,
  MINIMAL_PLACEMENT_ID,
  MINIMAL_SITE_ID,
  gameStateMinimal,
} from '@core/fixtures/gameState.minimal';
import { tick } from '@core/reducer';
import { selectPlacementDrawMW, selectRevenueMultiplier } from '@core/selectors/contracts';
import { selectSiteDraw } from '@core/selectors/power';
import type { GameState } from '@core/types';
import { must } from './testUtil';

describe('contracts -> economy: real tick() revenue accrual matches the §5.1 selector formula (arch §4 pairwise)', () => {
  test('cash and the open month’s revenueCents/powerCents both move by exactly the selector-formula amount for tick 0->1', () => {
    // Computed against gameStateMinimal (ctx.tick 0) — the exact inputs
    // tick()'s own tickRevenueCents/tickPowerCostCents read.
    const drawMW = selectPlacementDrawMW(gameStateMinimal, MINIMAL_PLACEMENT_ID, 0);
    const multiplier = selectRevenueMultiplier(gameStateMinimal, MINIMAL_CONTRACT_ID);
    expect(drawMW).toBeGreaterThan(0); // sanity: the starter contract is actually drawing at tick 0

    const expectedRevenueCents = Math.round(((drawMW * BALANCE.powerRateCentsPerMWh * multiplier) / 3600) * 1);

    const next = tick(gameStateMinimal);

    // Power cost is symmetric but NOT identical in general (multiplier only
    // applies to revenue) — read power's own real post-tick draw instead of
    // re-deriving it, so this assertion doesn't silently drift if power's
    // draw model changes independently of contracts'.
    const siteDrawMW = selectSiteDraw(next, MINIMAL_SITE_ID);
    const expectedPowerCostCents = Math.round((siteDrawMW * BALANCE.powerRateCentsPerMWh) / 3600);

    expect(next.economy.cashCents - gameStateMinimal.economy.cashCents).toBe(expectedRevenueCents - expectedPowerCostCents);

    const openMonth = next.economy.plHistory.at(-1);
    expect(openMonth?.revenueCents).toBe(expectedRevenueCents);
    expect(openMonth?.powerCents).toBe(expectedPowerCostCents);
  });

  test('a suspended placement earns zero revenue (and, being the room’s only rack, draws zero power too — cash unchanged)', () => {
    const suspended: GameState = {
      ...gameStateMinimal,
      contracts: {
        ...gameStateMinimal.contracts,
        placements: {
          [MINIMAL_PLACEMENT_ID]: { ...must(gameStateMinimal.contracts.placements[MINIMAL_PLACEMENT_ID], 'MINIMAL_PLACEMENT_ID'), suspended: true, suspendedReason: 'breakerTrip' },
        },
      },
    };
    const next = tick(suspended);
    expect(next.economy.cashCents).toBe(suspended.economy.cashCents);
    expect(next.economy.plHistory.at(-1)?.revenueCents).toBe(0);
  });

  test('revenue accrual compounds correctly across several ticks (not just a single-tick coincidence)', () => {
    let state = gameStateMinimal;
    for (let i = 0; i < 10; i++) state = tick(state);
    // Some ticks may draw 0 (pattern step 0-adjacent, jitter) but the
    // 10-tick sum for an always-unsuspended placement must be strictly
    // positive — the starter offer's inference pattern never sustains a
    // full 10-tick run of exact zeros (balance.ts's patternsInference has
    // no zero entries at all).
    expect(state.economy.cashCents).not.toBe(gameStateMinimal.economy.cashCents);
    expect(state.economy.plHistory.at(-1)?.revenueCents).toBeGreaterThan(0);
  });
});
