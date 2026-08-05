// T3.2 named tests (task-T3.2-brief.md) — real workforce reducer: atomic/
// deterministic claiming, band-then-FIFO priority, founder catch-up fatigue,
// the spendAuth authorization handshake, the exact per-kind completion
// fan-out (arch §2.10), history retention, blueprint stamping, and salary
// accrual.
//
// Hand-assembled TickContext rather than reducer.ts's makeTickContext — a
// domain test file only gets the allow-listed imports (global-constraints.md);
// @core/reducer is not one of them (same approach as verdigris.test.ts).
// `catchUp` (from '../catchup', a core orchestration file, not a sibling
// domain reducer) IS used below — task-B3.4-brief.md's TDD list explicitly
// requires "real catchUp() across an arrival"; contracts.test.ts already
// sets this exact precedent (imports `catchUp` in a domains/**/*.test.ts
// file) for the same reason (full-pipeline cross-domain verification a
// hand-substituted event can't prove).
import { describe, expect, test } from 'vitest';
import { BALANCE } from '../balance';
import { catchUp } from '../catchup';
import type { TickContext } from '../domain-module';
import { stubOnlyState } from '../fixtures/gameState.stubOnly';
import {
  buildId,
  contractId,
  coolingUnitId,
  jobId,
  linkId,
  offerId,
  placementId,
  rackId,
  roomId,
  rowId,
  siteId,
  slotId,
  staffId,
} from '../ids';
import { makeRng } from '../prng';
import { selectorBag, type SelectorBag } from '../selectors';
import { TICKS_PER_DAY, TICKS_PER_HOUR, tickToSeconds } from '../sim-time';
import type { GameState } from '../types';
import {
  initialWorkforceState,
  workforceRealModule,
  type StaffMember,
  type WorkOrder,
  type WorkforceState,
} from './workforce';

const SITE = siteId('site-1');

function makeCtx(
  opts: {
    tick?: number;
    isCatchUp?: boolean;
    offlineRateMultiplier?: number;
    prevState?: GameState;
    selectors?: SelectorBag;
    seed?: string;
  } = {},
): TickContext {
  const tick = opts.tick ?? 0;
  const seed = opts.seed ?? 'workforce-test-seed';
  return {
    tick,
    simTimeSeconds: tickToSeconds(tick),
    rng: makeRng(seed, tick),
    balance: BALANCE,
    prevState: opts.prevState ?? stubOnlyState,
    selectors: opts.selectors ?? selectorBag,
    offlineRateMultiplier: opts.offlineRateMultiplier ?? 1.0,
    isCatchUp: opts.isCatchUp ?? false,
  };
}

function makeStaff(overrides: Partial<StaffMember> & { id: StaffMember['id'] }): StaffMember {
  return {
    name: 'Staff',
    role: 'technician',
    skill: 1,
    siteId: SITE,
    salaryPerDayCents: 40_000,
    jobsCompleted: 0,
    ...overrides,
  };
}

function makeOrder(overrides: Partial<WorkOrder> & { id: WorkOrder['id']; payload: WorkOrder['payload'] }): WorkOrder {
  return {
    siteId: SITE,
    priorityBand: 1,
    claimedBy: null,
    progressTicks: 0,
    requiredTicks: 3_600,
    spendAuth: 'notRequired',
    dueAtTick: null,
    spendRequestedAtTick: null,
    contractor: false,
    partsBlocked: false,
    ...overrides,
  };
}

// task-B3.4-brief.md: builds a full WorkforceState from initialWorkforceState()
// (already carries parts: {}/partsOrdersInFlight: {}) plus overrides — the
// spare-parts tests below only ever need to override `parts` (and
// occasionally `queue`/`staff`), so this avoids repeating every other field
// the way the file's pre-existing tests' inline literals do.
function makeState(overrides: Partial<WorkforceState> = {}): WorkforceState {
  return { ...initialWorkforceState(), ...overrides };
}

const ALL_FALSE_AUTO_ESCALATE = {
  repairs: false,
  maintenance: false,
  freight: false,
  contractors: false,
  capex: false,
  salaries: false,
};

describe('BALANCE.skills.rateByLevel (task-B3.2-brief.md — SKILL_RATE module constant deleted, reads BALANCE)', () => {
  test('skill 1/2/3 map to 1.0/1.25/1.5', () => {
    expect(BALANCE.skills.rateByLevel).toEqual({ 1: 1.0, 2: 1.25, 3: 1.5 });
  });
});

describe('job.enqueue — requiredTicks formula', () => {
  test('baseline (no assignee yet) requiredTicks = balance.laborHours[kind] * 3600 / skill-1 rate', () => {
    const action = {
      kind: 'job.enqueue' as const,
      payload: { kind: 'install' as const, rackId: rackId('r1'), slotId: slotId('s1') },
      siteId: SITE,
    };
    const { state, events } = workforceRealModule.applyAction(initialWorkforceState(), action, makeCtx());
    expect(state.queue[0]?.requiredTicks).toBe(BALANCE.laborHours.install * TICKS_PER_HOUR);
    expect(state.queue[0]?.spendAuth).toBe('notRequired'); // install isn't costed
    expect(events).toEqual([]);
  });

  test('job.enqueue (ACTION path): a repair job starts spendAuth: pending, emits economy.spendRequested immediately, and stamps spendRequestedAtTick', () => {
    const action = {
      kind: 'job.enqueue' as const,
      payload: { kind: 'repair' as const, targetAssetId: rackId('r1'), costCents: 80_000 },
      siteId: SITE,
    };
    const { state, events } = workforceRealModule.applyAction(initialWorkforceState(), action, makeCtx({ tick: 7 }));
    const created = state.queue[0];
    expect(created?.spendAuth).toBe('pending');
    // ACTION-path emission is immediate (depth 2 total from an action
    // dispatch — legal under MAX_SETTLE_DEPTH=2), unlike the reactive EVENT
    // path (workforce.repairJobRequested, see the SETTLE-DEPTH-3 RULING
    // describe block below).
    expect(events).toEqual([
      { kind: 'economy.spendRequested', category: 'repairs', amountCents: 80_000, refId: String(created?.id) },
    ]);
    expect(created?.spendRequestedAtTick).toBe(7); // stamped for uniformity with the reactive path
  });

  test('requiredTicks is finalized to the claiming staff member\'s skill rate once claimed', () => {
    const skill3 = makeStaff({ id: staffId('s3'), skill: 3 });
    const order = makeOrder({
      id: jobId('job-1'),
      payload: { kind: 'install', rackId: rackId('r1'), slotId: slotId('s1') },
      requiredTicks: BALANCE.laborHours.install * TICKS_PER_HOUR, // skill-1 baseline
    });
    const state: WorkforceState = { staff: { [skill3.id]: skill3 }, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE, parts: {}, partsOrdersInFlight: {} };

    const { state: next } = workforceRealModule.tick(state, makeCtx());
    const expected = Math.round((BALANCE.laborHours.install * TICKS_PER_HOUR) / BALANCE.skills.rateByLevel[3]);
    expect(next.queue[0]?.requiredTicks).toBe(expected);
  });
});

describe('requiredTicks composes rate × tool × pm (task-B3.2-brief.md)', () => {
  function toolMultiplierSelectors(multiplier: number): SelectorBag {
    return {
      ...selectorBag,
      assets: { ...selectorBag.assets, selectToolMultiplier: () => multiplier },
    };
  }

  test('a real tool multiplier shortens requiredTicks (skill-1 baseline, no PM)', () => {
    const action = {
      kind: 'job.enqueue' as const,
      payload: { kind: 'install' as const, rackId: rackId('r1'), slotId: slotId('s1') },
      siteId: SITE,
    };
    const { state } = workforceRealModule.applyAction(
      initialWorkforceState(),
      action,
      makeCtx({ selectors: toolMultiplierSelectors(1.25) }),
    );
    const expected = Math.round((BALANCE.laborHours.install * TICKS_PER_HOUR) / (1.0 * 1.25 * 1));
    expect(state.queue[0]?.requiredTicks).toBe(expected);
  });

  test('a PM on site multiplies progress (shortens requiredTicks) for a claimed job, alongside skill and tool multiplier', () => {
    const pm = makeStaff({ id: staffId('pm-1'), role: 'pm' });
    const skill2Tech = makeStaff({ id: staffId('tech-1'), role: 'technician', skill: 2 });
    const order = makeOrder({
      id: jobId('job-1'),
      payload: { kind: 'install', rackId: rackId('r1'), slotId: slotId('s1') },
    });
    const state: WorkforceState = {
      staff: { [pm.id]: pm, [skill2Tech.id]: skill2Tech },
      queue: [order],
      history: {},
      blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE,
      parts: {},
      partsOrdersInFlight: {},
    };

    const { state: next } = workforceRealModule.tick(state, makeCtx({ selectors: toolMultiplierSelectors(1.25) }));
    const claimed = next.queue.find((o) => o.claimedBy === skill2Tech.id);
    const expected = Math.round(
      (BALANCE.laborHours.install * TICKS_PER_HOUR) / (BALANCE.skills.rateByLevel[2] * 1.25 * BALANCE.pm.siteSpeedBonus),
    );
    expect(claimed?.requiredTicks).toBe(expected);
  });
});

describe('claiming — atomic & deterministic (task-T3.2-brief.md)', () => {
  test('two idle staff, one job: exactly one claims, and the winner is stable across replays', () => {
    const staffA = makeStaff({ id: staffId('staff-a') });
    const staffB = makeStaff({ id: staffId('staff-b') });
    const order = makeOrder({ id: jobId('job-1'), payload: { kind: 'maintenance', targetAssetId: rackId('r1') } });
    const state: WorkforceState = {
      staff: { [staffA.id]: staffA, [staffB.id]: staffB },
      queue: [order],
      history: {},
      blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE,
      parts: {},
      partsOrdersInFlight: {},
    };

    const run = (): string | null => {
      const { state: next } = workforceRealModule.tick(state, makeCtx({ tick: 0 }));
      return next.queue[0]?.claimedBy ?? null;
    };

    const winner1 = run();
    const winner2 = run();

    expect(winner1).not.toBeNull();
    expect([staffA.id, staffB.id]).toContain(winner1);
    expect(winner2).toBe(winner1); // same seed + tick ⇒ same hash-tiebreak winner every replay
  });

  test('band 0 claimed before band 1 regardless of enqueue order', () => {
    const staffA = makeStaff({ id: staffId('staff-a') });
    const band1Job = makeOrder({
      id: jobId('job-band1'),
      payload: { kind: 'maintenance', targetAssetId: rackId('r1') },
      priorityBand: 1,
    });
    const band0Job = makeOrder({
      id: jobId('job-band0'),
      payload: { kind: 'maintenance', targetAssetId: rackId('r2') },
      priorityBand: 0,
    });
    const state: WorkforceState = {
      staff: { [staffA.id]: staffA },
      queue: [band1Job, band0Job], // deliberately enqueued out of priority order
      history: {},
      blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE,
      parts: {},
      partsOrdersInFlight: {},
    };

    const { state: next } = workforceRealModule.tick(state, makeCtx({ tick: 0 }));
    const claimedBand0 = next.queue.find((o) => o.id === band0Job.id);
    const stillIdleBand1 = next.queue.find((o) => o.id === band1Job.id);
    expect(claimedBand0?.claimedBy).toBe(staffA.id);
    expect(stillIdleBand1?.claimedBy).toBeNull();
  });

  test('a pending (unauthorized) costed job is not claimable', () => {
    const staffA = makeStaff({ id: staffId('staff-a') });
    const pendingRepair = makeOrder({
      id: jobId('job-repair'),
      payload: { kind: 'repair', targetAssetId: rackId('r1'), costCents: 80_000 },
      spendAuth: 'pending',
    });
    const state: WorkforceState = { staff: { [staffA.id]: staffA }, queue: [pendingRepair], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE, parts: {}, partsOrdersInFlight: {} };

    const { state: next } = workforceRealModule.tick(state, makeCtx({ tick: 0 }));
    expect(next.queue[0]?.claimedBy).toBeNull();
  });
});

describe('role eligibility — electricalFitOut restricted to electrician/founder (task-B3.2-brief.md, §4.1)', () => {
  test('a technician cannot claim an electricalFitOut order', () => {
    const tech = makeStaff({ id: staffId('tech-1'), role: 'technician' });
    const order = makeOrder({ id: jobId('job-1'), payload: { kind: 'electricalFitOut', rowId: rowId('row-1') } });
    const state: WorkforceState = { staff: { [tech.id]: tech }, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE, parts: {}, partsOrdersInFlight: {} };

    const { state: next } = workforceRealModule.tick(state, makeCtx());
    expect(next.queue[0]?.claimedBy).toBeNull();
  });

  test('an electrician CAN claim an electricalFitOut order', () => {
    const electrician = makeStaff({ id: staffId('elec-1'), role: 'electrician' });
    const order = makeOrder({ id: jobId('job-1'), payload: { kind: 'electricalFitOut', rowId: rowId('row-1') } });
    const state: WorkforceState = { staff: { [electrician.id]: electrician }, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE, parts: {}, partsOrdersInFlight: {} };

    const { state: next } = workforceRealModule.tick(state, makeCtx());
    expect(next.queue[0]?.claimedBy).toBe(electrician.id);
  });

  test('the founder CAN claim an electricalFitOut order too (the generalist "do it yourself" role, §4.1)', () => {
    const founder = makeStaff({ id: staffId('founder-1'), role: 'founder' });
    const order = makeOrder({ id: jobId('job-1'), payload: { kind: 'electricalFitOut', rowId: rowId('row-1') } });
    const state: WorkforceState = { staff: { [founder.id]: founder }, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE, parts: {}, partsOrdersInFlight: {} };

    const { state: next } = workforceRealModule.tick(state, makeCtx());
    expect(next.queue[0]?.claimedBy).toBe(founder.id);
  });

  test('a technician CAN still claim every other job kind (e.g. maintenance) — the restriction is electricalFitOut-only', () => {
    const tech = makeStaff({ id: staffId('tech-1'), role: 'technician' });
    const order = makeOrder({ id: jobId('job-1'), payload: { kind: 'maintenance', targetAssetId: rackId('r1') } });
    const state: WorkforceState = { staff: { [tech.id]: tech }, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE, parts: {}, partsOrdersInFlight: {} };

    const { state: next } = workforceRealModule.tick(state, makeCtx());
    expect(next.queue[0]?.claimedBy).toBe(tech.id);
  });
});

describe('PMs never claim any job kind (task-B3.2-brief.md, §4.1)', () => {
  test('a lone PM at a site never claims a waiting job, even with no other candidate', () => {
    const pm = makeStaff({ id: staffId('pm-1'), role: 'pm' });
    const order = makeOrder({ id: jobId('job-1'), payload: { kind: 'maintenance', targetAssetId: rackId('r1') } });
    const state: WorkforceState = { staff: { [pm.id]: pm }, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE, parts: {}, partsOrdersInFlight: {} };

    const { state: next } = workforceRealModule.tick(state, makeCtx());
    expect(next.queue[0]?.claimedBy).toBeNull();
  });
});

describe('PM concurrency — extraConcurrentJobs (task-B3.2-brief.md, §4.1)', () => {
  test('one tech claims 2 jobs in the SAME tick when a PM is stationed at the site (capacity 1 + extraConcurrentJobs)', () => {
    const pm = makeStaff({ id: staffId('pm-1'), role: 'pm' });
    const tech = makeStaff({ id: staffId('tech-1'), role: 'technician' });
    const orderA = makeOrder({ id: jobId('job-a'), payload: { kind: 'maintenance', targetAssetId: rackId('r1') } });
    const orderB = makeOrder({ id: jobId('job-b'), payload: { kind: 'maintenance', targetAssetId: rackId('r2') } });
    const state: WorkforceState = {
      staff: { [pm.id]: pm, [tech.id]: tech },
      queue: [orderA, orderB],
      history: {},
      blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE,
      parts: {},
      partsOrdersInFlight: {},
    };

    const { state: next } = workforceRealModule.tick(state, makeCtx());
    expect(next.queue.every((o) => o.claimedBy === tech.id)).toBe(true);
    expect(BALANCE.pm.extraConcurrentJobs).toBe(1); // sanity: base 1 + 1×extraConcurrentJobs = capacity 2
  });

  test('without a PM, the SAME lone tech can only claim ONE of two waiting jobs this tick', () => {
    const tech = makeStaff({ id: staffId('tech-1'), role: 'technician' });
    const orderA = makeOrder({ id: jobId('job-a'), payload: { kind: 'maintenance', targetAssetId: rackId('r1') } });
    const orderB = makeOrder({ id: jobId('job-b'), payload: { kind: 'maintenance', targetAssetId: rackId('r2') } });
    const state: WorkforceState = { staff: { [tech.id]: tech }, queue: [orderA, orderB], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE, parts: {}, partsOrdersInFlight: {} };

    const { state: next } = workforceRealModule.tick(state, makeCtx());
    const claimedCount = next.queue.filter((o) => o.claimedBy === tech.id).length;
    expect(claimedCount).toBe(1);
  });

  test('a PM at a DIFFERENT site grants no extra capacity to this site\'s tech', () => {
    const OTHER_SITE = siteId('site-2');
    const pmElsewhere = makeStaff({ id: staffId('pm-1'), role: 'pm', siteId: OTHER_SITE });
    const tech = makeStaff({ id: staffId('tech-1'), role: 'technician' });
    const orderA = makeOrder({ id: jobId('job-a'), payload: { kind: 'maintenance', targetAssetId: rackId('r1') } });
    const orderB = makeOrder({ id: jobId('job-b'), payload: { kind: 'maintenance', targetAssetId: rackId('r2') } });
    const state: WorkforceState = {
      staff: { [pmElsewhere.id]: pmElsewhere, [tech.id]: tech },
      queue: [orderA, orderB],
      history: {},
      blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE,
      parts: {},
      partsOrdersInFlight: {},
    };

    const { state: next } = workforceRealModule.tick(state, makeCtx());
    const claimedCount = next.queue.filter((o) => o.claimedBy === tech.id).length;
    expect(claimedCount).toBe(1);
  });
});

describe('anchor-rack repair request (workforce.repairJobRequested, arch §4.3)', () => {
  function contractsWithAnchorPlacement(rack: ReturnType<typeof rackId>): GameState['contracts'] {
    return {
      ...stubOnlyState.contracts,
      active: {
        [contractId('c1')]: {
          id: contractId('c1'),
          offer: {
            id: offerId('offer-1'),
            archetype: 'inference',
            workloadClass: 'cpu',
            requiredTier: 'AC1',
            computeSlots: 1,
            maxDrawMW: 0.3,
            ratePerHourCents: 1_000,
            durationTicks: null,
            slaUptimePct: 99,
            expiresAtTick: 9_999,
            anchor: true,
          },
          acceptedAtTick: 0,
          placements: [placementId('p1')],
          outages: [],
          breaches: 0,
          cancelled: false,
          anchorVariant: 'premium',
          anchorBonusStars: 3,
          anchorSignedTier: 'AC1',
        },
      },
      placements: {
        [placementId('p1')]: { id: placementId('p1'), contractId: contractId('c1'), rackId: rack, suspended: false, suspendedReason: null },
      },
    };
  }

  test('anchor-carrying rack enqueues at band 0', () => {
    const anchorRack = rackId('rack-anchor');
    const prevState: GameState = { ...stubOnlyState, contracts: contractsWithAnchorPlacement(anchorRack) };
    const event = { kind: 'workforce.repairJobRequested' as const, targetAssetId: anchorRack, siteId: SITE, costCents: 80_000 };

    const { state: next } = workforceRealModule.applyEvent(initialWorkforceState(), event, makeCtx({ prevState }));
    expect(next.queue[0]?.priorityBand).toBe(0);
    expect(next.queue[0]?.spendAuth).toBe('pending');
  });

  test('a non-anchor rack enqueues at band 1', () => {
    const plainRack = rackId('rack-plain');
    const anchorRack = rackId('rack-anchor');
    const prevState: GameState = { ...stubOnlyState, contracts: contractsWithAnchorPlacement(anchorRack) };
    const event = { kind: 'workforce.repairJobRequested' as const, targetAssetId: plainRack, siteId: SITE, costCents: 80_000 };

    const { state: next } = workforceRealModule.applyEvent(initialWorkforceState(), event, makeCtx({ prevState }));
    expect(next.queue[0]?.priorityBand).toBe(1);
  });
});

describe('SETTLE-DEPTH-3 RULING (contract-deltas.md, arch §2.5 doctrine) — deferred spend request', () => {
  // Reproduces the exact chain T4.4's integration run surfaced: assets.tick
  // emits workforce.repairJobRequested at depth 1 (a real settle pass would
  // route it to workforce.applyEvent in that SAME pass). Before this fix,
  // that call emitted economy.spendRequested (depth 2), which economy's
  // applyEvent answers with spendAuthorized/spendRejected (depth 3) —
  // exceeding MAX_SETTLE_DEPTH=2 (reducer.ts) and throwing in settle().
  const REPAIR_EVENT = { kind: 'workforce.repairJobRequested' as const, targetAssetId: rackId('rack-1'), siteId: SITE, costCents: 80_000 };

  test('(a) applyEvent(workforce.repairJobRequested) emits NO events — enqueues pending, unrequested', () => {
    const { state: next, events } = workforceRealModule.applyEvent(initialWorkforceState(), REPAIR_EVENT, makeCtx({ tick: 0 }));
    expect(events).toEqual([]);
    expect(next.queue[0]?.spendAuth).toBe('pending');
    expect(next.queue[0]?.spendRequestedAtTick).toBeNull();
  });

  test('(b) the deferred request is emitted exactly once by the NEXT tick(), and never re-emitted after', () => {
    const { state: afterEvent } = workforceRealModule.applyEvent(initialWorkforceState(), REPAIR_EVENT, makeCtx({ tick: 0 }));

    const { state: afterFirstTick, events: firstTickEvents } = workforceRealModule.tick(afterEvent, makeCtx({ tick: 1 }));
    expect(firstTickEvents).toEqual([
      { kind: 'economy.spendRequested', category: 'repairs', amountCents: 80_000, refId: String(afterEvent.queue[0]?.id) },
    ]);
    expect(afterFirstTick.queue[0]?.spendRequestedAtTick).toBe(1);

    const { state: afterSecondTick, events: secondTickEvents } = workforceRealModule.tick(afterFirstTick, makeCtx({ tick: 2 }));
    expect(secondTickEvents).toEqual([]);
    expect(afterSecondTick.queue[0]?.spendRequestedAtTick).toBe(1); // unchanged — never re-stamped
  });

  test('(c) integration-shaped: the reactive chain never produces a depth-2 (or deeper) event — settle cannot throw', () => {
    // This IS the no-throw property: reducer.ts's settle() fans a depth-1
    // event out to exactly one applyEvent call per domain and recurses only
    // on whatever THAT call returns. If workforce.applyEvent's own return
    // for workforce.repairJobRequested is provably empty, there is nothing
    // for settle() to cascade — depth 2 (let alone depth 3) is structurally
    // unreachable from this chain, regardless of what economy/assets do.
    const { events: depth1ReactionEvents } = workforceRealModule.applyEvent(initialWorkforceState(), REPAIR_EVENT, makeCtx({ tick: 0 }));
    expect(depth1ReactionEvents).toHaveLength(0);
  });
});

describe('founder progress rate (task-T3.2-brief.md)', () => {
  function makeFounderState(): { state: WorkforceState; founder: StaffMember; order: WorkOrder } {
    const founder = makeStaff({ id: staffId('founder'), role: 'founder', salaryPerDayCents: 0 });
    const order = makeOrder({
      id: jobId('job-1'),
      payload: { kind: 'maintenance', targetAssetId: rackId('r1') },
      claimedBy: founder.id,
      requiredTicks: 3_600,
    });
    return { state: { staff: { [founder.id]: founder }, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE, parts: {}, partsOrdersInFlight: {} }, founder, order };
  }

  test('live tick: progress += 1', () => {
    const { state } = makeFounderState();
    const { state: next } = workforceRealModule.tick(state, makeCtx({ isCatchUp: false }));
    expect(next.queue[0]?.progressTicks).toBe(1);
  });

  test('catch-up tick: progress += 0.5 (BALANCE.founderOfflineEffectiveness)', () => {
    const { state } = makeFounderState();
    const { state: next } = workforceRealModule.tick(state, makeCtx({ isCatchUp: true }));
    expect(next.queue[0]?.progressTicks).toBe(BALANCE.founderOfflineEffectiveness);
  });

  test('catch-up tick with offlineRateMultiplier 1.0: still += 0.5 (unaffected by offlineRateMultiplier)', () => {
    const { state } = makeFounderState();
    const { state: next } = workforceRealModule.tick(state, makeCtx({ isCatchUp: true, offlineRateMultiplier: 1.0 }));
    expect(next.queue[0]?.progressTicks).toBe(BALANCE.founderOfflineEffectiveness);
  });

  test('a non-founder staff member always progresses at 1x, even during catch-up', () => {
    const tech = makeStaff({ id: staffId('tech'), role: 'technician' });
    const order = makeOrder({
      id: jobId('job-1'),
      payload: { kind: 'maintenance', targetAssetId: rackId('r1') },
      claimedBy: tech.id,
      requiredTicks: 3_600,
    });
    const state: WorkforceState = { staff: { [tech.id]: tech }, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE, parts: {}, partsOrdersInFlight: {} };
    const { state: next } = workforceRealModule.tick(state, makeCtx({ isCatchUp: true }));
    expect(next.queue[0]?.progressTicks).toBe(1);
  });
});

describe('spendAuth handshake (task-T3.2-brief.md)', () => {
  function pendingRepairState(): { state: WorkforceState; JOB_ID: ReturnType<typeof jobId> } {
    const JOB_ID = jobId('job-1');
    const tech = makeStaff({ id: staffId('tech') });
    const order = makeOrder({
      id: JOB_ID,
      payload: { kind: 'repair', targetAssetId: rackId('r1'), costCents: 80_000 },
      claimedBy: tech.id,
      requiredTicks: BALANCE.laborHours.repair * TICKS_PER_HOUR,
      spendAuth: 'pending',
      spendRequestedAtTick: 0, // already requested — blocked awaiting economy's response
    });
    return { state: { staff: { [tech.id]: tech }, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE, parts: {}, partsOrdersInFlight: {} }, JOB_ID };
  }

  test('stays pending and makes no progress', () => {
    const { state } = pendingRepairState();
    const { state: next } = workforceRealModule.tick(state, makeCtx());
    expect(next.queue[0]?.progressTicks).toBe(0);
    expect(next.queue[0]?.spendAuth).toBe('pending');
  });

  test('proceeds after economy.spendAuthorized', () => {
    const { state, JOB_ID } = pendingRepairState();
    const authorizedEvent = { kind: 'economy.spendAuthorized' as const, category: 'repairs' as const, amountCents: 80_000, refId: String(JOB_ID) };
    const { state: authorized } = workforceRealModule.applyEvent(state, authorizedEvent, makeCtx());
    expect(authorized.queue[0]?.spendAuth).toBe('authorized');

    const { state: progressed } = workforceRealModule.tick(authorized, makeCtx());
    expect(progressed.queue[0]?.progressTicks).toBe(1);
  });

  test('stays blocked on economy.spendRejected', () => {
    const { state, JOB_ID } = pendingRepairState();
    const rejectedEvent = { kind: 'economy.spendRejected' as const, category: 'repairs' as const, amountCents: 80_000, refId: String(JOB_ID) };
    const { state: rejected } = workforceRealModule.applyEvent(state, rejectedEvent, makeCtx());
    expect(rejected.queue[0]?.spendAuth).toBe('rejected');

    const { state: stillBlocked } = workforceRealModule.tick(rejected, makeCtx());
    expect(stillBlocked.queue[0]?.progressTicks).toBe(0);
  });
});

// --- Completion fan-out (arch §2.10) — one test per WorkOrderPayload kind ---

function claimedToComplete(
  payload: WorkOrder['payload'],
  overrides: Partial<WorkOrder> = {},
  staffOverrides: Partial<StaffMember> = {},
): { state: WorkforceState; staffMember: StaffMember } {
  const staffMember = makeStaff({ id: staffId('tech'), ...staffOverrides });
  const order = makeOrder({
    id: jobId('job-1'),
    payload,
    claimedBy: staffMember.id,
    requiredTicks: 1, // completes on the very first tick() call at rate 1
    ...overrides,
  });
  return { state: { staff: { [staffMember.id]: staffMember }, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE, parts: {}, partsOrdersInFlight: {} }, staffMember };
}

// T1.3 made assets' Rack real; these tests only need "selectRack returns a
// rack" to steer the repair fan-out's rack-vs-cooling branch. Derive the type
// from the selector signature (no cross-domain import needed in this file).
type RackLike = NonNullable<ReturnType<SelectorBag['assets']['selectRack']>>;
function fakeRack(id: ReturnType<typeof rackId>): RackLike {
  return {
    id,
    tier: 'AC1',
    condition: 100,
    ageTicks: 0,
    purchaseCents: BALANCE.tiers.AC1.costCents,
    purchasedAtTick: 0,
    location: { kind: 'storage', siteId: siteId('site-pdx-1') },
    online: true,
    scheduledFailure: null,
    history: [],
  };
}

describe('completion fan-out — one test per payload kind (arch §2.10)', () => {
  test('repair on a rack (no suspended placement): assets.rackRepaired + incident.resolved', () => {
    const rack = rackId('rack-1');
    const overriddenSelectors: SelectorBag = {
      ...selectorBag,
      assets: { ...selectorBag.assets, selectRack: (_s, id) => (id === rack ? fakeRack(rack) : null) },
    };
    const { state } = claimedToComplete({ kind: 'repair', targetAssetId: rack, costCents: 80_000 });
    const { state: next, events } = workforceRealModule.tick(state, makeCtx({ selectors: overriddenSelectors }));

    expect(next.queue).toEqual([]);
    expect(events).toEqual([
      { kind: 'assets.rackRepaired', rackId: rack, jobId: jobId('job-1') },
      { kind: 'incident.resolved', incidentKind: 'rack.failed', refId: String(rack) },
    ]);
  });

  test('repair on a rack WITH a suspended placement: also emits contracts.placementResumed', () => {
    const rack = rackId('rack-1');
    const overriddenSelectors: SelectorBag = {
      ...selectorBag,
      assets: { ...selectorBag.assets, selectRack: (_s, id) => (id === rack ? fakeRack(rack) : null) },
    };
    const prevState: GameState = {
      ...stubOnlyState,
      contracts: {
        ...stubOnlyState.contracts,
        placements: {
          [placementId('p1')]: { id: placementId('p1'), contractId: contractId('c1'), rackId: rack, suspended: true, suspendedReason: 'rackFailed' },
        },
      },
    };
    const { state } = claimedToComplete({ kind: 'repair', targetAssetId: rack, costCents: 80_000 });
    const { events } = workforceRealModule.tick(state, makeCtx({ selectors: overriddenSelectors, prevState }));

    expect(events).toEqual([
      { kind: 'assets.rackRepaired', rackId: rack, jobId: jobId('job-1') },
      { kind: 'contracts.placementResumed', placementId: placementId('p1') },
      { kind: 'incident.resolved', incidentKind: 'rack.failed', refId: String(rack) },
    ]);
  });

  test('repair on a cooling unit: assets.coolingUnitRepaired + incident.resolved (kind cooling.failed)', () => {
    const cooling = coolingUnitId('cooling-1');
    const { state } = claimedToComplete({ kind: 'repair', targetAssetId: cooling, costCents: 210_000 });
    const { events } = workforceRealModule.tick(state, makeCtx()); // default selectors: assets.selectRack -> null (not a rack)

    expect(events).toEqual([
      { kind: 'assets.coolingUnitRepaired', coolingUnitId: cooling, jobId: jobId('job-1') },
      { kind: 'incident.resolved', incidentKind: 'cooling.failed', refId: String(cooling) },
    ]);
  });

  test('maintenance: assets.maintenanceCompleted', () => {
    const rack = rackId('rack-1');
    const { state } = claimedToComplete({ kind: 'maintenance', targetAssetId: rack });
    const { events } = workforceRealModule.tick(state, makeCtx());
    expect(events).toEqual([{ kind: 'assets.maintenanceCompleted', assetId: rack }]);
  });

  test('install: topology.slotOccupancyChanged + assets.rackInstalled', () => {
    const rack = rackId('rack-1');
    const slot = slotId('slot-1');
    const { state } = claimedToComplete({ kind: 'install', rackId: rack, slotId: slot });
    const { events } = workforceRealModule.tick(state, makeCtx());
    expect(events).toEqual([
      { kind: 'topology.slotOccupancyChanged', rackId: rack, fromSlotId: null, toSlotId: slot },
      { kind: 'assets.rackInstalled', rackId: rack, slotId: slot },
    ]);
  });

  test('move (no suspended placement): topology.slotOccupancyChanged + assets.rackInstalled (I1 pairwise fix)', () => {
    const rack = rackId('rack-1');
    const fromSlot = slotId('slot-from');
    const toSlot = slotId('slot-to');
    const { state } = claimedToComplete({ kind: 'move', rackId: rack, fromSlotId: fromSlot, toSlotId: toSlot, scope: 'inRoom' });
    const { events } = workforceRealModule.tick(state, makeCtx());
    // assets.rackInstalled (I1 pairwise fix, tests/integration/pairwise/
    // topology-assets.install-move.test.ts): without this, a move
    // completion updated topology's slot occupancy but never told assets
    // the rack's own `location`/`online` should follow it — permanently
    // stranding a rack that went through assets.rack.move's "online:
    // false while ... being moved" flip.
    expect(events).toEqual([
      { kind: 'topology.slotOccupancyChanged', rackId: rack, fromSlotId: fromSlot, toSlotId: toSlot },
      { kind: 'assets.rackInstalled', rackId: rack, slotId: toSlot },
    ]);
  });

  test('move WITH a suspended placement: also emits contracts.placementResumed', () => {
    const rack = rackId('rack-1');
    const fromSlot = slotId('slot-from');
    const toSlot = slotId('slot-to');
    const prevState: GameState = {
      ...stubOnlyState,
      contracts: {
        ...stubOnlyState.contracts,
        placements: {
          [placementId('p1')]: { id: placementId('p1'), contractId: contractId('c1'), rackId: rack, suspended: true, suspendedReason: 'move' },
        },
      },
    };
    const { state } = claimedToComplete({ kind: 'move', rackId: rack, fromSlotId: fromSlot, toSlotId: toSlot, scope: 'inRoom' });
    const { events } = workforceRealModule.tick(state, makeCtx({ prevState }));
    expect(events).toEqual([
      { kind: 'topology.slotOccupancyChanged', rackId: rack, fromSlotId: fromSlot, toSlotId: toSlot },
      { kind: 'assets.rackInstalled', rackId: rack, slotId: toSlot },
      { kind: 'contracts.placementResumed', placementId: placementId('p1') },
    ]);
  });

  test('electricalFitOut: topology.rowEnergized', () => {
    const row = rowId('row-1');
    const { state } = claimedToComplete({ kind: 'electricalFitOut', rowId: row });
    const { events } = workforceRealModule.tick(state, makeCtx());
    expect(events).toEqual([{ kind: 'topology.rowEnergized', rowId: row }]);
  });

  test('fiberPull: network.fiberLinkActivated', () => {
    const link = linkId('link-1');
    const { state } = claimedToComplete({ kind: 'fiberPull', linkId: link });
    const { events } = workforceRealModule.tick(state, makeCtx());
    expect(events).toEqual([{ kind: 'network.fiberLinkActivated', linkId: link }]);
  });

  test('coolingInstall: thermal.coolingCapacityAdded + assets.coolingUnitRegistered', () => {
    const cooling = coolingUnitId('cooling-1');
    const room = roomId('room-1');
    const { state } = claimedToComplete({ kind: 'coolingInstall', coolingUnitId: cooling, roomId: room });
    const { events } = workforceRealModule.tick(state, makeCtx());
    expect(events).toEqual([
      { kind: 'thermal.coolingCapacityAdded', roomId: room, coolingUnitId: cooling },
      { kind: 'assets.coolingUnitRegistered', coolingUnitId: cooling, roomId: room },
    ]);
  });

  test('every completion pushes its full sibling set into the SAME tick() return (never split across calls)', () => {
    const rack = rackId('rack-1');
    const overriddenSelectors: SelectorBag = {
      ...selectorBag,
      assets: { ...selectorBag.assets, selectRack: (_s, id) => (id === rack ? fakeRack(rack) : null) },
    };
    const { state } = claimedToComplete({ kind: 'repair', targetAssetId: rack, costCents: 80_000 });
    const { events } = workforceRealModule.tick(state, makeCtx({ selectors: overriddenSelectors }));
    expect(events.length).toBeGreaterThan(0);
    expect(events.map((e) => e.kind)).toEqual(['assets.rackRepaired', 'incident.resolved']);
  });
});

// construction jobs are persistent standing crew assignments (task-B3.1-
// brief.md), not one-shot completions like every other WorkOrderPayload kind
// above — BALANCE.laborHours.construction is 0 by design (construction's own
// duration is governed entirely by construction.ts's crew-scaling formula).
describe('construction jobs — persistent crew signal (task-B3.1-brief.md, arch §2.10)', () => {
  function claimedConstructionOrder(overrides: Partial<WorkOrder> & Pick<WorkOrder, 'id' | 'claimedBy'>): WorkOrder {
    return {
      siteId: SITE,
      payload: { kind: 'construction', targetKind: 'room', targetId: roomId('room-1') },
      priorityBand: 1,
      progressTicks: 0,
      requiredTicks: 0,
      spendAuth: 'notRequired',
      dueAtTick: null,
      spendRequestedAtTick: null,
      contractor: false,
      partsBlocked: false,
      ...overrides,
    };
  }

  test('a single claimed construction order emits construction.laborContributed(ticks:1) and stays in the queue (never completes/removed)', () => {
    const tech = makeStaff({ id: staffId('tech-1') });
    const order = claimedConstructionOrder({ id: jobId('job-construction-1'), claimedBy: tech.id });
    const state: WorkforceState = { staff: { [tech.id]: tech }, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE, parts: {}, partsOrdersInFlight: {} };

    const { state: next, events } = workforceRealModule.tick(state, makeCtx());

    expect(events).toEqual([{ kind: 'construction.laborContributed', buildId: buildId('build-room-1'), ticks: 1 }]);
    expect(next.queue).toHaveLength(1);
    expect(next.queue[0]?.claimedBy).toBe(tech.id);
  });

  test('2 crew on the SAME build dedupe to exactly ONE event per tick (crew size shrinks the threshold, not the accrual rate)', () => {
    const tech1 = makeStaff({ id: staffId('tech-1') });
    const tech2 = makeStaff({ id: staffId('tech-2') });
    const order1 = claimedConstructionOrder({ id: jobId('job-construction-1'), claimedBy: tech1.id });
    const order2 = claimedConstructionOrder({ id: jobId('job-construction-2'), claimedBy: tech2.id });
    const state: WorkforceState = {
      staff: { [tech1.id]: tech1, [tech2.id]: tech2 },
      queue: [order1, order2],
      history: {},
      blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE,
      parts: {},
      partsOrdersInFlight: {},
    };

    const { events } = workforceRealModule.tick(state, makeCtx());

    expect(events).toEqual([{ kind: 'construction.laborContributed', buildId: buildId('build-room-1'), ticks: 1 }]);
  });

  test('crew on DIFFERENT builds each get their own event, keyed by target', () => {
    const tech1 = makeStaff({ id: staffId('tech-1') });
    const tech2 = makeStaff({ id: staffId('tech-2') });
    const order1 = claimedConstructionOrder({
      id: jobId('job-construction-1'),
      claimedBy: tech1.id,
      payload: { kind: 'construction', targetKind: 'room', targetId: roomId('room-1') },
    });
    const order2 = claimedConstructionOrder({
      id: jobId('job-construction-2'),
      claimedBy: tech2.id,
      payload: { kind: 'construction', targetKind: 'room', targetId: roomId('room-2') },
    });
    const state: WorkforceState = {
      staff: { [tech1.id]: tech1, [tech2.id]: tech2 },
      queue: [order1, order2],
      history: {},
      blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE,
      parts: {},
      partsOrdersInFlight: {},
    };

    const { events } = workforceRealModule.tick(state, makeCtx());

    expect(events).toEqual([
      { kind: 'construction.laborContributed', buildId: buildId('build-room-1'), ticks: 1 },
      { kind: 'construction.laborContributed', buildId: buildId('build-room-2'), ticks: 1 },
    ]);
  });

  test('a founder-only crew during catch-up signals at founderOfflineEffectiveness, not the full rate', () => {
    const founder = makeStaff({ id: staffId('founder-1'), role: 'founder' });
    const order = claimedConstructionOrder({ id: jobId('job-construction-1'), claimedBy: founder.id });
    const state: WorkforceState = { staff: { [founder.id]: founder }, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE, parts: {}, partsOrdersInFlight: {} };

    const { events } = workforceRealModule.tick(state, makeCtx({ isCatchUp: true }));

    expect(events).toEqual([
      { kind: 'construction.laborContributed', buildId: buildId('build-room-1'), ticks: BALANCE.founderOfflineEffectiveness },
    ]);
  });

  test('a mixed founder+technician crew during catch-up signals at the FULL rate (max across crew, not the founder-fatigued minimum)', () => {
    const founder = makeStaff({ id: staffId('founder-1'), role: 'founder' });
    const tech = makeStaff({ id: staffId('tech-1') });
    const order1 = claimedConstructionOrder({ id: jobId('job-construction-1'), claimedBy: founder.id });
    const order2 = claimedConstructionOrder({ id: jobId('job-construction-2'), claimedBy: tech.id });
    const state: WorkforceState = {
      staff: { [founder.id]: founder, [tech.id]: tech },
      queue: [order1, order2],
      history: {},
      blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE,
      parts: {},
      partsOrdersInFlight: {},
    };

    const { events } = workforceRealModule.tick(state, makeCtx({ isCatchUp: true }));

    expect(events).toEqual([{ kind: 'construction.laborContributed', buildId: buildId('build-room-1'), ticks: 1 }]);
  });

  test('an unclaimed construction order emits nothing and is left queued', () => {
    const order = claimedConstructionOrder({ id: jobId('job-construction-1'), claimedBy: null });
    const state: WorkforceState = { staff: {}, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE, parts: {}, partsOrdersInFlight: {} };

    const { state: next, events } = workforceRealModule.tick(state, makeCtx());

    expect(events).toEqual([]);
    expect(next.queue).toEqual(state.queue);
  });

  test('advanceContinuous does not touch a construction order\'s progressTicks/dueAtTick (its progress lives entirely in construction.ts)', () => {
    const tech = makeStaff({ id: staffId('tech-1') });
    const order = claimedConstructionOrder({ id: jobId('job-construction-1'), claimedBy: tech.id });
    const state: WorkforceState = { staff: { [tech.id]: tech }, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE, parts: {}, partsOrdersInFlight: {} };

    const next = workforceRealModule.advanceContinuous(state, 0, 10_000, makeCtx({ isCatchUp: true }));

    expect(next).toBe(state); // no-op — isProgressable excludes 'construction'-kind orders entirely
  });

  // task-B3.1 fix round 1 (review-confirmed BLOCKER): without an explicit
  // release, claimJobs' `busy` set marked ANY staff member who ever joined a
  // construction crew permanently unavailable for ANY other job forever
  // (their order never completes through the normal path, and
  // construction.completed has no event route back into workforce's queue
  // to signal "this build is done"). tickImpl's new step 0.5 releases a
  // claimed construction order as soon as ctx.selectors.construction reports
  // its target's build status:'complete' — a next-tick poll of construction
  // state, same pattern construction.ts itself uses to discover topology's
  // underConstruction rooms.
  describe('crew release (task-B3.1 fix round 1)', () => {
    function selectorsWithBuildStatus(status: 'inProgress' | 'complete' | null): SelectorBag {
      return {
        ...selectorBag,
        construction: {
          ...selectorBag.construction,
          selectBuildForTarget: (_s, targetId) =>
            status === null
              ? null
              : {
                  id: buildId(`build-${String(targetId)}`),
                  targetKind: 'room',
                  targetId,
                  laborTicksContributed: 0,
                  baselineTicks: BALANCE.roomBuildBaselineTicks,
                  startedAtTick: 0,
                  status,
                  dueAtTick: null,
                },
        },
      };
    }

    test('a completed build releases its crew\'s construction order — the freed staff claims a WAITING job in the SAME tick', () => {
      const tech = makeStaff({ id: staffId('tech-1') });
      const constructionOrder = claimedConstructionOrder({ id: jobId('job-construction-1'), claimedBy: tech.id });
      const maintenanceOrder = makeOrder({
        id: jobId('job-maintenance-1'),
        payload: { kind: 'maintenance', targetAssetId: rackId('rack-1') },
        claimedBy: null,
        requiredTicks: 100,
      });
      const state: WorkforceState = {
        staff: { [tech.id]: tech },
        queue: [constructionOrder, maintenanceOrder],
        history: {},
        blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE,
      parts: {},
      partsOrdersInFlight: {},
      };

      const { state: next, events } = workforceRealModule.tick(state, makeCtx({ selectors: selectorsWithBuildStatus('complete') }));

      expect(next.queue.find((o) => o.payload.kind === 'construction')).toBeUndefined();
      const maint = next.queue.find((o) => o.payload.kind === 'maintenance');
      expect(maint?.claimedBy).toBe(tech.id); // released BEFORE claimJobs runs — same-tick reassignment, not one tick later
      expect(events).toEqual([]); // released before the crew-signal step ever sees it — no labor signal this tick
    });

    test('a build still inProgress does NOT release its crew', () => {
      const tech = makeStaff({ id: staffId('tech-1') });
      const order = claimedConstructionOrder({ id: jobId('job-construction-1'), claimedBy: tech.id });
      const state: WorkforceState = { staff: { [tech.id]: tech }, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE, parts: {}, partsOrdersInFlight: {} };

      const { state: next, events } = workforceRealModule.tick(state, makeCtx({ selectors: selectorsWithBuildStatus('inProgress') }));

      expect(next.queue).toHaveLength(1);
      expect(next.queue[0]?.claimedBy).toBe(tech.id);
      expect(events).toEqual([{ kind: 'construction.laborContributed', buildId: buildId('build-room-1'), ticks: 1 }]);
    });

    test('a build that does not exist yet (still forming) does NOT release its crew — only an explicit status:\'complete\' does', () => {
      const tech = makeStaff({ id: staffId('tech-1') });
      const order = claimedConstructionOrder({ id: jobId('job-construction-1'), claimedBy: tech.id });
      const state: WorkforceState = { staff: { [tech.id]: tech }, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE, parts: {}, partsOrdersInFlight: {} };

      const { state: next, events } = workforceRealModule.tick(state, makeCtx({ selectors: selectorsWithBuildStatus(null) }));

      expect(next.queue).toHaveLength(1);
      expect(next.queue[0]?.claimedBy).toBe(tech.id);
      expect(events).toEqual([{ kind: 'construction.laborContributed', buildId: buildId('build-room-1'), ticks: 1 }]);
    });

    test('laborContributed emissions stop entirely once released, even across subsequent ticks', () => {
      const tech = makeStaff({ id: staffId('tech-1') });
      const order = claimedConstructionOrder({ id: jobId('job-construction-1'), claimedBy: tech.id });
      const state: WorkforceState = { staff: { [tech.id]: tech }, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE, parts: {}, partsOrdersInFlight: {} };

      const { state: released } = workforceRealModule.tick(state, makeCtx({ tick: 0, selectors: selectorsWithBuildStatus('complete') }));
      expect(released.queue.find((o) => o.payload.kind === 'construction')).toBeUndefined();

      const { events } = workforceRealModule.tick(released, makeCtx({ tick: 1, selectors: selectorsWithBuildStatus('complete') }));
      expect(events).toEqual([]);
    });
  });
});

describe('history retention — 200/site boundary (§5.5)', () => {
  test('a 201st entry drops the oldest, keeping exactly 200', () => {
    const existing = Array.from({ length: 200 }, (_, i) => ({
      jobId: jobId(`job-old-${String(i)}`),
      siteId: SITE,
      payloadKind: 'maintenance' as const,
      completedAtTick: i,
      durationTicks: 3_600,
      executedBy: staffId('someone'),
      costCents: 0,
    }));
    const { state } = claimedToComplete({ kind: 'maintenance', targetAssetId: rackId('rack-1') });
    const stateWithHistory: WorkforceState = { ...state, history: { [SITE]: existing } };

    const { state: next } = workforceRealModule.tick(stateWithHistory, makeCtx());
    const bucket = next.history[SITE] ?? [];
    expect(bucket).toHaveLength(200);
    expect(bucket[0]?.jobId).toBe(jobId('job-old-1')); // oldest (job-old-0) dropped
    expect(bucket[199]?.jobId).toBe(jobId('job-1')); // the just-completed job appended at the end
  });

  test('retentionPolicy trims every site independently to 200', () => {
    const over = Array.from({ length: 205 }, (_, i) => ({
      jobId: jobId(`job-${String(i)}`),
      siteId: SITE,
      payloadKind: 'maintenance' as const,
      completedAtTick: i,
      durationTicks: 3_600,
      executedBy: staffId('someone'),
      costCents: 0,
    }));
    const state: WorkforceState = { staff: {}, queue: [], history: { [SITE]: over }, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE, parts: {}, partsOrdersInFlight: {} };
    const trimmed = workforceRealModule.retentionPolicy?.(state);
    expect(trimmed?.history[SITE]).toHaveLength(200);
  });
});

describe('blueprint.stamp (arch §2.9, task-T3.2-brief.md)', () => {
  const ROOM = roomId('room-1');
  const TEMPLATE_ID = 'template-1';

  function topologyWithRoom(): GameState['topology'] {
    return {
      ...stubOnlyState.topology,
      rooms: {
        [ROOM]: {
          id: ROOM,
          siteId: SITE,
          acquisition: 'leased',
          leasePerDayCents: 15_000,
          floorPositions: 10,
          status: 'active',
          openedAtTick: 0,
          isStarterRoom: true,
          // Room's own facility power pool (topology.ts, review round 1
          // fix / T2.2-T2.3 review) — not exercised by workforce's own
          // tests, generous/non-constraining default.
          facilityFeedCapacityMW: 1000,
        },
      },
    };
  }

  function verdigrisAtTier(tier: 0 | 1 | 2 | 3): GameState['verdigris'] {
    return { perSite: { [SITE]: { tier, trial: null } } };
  }

  function stateWithTemplate(): WorkforceState {
    return {
      staff: {},
      queue: [],
      history: {},
      blueprints: [
        {
          id: TEMPLATE_ID,
          name: 'Standard G1 row',
          rowSpec: { rackTier: 'G1', coolingUnitSpec: { ratingMW: 1, costCents: 1_200_000 } },
        },
      ],
      contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE,
      parts: {},
      partsOrdersInFlight: {},
    };
  }

  test('rejected below Orchestration tier (no-op: state and events unchanged)', () => {
    const prevState: GameState = { ...stubOnlyState, topology: topologyWithRoom(), verdigris: verdigrisAtTier(2) };
    const state = stateWithTemplate();
    const action = { kind: 'blueprint.stamp' as const, templateId: TEMPLATE_ID, targetRoomId: ROOM };
    const { state: next, events } = workforceRealModule.applyAction(state, action, makeCtx({ prevState }));
    expect(next).toBe(state);
    expect(events).toEqual([]);
  });

  test('at tier 3, expands to 1 electricalFitOut + 5 install + 1 coolingInstall ordinary orders', () => {
    const prevState: GameState = { ...stubOnlyState, topology: topologyWithRoom(), verdigris: verdigrisAtTier(3) };
    const state = stateWithTemplate();
    const action = { kind: 'blueprint.stamp' as const, templateId: TEMPLATE_ID, targetRoomId: ROOM };
    const { state: next, events } = workforceRealModule.applyAction(state, action, makeCtx({ prevState }));

    expect(next.queue).toHaveLength(1 + BALANCE.rowSlots + 1);
    const kinds = next.queue.map((o) => o.payload.kind);
    expect(kinds.filter((k) => k === 'install')).toHaveLength(BALANCE.rowSlots);
    expect(kinds.filter((k) => k === 'electricalFitOut')).toHaveLength(1);
    expect(kinds.filter((k) => k === 'coolingInstall')).toHaveLength(1);
    expect(next.queue.every((o) => o.priorityBand === 1)).toBe(true); // "ordinary orders" (brief) — not band 0
    expect(events).toEqual([]); // none of these payload kinds are costed
  });

  test('unknown template is a no-op', () => {
    const prevState: GameState = { ...stubOnlyState, topology: topologyWithRoom(), verdigris: verdigrisAtTier(3) };
    const state = stateWithTemplate();
    const action = { kind: 'blueprint.stamp' as const, templateId: 'not-a-real-template', targetRoomId: ROOM };
    const { state: next, events } = workforceRealModule.applyAction(state, action, makeCtx({ prevState }));
    expect(next).toBe(state);
    expect(events).toEqual([]);
  });

  test('unknown room (no topology mapping) is a no-op', () => {
    const state = stateWithTemplate();
    const action = { kind: 'blueprint.stamp' as const, templateId: TEMPLATE_ID, targetRoomId: roomId('no-such-room') };
    const { state: next, events } = workforceRealModule.applyAction(state, action, makeCtx());
    expect(next).toBe(state);
    expect(events).toEqual([]);
  });
});

describe('applyAction/applyEvent routing defensiveness', () => {
  test('applyAction no-ops on a non-workforce action kind (ACTION_OWNER should never route this here in practice)', () => {
    const state = initialWorkforceState();
    const foreignAction = { kind: 'room.lease', siteId: SITE } as unknown as Parameters<typeof workforceRealModule.applyAction>[1];
    const { state: next, events } = workforceRealModule.applyAction(state, foreignAction, makeCtx());
    expect(next).toBe(state);
    expect(events).toEqual([]);
  });

  test('applyEvent no-ops on an event kind workforce does not consume', () => {
    const state = initialWorkforceState();
    const { state: next, events } = workforceRealModule.applyEvent(state, { kind: 'milestone.reached', milestone: 'firstRackPost' }, makeCtx());
    expect(next).toBe(state);
    expect(events).toEqual([]);
  });
});

describe('blueprint.save', () => {
  test('adds a new template', () => {
    const template = { id: 't1', name: 'T1', rowSpec: { rackTier: 'AC1' as const, coolingUnitSpec: { ratingMW: 1, costCents: 1 } } };
    const action = { kind: 'blueprint.save' as const, template };
    const { state } = workforceRealModule.applyAction(initialWorkforceState(), action, makeCtx());
    expect(state.blueprints).toEqual([template]);
  });

  test('upserts (replaces) an existing template by id', () => {
    const template = { id: 't1', name: 'T1', rowSpec: { rackTier: 'AC1' as const, coolingUnitSpec: { ratingMW: 1, costCents: 1 } } };
    const updated = { ...template, name: 'T1 renamed' };
    const state1 = workforceRealModule.applyAction(
      initialWorkforceState(),
      { kind: 'blueprint.save' as const, template },
      makeCtx(),
    ).state;
    const { state: state2 } = workforceRealModule.applyAction(state1, { kind: 'blueprint.save' as const, template: updated }, makeCtx());
    expect(state2.blueprints).toEqual([updated]);
  });
});

describe('job.cancel', () => {
  test('removes the job from the queue', () => {
    const order = makeOrder({ id: jobId('job-1'), payload: { kind: 'maintenance', targetAssetId: rackId('r1') } });
    const state: WorkforceState = { staff: {}, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE, parts: {}, partsOrdersInFlight: {} };
    const { state: next } = workforceRealModule.applyAction(state, { kind: 'job.cancel', jobId: jobId('job-1') }, makeCtx());
    expect(next.queue).toEqual([]);
  });

  test('is a no-op for an unknown jobId', () => {
    const order = makeOrder({ id: jobId('job-1'), payload: { kind: 'maintenance', targetAssetId: rackId('r1') } });
    const state: WorkforceState = { staff: {}, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE, parts: {}, partsOrdersInFlight: {} };
    const { state: next } = workforceRealModule.applyAction(state, { kind: 'job.cancel', jobId: jobId('does-not-exist') }, makeCtx());
    expect(next).toBe(state);
  });
});

describe('staff.hire', () => {
  test('adds a new technician at BALANCE.technicianSalaryPerDayCents, jobsCompleted 0, and emits the alpha hireCents capex spend', () => {
    const action = { kind: 'staff.hire' as const, siteId: SITE, role: 'technician' as const };
    const { state, events } = workforceRealModule.applyAction(initialWorkforceState(), action, makeCtx());
    const hired = Object.values(state.staff)[0];
    expect(hired?.role).toBe('technician');
    expect(hired?.salaryPerDayCents).toBe(BALANCE.technicianSalaryPerDayCents);
    expect(hired?.siteId).toBe(SITE);
    expect(hired?.jobsCompleted).toBe(0);
    expect(hired?.skill).toBe(1);
    expect(events).toEqual([
      { kind: 'economy.spendRequested', category: 'capex', amountCents: BALANCE.hireCents, refId: String(hired?.id) },
    ]);
  });

  test('adds a new electrician at BALANCE.electrician.salaryPerDayCents/hireCents', () => {
    const action = { kind: 'staff.hire' as const, siteId: SITE, role: 'electrician' as const };
    const { state, events } = workforceRealModule.applyAction(initialWorkforceState(), action, makeCtx());
    const hired = Object.values(state.staff)[0];
    expect(hired?.role).toBe('electrician');
    expect(hired?.salaryPerDayCents).toBe(BALANCE.electrician.salaryPerDayCents);
    expect(events).toEqual([
      { kind: 'economy.spendRequested', category: 'capex', amountCents: BALANCE.electrician.hireCents, refId: String(hired?.id) },
    ]);
  });

  test('adds a new PM at BALANCE.pm.salaryPerDayCents/hireCents', () => {
    const action = { kind: 'staff.hire' as const, siteId: SITE, role: 'pm' as const };
    const { state, events } = workforceRealModule.applyAction(initialWorkforceState(), action, makeCtx());
    const hired = Object.values(state.staff)[0];
    expect(hired?.role).toBe('pm');
    expect(hired?.salaryPerDayCents).toBe(BALANCE.pm.salaryPerDayCents);
    expect(events).toEqual([
      { kind: 'economy.spendRequested', category: 'capex', amountCents: BALANCE.pm.hireCents, refId: String(hired?.id) },
    ]);
  });
});

describe('skill growth — jobsCompleted increments on completion, boundary flips at exactly 12/24 (task-B3.2-brief.md, §4.1)', () => {
  test('a completion increments jobsCompleted by exactly 1', () => {
    const { state } = claimedToComplete({ kind: 'maintenance', targetAssetId: rackId('rack-1') }, {}, { jobsCompleted: 5 });
    const { state: next } = workforceRealModule.tick(state, makeCtx());
    const hired = Object.values(next.staff)[0];
    expect(hired?.jobsCompleted).toBe(6);
  });

  test('11 -> 12 completions: skill flips from 1 to 2 EXACTLY at 12 (not 11, not 13)', () => {
    const { state } = claimedToComplete(
      { kind: 'maintenance', targetAssetId: rackId('rack-1') },
      {},
      { jobsCompleted: 11, skill: 1 },
    );
    const { state: next } = workforceRealModule.tick(state, makeCtx());
    const hired = Object.values(next.staff)[0];
    expect(hired?.jobsCompleted).toBe(12);
    expect(hired?.skill).toBe(2);
  });

  test('one completion short of the boundary (10 -> 11) stays at skill 1', () => {
    const { state } = claimedToComplete(
      { kind: 'maintenance', targetAssetId: rackId('rack-1') },
      {},
      { jobsCompleted: 10, skill: 1 },
    );
    const { state: next } = workforceRealModule.tick(state, makeCtx());
    const hired = Object.values(next.staff)[0];
    expect(hired?.jobsCompleted).toBe(11);
    expect(hired?.skill).toBe(1);
  });

  test('23 -> 24 completions: skill flips from 2 to 3 EXACTLY at 24', () => {
    const { state } = claimedToComplete(
      { kind: 'maintenance', targetAssetId: rackId('rack-1') },
      {},
      { jobsCompleted: 23, skill: 2 },
    );
    const { state: next } = workforceRealModule.tick(state, makeCtx());
    const hired = Object.values(next.staff)[0];
    expect(hired?.jobsCompleted).toBe(24);
    expect(hired?.skill).toBe(3);
  });

  test('skill is capped at 3 — well past 24 completions never exceeds it', () => {
    const { state } = claimedToComplete(
      { kind: 'maintenance', targetAssetId: rackId('rack-1') },
      {},
      { jobsCompleted: 999, skill: 3 },
    );
    const { state: next } = workforceRealModule.tick(state, makeCtx());
    const hired = Object.values(next.staff)[0];
    expect(hired?.skill).toBe(3);
  });

  test('a starting-competence grant above what jobsCompleted alone earns is never downgraded (the founder\'s skill:3/jobsCompleted:0 shape)', () => {
    const founder = makeStaff({ id: staffId('founder-1'), role: 'founder', skill: 3, jobsCompleted: 0 });
    const order = makeOrder({
      id: jobId('job-1'),
      payload: { kind: 'maintenance', targetAssetId: rackId('rack-1') },
      claimedBy: founder.id,
      requiredTicks: 1,
    });
    const state: WorkforceState = { staff: { [founder.id]: founder }, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE, parts: {}, partsOrdersInFlight: {} };

    const { state: next } = workforceRealModule.tick(state, makeCtx());
    const hired = Object.values(next.staff)[0];
    expect(hired?.jobsCompleted).toBe(1); // still increments...
    expect(hired?.skill).toBe(3); // ...but skill does NOT regress to 1
  });

  test('construction-kind orders (persistent crew signal) never increment jobsCompleted — they never "complete"', () => {
    const tech = makeStaff({ id: staffId('tech-1'), jobsCompleted: 5 });
    const order: WorkOrder = {
      id: jobId('job-construction-1'),
      siteId: SITE,
      payload: { kind: 'construction', targetKind: 'room', targetId: roomId('room-1') },
      priorityBand: 1,
      claimedBy: tech.id,
      progressTicks: 0,
      requiredTicks: 0,
      spendAuth: 'notRequired',
      dueAtTick: null,
      spendRequestedAtTick: null,
      contractor: false,
      partsBlocked: false,
    };
    const state: WorkforceState = { staff: { [tech.id]: tech }, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE, parts: {}, partsOrdersInFlight: {} };

    const { state: next } = workforceRealModule.tick(state, makeCtx());
    expect(next.staff[tech.id]?.jobsCompleted).toBe(5);
  });
});

describe('salary accrual (contract-deltas.md: economy owns this, not workforce)', () => {
  test('tick() never emits an economy.spendRequested for salaries, even at a day boundary', () => {
    const founder = makeStaff({ id: staffId('founder'), role: 'founder', salaryPerDayCents: 0 });
    const tech = makeStaff({ id: staffId('tech'), role: 'technician', salaryPerDayCents: 40_000 });
    const state: WorkforceState = { staff: { [founder.id]: founder, [tech.id]: tech }, queue: [], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE, parts: {}, partsOrdersInFlight: {} };

    const dayBoundaryTick = TICKS_PER_DAY - 1; // ctx.tick + 1 === TICKS_PER_DAY — would have been the boundary tick
    const { events } = workforceRealModule.tick(state, makeCtx({ tick: dayBoundaryTick }));
    expect(events.some((e) => e.kind === 'economy.spendRequested' && e.category === 'salaries')).toBe(false);
    expect(events).toEqual([]);
  });
});

describe('nextScheduledEventTick / advanceContinuous — ABSOLUTE dueAtTick (contract-deltas.md, arch §2.6)', () => {
  test('tick() computes an ABSOLUTE dueAtTick for a claimed job that progresses but does not complete', () => {
    const tech = makeStaff({ id: staffId('tech') }); // skill 1, rate 1 (non-founder, not fatigued)
    const order = makeOrder({
      id: jobId('job-1'),
      payload: { kind: 'maintenance', targetAssetId: rackId('r1') },
      claimedBy: tech.id,
      progressTicks: 90,
      requiredTicks: 100,
    });
    const state: WorkforceState = { staff: { [tech.id]: tech }, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE, parts: {}, partsOrdersInFlight: {} };

    const { state: next } = workforceRealModule.tick(state, makeCtx({ tick: 0 }));
    // progressTicks -> 91, remaining 9, rate 1 -> dueAtTick = (tick 0 + 1) + ceil(9/1) = 10
    expect(next.queue[0]?.progressTicks).toBe(91);
    expect(next.queue[0]?.dueAtTick).toBe(10);
  });

  test('nextScheduledEventTick returns the minimum ABSOLUTE dueAtTick among claimed, unblocked jobs', () => {
    const staffMember = makeStaff({ id: staffId('tech') });
    const soon = makeOrder({
      id: jobId('job-soon'),
      payload: { kind: 'maintenance', targetAssetId: rackId('r1') },
      claimedBy: staffMember.id,
      dueAtTick: 10,
    });
    const later = makeOrder({
      id: jobId('job-later'),
      payload: { kind: 'maintenance', targetAssetId: rackId('r2') },
      claimedBy: staffMember.id,
      dueAtTick: 500,
    });
    const state: WorkforceState = { staff: { [staffMember.id]: staffMember }, queue: [soon, later], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE, parts: {}, partsOrdersInFlight: {} };
    expect(workforceRealModule.nextScheduledEventTick(state, 0)).toBe(10);
  });

  test('nextScheduledEventTick ignores jobs with no dueAtTick yet (unclaimed/blocked)', () => {
    const unclaimed = makeOrder({ id: jobId('job-1'), payload: { kind: 'maintenance', targetAssetId: rackId('r1') } });
    const state: WorkforceState = { staff: {}, queue: [unclaimed], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE, parts: {}, partsOrdersInFlight: {} };
    expect(workforceRealModule.nextScheduledEventTick(state, 0)).toBeNull();
  });

  test('advanceContinuous progresses claimed jobs by exactly the elapsed ticks (no events) and refreshes dueAtTick', () => {
    const staffMember = makeStaff({ id: staffId('tech') });
    const order = makeOrder({
      id: jobId('job-1'),
      payload: { kind: 'maintenance', targetAssetId: rackId('r1') },
      claimedBy: staffMember.id,
      progressTicks: 10,
      requiredTicks: 1_000,
    });
    const state: WorkforceState = { staff: { [staffMember.id]: staffMember }, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE, parts: {}, partsOrdersInFlight: {} };
    const next = workforceRealModule.advanceContinuous(state, 0, 100, makeCtx());
    expect(next.queue[0]?.progressTicks).toBe(110); // 10 + (100 - 0) elapsed ticks, rate 1
    expect(next.queue[0]).not.toBe(order); // completion is deferred to the next tick() call — no events from advanceContinuous
    // remaining 890 at rate 1, "now" = toTick (100) -> dueAtTick = 100 + 890 = 990
    expect(next.queue[0]?.dueAtTick).toBe(990);
  });

  test('advanceContinuous applies founder-fatigue during catch-up, same as tick(), and refreshes dueAtTick accordingly', () => {
    const founder = makeStaff({ id: staffId('founder'), role: 'founder', salaryPerDayCents: 0 });
    const order = makeOrder({
      id: jobId('job-1'),
      payload: { kind: 'maintenance', targetAssetId: rackId('r1') },
      claimedBy: founder.id,
      progressTicks: 0,
      requiredTicks: 1_000,
    });
    const state: WorkforceState = { staff: { [founder.id]: founder }, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE, parts: {}, partsOrdersInFlight: {} };
    const next = workforceRealModule.advanceContinuous(state, 0, 100, makeCtx({ isCatchUp: true }));
    expect(next.queue[0]?.progressTicks).toBe(50); // 100 elapsed ticks * 0.5 founder fatigue
    // remaining 950 at rate 0.5, "now" = toTick (100) -> dueAtTick = 100 + ceil(950/0.5) = 2000
    expect(next.queue[0]?.dueAtTick).toBe(2_000);
  });
});

describe('job.assignContractor — manual conversion (task-B3.3-brief.md)', () => {
  test('converts an unclaimed repair job: contractor:true, emits economy.spendRequested category "contractors" at the 2x-multiplied amount', () => {
    const order = makeOrder({
      id: jobId('job-1'),
      payload: { kind: 'repair', targetAssetId: rackId('r1'), costCents: 80_000 },
      spendAuth: 'authorized', // already resolved in-house before this manual conversion
      spendRequestedAtTick: 0,
      requiredTicks: BALANCE.laborHours.repair * TICKS_PER_HOUR,
    });
    const state: WorkforceState = { staff: {}, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE, parts: {}, partsOrdersInFlight: {} };

    const { state: next, events } = workforceRealModule.applyAction(
      state,
      { kind: 'job.assignContractor', jobId: jobId('job-1') },
      makeCtx({ tick: 5 }),
    );

    expect(next.queue[0]?.contractor).toBe(true);
    expect(events).toEqual([{ kind: 'economy.spendRequested', category: 'contractors', amountCents: 160_000, refId: 'job-1' }]);
    expect(next.queue[0]?.spendAuth).toBe('pending'); // a fresh, unresolved contractor spend blocks progress until authorized
    expect(next.queue[0]?.spendRequestedAtTick).toBe(5);
  });

  test('rejects (unchanged state, zero events) a CLAIMED job — job.cancel\'s own no-op convention', () => {
    const order = makeOrder({
      id: jobId('job-1'),
      payload: { kind: 'repair', targetAssetId: rackId('r1'), costCents: 80_000 },
      claimedBy: staffId('tech-1'),
    });
    const state: WorkforceState = { staff: {}, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE, parts: {}, partsOrdersInFlight: {} };

    const { state: next, events } = workforceRealModule.applyAction(state, { kind: 'job.assignContractor', jobId: jobId('job-1') }, makeCtx());

    expect(next).toBe(state); // SAME reference back, not a content-equal copy
    expect(events).toEqual([]);
  });

  test('rejects (unchanged state, zero events) an unknown jobId', () => {
    const state: WorkforceState = { staff: {}, queue: [], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE, parts: {}, partsOrdersInFlight: {} };
    const { state: next, events } = workforceRealModule.applyAction(state, { kind: 'job.assignContractor', jobId: jobId('does-not-exist') }, makeCtx());
    expect(next).toBe(state);
    expect(events).toEqual([]);
  });

  test('rejects (unchanged state, zero events) an already-contractor job — never re-converts / double-charges', () => {
    const order = makeOrder({
      id: jobId('job-1'),
      payload: { kind: 'repair', targetAssetId: rackId('r1'), costCents: 80_000 },
      contractor: true,
    });
    const state: WorkforceState = { staff: {}, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE, parts: {}, partsOrdersInFlight: {} };
    const { state: next, events } = workforceRealModule.applyAction(state, { kind: 'job.assignContractor', jobId: jobId('job-1') }, makeCtx());
    expect(next).toBe(state);
    expect(events).toEqual([]);
  });

  test('a non-repair job kind (no base $ cost) converts at zero spend — no spend request, spendAuth stays notRequired', () => {
    const order = makeOrder({ id: jobId('job-1'), payload: { kind: 'maintenance', targetAssetId: rackId('r1') } });
    const state: WorkforceState = { staff: {}, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE, parts: {}, partsOrdersInFlight: {} };
    const { state: next, events } = workforceRealModule.applyAction(state, { kind: 'job.assignContractor', jobId: jobId('job-1') }, makeCtx());
    expect(next.queue[0]?.contractor).toBe(true);
    expect(events).toEqual([]);
    expect(next.queue[0]?.spendAuth).toBe('notRequired');
  });

  test('requiredTicks recomputed WITHOUT the site pmBonus (recorded decision: contractors are external, no PM interplay, no skill)', () => {
    const pm = makeStaff({ id: staffId('pm-1'), role: 'pm' });
    const order = makeOrder({
      id: jobId('job-1'),
      payload: { kind: 'install', rackId: rackId('r1'), slotId: slotId('s1') },
      requiredTicks: 999_999, // pre-conversion value — irrelevant, recomputed on conversion
    });
    const state: WorkforceState = { staff: { [pm.id]: pm }, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE, parts: {}, partsOrdersInFlight: {} };

    // Sanity: a PM IS present and WOULD shrink an in-house job's requiredTicks
    // (computeRequiredTicks bakes site pmBonus in even for an unclaimed job) —
    // proven by job.enqueue's own baseline formula elsewhere in this file.
    const { state: next } = workforceRealModule.applyAction(state, { kind: 'job.assignContractor', jobId: jobId('job-1') }, makeCtx());

    // No pmBonus, no skill scaling: just laborHours*3600 / toolMult (1, stub selectors).
    expect(next.queue[0]?.requiredTicks).toBe(BALANCE.laborHours.install * TICKS_PER_HOUR);
  });

  test('rejects (unchanged state, zero events) a construction-kind job, even when unclaimed (fix round 1, RECORDED DECISION)', () => {
    const order = makeOrder({
      id: jobId('job-1'),
      payload: { kind: 'construction', targetKind: 'room', targetId: roomId('room-1') },
      requiredTicks: 0,
    });
    const state: WorkforceState = { staff: {}, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE, parts: {}, partsOrdersInFlight: {} };

    const { state: next, events } = workforceRealModule.applyAction(state, { kind: 'job.assignContractor', jobId: jobId('job-1') }, makeCtx());

    expect(next).toBe(state); // same reference back — contractors handle discrete jobs, not standing crew
    expect(events).toEqual([]);
  });
});

describe('contractor.setAutoEscalate', () => {
  test('flips exactly one category on, leaves every other category untouched', () => {
    const { state: next, events } = workforceRealModule.applyAction(
      initialWorkforceState(),
      { kind: 'contractor.setAutoEscalate', category: 'repairs', enabled: true },
      makeCtx(),
    );
    expect(next.contractorAutoEscalate).toEqual({ ...ALL_FALSE_AUTO_ESCALATE, repairs: true });
    expect(events).toEqual([]);
  });

  test('flips a category back off', () => {
    const enabled: WorkforceState = { ...initialWorkforceState(), contractorAutoEscalate: { ...ALL_FALSE_AUTO_ESCALATE, repairs: true } };
    const { state: next } = workforceRealModule.applyAction(enabled, { kind: 'contractor.setAutoEscalate', category: 'repairs', enabled: false }, makeCtx());
    expect(next.contractorAutoEscalate.repairs).toBe(false);
  });
});

describe('contractor job progression — unclaimed at BALANCE.contractor.speedMultiplier (task-B3.3-brief.md)', () => {
  test('progresses without ever being claimed, at the 0.6x rate', () => {
    const order = makeOrder({
      id: jobId('job-1'),
      payload: { kind: 'maintenance', targetAssetId: rackId('r1') },
      contractor: true,
      requiredTicks: 100,
    });
    const state: WorkforceState = { staff: {}, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE, parts: {}, partsOrdersInFlight: {} };

    const { state: next } = workforceRealModule.tick(state, makeCtx());

    expect(next.queue[0]?.claimedBy).toBeNull();
    expect(next.queue[0]?.progressTicks).toBe(BALANCE.contractor.speedMultiplier);
  });

  test('claimJobs never claims a contractor job, even with idle staff at the same site', () => {
    const tech = makeStaff({ id: staffId('tech-1') });
    const order = makeOrder({ id: jobId('job-1'), payload: { kind: 'maintenance', targetAssetId: rackId('r1') }, contractor: true });
    const state: WorkforceState = { staff: { [tech.id]: tech }, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE, parts: {}, partsOrdersInFlight: {} };

    const { state: next } = workforceRealModule.tick(state, makeCtx());
    expect(next.queue[0]?.claimedBy).toBeNull();
  });

  test('a rejected contractor spend blocks progress exactly like any other staff-costed job', () => {
    const order = makeOrder({
      id: jobId('job-1'),
      payload: { kind: 'repair', targetAssetId: rackId('r1'), costCents: 80_000 },
      contractor: true,
      spendAuth: 'pending',
      spendRequestedAtTick: 0,
    });
    const state: WorkforceState = { staff: {}, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE, parts: {}, partsOrdersInFlight: {} };

    const rejectedEvent = { kind: 'economy.spendRejected' as const, category: 'contractors' as const, amountCents: 160_000, refId: 'job-1' };
    const { state: rejected } = workforceRealModule.applyEvent(state, rejectedEvent, makeCtx());
    expect(rejected.queue[0]?.spendAuth).toBe('rejected');

    const { state: stillBlocked } = workforceRealModule.tick(rejected, makeCtx());
    expect(stillBlocked.queue[0]?.progressTicks).toBe(0);
    expect(stillBlocked.queue[0]?.claimedBy).toBeNull();
  });

  test('proceeds after economy.spendAuthorized, progressing unclaimed at 0.6x', () => {
    const order = makeOrder({
      id: jobId('job-1'),
      payload: { kind: 'repair', targetAssetId: rackId('r1'), costCents: 80_000 },
      contractor: true,
      spendAuth: 'pending',
      spendRequestedAtTick: 0,
      requiredTicks: 100,
    });
    const state: WorkforceState = { staff: {}, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE, parts: {}, partsOrdersInFlight: {} };

    const authorizedEvent = { kind: 'economy.spendAuthorized' as const, category: 'contractors' as const, amountCents: 160_000, refId: 'job-1' };
    const { state: authorized } = workforceRealModule.applyEvent(state, authorizedEvent, makeCtx());
    expect(authorized.queue[0]?.spendAuth).toBe('authorized');

    const { state: progressed } = workforceRealModule.tick(authorized, makeCtx());
    expect(progressed.queue[0]?.progressTicks).toBe(BALANCE.contractor.speedMultiplier);
    expect(progressed.queue[0]?.claimedBy).toBeNull();
  });

  test('completion of a contractor repair records history at the 2x-multiplied cost, executedBy the contractor sentinel', () => {
    const order = makeOrder({
      id: jobId('job-1'),
      siteId: SITE,
      payload: { kind: 'repair', targetAssetId: rackId('r1'), costCents: 80_000 },
      contractor: true,
      progressTicks: 0, // + the 0.6x rate reaches requiredTicks exactly, avoiding float-add precision drift
      requiredTicks: BALANCE.contractor.speedMultiplier,
    });
    const state: WorkforceState = { staff: {}, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE, parts: {}, partsOrdersInFlight: {} };

    const { state: next } = workforceRealModule.tick(state, makeCtx());

    expect(next.queue).toEqual([]); // completed — removed from the queue
    const entry = next.history[SITE]?.[0];
    expect(entry?.costCents).toBe(160_000); // 80_000 base * BALANCE.contractor.costMultiplier (2.0), not the in-house 80_000
    expect(entry?.executedBy).toBe(staffId('contractor'));
  });
});

describe('auto-escalation (workforce.tick, depth-1, task-B3.3-brief.md, §4.4/§4.7)', () => {
  function unclaimedPendingRepair(overrides: Partial<WorkOrder> & { id: WorkOrder['id'] }): WorkOrder {
    return makeOrder({
      payload: { kind: 'repair', targetAssetId: rackId('r1'), costCents: 80_000 },
      spendAuth: 'pending',
      spendRequestedAtTick: 0,
      ...overrides,
    });
  }

  test('boundary: elapsed EXACTLY BALANCE.contractorAutoEscalateAfterTicks does not escalate yet', () => {
    const order = unclaimedPendingRepair({ id: jobId('job-1') });
    const state: WorkforceState = {
      staff: {},
      queue: [order],
      history: {},
      blueprints: [],
      contractorAutoEscalate: { ...ALL_FALSE_AUTO_ESCALATE, repairs: true },
      parts: {},
      partsOrdersInFlight: {},
    };
    const { state: next, events } = workforceRealModule.tick(state, makeCtx({ tick: BALANCE.contractorAutoEscalateAfterTicks }));
    expect(next.queue[0]?.contractor).toBe(false);
    expect(events).toEqual([]);
  });

  test('boundary: one tick past the threshold escalates, emitting the contractors spend', () => {
    const order = unclaimedPendingRepair({ id: jobId('job-1') });
    const state: WorkforceState = {
      staff: {},
      queue: [order],
      history: {},
      blueprints: [],
      contractorAutoEscalate: { ...ALL_FALSE_AUTO_ESCALATE, repairs: true },
      parts: {},
      partsOrdersInFlight: {},
    };
    const { state: next, events } = workforceRealModule.tick(state, makeCtx({ tick: BALANCE.contractorAutoEscalateAfterTicks + 1 }));
    expect(next.queue[0]?.contractor).toBe(true);
    expect(events).toContainEqual({ kind: 'economy.spendRequested', category: 'contractors', amountCents: 160_000, refId: 'job-1' });
  });

  test('toggle disabled: never escalates, no matter how long unclaimed', () => {
    const order = unclaimedPendingRepair({ id: jobId('job-1') });
    const state: WorkforceState = { staff: {}, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE, parts: {}, partsOrdersInFlight: {} };
    const { state: next } = workforceRealModule.tick(state, makeCtx({ tick: 1_000_000 }));
    expect(next.queue[0]?.contractor).toBe(false);
  });

  test('never escalates a CLAIMED job, even past the threshold with the toggle enabled', () => {
    const tech = makeStaff({ id: staffId('tech-1') });
    const order = unclaimedPendingRepair({ id: jobId('job-1'), claimedBy: tech.id, spendAuth: 'authorized' });
    const state: WorkforceState = {
      staff: { [tech.id]: tech },
      queue: [order],
      history: {},
      blueprints: [],
      contractorAutoEscalate: { ...ALL_FALSE_AUTO_ESCALATE, repairs: true },
      parts: {},
      partsOrdersInFlight: {},
    };
    const { state: next } = workforceRealModule.tick(state, makeCtx({ tick: BALANCE.contractorAutoEscalateAfterTicks + 1_000 }));
    expect(next.queue[0]?.contractor).toBe(false);
  });

  test('at most one conversion per tick — the oldest (earliest-enqueued, first-in-queue) qualifying job wins', () => {
    const orderOld = unclaimedPendingRepair({ id: jobId('job-old') });
    const orderNew = unclaimedPendingRepair({
      id: jobId('job-new'),
      payload: { kind: 'repair', targetAssetId: rackId('r2'), costCents: 90_000 },
    });
    const state: WorkforceState = {
      staff: {},
      queue: [orderOld, orderNew], // insertion order IS enqueue order (arch §2.9) — orderOld enqueued first
      history: {},
      blueprints: [],
      contractorAutoEscalate: { ...ALL_FALSE_AUTO_ESCALATE, repairs: true },
      parts: {},
      partsOrdersInFlight: {},
    };
    const { state: next, events } = workforceRealModule.tick(state, makeCtx({ tick: BALANCE.contractorAutoEscalateAfterTicks + 1 }));
    expect(next.queue.find((o) => o.id === jobId('job-old'))?.contractor).toBe(true);
    expect(next.queue.find((o) => o.id === jobId('job-new'))?.contractor).toBe(false);
    expect(events.filter((e) => e.kind === 'economy.spendRequested')).toHaveLength(1);
  });

  test('a job kind with no envelope category (e.g. install) never auto-escalates, regardless of any toggle', () => {
    const order = makeOrder({
      id: jobId('job-1'),
      payload: { kind: 'install', rackId: rackId('r1'), slotId: slotId('s1') },
      spendRequestedAtTick: 0, // hypothetically stamped — envelopeCategoryForOrder still returns null for 'install'
    });
    const state: WorkforceState = {
      staff: {},
      queue: [order],
      history: {},
      blueprints: [],
      contractorAutoEscalate: { repairs: true, maintenance: true, freight: true, contractors: true, capex: true, salaries: true },
      parts: {},
      partsOrdersInFlight: {},
    };
    const { state: next } = workforceRealModule.tick(state, makeCtx({ tick: 1_000_000 }));
    expect(next.queue[0]?.contractor).toBe(false);
  });

  test('a job with no spendRequestedAtTick yet (not costed, or costed but not yet requested) never auto-escalates', () => {
    const order = makeOrder({
      id: jobId('job-1'),
      payload: { kind: 'repair', targetAssetId: rackId('r1'), costCents: 80_000 },
      spendAuth: 'pending',
      spendRequestedAtTick: null, // deferred (SETTLE-DEPTH-3 RULING reactive path) — no elapsed-time anchor yet
    });
    const state: WorkforceState = {
      staff: {},
      queue: [order],
      history: {},
      blueprints: [],
      contractorAutoEscalate: { ...ALL_FALSE_AUTO_ESCALATE, repairs: true },
      parts: {},
      partsOrdersInFlight: {},
    };
    const { state: next } = workforceRealModule.tick(state, makeCtx({ tick: 1_000_000 }));
    expect(next.queue[0]?.contractor).toBe(false);
  });

  test('a construction-kind job never auto-escalates even if unclaimed past the threshold (fix round 1, RECORDED DECISION)', () => {
    const order = makeOrder({
      id: jobId('job-1'),
      payload: { kind: 'construction', targetKind: 'room', targetId: roomId('room-1') },
      requiredTicks: 0,
      spendRequestedAtTick: 0, // hypothetically stamped — envelopeCategoryForOrder still returns null for 'construction'
    });
    const state: WorkforceState = {
      staff: {},
      queue: [order],
      history: {},
      blueprints: [],
      contractorAutoEscalate: { repairs: true, maintenance: true, freight: true, contractors: true, capex: true, salaries: true },
      parts: {},
      partsOrdersInFlight: {},
    };
    const { state: next } = workforceRealModule.tick(state, makeCtx({ tick: 1_000_000 }));
    expect(next.queue[0]?.contractor).toBe(false);
  });
});

describe('nextScheduledEventTick surfaces an unclaimed job\'s escalation deadline (fix round 1, HIGH, task-B3.3-brief.md)', () => {
  test('an eligible unclaimed job reports spendRequestedAtTick + contractorAutoEscalateAfterTicks + 2', () => {
    const order = makeOrder({
      id: jobId('job-1'),
      payload: { kind: 'repair', targetAssetId: rackId('r1'), costCents: 80_000 },
      spendAuth: 'pending',
      spendRequestedAtTick: 100,
    });
    const state: WorkforceState = {
      staff: {},
      queue: [order],
      history: {},
      blueprints: [],
      contractorAutoEscalate: { ...ALL_FALSE_AUTO_ESCALATE, repairs: true },
      parts: {},
      partsOrdersInFlight: {},
    };
    expect(workforceRealModule.nextScheduledEventTick(state, 0)).toBe(100 + BALANCE.contractorAutoEscalateAfterTicks + 2);
  });

  test('the reported tick is exactly where autoEscalateContractorStep\'s own strict condition first fires', () => {
    const order = makeOrder({
      id: jobId('job-1'),
      payload: { kind: 'repair', targetAssetId: rackId('r1'), costCents: 80_000 },
      spendAuth: 'pending',
      spendRequestedAtTick: 0,
    });
    const state: WorkforceState = {
      staff: {},
      queue: [order],
      history: {},
      blueprints: [],
      contractorAutoEscalate: { ...ALL_FALSE_AUTO_ESCALATE, repairs: true },
      parts: {},
      partsOrdersInFlight: {},
    };
    const dueTick = workforceRealModule.nextScheduledEventTick(state, 0);
    if (dueTick === null) throw new Error('expected a scheduled escalation deadline');
    const fireTick = dueTick - 1; // catchUp()'s own convention: ctx.tick = dueTick - 1 is the firing call

    // One tick before the reported fire tick: does NOT yet escalate.
    const { state: tooEarly } = workforceRealModule.tick(state, makeCtx({ tick: fireTick - 1 }));
    expect(tooEarly.queue[0]?.contractor).toBe(false);

    // At the reported fire tick: escalates.
    const { state: onTime } = workforceRealModule.tick(state, makeCtx({ tick: fireTick }));
    expect(onTime.queue[0]?.contractor).toBe(true);
  });

  test('no escalation candidate once the toggle is disabled, claimed, or already contractor', () => {
    const disabled = makeOrder({ id: jobId('job-1'), payload: { kind: 'repair', targetAssetId: rackId('r1'), costCents: 80_000 }, spendRequestedAtTick: 0 });
    expect(
      workforceRealModule.nextScheduledEventTick(
        { staff: {}, queue: [disabled], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE, parts: {}, partsOrdersInFlight: {} },
        0,
      ),
    ).toBeNull();

    const claimed = makeOrder({
      id: jobId('job-2'),
      payload: { kind: 'repair', targetAssetId: rackId('r1'), costCents: 80_000 },
      claimedBy: staffId('tech-1'),
      spendRequestedAtTick: 0,
    });
    expect(
      workforceRealModule.nextScheduledEventTick(
        {
          staff: {},
          queue: [claimed],
          history: {},
          blueprints: [],
          contractorAutoEscalate: { ...ALL_FALSE_AUTO_ESCALATE, repairs: true },
          parts: {},
          partsOrdersInFlight: {},
        },
        0,
      ),
    ).toBeNull();

    const alreadyContractor = makeOrder({
      id: jobId('job-3'),
      payload: { kind: 'repair', targetAssetId: rackId('r1'), costCents: 80_000 },
      contractor: true,
      spendRequestedAtTick: 0,
    });
    expect(
      workforceRealModule.nextScheduledEventTick(
        {
          staff: {},
          queue: [alreadyContractor],
          history: {},
          blueprints: [],
          contractorAutoEscalate: { ...ALL_FALSE_AUTO_ESCALATE, repairs: true },
          parts: {},
          partsOrdersInFlight: {},
        },
        0,
      ),
    ).toBeNull();
  });

  test('a construction-kind job never contributes an escalation candidate, even with every category enabled', () => {
    const order = makeOrder({
      id: jobId('job-1'),
      payload: { kind: 'construction', targetKind: 'room', targetId: roomId('room-1') },
      requiredTicks: 0,
      spendRequestedAtTick: 0,
    });
    const state: WorkforceState = {
      staff: {},
      queue: [order],
      history: {},
      blueprints: [],
      contractorAutoEscalate: { repairs: true, maintenance: true, freight: true, contractors: true, capex: true, salaries: true },
      parts: {},
      partsOrdersInFlight: {},
    };
    expect(workforceRealModule.nextScheduledEventTick(state, 0)).toBeNull();
  });
});

describe('migrations[1] — fills jobsCompleted on v1 staff (task-B3.2-brief.md), EXTENDED by task-B3.3-brief.md (contractor / contractorAutoEscalate)', () => {
  test('a v1 founder (role already present, no jobsCompleted) migrates to jobsCompleted: 0, role unchanged (the canned save-v1-minimal.json fixture shape); contractorAutoEscalate fills all-false', () => {
    const migration = workforceRealModule.migrations?.[1];
    expect(migration).toBeTypeOf('function');

    // Matches save-v1-minimal.json's raw staff-founder record verbatim: a
    // v1 StaffMember already carries `role` (here 'founder', still a valid
    // StaffRole value under this task's broadened enum) but predates
    // jobsCompleted entirely.
    const v1State = {
      staff: {
        'staff-founder': {
          id: 'staff-founder',
          name: 'Founder',
          role: 'founder',
          skill: 3,
          siteId: 'site-pdx-1',
          salaryPerDayCents: 0,
        },
      },
      queue: [],
      history: {},
      blueprints: [],
    };

    const migrated = migration?.(v1State) as WorkforceState;

    expect(migrated.staff['staff-founder' as StaffMember['id']]).toEqual({
      id: 'staff-founder',
      name: 'Founder',
      role: 'founder', // unchanged — already a valid StaffRole value, no remap needed
      skill: 3,
      siteId: 'site-pdx-1',
      salaryPerDayCents: 0,
      jobsCompleted: 0, // the only new field — a v1 save predates completion tracking entirely
    });
    expect(migrated.queue).toEqual([]);
    expect(migrated.history).toEqual({});
    expect(migrated.blueprints).toEqual([]);
    // Beta B3.3: a v1 save predates contractor fallback entirely — every
    // category starts disabled.
    expect(migrated.contractorAutoEscalate).toEqual(ALL_FALSE_AUTO_ESCALATE);
    // Beta B3.4: no depot entries (flagged deviation — see workforce.ts's
    // migrations[1] comment); every site still behaves seeded via getDepot's
    // lazy default.
    expect(migrated.parts).toEqual({});
    expect(migrated.partsOrdersInFlight).toEqual({});
  });

  test('a v1 queued job (predating contractor/partsBlocked) migrates to contractor: false, partsBlocked: false, every other field preserved (EXTENDED by task-B3.4-brief.md)', () => {
    const migration = workforceRealModule.migrations?.[1];
    const v1Order = {
      id: 'job-v1-repair',
      siteId: 'site-pdx-1',
      payload: { kind: 'repair', targetAssetId: 'rack-ac1-1', costCents: 80_000 },
      priorityBand: 1,
      claimedBy: null,
      progressTicks: 0,
      requiredTicks: 7_200,
      spendAuth: 'pending',
      dueAtTick: null,
      spendRequestedAtTick: 0,
      // no `contractor`/`partsBlocked` fields — this is exactly the v1 shape
      // (predates task-B3.3-brief.md/task-B3.4-brief.md)
    };
    const v1State = { staff: {}, queue: [v1Order], history: {}, blueprints: [] };

    const migrated = migration?.(v1State) as WorkforceState;

    expect(migrated.queue).toEqual([{ ...v1Order, contractor: false, partsBlocked: false }]);
    // Beta B3.4 — FLAGGED DEVIATION (see workforce.ts's migrations[1] own
    // comment): `parts` is NOT eagerly seeded per-site (a domain migration
    // has no access to topology's raw state), it's left `{}` — the lazy
    // default (getDepot/selectPartsStock) is what makes "a v1 save doesn't
    // strand mid-repair jobs" hold anyway.
    expect(migrated.parts).toEqual({});
    expect(migrated.partsOrdersInFlight).toEqual({});
  });

  test('an entirely missing workforce slice migrates to empty staff/queue/history/blueprints, contractorAutoEscalate all-false (save.test.ts\'s synthetic v0->v1 chaining shape)', () => {
    const migration = workforceRealModule.migrations?.[1];
    const migrated = migration?.(undefined) as WorkforceState;
    expect(migrated).toEqual({ staff: {}, queue: [], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE, parts: {}, partsOrdersInFlight: {} });
  });
});

// ============================================================================
// Beta B3.4 (task-B3.4-brief.md, §4.4) — spare parts inventory, freight
// orders, auto-restock.
// ============================================================================

function depot(overrides: Partial<{ stock: number; pending: { qty: number; arrivesAtTick: number }[]; autoRestock: boolean; restockThreshold: number }> = {}) {
  return { stock: 5, pending: [], autoRestock: false, restockThreshold: BALANCE.parts.defaultRestockThreshold, ...overrides };
}

// Module scope (used by both the original parts.order tests and the Fix
// round 1 mixed-resolution regression tests below): dispatches a
// parts.order action and returns its two spendRequested events, typed
// narrowly so callers can read .category/.amountCents/.refId directly.
function dispatchOrder(
  qty: number,
  tick: number,
): {
  state: WorkforceState;
  repairsEvt: Extract<import('../domain-events').DomainEvent, { kind: 'economy.spendRequested' }>;
  freightEvt: Extract<import('../domain-events').DomainEvent, { kind: 'economy.spendRequested' }>;
} {
  const ctx = makeCtx({ tick });
  const { state, events } = workforceRealModule.applyAction(makeState(), { kind: 'parts.order', siteId: SITE, qty }, ctx);
  const [repairsEvt, freightEvt] = events;
  if (repairsEvt?.kind !== 'economy.spendRequested' || freightEvt?.kind !== 'economy.spendRequested') {
    throw new Error('expected two economy.spendRequested events');
  }
  return { state, repairsEvt, freightEvt };
}

describe('partsBlocked derivation + claim gating (task-B3.4-brief.md, §4.4)', () => {
  test('an unclaimed repair job is blocked when its site has 0 stock, and becomes claimable once stock is back to >= 1', () => {
    const tech = makeStaff({ id: staffId('tech-1') });
    const order = makeOrder({
      id: jobId('job-repair-1'),
      payload: { kind: 'repair', targetAssetId: rackId('r1'), costCents: 80_000 },
      spendAuth: 'notRequired', // isolates the parts gate from the spendAuth gate
    });
    const zeroStock = makeState({ staff: { [tech.id]: tech }, queue: [order], parts: { [SITE]: depot({ stock: 0 }) } });

    const { state: blocked } = workforceRealModule.tick(zeroStock, makeCtx());
    expect(blocked.queue[0]?.partsBlocked).toBe(true);
    expect(blocked.queue[0]?.claimedBy).toBeNull();

    const oneInStock = { ...zeroStock, parts: { [SITE]: depot({ stock: 1 }) } };
    const { state: claimed } = workforceRealModule.tick(oneInStock, makeCtx());
    expect(claimed.queue[0]?.partsBlocked).toBe(false);
    expect(claimed.queue[0]?.claimedBy).toBe(tech.id);
  });

  test('non-repair job kinds are never partsBlocked, regardless of stock', () => {
    const order = makeOrder({ id: jobId('job-install-1'), payload: { kind: 'install', rackId: rackId('r1'), slotId: slotId('s1') } });
    const state = makeState({ queue: [order], parts: { [SITE]: depot({ stock: 0 }) } });
    const { state: next } = workforceRealModule.tick(state, makeCtx());
    expect(next.queue[0]?.partsBlocked).toBe(false);
  });

  test('a contractor repair is never partsBlocked, even at 0 stock — "premium includes parts"', () => {
    const order = makeOrder({
      id: jobId('job-contractor-1'),
      payload: { kind: 'repair', targetAssetId: rackId('r1'), costCents: 80_000 },
      spendAuth: 'notRequired',
      contractor: true,
      requiredTicks: 999_999,
    });
    const state = makeState({ queue: [order], parts: { [SITE]: depot({ stock: 0 }) } });
    const { state: next } = workforceRealModule.tick(state, makeCtx());
    expect(next.queue[0]?.partsBlocked).toBe(false);
  });

  test('a site absent from `parts` behaves as freshly seeded (lazy default, stock >= 1) — never blocks', () => {
    const order = makeOrder({
      id: jobId('job-repair-lazy'),
      payload: { kind: 'repair', targetAssetId: rackId('r1'), costCents: 80_000 },
      spendAuth: 'notRequired',
    });
    const state = makeState({ queue: [order] }); // parts: {} — no explicit entry for SITE
    const { state: next } = workforceRealModule.tick(state, makeCtx());
    expect(next.queue[0]?.partsBlocked).toBe(false);
  });
});

describe('parts consumption at completion (task-B3.4-brief.md, §4.4)', () => {
  test('exactly 1 part is deducted at completion, not before', () => {
    const tech = makeStaff({ id: staffId('tech-1') });
    const order = makeOrder({
      id: jobId('job-repair-done'),
      payload: { kind: 'repair', targetAssetId: rackId('r1'), costCents: 80_000 },
      spendAuth: 'notRequired',
      claimedBy: tech.id,
      progressTicks: 3_599,
      requiredTicks: 3_600,
    });
    const state = makeState({ staff: { [tech.id]: tech }, queue: [order], parts: { [SITE]: depot({ stock: 5 }) } });

    const { state: next } = workforceRealModule.tick(state, makeCtx());
    expect(next.queue).toHaveLength(0); // completed and removed
    expect(next.parts[SITE]?.stock).toBe(4); // consumed exactly at completion
  });

  test('progress ticks that do NOT complete the job never touch stock', () => {
    const tech = makeStaff({ id: staffId('tech-1') });
    const order = makeOrder({
      id: jobId('job-repair-in-progress'),
      payload: { kind: 'repair', targetAssetId: rackId('r1'), costCents: 80_000 },
      spendAuth: 'notRequired',
      claimedBy: tech.id,
      progressTicks: 0,
      requiredTicks: 3_600,
    });
    const state = makeState({ staff: { [tech.id]: tech }, queue: [order], parts: { [SITE]: depot({ stock: 5 }) } });

    const { state: next } = workforceRealModule.tick(state, makeCtx());
    expect(next.queue).toHaveLength(1); // still in progress
    expect(next.parts[SITE]?.stock).toBe(5); // untouched
  });

  test('a contractor repair completion consumes NO site parts', () => {
    const order = makeOrder({
      id: jobId('job-contractor-done'),
      payload: { kind: 'repair', targetAssetId: rackId('r1'), costCents: 80_000 },
      spendAuth: 'notRequired',
      contractor: true,
      progressTicks: 0.5,
      requiredTicks: 1, // 0.5 + BALANCE.contractor.speedMultiplier(0.6) >= 1 -> completes this tick
    });
    const state = makeState({ queue: [order], parts: { [SITE]: depot({ stock: 0 }) } });

    const { state: next } = workforceRealModule.tick(state, makeCtx());
    expect(next.queue).toHaveLength(0); // completed despite 0 stock
    expect(next.parts[SITE]?.stock).toBe(0); // no depot entry created, no consumption
  });
});

describe('parts.order action (task-B3.4-brief.md, §4.4)', () => {
  test('emits both spendRequested lines: repairs = qty*unitCostCents, freight = round(qty*unitCostCents*freightFeeFraction), sharing one refId', () => {
    const { events } = workforceRealModule.applyAction(makeState(), { kind: 'parts.order', siteId: SITE, qty: 3 }, makeCtx());
    expect(events).toHaveLength(2);
    const [repairsEvt, freightEvt] = events;
    expect(repairsEvt).toMatchObject({ kind: 'economy.spendRequested', category: 'repairs', amountCents: 3 * BALANCE.parts.unitCostCents });
    expect(freightEvt).toMatchObject({
      kind: 'economy.spendRequested',
      category: 'freight',
      amountCents: Math.round(3 * BALANCE.parts.unitCostCents * BALANCE.parts.freightFeeFraction),
    });
    if (repairsEvt?.kind !== 'economy.spendRequested' || freightEvt?.kind !== 'economy.spendRequested') {
      throw new Error('expected two economy.spendRequested events');
    }
    expect(freightEvt.refId).toBe(repairsEvt.refId); // same order, same refId (dual-spend tracking, PartsOrderInFlight)
  });

  test('qty <= 0 is a no-op (same convention as job.cancel\'s unknown-jobId no-op)', () => {
    const state = makeState();
    const result = workforceRealModule.applyAction(state, { kind: 'parts.order', siteId: SITE, qty: 0 }, makeCtx());
    expect(result).toEqual({ state, events: [] });
  });

  test('both spends authorized (repairs then freight) -> the depot gets a pending arrival at orderedAtTick + freightTicks', () => {
    const ctx = makeCtx({ tick: 100 });
    const { state: afterOrder, repairsEvt, freightEvt } = dispatchOrder(2, 100);

    const afterRepairs = workforceRealModule.applyEvent(
      afterOrder,
      { kind: 'economy.spendAuthorized', category: 'repairs', amountCents: repairsEvt.amountCents, refId: repairsEvt.refId },
      ctx,
    ).state;
    expect(afterRepairs.parts[SITE]).toBeUndefined(); // still waiting on freight — no premature depot write

    const afterFreight = workforceRealModule.applyEvent(
      afterRepairs,
      { kind: 'economy.spendAuthorized', category: 'freight', amountCents: freightEvt.amountCents, refId: freightEvt.refId },
      ctx,
    ).state;
    expect(afterFreight.parts[SITE]?.pending).toEqual([{ qty: 2, arrivesAtTick: 100 + BALANCE.parts.freightTicks }]);
    expect(afterFreight.partsOrdersInFlight).toEqual({}); // tracking entry cleared once settled
  });

  test('both spends authorized (freight then repairs — order-independence) -> same result', () => {
    const ctx = makeCtx({ tick: 200 });
    const { state: afterOrder, repairsEvt, freightEvt } = dispatchOrder(1, 200);

    const afterFreight = workforceRealModule.applyEvent(
      afterOrder,
      { kind: 'economy.spendAuthorized', category: 'freight', amountCents: freightEvt.amountCents, refId: freightEvt.refId },
      ctx,
    ).state;
    const afterRepairs = workforceRealModule.applyEvent(
      afterFreight,
      { kind: 'economy.spendAuthorized', category: 'repairs', amountCents: repairsEvt.amountCents, refId: repairsEvt.refId },
      ctx,
    ).state;

    expect(afterRepairs.parts[SITE]?.pending).toEqual([{ qty: 1, arrivesAtTick: 200 + BALANCE.parts.freightTicks }]);
    expect(afterRepairs.partsOrdersInFlight).toEqual({});
  });

  // Fix round 1 (coordinator-adjudicated MUST-FIX): a MIXED resolution
  // (one half authorized, one rejected) is NOT the same as both-rejected —
  // the entry is KEPT tracked (never silently discarded), so the already-
  // authorized half is never re-requested/re-charged by a later retry. See
  // the dedicated 'Fix round 1' describe block below for the full retry
  // mechanics/regression coverage; these two just prove no depot change
  // happens on a mixed resolution, either ordering.
  test('reject either half -> no depot change yet, but the order stays tracked for retry (repairs authorized, freight rejected)', () => {
    const ctx = makeCtx({ tick: 0 });
    const { state: afterOrder, repairsEvt, freightEvt } = dispatchOrder(2, 0);

    const afterRepairs = workforceRealModule.applyEvent(
      afterOrder,
      { kind: 'economy.spendAuthorized', category: 'repairs', amountCents: repairsEvt.amountCents, refId: repairsEvt.refId },
      ctx,
    ).state;
    const afterFreight = workforceRealModule.applyEvent(
      afterRepairs,
      { kind: 'economy.spendRejected', category: 'freight', amountCents: freightEvt.amountCents, refId: freightEvt.refId },
      ctx,
    ).state;

    expect(afterFreight.parts[SITE]).toBeUndefined(); // no phantom depot/pending entry
    expect(afterFreight.partsOrdersInFlight[repairsEvt.refId]).toEqual({
      siteId: SITE,
      qty: 2,
      orderedAtTick: 0,
      repairsOutcome: 'authorized',
      freightOutcome: 'rejected',
    });
  });

  test('reject either half -> no depot change yet, but the order stays tracked for retry (repairs rejected, freight authorized)', () => {
    const ctx = makeCtx({ tick: 0 });
    const { state: afterOrder, repairsEvt, freightEvt } = dispatchOrder(2, 0);

    const afterFreight = workforceRealModule.applyEvent(
      afterOrder,
      { kind: 'economy.spendAuthorized', category: 'freight', amountCents: freightEvt.amountCents, refId: freightEvt.refId },
      ctx,
    ).state;
    const afterRepairs = workforceRealModule.applyEvent(
      afterFreight,
      { kind: 'economy.spendRejected', category: 'repairs', amountCents: repairsEvt.amountCents, refId: repairsEvt.refId },
      ctx,
    ).state;

    expect(afterRepairs.parts[SITE]).toBeUndefined();
    expect(afterRepairs.partsOrdersInFlight[repairsEvt.refId]).toEqual({
      siteId: SITE,
      qty: 2,
      orderedAtTick: 0,
      repairsOutcome: 'rejected',
      freightOutcome: 'authorized',
    });
  });
});

describe('parts.setAutoRestock action (task-B3.4-brief.md, §4.4)', () => {
  test('lazily materializes a site depot with the given enabled flag + threshold', () => {
    const { state } = workforceRealModule.applyAction(makeState(), { kind: 'parts.setAutoRestock', siteId: SITE, enabled: true, threshold: 3 }, makeCtx());
    expect(state.parts[SITE]).toEqual({ stock: BALANCE.parts.orderBatch, pending: [], autoRestock: true, restockThreshold: 3 });
  });

  test('omitting threshold leaves the current/default restockThreshold untouched', () => {
    const { state } = workforceRealModule.applyAction(makeState(), { kind: 'parts.setAutoRestock', siteId: SITE, enabled: true }, makeCtx());
    expect(state.parts[SITE]?.restockThreshold).toBe(BALANCE.parts.defaultRestockThreshold);
  });
});

describe('auto-restock (workforce.tick, depth-1, task-B3.4-brief.md, §4.4)', () => {
  test('fires at stock === threshold - 1 when enabled and nothing pending', () => {
    const state = makeState({ parts: { [SITE]: depot({ stock: 1, autoRestock: true, restockThreshold: 2 }) } });
    const { state: next, events } = workforceRealModule.tick(state, makeCtx());
    expect(events).toHaveLength(2);
    const [repairsEvt, freightEvt] = events;
    expect(repairsEvt).toMatchObject({ kind: 'economy.spendRequested', category: 'repairs', amountCents: BALANCE.parts.orderBatch * BALANCE.parts.unitCostCents });
    expect(freightEvt).toMatchObject({
      kind: 'economy.spendRequested',
      category: 'freight',
      amountCents: Math.round(BALANCE.parts.orderBatch * BALANCE.parts.unitCostCents * BALANCE.parts.freightFeeFraction),
    });
    expect(Object.keys(next.partsOrdersInFlight)).toHaveLength(1);
  });

  test('does NOT fire when disabled', () => {
    const state = makeState({ parts: { [SITE]: depot({ stock: 1, autoRestock: false, restockThreshold: 2 }) } });
    const { events } = workforceRealModule.tick(state, makeCtx());
    expect(events).toEqual([]);
  });

  test('does NOT fire when stock is already at/above threshold', () => {
    const state = makeState({ parts: { [SITE]: depot({ stock: 2, autoRestock: true, restockThreshold: 2 }) } });
    const { events } = workforceRealModule.tick(state, makeCtx());
    expect(events).toEqual([]);
  });

  test('does NOT fire (no double-orders) when something is already pending', () => {
    const state = makeState({ parts: { [SITE]: depot({ stock: 0, autoRestock: true, restockThreshold: 2, pending: [{ qty: 5, arrivesAtTick: 99_999 }] }) } });
    const { events } = workforceRealModule.tick(state, makeCtx());
    expect(events).toEqual([]);
  });

  test('at most one auto-restock request per tick, fleet-wide (two qualifying sites -> only one order placed)', () => {
    const SITE_B = siteId('site-2');
    const state = makeState({
      parts: {
        [SITE]: depot({ stock: 0, autoRestock: true, restockThreshold: 2 }),
        [SITE_B]: depot({ stock: 0, autoRestock: true, restockThreshold: 2 }),
      },
    });
    const { state: next, events } = workforceRealModule.tick(state, makeCtx());
    expect(events.filter((e) => e.kind === 'economy.spendRequested')).toHaveLength(2); // one order == 2 spend lines
    expect(Object.keys(next.partsOrdersInFlight)).toHaveLength(1); // exactly one order in flight
  });

  test('a completion that drops stock below threshold THIS tick is caught by auto-restock in the SAME tick() call', () => {
    const tech = makeStaff({ id: staffId('tech-1') });
    const order = makeOrder({
      id: jobId('job-repair-triggers-restock'),
      payload: { kind: 'repair', targetAssetId: rackId('r1'), costCents: 80_000 },
      spendAuth: 'notRequired',
      claimedBy: tech.id,
      progressTicks: 3_599,
      requiredTicks: 3_600,
    });
    // stock 1 -> completion consumes 1 -> stock 0, which is < restockThreshold 2.
    const state = makeState({ staff: { [tech.id]: tech }, queue: [order], parts: { [SITE]: depot({ stock: 1, autoRestock: true, restockThreshold: 2 }) } });

    const { state: next, events } = workforceRealModule.tick(state, makeCtx());
    expect(next.parts[SITE]?.stock).toBe(0);
    expect(events.filter((e) => e.kind === 'economy.spendRequested')).toHaveLength(2); // auto-restock fired THIS tick, not one tick late
  });

  test('offline: a rejected auto-restock order leaves the depot untouched and retries on the very next tick() call (one request per tick max)', () => {
    const initial = makeState({ parts: { [SITE]: depot({ stock: 1, autoRestock: true, restockThreshold: 2 }) } });

    const ctx0 = makeCtx({ tick: 0, isCatchUp: true });
    const { state: afterTick0, events: tick0Events } = workforceRealModule.tick(initial, ctx0);
    const [repairsEvt, freightEvt] = tick0Events;
    if (repairsEvt?.kind !== 'economy.spendRequested' || freightEvt?.kind !== 'economy.spendRequested') {
      throw new Error('expected two economy.spendRequested events');
    }

    // Simulate economy rejecting BOTH halves (offline hard cap, design §5.4).
    const afterRepairsRejected = workforceRealModule.applyEvent(
      afterTick0,
      { kind: 'economy.spendRejected', category: 'repairs', amountCents: repairsEvt.amountCents, refId: repairsEvt.refId },
      ctx0,
    ).state;
    const afterBothRejected = workforceRealModule.applyEvent(
      afterRepairsRejected,
      { kind: 'economy.spendRejected', category: 'freight', amountCents: freightEvt.amountCents, refId: freightEvt.refId },
      ctx0,
    ).state;

    expect(afterBothRejected.parts[SITE]?.stock).toBe(1); // unchanged
    expect(afterBothRejected.parts[SITE]?.pending).toEqual([]); // no phantom arrival
    expect(afterBothRejected.partsOrdersInFlight).toEqual({}); // settled

    // Next tick(): condition (stock < threshold && autoRestock && no pending)
    // still holds -> auto-restock retries unprompted, exactly one new request.
    const ctx1 = makeCtx({ tick: 1, isCatchUp: true });
    const { events: tick1Events } = workforceRealModule.tick(afterBothRejected, ctx1);
    expect(tick1Events.filter((e) => e.kind === 'economy.spendRequested')).toHaveLength(2);
  });

  test('once under the cap, the retried order authorizes normally', () => {
    // Same scenario as the rejected-then-retried test above, but this time
    // BOTH halves authorize on the retry — proving "retry" isn't just
    // re-emitting a doomed request forever.
    const rejectedOnceState = makeState({ parts: { [SITE]: depot({ stock: 1, autoRestock: true, restockThreshold: 2 }) } });
    const ctx1 = makeCtx({ tick: 1, isCatchUp: true });
    const { events: tick1Events } = workforceRealModule.tick(rejectedOnceState, ctx1);
    const [repairsEvt, freightEvt] = tick1Events;
    if (repairsEvt?.kind !== 'economy.spendRequested' || freightEvt?.kind !== 'economy.spendRequested') {
      throw new Error('expected two economy.spendRequested events');
    }
    const { state: afterTick1 } = workforceRealModule.tick(rejectedOnceState, ctx1);

    const afterRepairs = workforceRealModule.applyEvent(
      afterTick1,
      { kind: 'economy.spendAuthorized', category: 'repairs', amountCents: repairsEvt.amountCents, refId: repairsEvt.refId },
      ctx1,
    ).state;
    const afterFreight = workforceRealModule.applyEvent(
      afterRepairs,
      { kind: 'economy.spendAuthorized', category: 'freight', amountCents: freightEvt.amountCents, refId: freightEvt.refId },
      ctx1,
    ).state;

    expect(afterFreight.parts[SITE]?.pending).toEqual([{ qty: BALANCE.parts.orderBatch, arrivesAtTick: 1 + BALANCE.parts.freightTicks }]);
  });
});

describe('freight arrivals (task-B3.4-brief.md, §4.4)', () => {
  test('self-healing: an overdue arrival (ctx.tick well past arrivesAtTick) still resolves via >=', () => {
    const state = makeState({ parts: { [SITE]: depot({ stock: 0, pending: [{ qty: 3, arrivesAtTick: 100 }] }) } });
    const { state: next } = workforceRealModule.tick(state, makeCtx({ tick: 150 }));
    expect(next.parts[SITE]?.stock).toBe(3);
    expect(next.parts[SITE]?.pending).toEqual([]);
  });

  test('an arrival does not resolve one tick before its due tick', () => {
    const state = makeState({ parts: { [SITE]: depot({ stock: 0, pending: [{ qty: 3, arrivesAtTick: 100 }] }) } });
    const { state: next } = workforceRealModule.tick(state, makeCtx({ tick: 99 }));
    expect(next.parts[SITE]?.stock).toBe(0);
    expect(next.parts[SITE]?.pending).toEqual([{ qty: 3, arrivesAtTick: 100 }]);
  });

  test('an arrival resolves exactly at ctx.tick === arrivesAtTick', () => {
    const state = makeState({ parts: { [SITE]: depot({ stock: 0, pending: [{ qty: 3, arrivesAtTick: 100 }] }) } });
    const { state: next } = workforceRealModule.tick(state, makeCtx({ tick: 100 }));
    expect(next.parts[SITE]?.stock).toBe(3);
    expect(next.parts[SITE]?.pending).toEqual([]);
  });

  test('nextScheduledEventTick surfaces a pending arrival as arrivesAtTick + 1 (standard dueAtTick-style convention, NOT the strict-inequality "+2" auto-escalation case)', () => {
    const state = makeState({ parts: { [SITE]: depot({ stock: 0, pending: [{ qty: 5, arrivesAtTick: 500 }] }) } });
    expect(workforceRealModule.nextScheduledEventTick(state, 0)).toBe(501);
  });

  test('a fresh state with no pending arrivals reports null (unless something else is scheduled)', () => {
    expect(workforceRealModule.nextScheduledEventTick(makeState(), 0)).toBeNull();
  });

  test('real catchUp() across an arrival: stock increases by qty exactly once arrivesAtTick is reached, pending clears, via the discrete-event jump loop', () => {
    const arrivesAtTick = BALANCE.parts.freightTicks; // 14_400 — beyond the 1h fine-resolution window (3_600), exercising the event-jump path
    const state: GameState = {
      ...stubOnlyState,
      workforce: makeState({ parts: { [SITE]: depot({ stock: 0, pending: [{ qty: 5, arrivesAtTick }] }) } }),
    };

    const { state: after } = catchUp(state, arrivesAtTick + 10);

    expect(after.workforce.parts[SITE]?.stock).toBe(5);
    expect(after.workforce.parts[SITE]?.pending).toEqual([]);
  });
});

// ============================================================================
// Fix round 1 (coordinator-adjudicated MUST-FIX, reviewer-proven bug):
// a MIXED resolution (one half authorized, one half rejected — only
// reachable offline) must never be treated as "both settled, discard" —
// the authorized half's cash is already spent, and discarding the tracking
// entry let autoRestockStep place a brand-new order next tick, re-charging
// the already-authorized half indefinitely under sustained cap pressure.
// See applyPartsSpendResolution/retryMixedPartsOrders/autoRestockStep's own
// comments in workforce.ts for the full mechanics. The end-to-end cash-math
// regression through the REAL economy reducer lives in
// tests/integration/pairwise/economy-workforce.spend.test.ts (this describe
// block covers the mechanical retry-only-the-missing-half behavior at the
// workforce-module level).
// ============================================================================
describe('Fix round 1 — mixed parts-order resolution retries ONLY the missing half (task-B3.4-brief.md)', () => {
  test('repairs authorized / freight rejected -> next tick retries ONLY freight (exactly one spendRequested), never re-requesting repairs', () => {
    const ctx0 = makeCtx({ tick: 0, isCatchUp: true });
    const { state: afterOrder, repairsEvt, freightEvt } = dispatchOrder(2, 0);

    const afterRepairsAuthorized = workforceRealModule.applyEvent(
      afterOrder,
      { kind: 'economy.spendAuthorized', category: 'repairs', amountCents: repairsEvt.amountCents, refId: repairsEvt.refId },
      ctx0,
    ).state;
    const afterFreightRejected = workforceRealModule.applyEvent(
      afterRepairsAuthorized,
      { kind: 'economy.spendRejected', category: 'freight', amountCents: freightEvt.amountCents, refId: freightEvt.refId },
      ctx0,
    ).state;

    expect(Object.keys(afterFreightRejected.partsOrdersInFlight)).toHaveLength(1); // kept tracked, not discarded

    const ctx1 = makeCtx({ tick: 1, isCatchUp: true });
    const { state: afterRetryTick, events: retryEvents } = workforceRealModule.tick(afterFreightRejected, ctx1);

    expect(retryEvents).toHaveLength(1);
    expect(retryEvents[0]).toMatchObject({ kind: 'economy.spendRequested', category: 'freight', amountCents: freightEvt.amountCents, refId: freightEvt.refId });
    expect(retryEvents.some((e) => e.kind === 'economy.spendRequested' && e.category === 'repairs')).toBe(false); // never re-charged

    // Freight eventually authorizes -> the delivery schedules exactly once.
    const afterFreightAuthorized = workforceRealModule.applyEvent(
      afterRetryTick,
      { kind: 'economy.spendAuthorized', category: 'freight', amountCents: freightEvt.amountCents, refId: freightEvt.refId },
      ctx1,
    ).state;
    expect(afterFreightAuthorized.parts[SITE]?.pending).toEqual([{ qty: 2, arrivesAtTick: 0 + BALANCE.parts.freightTicks }]);
    expect(afterFreightAuthorized.partsOrdersInFlight).toEqual({});
  });

  test('repairs rejected / freight authorized -> next tick retries ONLY repairs, never re-requesting freight', () => {
    const ctx0 = makeCtx({ tick: 0, isCatchUp: true });
    const { state: afterOrder, repairsEvt, freightEvt } = dispatchOrder(2, 0);

    const afterFreightAuthorized = workforceRealModule.applyEvent(
      afterOrder,
      { kind: 'economy.spendAuthorized', category: 'freight', amountCents: freightEvt.amountCents, refId: freightEvt.refId },
      ctx0,
    ).state;
    const afterRepairsRejected = workforceRealModule.applyEvent(
      afterFreightAuthorized,
      { kind: 'economy.spendRejected', category: 'repairs', amountCents: repairsEvt.amountCents, refId: repairsEvt.refId },
      ctx0,
    ).state;

    const ctx1 = makeCtx({ tick: 1, isCatchUp: true });
    const { events: retryEvents } = workforceRealModule.tick(afterRepairsRejected, ctx1);

    expect(retryEvents).toHaveLength(1);
    expect(retryEvents[0]).toMatchObject({ kind: 'economy.spendRequested', category: 'repairs', amountCents: repairsEvt.amountCents, refId: repairsEvt.refId });
    expect(retryEvents.some((e) => e.kind === 'economy.spendRequested' && e.category === 'freight')).toBe(false);
  });

  test('both halves rejected keeps the original clean-slate behavior — no tracked entry, nothing to retry', () => {
    const ctx0 = makeCtx({ tick: 0, isCatchUp: true });
    const { state: afterOrder, repairsEvt, freightEvt } = dispatchOrder(2, 0);

    const afterRepairsRejected = workforceRealModule.applyEvent(
      afterOrder,
      { kind: 'economy.spendRejected', category: 'repairs', amountCents: repairsEvt.amountCents, refId: repairsEvt.refId },
      ctx0,
    ).state;
    const afterBothRejected = workforceRealModule.applyEvent(
      afterRepairsRejected,
      { kind: 'economy.spendRejected', category: 'freight', amountCents: freightEvt.amountCents, refId: freightEvt.refId },
      ctx0,
    ).state;

    expect(afterBothRejected.partsOrdersInFlight).toEqual({});

    const ctx1 = makeCtx({ tick: 1, isCatchUp: true });
    const { events: nextTickEvents } = workforceRealModule.tick(afterBothRejected, ctx1);
    expect(nextTickEvents).toEqual([]); // nothing tracked, nothing to retry
  });

  test('auto-restock never places a brand-new (duplicate) order for a site with a mixed order already being retried', () => {
    const ctx0 = makeCtx({ tick: 0, isCatchUp: true });
    const state = makeState({ parts: { [SITE]: depot({ stock: 1, autoRestock: true, restockThreshold: 2 }) } });
    const { state: afterTick0, events: tick0Events } = workforceRealModule.tick(state, ctx0);
    const [repairsEvt, freightEvt] = tick0Events;
    if (repairsEvt?.kind !== 'economy.spendRequested' || freightEvt?.kind !== 'economy.spendRequested') {
      throw new Error('expected two economy.spendRequested events');
    }

    const afterRepairsAuthorized = workforceRealModule.applyEvent(
      afterTick0,
      { kind: 'economy.spendAuthorized', category: 'repairs', amountCents: repairsEvt.amountCents, refId: repairsEvt.refId },
      ctx0,
    ).state;
    const afterFreightRejected = workforceRealModule.applyEvent(
      afterRepairsAuthorized,
      { kind: 'economy.spendRejected', category: 'freight', amountCents: freightEvt.amountCents, refId: freightEvt.refId },
      ctx0,
    ).state;

    // Next tick: autoRestockStep's OWN condition (stock < threshold,
    // autoRestock, no pending DELIVERY) still holds — but a mixed order for
    // this site is already tracked, so only the retry (freight-only) may
    // fire, never a second brand-new order.
    const ctx1 = makeCtx({ tick: 1, isCatchUp: true });
    const { events: tick1Events } = workforceRealModule.tick(afterFreightRejected, ctx1);
    expect(tick1Events).toHaveLength(1);
    expect(tick1Events[0]).toMatchObject({ kind: 'economy.spendRequested', category: 'freight' });
  });
});

describe('Fix round 1 — coverage nit (coordinator-adjudicated): migration + real tick() to completion against a lazily-defaulted depot', () => {
  test('a v1 save with a claimed in-progress repair migrates cleanly (parts: {}) and completes via real tick(), consuming exactly 1 part against the lazy default', () => {
    const migration = workforceRealModule.migrations?.[1];
    expect(migration).toBeTypeOf('function');

    const v1Order = {
      id: 'job-v1-in-progress',
      siteId: 'site-pdx-1',
      payload: { kind: 'repair', targetAssetId: 'rack-ac1-1', costCents: 80_000 },
      priorityBand: 1,
      claimedBy: 'staff-founder',
      progressTicks: 7_199,
      requiredTicks: 7_200,
      spendAuth: 'authorized',
      dueAtTick: 7_200,
      spendRequestedAtTick: 0,
      // no `contractor`/`partsBlocked` fields — the v1 shape.
    };
    const v1State = {
      staff: {
        'staff-founder': { id: 'staff-founder', name: 'Founder', role: 'founder', skill: 3, siteId: 'site-pdx-1', salaryPerDayCents: 0 },
      },
      queue: [v1Order],
      history: {},
      blueprints: [],
    };

    const migrated = migration?.(v1State) as WorkforceState;
    expect(migrated.parts).toEqual({}); // lazily-defaulted — no explicit depot entry (flagged deviation)

    const { state: next } = workforceRealModule.tick(migrated, makeCtx());

    expect(next.queue).toHaveLength(0); // completed and removed this tick
    const migratedSite = siteId('site-pdx-1');
    expect(next.parts[migratedSite]?.stock).toBe(BALANCE.parts.orderBatch - 1); // consumed exactly 1, against the getDepot lazy default
  });
});

// Beta B3.5 (task-B3.5-brief.md, §3.10): Orchestration (verdigris tier ≥3)
// auto-enqueues maintenance for any rack OR cooling unit below
// BALANCE.autoMaintenance.conditionThreshold with no open maintenance/repair
// order. Locally-derived Rack/CoolingUnit type aliases (same idiom
// contracts.test.ts's own `type Rack = GameState['assets']['racks'][...]`
// uses) — a domain test file may not import another domain's reducer file
// directly (eslint's no-restricted-imports fence, global-constraints.md).
describe('auto-maintenance (workforce.tick, depth-1, task-B3.5-brief.md, §3.10)', () => {
  type RackAsset = GameState['assets']['racks'][keyof GameState['assets']['racks']];
  type CoolingUnitAsset = GameState['assets']['coolingUnits'][keyof GameState['assets']['coolingUnits']];

  const AM_ROOM = roomId('room-am-1');
  const RACK_1 = rackId('rack-am-1');
  const RACK_2 = rackId('rack-am-2');
  const COOLING_1 = coolingUnitId('cooling-am-1');

  function amTopology(): GameState['topology'] {
    return {
      ...stubOnlyState.topology,
      // selectAllSiteIds (topology.ts) reads topology.sites — required for
      // autoMaintenanceCandidates' own cheap "does ANY site have
      // Orchestration live" pre-check to ever see SITE at all.
      sites: {
        [SITE]: { id: SITE, name: 'Test Site', feedCapacityMW: 1000, feedUpgradesPurchased: 0 },
      },
      rooms: {
        [AM_ROOM]: {
          id: AM_ROOM,
          siteId: SITE,
          acquisition: 'leased',
          leasePerDayCents: 15_000,
          floorPositions: 10,
          status: 'active',
          openedAtTick: 0,
          isStarterRoom: true,
          facilityFeedCapacityMW: 1000,
        },
      },
    };
  }

  function amVerdigris(tier: 0 | 1 | 2 | 3): GameState['verdigris'] {
    return { perSite: { [SITE]: { tier, trial: null } } };
  }

  // Storage-located (no slot/row needed) — resolveRackSiteIdForMaintenance
  // reads Rack.location.siteId directly for a storage rack, so this is the
  // simplest fixture that still gives the rack a real, resolvable site.
  function makeRackAsset(id: ReturnType<typeof rackId>, condition: number): RackAsset {
    return {
      id,
      tier: 'AC1',
      condition,
      ageTicks: 0,
      purchaseCents: 0,
      purchasedAtTick: 0,
      location: { kind: 'storage', siteId: SITE },
      online: true,
      scheduledFailure: null,
      history: [],
    };
  }

  function makeCoolingAsset(id: ReturnType<typeof coolingUnitId>, condition: number): CoolingUnitAsset {
    return {
      id,
      roomId: AM_ROOM,
      floorPosition: 1,
      ratingMW: 8,
      condition,
      online: true,
      scheduledFailure: null,
      history: [],
    };
  }

  function amAssets(overrides: Partial<GameState['assets']> = {}): GameState['assets'] {
    return {
      racks: {},
      coolingUnits: {},
      tools: {},
      preventedFailureCount: 0,
      unlockedTiers: ['AC1'],
      lifetimeAggregates: { failures: 0, repairs: 0, maintenances: 0 },
      overTempRooms: {},
      nextAssetSeq: 0,
      generationLaunches: { fired: [] },
      ...overrides,
    };
  }

  // Fix round 1 (coordinator-adjudicated MEDIUM, datacenter-v2-design.md:297):
  // an anchor-carrying rack's contract, wired the same way selectAnchorRackIds
  // (selectors/contracts.ts) reads it — one active contract with a non-null
  // anchorVariant, one placement pointing at the rack.
  function amContractsWithAnchor(anchorRack: ReturnType<typeof rackId>): GameState['contracts'] {
    const CONTRACT_ID = contractId('contract-am-anchor');
    const PLACEMENT_ID = placementId('placement-am-anchor');
    const offer: GameState['contracts']['board'][keyof GameState['contracts']['board']] = {
      id: offerId('offer-am-anchor'),
      archetype: 'inference',
      workloadClass: 'cpu',
      requiredTier: 'AC1',
      computeSlots: 1,
      maxDrawMW: 0.3,
      ratePerHourCents: 4_320,
      durationTicks: null,
      slaUptimePct: 99.0,
      expiresAtTick: 50_000,
      anchor: true,
    };
    return {
      ...stubOnlyState.contracts,
      active: {
        [CONTRACT_ID]: {
          id: CONTRACT_ID,
          offer,
          acceptedAtTick: 0,
          placements: [PLACEMENT_ID],
          outages: [],
          breaches: 0,
          cancelled: false,
          anchorVariant: 'standard',
          anchorBonusStars: null,
          anchorSignedTier: 'AC1',
        },
      },
      placements: {
        [PLACEMENT_ID]: { id: PLACEMENT_ID, contractId: CONTRACT_ID, rackId: anchorRack, suspended: false, suspendedReason: null },
      },
    };
  }

  function amGameState(overrides: {
    tier?: 0 | 1 | 2 | 3;
    assets?: Partial<GameState['assets']>;
    workforce?: WorkforceState;
    tick?: number;
    contracts?: GameState['contracts'];
  } = {}): GameState {
    return {
      ...stubOnlyState,
      meta: { ...stubOnlyState.meta, tick: overrides.tick ?? 0 },
      topology: amTopology(),
      verdigris: amVerdigris(overrides.tier ?? 3),
      assets: amAssets(overrides.assets),
      workforce: overrides.workforce ?? initialWorkforceState(),
      contracts: overrides.contracts ?? stubOnlyState.contracts,
    };
  }

  test('tier < 3 never auto-enqueues, even with condition already well below threshold', () => {
    const gs = amGameState({ tier: 2, assets: { racks: { [RACK_1]: makeRackAsset(RACK_1, 30) } } });
    const { state, events } = workforceRealModule.tick(gs.workforce, makeCtx({ prevState: gs }));
    expect(state.queue).toHaveLength(0);
    expect(events).toEqual([]);
  });

  test('tier 3: condition exactly AT the threshold (70) does not auto-enqueue', () => {
    const gs = amGameState({ tier: 3, assets: { racks: { [RACK_1]: makeRackAsset(RACK_1, BALANCE.autoMaintenance.conditionThreshold) } } });
    const { state } = workforceRealModule.tick(gs.workforce, makeCtx({ prevState: gs }));
    expect(state.queue).toHaveLength(0);
  });

  test('tier 3: condition one BELOW the threshold (69) auto-enqueues a claimable maintenance order', () => {
    const gs = amGameState({ tier: 3, assets: { racks: { [RACK_1]: makeRackAsset(RACK_1, BALANCE.autoMaintenance.conditionThreshold - 1) } } });
    const { state } = workforceRealModule.tick(gs.workforce, makeCtx({ prevState: gs }));
    expect(state.queue).toHaveLength(1);
    expect(state.queue[0]?.payload).toEqual({ kind: 'maintenance', targetAssetId: RACK_1 });
    expect(state.queue[0]?.siteId).toBe(SITE);
    expect(state.queue[0]?.spendAuth).toBe('notRequired'); // uncosted, immediately claimable
  });

  test('cooling units are included (§3.5) — a cooling unit below threshold at a tier-3 site auto-enqueues too', () => {
    const gs = amGameState({ tier: 3, assets: { coolingUnits: { [COOLING_1]: makeCoolingAsset(COOLING_1, 50) } } });
    const { state } = workforceRealModule.tick(gs.workforce, makeCtx({ prevState: gs }));
    expect(state.queue).toHaveLength(1);
    expect(state.queue[0]?.payload).toEqual({ kind: 'maintenance', targetAssetId: COOLING_1 });
  });

  // Fix round 1 (coordinator-adjudicated MEDIUM, datacenter-v2-design.md:297):
  // ANY repair/maintenance order touching an anchor-carrying rack gets the
  // higher priority band, online and offline, no auto-vs-manual carve-out —
  // the workforce.repairJobRequested handler (applyEventImpl) already applies
  // this exact rule for repairs; auto-maintenance must match it.
  test('an anchor-carrying rack below threshold auto-enqueues at priority band 0', () => {
    const gs = amGameState({
      tier: 3,
      assets: { racks: { [RACK_1]: makeRackAsset(RACK_1, 40) } },
      contracts: amContractsWithAnchor(RACK_1),
    });
    const { state } = workforceRealModule.tick(gs.workforce, makeCtx({ prevState: gs }));
    expect(state.queue).toHaveLength(1);
    expect(state.queue[0]?.payload).toEqual({ kind: 'maintenance', targetAssetId: RACK_1 });
    expect(state.queue[0]?.priorityBand).toBe(0);
  });

  test('an ordinary (non-anchor) rack below threshold auto-enqueues at priority band 1', () => {
    const gs = amGameState({ tier: 3, assets: { racks: { [RACK_1]: makeRackAsset(RACK_1, 40) } } });
    const { state } = workforceRealModule.tick(gs.workforce, makeCtx({ prevState: gs }));
    expect(state.queue).toHaveLength(1);
    expect(state.queue[0]?.priorityBand).toBe(1);
  });

  test('a cooling unit below threshold always auto-enqueues at priority band 1 (no anchor concept)', () => {
    // Same anchor contract as above, but pointing a rack elsewhere — proves
    // the cooling unit's band 1 doesn't depend on whether SOME rack in the
    // fleet happens to be anchor-carrying.
    const gs = amGameState({
      tier: 3,
      assets: { coolingUnits: { [COOLING_1]: makeCoolingAsset(COOLING_1, 50) }, racks: { [RACK_2]: makeRackAsset(RACK_2, 100) } },
      contracts: amContractsWithAnchor(RACK_2),
    });
    const { state } = workforceRealModule.tick(gs.workforce, makeCtx({ prevState: gs }));
    const coolingOrder = state.queue.find((o) => o.payload.kind === 'maintenance' && o.payload.targetAssetId === COOLING_1);
    expect(coolingOrder?.priorityBand).toBe(1);
  });

  test('no duplicate while a maintenance order is already open for the same asset', () => {
    const existing = makeOrder({ id: jobId('job-existing'), payload: { kind: 'maintenance', targetAssetId: RACK_1 } });
    const workforceState = makeState({ queue: [existing] });
    const gs = amGameState({ tier: 3, assets: { racks: { [RACK_1]: makeRackAsset(RACK_1, 40) } }, workforce: workforceState });
    const { state } = workforceRealModule.tick(gs.workforce, makeCtx({ prevState: gs }));
    expect(state.queue).toHaveLength(1); // no second order added
  });

  test('no duplicate while a repair order is already open for the same asset', () => {
    const existing = makeOrder({
      id: jobId('job-existing-repair'),
      payload: { kind: 'repair', targetAssetId: RACK_1, costCents: 80_000 },
    });
    const workforceState = makeState({ queue: [existing] });
    const gs = amGameState({ tier: 3, assets: { racks: { [RACK_1]: makeRackAsset(RACK_1, 40) } }, workforce: workforceState });
    const { state } = workforceRealModule.tick(gs.workforce, makeCtx({ prevState: gs }));
    expect(state.queue).toHaveLength(1); // the open repair blocks a duplicate maintenance enqueue
  });

  test('cross-asset: two DIFFERENT qualifying assets both auto-enqueue within the SAME tick', () => {
    const gs = amGameState({
      tier: 3,
      assets: {
        racks: { [RACK_1]: makeRackAsset(RACK_1, 40), [RACK_2]: makeRackAsset(RACK_2, 45) },
        coolingUnits: { [COOLING_1]: makeCoolingAsset(COOLING_1, 50) },
      },
    });
    const { state } = workforceRealModule.tick(gs.workforce, makeCtx({ prevState: gs }));
    expect(state.queue).toHaveLength(3);
    const targets = state.queue.map((o) => (o.payload.kind === 'maintenance' ? o.payload.targetAssetId : null)).sort();
    expect(targets).toEqual([COOLING_1, RACK_1, RACK_2].sort());
  });

  test('spend gate applies offline — an offline (isCatchUp) tick auto-enqueues identically: uncosted, notRequired, no economy.spendRequested', () => {
    const gs = amGameState({ tier: 3, assets: { racks: { [RACK_1]: makeRackAsset(RACK_1, 20) } } });
    const { state, events } = workforceRealModule.tick(gs.workforce, makeCtx({ prevState: gs, isCatchUp: true }));
    expect(state.queue).toHaveLength(1);
    expect(state.queue[0]?.spendAuth).toBe('notRequired');
    expect(events.filter((e) => e.kind === 'economy.spendRequested')).toHaveLength(0);
  });

  // task-B3.5 kickoff instructions: auto-maintenance enqueues a NORMAL
  // claimable staff order, never a contractor order directly — but B3.3's
  // per-category auto-escalation composes onto it "for free" once
  // envelopeCategoryForOrder returns 'maintenance' and enqueueOrder stamps
  // spendRequestedAtTick for it (both changed by this task) — no changes to
  // autoEscalateContractorStep/convertToContractor were needed.
  test('an auto-enqueued maintenance order can auto-escalate to contractor once its category toggle is enabled and it sits unclaimed past the threshold', () => {
    const T0 = 1_000;
    const seedWorkforce: WorkforceState = {
      ...initialWorkforceState(),
      contractorAutoEscalate: { ...ALL_FALSE_AUTO_ESCALATE, maintenance: true },
    };
    const gs = amGameState({
      tier: 3,
      assets: { racks: { [RACK_1]: makeRackAsset(RACK_1, 20) } },
      workforce: seedWorkforce,
      tick: T0,
    });

    // First tick: no staff on site, so the auto-enqueued job stays unclaimed.
    const { state: afterEnqueue } = workforceRealModule.tick(gs.workforce, makeCtx({ prevState: gs, tick: T0 }));
    expect(afterEnqueue.queue).toHaveLength(1);
    const enqueued = afterEnqueue.queue[0];
    expect(enqueued?.payload).toEqual({ kind: 'maintenance', targetAssetId: RACK_1 });
    expect(enqueued?.contractor).toBe(false);
    expect(enqueued?.spendRequestedAtTick).toBe(T0); // stamped immediately (uncosted, but a real elapsed-time anchor now)

    // Second tick, strictly past the escalation threshold: RACK_1 already has
    // an open order (hasOpenOrder guards against a duplicate auto-enqueue),
    // so this tick's only effect is autoEscalateContractorStep converting it.
    const gs2: GameState = { ...gs, workforce: afterEnqueue, meta: { ...gs.meta, tick: T0 } };
    const escalateTick = T0 + BALANCE.contractorAutoEscalateAfterTicks + 1;
    const { state: afterEscalate } = workforceRealModule.tick(afterEnqueue, makeCtx({ prevState: gs2, tick: escalateTick }));

    expect(afterEscalate.queue).toHaveLength(1); // still exactly one order — no duplicate auto-enqueue
    const escalated = afterEscalate.queue.find((o) => o.id === enqueued?.id);
    expect(escalated?.contractor).toBe(true);
    expect(escalated?.payload).toEqual({ kind: 'maintenance', targetAssetId: RACK_1 });
  });
});

describe('full-scope rack moves (task-B3.6-brief.md, §3.3) — scope differentiates duration + freight cost', () => {
  const RACK = rackId('rack-move');
  const FROM_SLOT = slotId('slot-from');
  const TO_SLOT = slotId('slot-to');

  function moveEnqueueAction(scope: 'inRoom' | 'crossRoom' | 'crossSite') {
    return {
      kind: 'job.enqueue' as const,
      payload: { kind: 'move' as const, rackId: RACK, fromSlotId: FROM_SLOT, toSlotId: TO_SLOT, scope },
      siteId: SITE,
    };
  }

  describe('duration', () => {
    test('inRoom: requiredTicks is the plain skill-1 baseline (unchanged)', () => {
      const { state } = workforceRealModule.applyAction(initialWorkforceState(), moveEnqueueAction('inRoom'), makeCtx());
      expect(state.queue[0]?.requiredTicks).toBe(BALANCE.laborHours.move * TICKS_PER_HOUR);
    });

    test('crossRoom: requiredTicks is the plain skill-1 baseline (unchanged)', () => {
      const { state } = workforceRealModule.applyAction(initialWorkforceState(), moveEnqueueAction('crossRoom'), makeCtx());
      expect(state.queue[0]?.requiredTicks).toBe(BALANCE.laborHours.move * TICKS_PER_HOUR);
    });

    test('crossSite: requiredTicks = base × BALANCE.move.crossSiteDurationMultiplier (3x)', () => {
      const { state } = workforceRealModule.applyAction(initialWorkforceState(), moveEnqueueAction('crossSite'), makeCtx());
      const base = BALANCE.laborHours.move * TICKS_PER_HOUR;
      expect(state.queue[0]?.requiredTicks).toBe(base * BALANCE.move.crossSiteDurationMultiplier);
    });

    test('crossSite duration multiplier still applies once a staff member claims the job (claimJobs recompute)', () => {
      const tech = makeStaff({ id: staffId('tech-1') });
      const order = makeOrder({
        id: jobId('job-move-crosssite'),
        payload: { kind: 'move', rackId: RACK, fromSlotId: FROM_SLOT, toSlotId: TO_SLOT, scope: 'crossSite' },
        spendAuth: 'authorized', // already resolved — free to claim/progress
        spendRequestedAtTick: 0,
      });
      const state: WorkforceState = { staff: { [tech.id]: tech }, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE, parts: {}, partsOrdersInFlight: {} };
      const { state: next } = workforceRealModule.tick(state, makeCtx());
      const claimed = next.queue.find((o) => o.claimedBy === tech.id);
      const base = Math.round((BALANCE.laborHours.move * TICKS_PER_HOUR) / BALANCE.skills.rateByLevel[1]);
      expect(claimed?.requiredTicks).toBe(base * BALANCE.move.crossSiteDurationMultiplier);
    });

    // Fix round (coordinator review, B3.6): the test above uses skill-1
    // (rate 1.0), where base/rate is already an integer — multiply-then-round
    // and round-then-multiply land on the SAME value there, so it can't
    // actually distinguish the two implementations. This test uses a
    // non-1.0 tool multiplier (1.3) chosen so the two orders of operation
    // provably diverge: Math.round(base*3/1.3) = 8308, but
    // Math.round(base/1.3)*3 = 8307 — verified by direct computation before
    // writing this assertion, not guessed. Pins the actual implementation
    // choice (moveDurationMultiplier folded into the SAME Math.round call in
    // computeRequiredTicks) rather than a mathematically-equivalent-looking
    // alternative that would silently diverge on any non-exact rate/tool
    // combination.
    test('crossSite duration multiplier is folded into the SAME rounding step as skill/tool (multiply-then-round, not round-then-multiply) — non-1.0 tool multiplier proves it', () => {
      const tech = makeStaff({ id: staffId('tech-precision') });
      const order = makeOrder({
        id: jobId('job-move-crosssite-precision'),
        payload: { kind: 'move', rackId: RACK, fromSlotId: FROM_SLOT, toSlotId: TO_SLOT, scope: 'crossSite' },
        spendAuth: 'authorized',
        spendRequestedAtTick: 0,
      });
      const state: WorkforceState = { staff: { [tech.id]: tech }, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE, parts: {}, partsOrdersInFlight: {} };
      const selectors: SelectorBag = { ...selectorBag, assets: { ...selectorBag.assets, selectToolMultiplier: () => 1.3 } };
      const { state: next } = workforceRealModule.tick(state, makeCtx({ selectors }));
      const claimed = next.queue.find((o) => o.claimedBy === tech.id);

      const base = BALANCE.laborHours.move * TICKS_PER_HOUR; // 3600, skill-1 rate 1.0
      const multiplyThenRound = Math.round((base * BALANCE.move.crossSiteDurationMultiplier) / 1.3);
      const roundThenMultiply = Math.round(base / 1.3) * BALANCE.move.crossSiteDurationMultiplier;
      expect(multiplyThenRound).not.toBe(roundThenMultiply); // sanity: these genuinely differ for this fixture (8308 vs 8307)

      expect(claimed?.requiredTicks).toBe(multiplyThenRound);
      expect(claimed?.requiredTicks).not.toBe(roundThenMultiply);
    });
  });

  describe('freight spend', () => {
    test('inRoom: no spend requested, spendAuth stays notRequired', () => {
      const { state, events } = workforceRealModule.applyAction(initialWorkforceState(), moveEnqueueAction('inRoom'), makeCtx());
      expect(state.queue[0]?.spendAuth).toBe('notRequired');
      expect(events).toEqual([]);
    });

    test('crossRoom: no spend requested, spendAuth stays notRequired', () => {
      const { state, events } = workforceRealModule.applyAction(initialWorkforceState(), moveEnqueueAction('crossRoom'), makeCtx());
      expect(state.queue[0]?.spendAuth).toBe('notRequired');
      expect(events).toEqual([]);
    });

    test('crossSite: emits economy.spendRequested (category freight, exact BALANCE amount) immediately at enqueue, stamps spendRequestedAtTick, and starts spendAuth pending', () => {
      const { state, events } = workforceRealModule.applyAction(initialWorkforceState(), moveEnqueueAction('crossSite'), makeCtx({ tick: 12 }));
      const created = state.queue[0];
      expect(created?.spendAuth).toBe('pending');
      expect(created?.spendRequestedAtTick).toBe(12);
      expect(events).toEqual([
        { kind: 'economy.spendRequested', category: 'freight', amountCents: BALANCE.move.crossSiteFreightCentsPerRack, refId: String(created?.id) },
      ]);
    });
  });

  describe('spendAuth handshake gates the crossSite order exactly like a repair', () => {
    function pendingCrossSiteMoveState(): { state: WorkforceState; JOB_ID: ReturnType<typeof jobId> } {
      const JOB_ID = jobId('job-move-1');
      const tech = makeStaff({ id: staffId('tech') });
      const order = makeOrder({
        id: JOB_ID,
        payload: { kind: 'move', rackId: RACK, fromSlotId: FROM_SLOT, toSlotId: TO_SLOT, scope: 'crossSite' },
        claimedBy: tech.id,
        requiredTicks: BALANCE.laborHours.move * TICKS_PER_HOUR * BALANCE.move.crossSiteDurationMultiplier,
        spendAuth: 'pending',
        spendRequestedAtTick: 0,
      });
      return { state: { staff: { [tech.id]: tech }, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE, parts: {}, partsOrdersInFlight: {} }, JOB_ID };
    }

    test('rejection blocks the order — stays pending... blocked and makes no progress', () => {
      const { state } = pendingCrossSiteMoveState();
      const { state: next } = workforceRealModule.tick(state, makeCtx());
      expect(next.queue[0]?.progressTicks).toBe(0);
      expect(next.queue[0]?.spendAuth).toBe('pending');
    });

    test('economy.spendAuthorized unblocks progress', () => {
      const { state, JOB_ID } = pendingCrossSiteMoveState();
      const authorizedEvent = { kind: 'economy.spendAuthorized' as const, category: 'freight' as const, amountCents: BALANCE.move.crossSiteFreightCentsPerRack, refId: String(JOB_ID) };
      const { state: authorized } = workforceRealModule.applyEvent(state, authorizedEvent, makeCtx());
      expect(authorized.queue[0]?.spendAuth).toBe('authorized');

      const { state: progressed } = workforceRealModule.tick(authorized, makeCtx());
      expect(progressed.queue[0]?.progressTicks).toBe(1);
    });

    test('economy.spendRejected keeps the order blocked (never progresses)', () => {
      const { state, JOB_ID } = pendingCrossSiteMoveState();
      const rejectedEvent = { kind: 'economy.spendRejected' as const, category: 'freight' as const, amountCents: BALANCE.move.crossSiteFreightCentsPerRack, refId: String(JOB_ID) };
      const { state: rejected } = workforceRealModule.applyEvent(state, rejectedEvent, makeCtx());
      expect(rejected.queue[0]?.spendAuth).toBe('rejected');

      const { state: stillBlocked } = workforceRealModule.tick(rejected, makeCtx());
      expect(stillBlocked.queue[0]?.progressTicks).toBe(0);
    });
  });

  describe('completion relocates the rack identically to alpha behavior, regardless of scope', () => {
    test('crossSite move completion: same event fan-out as inRoom (topology.slotOccupancyChanged + assets.rackInstalled)', () => {
      const { state } = claimedToComplete({ kind: 'move', rackId: RACK, fromSlotId: FROM_SLOT, toSlotId: TO_SLOT, scope: 'crossSite' });
      const { events } = workforceRealModule.tick(state, makeCtx());
      expect(events).toEqual([
        { kind: 'topology.slotOccupancyChanged', rackId: RACK, fromSlotId: FROM_SLOT, toSlotId: TO_SLOT },
        { kind: 'assets.rackInstalled', rackId: RACK, slotId: TO_SLOT },
      ]);
    });

    test('crossRoom move completion: same event fan-out as inRoom too', () => {
      const { state } = claimedToComplete({ kind: 'move', rackId: RACK, fromSlotId: FROM_SLOT, toSlotId: TO_SLOT, scope: 'crossRoom' });
      const { events } = workforceRealModule.tick(state, makeCtx());
      expect(events).toEqual([
        { kind: 'topology.slotOccupancyChanged', rackId: RACK, fromSlotId: FROM_SLOT, toSlotId: TO_SLOT },
        { kind: 'assets.rackInstalled', rackId: RACK, slotId: TO_SLOT },
      ]);
    });
  });
});

