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
import { assetsStubModule } from '@core/domains/assets.stub';
import { computeRequiredEffectiveTicks, constructionRealModule } from '@core/domains/construction';
import { contractsStubModule } from '@core/domains/contracts.stub';
import { economyStubModule } from '@core/domains/economy.stub';
import { eventsStubModule } from '@core/domains/events.stub';
import { incidentsStubModule } from '@core/domains/incidents.stub';
import { networkStubModule } from '@core/domains/network.stub';
import { powerStubModule } from '@core/domains/power.stub';
import { progressionStubModule } from '@core/domains/progression.stub';
import { thermalStubModule } from '@core/domains/thermal.stub';
import { topologyRealModule } from '@core/domains/topology';
import { verdigrisStubModule } from '@core/domains/verdigris.stub';
import { workforceRealModule } from '@core/domains/workforce';
import { MINIMAL_FOUNDER_ID, MINIMAL_RACK_ID, MINIMAL_SITE_ID, gameStateMinimal } from '@core/fixtures/gameState.minimal';
import { buildId, jobId, roomId, staffId } from '@core/ids';
import { apply, tick } from '@core/reducer';
import type { GameState } from '@core/types';
import type { WorkOrder } from '@core/domains/workforce';
import { must } from './testUtil';

// Isolation registry (used ONLY by the dueAtTick-boundary regression test
// below): every domain OTHER than topology/workforce/construction (the
// three actually under test) swapped for its inert alpha stub — so no
// UNRELATED domain's own nextScheduledEventTick candidate (contracts' board
// refresh, economy's month boundary, etc.) can incidentally force a
// discrete tick() that masks the exact bug this test targets. State shape
// is untouched (still the full, realistic gameStateMinimal) — only which
// module's tick/applyEvent/advanceContinuous/nextScheduledEventTick runs for
// those domains changes, and a stub's is a pure no-op, so this is safe
// against an already-populated realistic state.
const isolatedRegistry = {
  topology: topologyRealModule,
  verdigris: verdigrisStubModule,
  assets: assetsStubModule,
  power: powerStubModule,
  thermal: thermalStubModule,
  workforce: workforceRealModule,
  construction: constructionRealModule,
  contracts: contractsStubModule,
  economy: economyStubModule,
  network: networkStubModule,
  events: eventsStubModule,
  progression: progressionStubModule,
  incidents: incidentsStubModule,
};

// gameStateMinimal's only room is `${MINIMAL_SITE_ID}-room-1` (topology.ts's
// nextRoomId derivation) — the next room.build call on this site mints
// `-room-2`, deterministically (no randomness in room-id assignment).
const NEW_ROOM_ID = roomId(`${MINIMAL_SITE_ID}-room-2`);
const NEW_BUILD_ID = buildId(`build-${NEW_ROOM_ID}`);

// gameStateMinimal's founder is otherwise idle (no claimed job) — for any
// test asserting WHICH staff member claims a job, that makes the founder a
// second idle candidate at claim time (claimJobs, workforce.ts, picks the
// highest-hash bidder among ALL idle same-site staff, not "the newly hired
// one"), so the specific claimant would be non-deterministic. Pre-occupying
// the founder with a dummy job that can never complete inside these tests'
// short spans removes that ambiguity, leaving the technician the only idle
// candidate.
const FOUNDER_DUMMY_JOB_ID = jobId('job-founder-perpetually-busy');

function baseStateWithBusyFounder(): GameState {
  const dummyJob: WorkOrder = {
    id: FOUNDER_DUMMY_JOB_ID,
    siteId: MINIMAL_SITE_ID,
    payload: { kind: 'maintenance', targetAssetId: MINIMAL_RACK_ID },
    priorityBand: 3,
    claimedBy: MINIMAL_FOUNDER_ID,
    progressTicks: 0,
    requiredTicks: 999_999_999,
    spendAuth: 'notRequired',
    dueAtTick: null,
    spendRequestedAtTick: null,
    contractor: false,
    partsBlocked: false,
  };
  return { ...gameStateMinimal, workforce: { ...gameStateMinimal.workforce, queue: [dummyJob] } };
}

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
    const built = apply(baseStateWithBusyFounder(), { kind: 'room.build', siteId: MINIMAL_SITE_ID });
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
    // The crew is STILL claimed as of this exact tick: construction only
    // flips to 'complete' partway through THIS tick's domain loop (DOMAIN_ORDER
    // runs workforce before construction), and workforce's release step
    // reads ctx.prevState — the snapshot from BEFORE this tick, which still
    // shows 'inProgress'. Fix round 1's release is itself a next-tick poll
    // (same pattern as Build creation above): it fires on the tick AFTER
    // completion, not the same one.
    expect(next.workforce.queue.find((o) => o.payload.kind === 'construction')?.claimedBy).toBe(technicianId);

    // task-B3.1 fix round 1 (review-confirmed blocker): the NEXT tick
    // releases the crew, and the freed technician is immediately eligible
    // to claim other waiting work.
    const withWaitingMaintenance = apply(next, {
      kind: 'job.enqueue',
      payload: { kind: 'maintenance', targetAssetId: MINIMAL_RACK_ID },
      siteId: MINIMAL_SITE_ID,
    });
    const afterRelease = tick(withWaitingMaintenance);

    expect(afterRelease.workforce.queue.find((o) => o.payload.kind === 'construction')).toBeUndefined();
    // NOT the busy-founder dummy job (also kind: 'maintenance') — the NEWLY
    // enqueued one.
    const maintenanceOrder = must(
      afterRelease.workforce.queue.find((o) => o.payload.kind === 'maintenance' && o.id !== FOUNDER_DUMMY_JOB_ID),
      'the enqueued maintenance order',
    );
    expect(maintenanceOrder.claimedBy).toBe(technicianId); // same-tick reassignment (release runs before claimJobs)
  });

  test('the flagship offline beat (design §2): a build started before catchUp() completes during it — real catchUp(), no hand-seeded progress', () => {
    const built = apply(baseStateWithBusyFounder(), { kind: 'room.build', siteId: MINIMAL_SITE_ID });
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

// task-B3.1 fix round 1 (review-confirmed BLOCKER): proves the crew-release
// fix (workforce.ts's new step 0.5) end to end — the SAME technician crews
// TWO SEQUENTIAL builds, which is only possible if release genuinely frees
// them after the first one, rather than leaving them permanently claimed on
// a dead construction order forever.
describe('crew release (task-B3.1 fix round 1): the same technician crews two sequential builds', () => {
  test('build 1 completes and releases the crew; the SAME technician then crews build 2 to completion', () => {
    const requiredEffectiveTicks = computeRequiredEffectiveTicks(BALANCE.roomBuildBaselineTicks, 1);

    // --- Build 1: room-2 ---
    const built1 = apply(baseStateWithBusyFounder(), { kind: 'room.build', siteId: MINIMAL_SITE_ID });
    const { state: enqueued1, technicianId } = hireTechnicianAndEnqueue(built1);

    const almostDone1: GameState = {
      ...enqueued1,
      workforce: {
        ...enqueued1.workforce,
        queue: enqueued1.workforce.queue.map((order) =>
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

    const completed1 = tick(almostDone1);
    expect(completed1.construction.builds[NEW_BUILD_ID]?.status).toBe('complete');
    expect(completed1.topology.rooms[NEW_ROOM_ID]?.status).toBe('active');

    const released1 = tick(completed1); // fix round 1: next-tick release
    const build1Order = released1.workforce.queue.find(
      (o) => o.payload.kind === 'construction' && o.payload.targetId === NEW_ROOM_ID,
    );
    expect(build1Order).toBeUndefined();
    expect(released1.workforce.staff[technicianId]).toBeDefined(); // the technician themself still exists — only the CLAIM was released

    // --- Build 2: room-3, crewed by the SAME (now-idle) technician ---
    const built2 = apply(released1, { kind: 'room.build', siteId: MINIMAL_SITE_ID });
    const secondRoomId = roomId(`${MINIMAL_SITE_ID}-room-3`);
    const secondBuildId = buildId(`build-${secondRoomId}`);
    expect(built2.topology.rooms[secondRoomId]?.status).toBe('underConstruction');

    const enqueued2 = apply(built2, {
      kind: 'job.enqueue',
      payload: { kind: 'construction', targetKind: 'room', targetId: secondRoomId },
      siteId: MINIMAL_SITE_ID,
      priorityBand: 1,
    });

    // No new hire here — the founder is (still) busy on its dummy job, so
    // the released technician is the ONLY idle candidate: this claim proves
    // they were never permanently locked out by build 1.
    const claimedTick = tick(enqueued2);
    const secondOrder = must(
      claimedTick.workforce.queue.find((o) => o.payload.kind === 'construction' && o.payload.targetId === secondRoomId),
      "build 2's construction order",
    );
    expect(secondOrder.claimedBy).toBe(technicianId);

    const almostDone2: GameState = {
      ...claimedTick,
      construction: {
        builds: {
          ...claimedTick.construction.builds,
          [secondBuildId]: {
            id: secondBuildId,
            targetKind: 'room',
            targetId: secondRoomId,
            laborTicksContributed: requiredEffectiveTicks,
            baselineTicks: BALANCE.roomBuildBaselineTicks,
            startedAtTick: claimedTick.meta.tick,
            status: 'inProgress',
            dueAtTick: null,
          },
        },
      },
    };

    const completed2 = tick(almostDone2);
    expect(completed2.construction.builds[secondBuildId]?.status).toBe('complete');
    expect(completed2.topology.rooms[secondRoomId]?.status).toBe('active');
  });
});

// task-B3.1 fix round 1 (review finding, Medium): construction.ts's
// advanceContinuousImpl originally computed dueAtTick as `toTick +
// ceil(remaining/rate)` (no +1), unlike tickImpl's `ctx.tick + 1 +
// ceil(...)`. When accrual lands EXACTLY on the crew-adjusted threshold at
// a continuous span's end (a 24h/72h bucket edge in particular), that
// under-by-one value exactly equals the loop's next `from` — catchup.ts's
// `t > from` staleness filter discards it, and because `remaining` stays
// clamped at 0 forever afterward, every SUBSEQUENT recomputation re-latches
// onto whatever the new `from` is too: the build's labor keeps accruing
// correctly, but nothing ever schedules the discrete tick() that actually
// flips status to 'complete' — it never completes within this catch-up
// span at all (worse than merely "late"), unless some UNRELATED domain's
// due event happens to force a discrete tick() anyway (in practice, one
// reliably does in the FULL 13-domain registry — confirmed by hand: this
// exact scenario against the real `modules` registry does NOT reproduce the
// bug, because some other domain's own nextScheduledEventTick candidate is
// frequent enough to force periodic discrete ticks that incidentally
// refresh construction's dueAtTick via tickImpl's own correct +1 formula
// before it can go stale). `isolatedRegistry` (above) removes every domain
// but topology/workforce/construction so nothing else can rescue the bug.
describe('dueAtTick +1 convention (task-B3.1 fix round 1, Medium): exact-threshold crossing at a continuous-span end', () => {
  test('a real catchUp() whose accrual lands exactly on the 24h bucket edge still completes the build within that same call', () => {
    const SYNTHETIC_BASELINE_TICKS = 86_400; // engineered to land the crossing exactly on FULL_RATE_CUTOFF_SECONDS (catchup.ts) — see file header
    const requiredEffectiveTicks = computeRequiredEffectiveTicks(SYNTHETIC_BASELINE_TICKS, 1); // crew=1 ⇒ no scaling, == SYNTHETIC_BASELINE_TICKS exactly

    const built = apply(baseStateWithBusyFounder(), { kind: 'room.build', siteId: MINIMAL_SITE_ID });
    const { state: enqueued, technicianId } = hireTechnicianAndEnqueue(built);

    const state: GameState = {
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
            laborTicksContributed: 0,
            baselineTicks: SYNTHETIC_BASELINE_TICKS,
            startedAtTick: 0,
            status: 'inProgress',
            dueAtTick: null,
          },
        },
      },
    };

    expect(requiredEffectiveTicks).toBe(SYNTHETIC_BASELINE_TICKS); // sanity: crew=1 applies no scaling

    // Ample slack past the crossing (well under the 72h cap) — under the
    // BUG this build would simply never complete within the call (see file
    // header); under the fix, the discrete tick() that fires exactly at the
    // crossing catches it well before this budget runs out. isolatedRegistry
    // (file header) removes every domain but topology/workforce/construction
    // so no unrelated due event can incidentally mask the bug.
    const { state: after } = catchUp(state, SYNTHETIC_BASELINE_TICKS + 10_000, isolatedRegistry);

    expect(after.construction.builds[NEW_BUILD_ID]?.status).toBe('complete');
    expect(after.topology.rooms[NEW_ROOM_ID]?.status).toBe('active');
  });
});
