import { describe, expect, it } from 'vitest';
import { BALANCE } from './balance';
import { tick } from './reducer';
import { CURRENT_VERSION } from './save';
import {
  NEW_GAME_FOUNDER_ID,
  NEW_GAME_OCCUPIED_SLOT_ID,
  NEW_GAME_OFFER_ID,
  NEW_GAME_RACK_ID,
  NEW_GAME_ROOM_ID,
  NEW_GAME_ROW_ID,
  NEW_GAME_SITE_ID,
  NEW_GAME_SLOT_IDS,
  initialGameState,
} from './new-game';

describe('initialGameState — design §2 first-10-minutes preconditions', () => {
  it('seeds exactly 1 site, 1 leased starter room, 1 energized/fit-out row with BALANCE.rowSlots slots', () => {
    const state = initialGameState('seed-a');

    expect(Object.keys(state.topology.sites)).toEqual([NEW_GAME_SITE_ID]);
    const site = state.topology.sites[NEW_GAME_SITE_ID];
    expect(site?.name).toBe('PDX-1');
    expect(site?.feedCapacityMW).toBe(BALANCE.site1.stockFeedMW);

    expect(Object.keys(state.topology.rooms)).toEqual([NEW_GAME_ROOM_ID]);
    const room = state.topology.rooms[NEW_GAME_ROOM_ID];
    expect(room?.siteId).toBe(NEW_GAME_SITE_ID);
    expect(room?.isStarterRoom).toBe(true);
    expect(room?.acquisition).toBe('leased');
    expect(room?.status).toBe('active');
    expect(room?.facilityFeedCapacityMW).toBe(BALANCE.site1.roomFacilityFeedMW);

    expect(Object.keys(state.topology.rows)).toEqual([NEW_GAME_ROW_ID]);
    const row = state.topology.rows[NEW_GAME_ROW_ID];
    expect(row?.roomId).toBe(NEW_GAME_ROOM_ID);
    expect(row?.energized).toBe(true); // fit-out done
    expect(row?.breakerLimitMW).toBe(BALANCE.site1.rowBreakerMW);

    expect(Object.keys(state.topology.slots)).toHaveLength(BALANCE.rowSlots);
    expect(NEW_GAME_SLOT_IDS).toHaveLength(BALANCE.rowSlots);
  });

  it('installs EXACTLY 1 free starter AC1 rack, online, full condition, in the one occupied slot', () => {
    const state = initialGameState('seed-a');

    const rackIds = Object.keys(state.assets.racks);
    expect(rackIds).toEqual([NEW_GAME_RACK_ID]);

    const rack = state.assets.racks[NEW_GAME_RACK_ID];
    expect(rack?.tier).toBe('AC1');
    expect(rack?.online).toBe(true);
    expect(rack?.condition).toBe(100);
    expect(rack?.ageTicks).toBe(0);
    expect(rack?.location).toEqual({ kind: 'slot', slotId: NEW_GAME_OCCUPIED_SLOT_ID });

    // Every other slot in the row is empty — this is a free GRANT of one
    // rack, not 3 (design §2/§3.5.1: the other 2 AC1s are player purchases).
    const emptySlotCount = Object.values(state.topology.slots).filter((slot) => slot.rackId === null).length;
    expect(emptySlotCount).toBe(BALANCE.rowSlots - 1);

    // Beta B1.1 recorded decision (extends alpha's I5 Finding 1
    // affordability-not-mechanism ruling): all FOUR tiers are purchasable
    // from Beta start — G2/L1 unlock is not gated; hardware-generation
    // launches (BALANCE.generations.launches) instead schedule supersession
    // (book value), not a purchase gate.
    expect(state.assets.unlockedTiers).toEqual(['AC1', 'G1', 'G2', 'L1']);
    expect(state.assets.generationLaunches).toEqual({ fired: [] });
  });

  it('seeds the founder as the sole staff member', () => {
    const state = initialGameState('seed-a');

    const staffIds = Object.keys(state.workforce.staff);
    expect(staffIds).toEqual([NEW_GAME_FOUNDER_ID]);
    expect(state.workforce.staff[NEW_GAME_FOUNDER_ID]?.role).toBe('founder');
    expect(state.workforce.queue).toEqual([]);
  });

  it('grants a Verdigris trial on the starter site — tier 0, remainingTicks = BALANCE.trialEv2DurationTicks', () => {
    const state = initialGameState('seed-a');

    const siteVerdigris = state.verdigris.perSite[NEW_GAME_SITE_ID];
    expect(siteVerdigris?.tier).toBe(0);
    expect(siteVerdigris?.trial).toEqual({ remainingTicks: BALANCE.trialEv2DurationTicks });
  });

  it('puts exactly 1 starter CPU-inference offer on the board, accepting-legal on AC1, with no active contracts yet', () => {
    const state = initialGameState('seed-a');

    const boardOfferIds = Object.keys(state.contracts.board);
    expect(boardOfferIds).toEqual([NEW_GAME_OFFER_ID]);

    const offer = state.contracts.board[NEW_GAME_OFFER_ID];
    expect(offer?.workloadClass).toBe('cpu');
    expect(offer?.requiredTier).toBe('AC1'); // cpu-class is legal AC1+ (design §3.7) — AC1 itself qualifies
    expect(offer?.archetype).toBe('inference');

    expect(state.contracts.active).toEqual({});
    expect(state.contracts.placements).toEqual({});
  });

  it('starts the economy at the full BALANCE.startingCashCents — the free rack is a grant, not a purchase', () => {
    const state = initialGameState('seed-a');
    expect(state.economy.cashCents).toBe(BALANCE.startingCashCents);
  });

  it('seeds meta correctly: tick 0, saveVersion CURRENT_VERSION, the given seed', () => {
    const state = initialGameState('a-specific-seed');
    expect(state.meta).toEqual({ seed: 'a-specific-seed', saveVersion: CURRENT_VERSION, tick: 0 });
  });

  it('two calls with the same seed produce a deep-equal state; a different seed only changes meta.seed', () => {
    const first = initialGameState('same-seed');
    const second = initialGameState('same-seed');
    expect(second).toEqual(first);

    const differentSeed = initialGameState('other-seed');
    expect(differentSeed).toEqual({ ...first, meta: { ...first.meta, seed: 'other-seed' } });
  });
});

describe('initialGameState — tick smoke', () => {
  it('tick()s once from a fresh boot state without throwing, and advances the clock', () => {
    const state = initialGameState('smoke-seed');
    let next: ReturnType<typeof tick> | undefined;
    expect(() => {
      next = tick(state);
    }).not.toThrow();
    expect(next?.meta.tick).toBe(1);
  });

  it('tick()s for a full simulated hour without throwing (bounded smoke, not a perf test)', () => {
    let state = initialGameState('smoke-seed-hour');
    expect(() => {
      for (let i = 0; i < 3_600; i++) {
        state = tick(state);
      }
    }).not.toThrow();
    expect(state.meta.tick).toBe(3_600);
  });
});
