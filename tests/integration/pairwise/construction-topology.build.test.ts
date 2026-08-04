// I1 pairwise (deferred from alpha, landed by task-B3.1-brief.md):
// construction <-> topology. Build creation is a next-tick poll of topology
// state (construction.ts never touches topology.ts — Track 1's file); room
// activation is topology's own consumption of construction.completed
// (already real since alpha). This file drives the REAL pipeline
// (apply()/tick()/catchUp() — reducer.ts's actual settle pass), not
// hand-built domain calls, for exactly the two integration points a unit
// test can't see: cross-domain event routing and the offline catch-up path.
import { describe, expect, test } from 'vitest';
import { BALANCE } from '@core/balance';
import { catchUp } from '@core/catchup';
import { computeRequiredEffectiveTicks } from '@core/domains/construction';
import { MINIMAL_FOUNDER_ID, MINIMAL_SITE_ID, gameStateMinimal } from '@core/fixtures/gameState.minimal';
import { buildId, roomId, staffId } from '@core/ids';
import { apply, tick } from '@core/reducer';
import type { GameState } from '@core/types';
import { must } from './testUtil';

// gameStateMinimal's only room is `${MINIMAL_SITE_ID}-room-1` (topology.ts's
// nextRoomId derivation) — the next room.build call on this site mints
// `-room-2`, deterministically (no randomness in room-id assignment).
const NEW_ROOM_ID = roomId(`${MINIMAL_SITE_ID}-room-2`);
const NEW_BUILD_ID = buildId(`build-${NEW_ROOM_ID}`);

function hireTechnicianAndEnqueue(state: GameState): { state: GameState; technicianId: ReturnType<typeof staffId> } {
  const hired = apply(state, { kind: 'staff.hire', siteId: MINIMAL_SITE_ID, role: 'technician' });
  const technicianId = staffId(
    must(
      Object.keys(hired.workforce.staff).find((id) => id !== MINIMAL_FOUNDER_ID),
      'newly-hired technician id',
    ),
  );
  const enqueued = apply(hired, {
    kind: 'job.enqueue',
    payload: { kind: 'construction', targetKind: 'room', targetId: NEW_ROOM_ID },
    siteId: MINIMAL_SITE_ID,
    priorityBand: 1,
  });
  const order = must(
    enqueued.workforce.queue.find((o) => o.payload.kind === 'construction' && o.payload.targetId === NEW_ROOM_ID),
    'enqueued construction order',
  );
  expect(order.claimedBy).toBeNull(); // job.enqueue only queues it — claiming happens in tick()'s claimJobs step
  return { state: enqueued, technicianId };
}

describe('construction <-> topology: Build creation (next-tick poll, arch §2.10)', () => {
  test('room.build puts the room underConstruction; the NEXT tick() creates its Build exactly once', () => {
    const built = apply(gameStateMinimal, { kind: 'room.build', siteId: MINIMAL_SITE_ID });
    expect(built.topology.rooms[NEW_ROOM_ID]?.status).toBe('underConstruction');
    expect(built.construction.builds[NEW_BUILD_ID]).toBeUndefined(); // not yet — next-tick poll, not the action itself

    const afterOneTick = tick(built);
    const build = afterOneTick.construction.builds[NEW_BUILD_ID];
    expect(build?.targetKind).toBe('room');
    expect(build?.targetId).toBe(NEW_ROOM_ID);
    expect(build?.status).toBe('inProgress');
    expect(build?.baselineTicks).toBe(BALANCE.roomBuildBaselineTicks);

    const afterTwoTicks = tick(afterOneTick);
    expect(Object.keys(afterTwoTicks.construction.builds)).toEqual([NEW_BUILD_ID]); // no duplicate
    expect(afterTwoTicks.construction.builds[NEW_BUILD_ID]?.startedAtTick).toBe(build?.startedAtTick);
  });

  test('no crew assigned: repeated ticks make no labor progress and the room stays underConstruction', () => {
    const built = apply(gameStateMinimal, { kind: 'room.build', siteId: MINIMAL_SITE_ID });

    let state = built;
    for (let i = 0; i < 5; i++) state = tick(state);

    expect(state.construction.builds[NEW_BUILD_ID]?.laborTicksContributed).toBe(0);
    expect(state.construction.builds[NEW_BUILD_ID]?.status).toBe('inProgress');
    expect(state.topology.rooms[NEW_ROOM_ID]?.status).toBe('underConstruction');
  });
});

describe('room.build -> enqueue construction orders -> staff work -> room active (arch §2.10, real pipeline)', () => {
  test('construction.completed flips the room active through the REAL settle pass once the crew-adjusted threshold is met', () => {
    const built = apply(gameStateMinimal, { kind: 'room.build', siteId: MINIMAL_SITE_ID });
    const { state: enqueued, technicianId } = hireTechnicianAndEnqueue(built);

    // 1 technician (no founder-fatigue concerns): requiredEffectiveTicks ==
    // exactly baselineTicks (crew=1, crewScalingExponent leaves 1^exponent
    // == 1, §4.5). Hand-advance straight to that threshold — claimedBy
    // preset directly (same "almost done" idiom
    // tests/integration/pairwise/workforce-topology.install.test.ts uses)
    // rather than looping thousands of real tick() calls; the flagship test
    // below exercises the real multi-tick accrual path end to end.
    const requiredEffectiveTicks = computeRequiredEffectiveTicks(BALANCE.roomBuildBaselineTicks, 1);
    const almostDone: GameState = {
      ...enqueued,
      workforce: {
        ...enqueued.workforce,
        queue: enqueued.workforce.queue.map((order) =>
          order.payload.kind === 'construction' ? { ...order, claimedBy: technicianId } : order,
        ),
      },
      construction: {
        builds: {
          [NEW_BUILD_ID]: {
            id: NEW_BUILD_ID,
            targetKind: 'room',
            targetId: NEW_ROOM_ID,
            laborTicksContributed: requiredEffectiveTicks,
            baselineTicks: BALANCE.roomBuildBaselineTicks,
            startedAtTick: 0,
            status: 'inProgress',
            dueAtTick: null,
          },
        },
      },
    };

    expect(almostDone.topology.rooms[NEW_ROOM_ID]?.status).toBe('underConstruction');

    const next = tick(almostDone);

    expect(next.construction.builds[NEW_BUILD_ID]?.status).toBe('complete');
    expect(next.topology.rooms[NEW_ROOM_ID]?.status).toBe('active');
    // Known gap (flagged, task-B3.1-report.md): the crew's construction
    // order is still claimed/queued — nothing yet releases it.
    expect(next.workforce.queue.find((o) => o.payload.kind === 'construction')?.claimedBy).toBe(technicianId);
  });

  test('the flagship offline beat (design §2): a build started before catchUp() completes during it — real catchUp(), no hand-seeded progress', () => {
    const built = apply(gameStateMinimal, { kind: 'room.build', siteId: MINIMAL_SITE_ID });
    const { state: enqueued } = hireTechnicianAndEnqueue(built);

    expect(enqueued.construction.builds[NEW_BUILD_ID]).toBeUndefined(); // Build itself doesn't exist yet — created during catchUp()'s own tick() calls
    expect(enqueued.topology.rooms[NEW_ROOM_ID]?.status).toBe('underConstruction');

    // A technician crew (not the founder) means no offline founder-fatigue
    // discount — comfortably past baselineTicks plus the 1-tick claim lag,
    // well under the 24h/72h catch-up buckets so no rate-boundary
    // interaction complicates this jump.
    const { state: after } = catchUp(enqueued, BALANCE.roomBuildBaselineTicks + 2_000);

    expect(after.construction.builds[NEW_BUILD_ID]?.status).toBe('complete');
    expect(after.topology.rooms[NEW_ROOM_ID]?.status).toBe('active');
  });
});
