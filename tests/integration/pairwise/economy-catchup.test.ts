// T4.3 FOLLOW-UP ROUND (contract-deltas.md) — economy.ts's
// nextScheduledEventTick candidates (month boundary, 24h negative-cash
// abandonment deadline) were returned one tick short of the strict-
// equality checks tick() actually gates those transitions on: catchup.ts's
// event-jump loop calls the discrete tick() with ctx.tick = toTick − 1 (it
// advances continuously to toTick − 1, THEN calls tick(), which reads
// ctx.tick from state.meta.tick BEFORE incrementing it to toTick), so a
// jump landing exactly on the un-adjusted candidate arrives one tick before
// the condition, the strict check misses, and — because the (unfired,
// unchanged) candidate is then <= the loop's new `from` on the very next
// iteration — catchup.ts's `t > from ? t : Infinity` filter discards it as
// stale FOREVER. REAL BUG: an offline 24h-continuous-negative-cash stretch
// could be silently skipped with no error, no retry, and no way to detect
// it happened short of reading raw state.
//
// These two tests drive a REAL catchUp() (not a hand-built tick() sequence)
// specifically to exercise catchup.ts's event-jump loop end to end — the
// same mechanism that hid the bug — rather than only proving tick() itself
// fires correctly in isolation (economy.test.ts already covers that).
import { describe, expect, test } from 'vitest';
import { catchUp } from '@core/catchup';
import { initialEconomyState } from '@core/domains/economy';
import { stubOnlyState } from '@core/fixtures/gameState.stubOnly';
import { roomId, siteId } from '@core/ids';
import { TICKS_PER_DAY } from '@core/sim-time';
import type { GameState } from '@core/types';
import { TICKS_PER_MONTH } from '@core/domains/economy';

const SITE_A = siteId('site-a');
const ROOM_STARTER = roomId('room-starter');

function starterRoomTopology(): GameState['topology'] {
  return {
    sites: { [SITE_A]: { id: SITE_A, name: 'Site A', feedCapacityMW: 30, feedUpgradesPurchased: 0 } },
    rooms: {
      [ROOM_STARTER]: {
        id: ROOM_STARTER,
        siteId: SITE_A,
        acquisition: 'leased',
        leasePerDayCents: 15_000,
        floorPositions: 10,
        status: 'active',
        openedAtTick: 0,
        isStarterRoom: true,
        facilityFeedCapacityMW: 1000,
      },
    },
    rows: {},
    slots: {},
  };
}

describe('economy x catchup pairwise — event-jump boundary off-by-ones (T4.3 follow-up round)', () => {
  test('a real catchUp() spanning the 24h negative-cash abandonment boundary fires forced abandonment + incident, past the 21-day starter exemption', () => {
    // Departure well past the 21-day starter-room exemption, so the
    // crossing tick isn't ALSO exempt for that unrelated reason. The streak
    // is seeded to have STARTED 5,000 ticks before departure (not exactly
    // AT departure) deliberately: catchup.ts's 24h/72h bucket edges are
    // anchored to departureTick, and since+negativeCashSeconds landing
    // exactly ON a bucket edge is a coincidence that masks this exact bug
    // (the event-jump loop's "due branch vs. drain-to-bucket-edge branch"
    // choice happens to still land right either way when the two coincide)
    // — offsetting by 5,000 ticks decouples them so this test actually
    // fails without the nextScheduledEventTick + 1 fix (verified manually).
    const departureTick = 25 * TICKS_PER_DAY;
    const since = departureTick - 5000;
    const state: GameState = {
      ...stubOnlyState,
      meta: { ...stubOnlyState.meta, tick: departureTick },
      topology: starterRoomTopology(),
      economy: { ...initialEconomyState(), cashCents: -500_000, negativeCashSinceTick: since },
    };

    // 30h offline: well past the 1h fine-resolution window AND the 24h
    // abandonment threshold, so the event-jump loop — not the per-tick
    // fine-resolution loop — is what has to detect the crossing.
    const { state: after } = catchUp(state, 30 * 3600);

    expect(after.topology.rooms[ROOM_STARTER]?.status).toBe('abandoned');
    expect(after.incidents.feed.some((incident) => incident.kind === 'budget.breach' && incident.refId === ROOM_STARTER)).toBe(true);
  });

  test('a synthetic month boundary inside the catch-up gap closes the month via the event-jump path', () => {
    // Seed plHistory to length 1 (the real starting shape) but depart just
    // 10,000 ticks shy of the resulting month boundary — proves
    // nextScheduledEventTick's derived candidate (not just tick()'s own
    // ctx.tick % TICKS_PER_MONTH === 0 check) correctly wakes the
    // event-jump loop up to close it, without waiting out a real 30-day
    // gap (which would also blow the 72h catch-up cap).
    const departureTick = TICKS_PER_MONTH - 10_000;
    const state: GameState = {
      ...stubOnlyState,
      meta: { ...stubOnlyState.meta, tick: departureTick },
      economy: initialEconomyState(), // plHistory: [month 0], no leased rooms/contracts to perturb cash
    };

    // 20,000s offline: past the 1h fine-resolution window and comfortably
    // past the 10,000-tick gap to the month boundary, but nowhere near the
    // 24h full-rate bucket edge (so no bucket-edge interaction complicates
    // this particular jump).
    const { state: after } = catchUp(state, 20_000);

    expect(after.economy.plHistory).toHaveLength(2);
    expect(after.economy.plHistory[0]?.monthIndex).toBe(0);
    expect(after.economy.plHistory[1]?.monthIndex).toBe(1);
  });
});
