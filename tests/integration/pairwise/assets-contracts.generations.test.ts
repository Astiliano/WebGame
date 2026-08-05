// Beta BI1 pairwise (arch §4: assets<->contracts, design §3.6/§3.7) —
// hardware-generation launches ripple two directions neither existing
// pairwise/unit file drives end to end through the real pipeline:
//  1. assets-catchup.test.ts already proves a real catchUp() fires a launch
//     and flips selectTierSuperseded/selectBookValueCents; assets.test.ts's
//     own rack.resell unit tests prove applyRackResell prices a superseded
//     rack at the 25% rate — but always via a hand-substituted applyAction
//     call, never a real apply() dispatch routed through economy's actual
//     spendRequested/spendAuthorized handshake AND topology's actual
//     slotOccupancyChanged consumption in the same settle pass. This file
//     chains both: a real catchUp() across the launch, then a real
//     apply(rack.resell) proving the credit lands in economy.cashCents and
//     the slot is actually freed in topology.slots — not just that the
//     RIGHT EVENTS were emitted.
//  2. contracts.tick()'s board refresh reads assets' real
//     selectHighestOwnedTier every tick (task-B4.1's tier-ceiling rule,
//     §3.7: "demand leads supply by one tier") — no existing pairwise file
//     drives a real rack.purchase through the real pipeline and then checks
//     the board's own training-offer generation actually widened in
//     response, only that the pure trainingTierCeiling/generateHashedOffer
//     functions are individually correct in isolation (contracts.test.ts).
import { describe, expect, test } from 'vitest';
import { BALANCE } from '@core/balance';
import { catchUp } from '@core/catchup';
import { ALL_HARDWARE_TIERS } from '@core/domains/assets';
import { trainingTierCeiling } from '@core/domains/contracts';
import { gameStateMinimal, MINIMAL_OCCUPIED_SLOT_ID, MINIMAL_RACK_ID, MINIMAL_SITE_ID } from '@core/fixtures/gameState.minimal';
import { apply } from '@core/reducer';
import { selectBookValueCents, selectHighestOwnedTier, selectTierSuperseded } from '@core/selectors/assets';
import type { GameState } from '@core/types';
import { must } from './testUtil';

const G2_LAUNCH = must(BALANCE.generations.launches[0], 'BALANCE.generations.launches[0] (G2)');

describe('assets <-> contracts: a generation launch supersedes book value; a real rack.resell then credits economy at the superseded rate and frees the topology slot (arch §4 pairwise)', () => {
  test('real catchUp() across the G2 launch supersedes AC1; the subsequent real rack.resell action credits at 25%, not 50%, and clears the slot', () => {
    const departureTick = G2_LAUNCH.atTick - 5_000;
    const state: GameState = { ...gameStateMinimal, meta: { ...gameStateMinimal.meta, tick: departureTick } };

    const { state: afterLaunch } = catchUp(state, 6_000); // crosses the launch tick via the event-jump loop
    expect(afterLaunch.assets.generationLaunches.fired).toEqual([G2_LAUNCH.tier]);
    expect(selectTierSuperseded(afterLaunch, 'AC1')).toBe(true);

    const rack = must(afterLaunch.assets.racks[MINIMAL_RACK_ID], 'MINIMAL_RACK_ID');
    const expectedCreditCents = Math.round(rack.purchaseCents * BALANCE.bookValue.superseded);
    expect(selectBookValueCents(afterLaunch, MINIMAL_RACK_ID)).toBe(expectedCreditCents); // sanity: 25%, not the pre-launch 50%

    const initialCash = afterLaunch.economy.cashCents;
    const afterResell = apply(afterLaunch, { kind: 'rack.resell', rackId: MINIMAL_RACK_ID });

    expect(afterResell.assets.racks[MINIMAL_RACK_ID]).toBeUndefined();
    // Routed through the real economy.spendRequested (negative amount = a
    // credit, economy.ts's own applyEvent branch) -> spendAuthorized
    // handshake, not a hand-computed number.
    expect(afterResell.economy.cashCents).toBe(initialCash + expectedCreditCents);
    // topology.slotOccupancyChanged actually consumed by topology's real
    // applyEvent, not merely emitted (assets.test.ts's own unit test only
    // inspects the emitted event array, never a routed GameState).
    expect(afterResell.topology.slots[MINIMAL_OCCUPIED_SLOT_ID]?.rackId).toBeNull();
  });
});

describe('assets <-> contracts: the board\'s training-offer tier ceiling widens once a real rack.purchase raises the fleet\'s highest owned tier (§3.7, arch §4 pairwise)', () => {
  test('pre-purchase (AC1 only owned): every training offer generated over many real board refreshes caps at G1; post a real G1 rack.purchase: G2 offers start appearing, still never L1', () => {
    expect(selectHighestOwnedTier(gameStateMinimal)).toBe('AC1');
    expect(trainingTierCeiling('AC1')).toBe('G1'); // sanity: the pure formula agrees with the fixture's own starting tier

    // 50 board-refresh periods (100 random offer-slot draws, OFFERS_PER_REFRESH
    // = 2 per period) — pickArchetype's own ~15% training rate makes
    // P(zero training draws in 100 tries) ≈ 0.85^100 ≈ 1.4e-6, so "at least
    // one training offer shows up" below is a statistical certainty in
    // practice, not a coin flip (a smaller sample, 15 periods/30 draws, was
    // tried first and one seed genuinely rolled zero training offers —
    // P ≈ 0.76% for that sample size, confirmed by hand — this is the fix,
    // not a re-roll of the seed).
    const periodsToSample = 50;
    const { state: preState } = catchUp(gameStateMinimal, periodsToSample * BALANCE.board.refreshTicks);

    const trainingOffersBefore = Object.values(preState.contracts.board).filter((o) => o.archetype === 'training');
    expect(trainingOffersBefore.length).toBeGreaterThan(0); // sanity: the archetype mix actually produced some over this many refreshes
    for (const offer of trainingOffersBefore) {
      expect(offer.requiredTier).toBe('G1'); // ceiling === floor === G1 with no tier above AC1 owned yet
    }

    // gameStateMinimal is the alpha-era "first playable moment" fixture —
    // its assets.unlockedTiers stays the literal alpha default (['AC1'])
    // rather than reflecting Beta B1.1's real new-game.ts seeding (every
    // tier purchasable from game start, global-constraints.md's Beta
    // Constraints §3.6); ALL_HARDWARE_TIERS mirrors that real Beta seeding
    // (and assets.ts's own v1->v2 migration filler) so rack.purchase('G1')
    // isn't rejected purely by this fixture's stale carve-out.
    const unlockedState: GameState = { ...preState, assets: { ...preState.assets, unlockedTiers: ALL_HARDWARE_TIERS } };
    // G1, not G2: trainingTierCeiling's own "one tier ahead" rule
    // (ceilingIdx = min(ownedIdx + 1, L1)) means owning G2 already ceils at
    // L1 — owning G1 is the boundary that widens the ceiling to exactly G2
    // without also reaching L1, which is what this test's "still never L1"
    // assertion needs to be meaningful.
    const afterPurchase = apply(unlockedState, { kind: 'rack.purchase', tier: 'G1', siteId: MINIMAL_SITE_ID });
    expect(selectHighestOwnedTier(afterPurchase)).toBe('G1');
    expect(trainingTierCeiling('G1')).toBe('G2');

    const { state: postState } = catchUp(afterPurchase, periodsToSample * BALANCE.board.refreshTicks);
    // No extra "generated after purchase" filter needed: contracts.tick()'s
    // own step 2 (generic offer expiry) already prunes anything with
    // expiresAtTick <= postState.meta.tick out of the board on every tick,
    // so whatever training offers remain here — new or (if long-lived
    // enough) pre-purchase leftovers — are exactly what's still live;
    // pre-purchase leftovers can only ever show G1, never contaminating the
    // "some reach G2" or "never L1" checks below.
    const trainingOffersAfter = Object.values(postState.contracts.board).filter((o) => o.archetype === 'training');
    expect(trainingOffersAfter.length).toBeGreaterThan(0);
    expect(trainingOffersAfter.some((o) => o.requiredTier === 'G2')).toBe(true); // the ceiling genuinely widened
    for (const offer of trainingOffersAfter) {
      expect(['G1', 'G2']).toContain(offer.requiredTier); // never L1 — demand leads supply by exactly one tier
    }
  });
});
