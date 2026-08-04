// T3.2 named tests (task-T3.2-brief.md) — real workforce reducer: atomic/
// deterministic claiming, band-then-FIFO priority, founder catch-up fatigue,
// the spendAuth authorization handshake, the exact per-kind completion
// fan-out (arch §2.10), history retention, blueprint stamping, and salary
// accrual.
//
// Hand-assembled TickContext rather than reducer.ts's makeTickContext — a
// domain test file only gets the allow-listed imports (global-constraints.md);
// @core/reducer is not one of them (same approach as verdigris.test.ts).
import { describe, expect, test } from 'vitest';
import { BALANCE } from '../balance';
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
    ...overrides,
  };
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
    const state: WorkforceState = { staff: { [skill3.id]: skill3 }, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE };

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
    const state: WorkforceState = { staff: { [staffA.id]: staffA }, queue: [pendingRepair], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE };

    const { state: next } = workforceRealModule.tick(state, makeCtx({ tick: 0 }));
    expect(next.queue[0]?.claimedBy).toBeNull();
  });
});

describe('role eligibility — electricalFitOut restricted to electrician/founder (task-B3.2-brief.md, §4.1)', () => {
  test('a technician cannot claim an electricalFitOut order', () => {
    const tech = makeStaff({ id: staffId('tech-1'), role: 'technician' });
    const order = makeOrder({ id: jobId('job-1'), payload: { kind: 'electricalFitOut', rowId: rowId('row-1') } });
    const state: WorkforceState = { staff: { [tech.id]: tech }, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE };

    const { state: next } = workforceRealModule.tick(state, makeCtx());
    expect(next.queue[0]?.claimedBy).toBeNull();
  });

  test('an electrician CAN claim an electricalFitOut order', () => {
    const electrician = makeStaff({ id: staffId('elec-1'), role: 'electrician' });
    const order = makeOrder({ id: jobId('job-1'), payload: { kind: 'electricalFitOut', rowId: rowId('row-1') } });
    const state: WorkforceState = { staff: { [electrician.id]: electrician }, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE };

    const { state: next } = workforceRealModule.tick(state, makeCtx());
    expect(next.queue[0]?.claimedBy).toBe(electrician.id);
  });

  test('the founder CAN claim an electricalFitOut order too (the generalist "do it yourself" role, §4.1)', () => {
    const founder = makeStaff({ id: staffId('founder-1'), role: 'founder' });
    const order = makeOrder({ id: jobId('job-1'), payload: { kind: 'electricalFitOut', rowId: rowId('row-1') } });
    const state: WorkforceState = { staff: { [founder.id]: founder }, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE };

    const { state: next } = workforceRealModule.tick(state, makeCtx());
    expect(next.queue[0]?.claimedBy).toBe(founder.id);
  });

  test('a technician CAN still claim every other job kind (e.g. maintenance) — the restriction is electricalFitOut-only', () => {
    const tech = makeStaff({ id: staffId('tech-1'), role: 'technician' });
    const order = makeOrder({ id: jobId('job-1'), payload: { kind: 'maintenance', targetAssetId: rackId('r1') } });
    const state: WorkforceState = { staff: { [tech.id]: tech }, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE };

    const { state: next } = workforceRealModule.tick(state, makeCtx());
    expect(next.queue[0]?.claimedBy).toBe(tech.id);
  });
});

describe('PMs never claim any job kind (task-B3.2-brief.md, §4.1)', () => {
  test('a lone PM at a site never claims a waiting job, even with no other candidate', () => {
    const pm = makeStaff({ id: staffId('pm-1'), role: 'pm' });
    const order = makeOrder({ id: jobId('job-1'), payload: { kind: 'maintenance', targetAssetId: rackId('r1') } });
    const state: WorkforceState = { staff: { [pm.id]: pm }, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE };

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
    };

    const { state: next } = workforceRealModule.tick(state, makeCtx());
    expect(next.queue.every((o) => o.claimedBy === tech.id)).toBe(true);
    expect(BALANCE.pm.extraConcurrentJobs).toBe(1); // sanity: base 1 + 1×extraConcurrentJobs = capacity 2
  });

  test('without a PM, the SAME lone tech can only claim ONE of two waiting jobs this tick', () => {
    const tech = makeStaff({ id: staffId('tech-1'), role: 'technician' });
    const orderA = makeOrder({ id: jobId('job-a'), payload: { kind: 'maintenance', targetAssetId: rackId('r1') } });
    const orderB = makeOrder({ id: jobId('job-b'), payload: { kind: 'maintenance', targetAssetId: rackId('r2') } });
    const state: WorkforceState = { staff: { [tech.id]: tech }, queue: [orderA, orderB], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE };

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
    return { state: { staff: { [founder.id]: founder }, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE }, founder, order };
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
    const state: WorkforceState = { staff: { [tech.id]: tech }, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE };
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
    return { state: { staff: { [tech.id]: tech }, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE }, JOB_ID };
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
  return { state: { staff: { [staffMember.id]: staffMember }, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE }, staffMember };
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
      ...overrides,
    };
  }

  test('a single claimed construction order emits construction.laborContributed(ticks:1) and stays in the queue (never completes/removed)', () => {
    const tech = makeStaff({ id: staffId('tech-1') });
    const order = claimedConstructionOrder({ id: jobId('job-construction-1'), claimedBy: tech.id });
    const state: WorkforceState = { staff: { [tech.id]: tech }, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE };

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
    const state: WorkforceState = { staff: { [founder.id]: founder }, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE };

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
    };

    const { events } = workforceRealModule.tick(state, makeCtx({ isCatchUp: true }));

    expect(events).toEqual([{ kind: 'construction.laborContributed', buildId: buildId('build-room-1'), ticks: 1 }]);
  });

  test('an unclaimed construction order emits nothing and is left queued', () => {
    const order = claimedConstructionOrder({ id: jobId('job-construction-1'), claimedBy: null });
    const state: WorkforceState = { staff: {}, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE };

    const { state: next, events } = workforceRealModule.tick(state, makeCtx());

    expect(events).toEqual([]);
    expect(next.queue).toEqual(state.queue);
  });

  test('advanceContinuous does not touch a construction order\'s progressTicks/dueAtTick (its progress lives entirely in construction.ts)', () => {
    const tech = makeStaff({ id: staffId('tech-1') });
    const order = claimedConstructionOrder({ id: jobId('job-construction-1'), claimedBy: tech.id });
    const state: WorkforceState = { staff: { [tech.id]: tech }, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE };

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
      const state: WorkforceState = { staff: { [tech.id]: tech }, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE };

      const { state: next, events } = workforceRealModule.tick(state, makeCtx({ selectors: selectorsWithBuildStatus('inProgress') }));

      expect(next.queue).toHaveLength(1);
      expect(next.queue[0]?.claimedBy).toBe(tech.id);
      expect(events).toEqual([{ kind: 'construction.laborContributed', buildId: buildId('build-room-1'), ticks: 1 }]);
    });

    test('a build that does not exist yet (still forming) does NOT release its crew — only an explicit status:\'complete\' does', () => {
      const tech = makeStaff({ id: staffId('tech-1') });
      const order = claimedConstructionOrder({ id: jobId('job-construction-1'), claimedBy: tech.id });
      const state: WorkforceState = { staff: { [tech.id]: tech }, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE };

      const { state: next, events } = workforceRealModule.tick(state, makeCtx({ selectors: selectorsWithBuildStatus(null) }));

      expect(next.queue).toHaveLength(1);
      expect(next.queue[0]?.claimedBy).toBe(tech.id);
      expect(events).toEqual([{ kind: 'construction.laborContributed', buildId: buildId('build-room-1'), ticks: 1 }]);
    });

    test('laborContributed emissions stop entirely once released, even across subsequent ticks', () => {
      const tech = makeStaff({ id: staffId('tech-1') });
      const order = claimedConstructionOrder({ id: jobId('job-construction-1'), claimedBy: tech.id });
      const state: WorkforceState = { staff: { [tech.id]: tech }, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE };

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
    const state: WorkforceState = { staff: {}, queue: [], history: { [SITE]: over }, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE };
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
    const state: WorkforceState = { staff: {}, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE };
    const { state: next } = workforceRealModule.applyAction(state, { kind: 'job.cancel', jobId: jobId('job-1') }, makeCtx());
    expect(next.queue).toEqual([]);
  });

  test('is a no-op for an unknown jobId', () => {
    const order = makeOrder({ id: jobId('job-1'), payload: { kind: 'maintenance', targetAssetId: rackId('r1') } });
    const state: WorkforceState = { staff: {}, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE };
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
    const state: WorkforceState = { staff: { [founder.id]: founder }, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE };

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
    };
    const state: WorkforceState = { staff: { [tech.id]: tech }, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE };

    const { state: next } = workforceRealModule.tick(state, makeCtx());
    expect(next.staff[tech.id]?.jobsCompleted).toBe(5);
  });
});

describe('salary accrual (contract-deltas.md: economy owns this, not workforce)', () => {
  test('tick() never emits an economy.spendRequested for salaries, even at a day boundary', () => {
    const founder = makeStaff({ id: staffId('founder'), role: 'founder', salaryPerDayCents: 0 });
    const tech = makeStaff({ id: staffId('tech'), role: 'technician', salaryPerDayCents: 40_000 });
    const state: WorkforceState = { staff: { [founder.id]: founder, [tech.id]: tech }, queue: [], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE };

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
    const state: WorkforceState = { staff: { [tech.id]: tech }, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE };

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
    const state: WorkforceState = { staff: { [staffMember.id]: staffMember }, queue: [soon, later], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE };
    expect(workforceRealModule.nextScheduledEventTick(state)).toBe(10);
  });

  test('nextScheduledEventTick ignores jobs with no dueAtTick yet (unclaimed/blocked)', () => {
    const unclaimed = makeOrder({ id: jobId('job-1'), payload: { kind: 'maintenance', targetAssetId: rackId('r1') } });
    const state: WorkforceState = { staff: {}, queue: [unclaimed], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE };
    expect(workforceRealModule.nextScheduledEventTick(state)).toBeNull();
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
    const state: WorkforceState = { staff: { [staffMember.id]: staffMember }, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE };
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
    const state: WorkforceState = { staff: { [founder.id]: founder }, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE };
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
    const state: WorkforceState = { staff: {}, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE };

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
    const state: WorkforceState = { staff: {}, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE };

    const { state: next, events } = workforceRealModule.applyAction(state, { kind: 'job.assignContractor', jobId: jobId('job-1') }, makeCtx());

    expect(next).toBe(state); // SAME reference back, not a content-equal copy
    expect(events).toEqual([]);
  });

  test('rejects (unchanged state, zero events) an unknown jobId', () => {
    const state: WorkforceState = { staff: {}, queue: [], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE };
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
    const state: WorkforceState = { staff: {}, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE };
    const { state: next, events } = workforceRealModule.applyAction(state, { kind: 'job.assignContractor', jobId: jobId('job-1') }, makeCtx());
    expect(next).toBe(state);
    expect(events).toEqual([]);
  });

  test('a non-repair job kind (no base $ cost) converts at zero spend — no spend request, spendAuth stays notRequired', () => {
    const order = makeOrder({ id: jobId('job-1'), payload: { kind: 'maintenance', targetAssetId: rackId('r1') } });
    const state: WorkforceState = { staff: {}, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE };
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
    const state: WorkforceState = { staff: { [pm.id]: pm }, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE };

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
    const state: WorkforceState = { staff: {}, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE };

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
    const state: WorkforceState = { staff: {}, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE };

    const { state: next } = workforceRealModule.tick(state, makeCtx());

    expect(next.queue[0]?.claimedBy).toBeNull();
    expect(next.queue[0]?.progressTicks).toBe(BALANCE.contractor.speedMultiplier);
  });

  test('claimJobs never claims a contractor job, even with idle staff at the same site', () => {
    const tech = makeStaff({ id: staffId('tech-1') });
    const order = makeOrder({ id: jobId('job-1'), payload: { kind: 'maintenance', targetAssetId: rackId('r1') }, contractor: true });
    const state: WorkforceState = { staff: { [tech.id]: tech }, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE };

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
    const state: WorkforceState = { staff: {}, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE };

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
    const state: WorkforceState = { staff: {}, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE };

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
    const state: WorkforceState = { staff: {}, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE };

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
    };
    const { state: next, events } = workforceRealModule.tick(state, makeCtx({ tick: BALANCE.contractorAutoEscalateAfterTicks + 1 }));
    expect(next.queue[0]?.contractor).toBe(true);
    expect(events).toContainEqual({ kind: 'economy.spendRequested', category: 'contractors', amountCents: 160_000, refId: 'job-1' });
  });

  test('toggle disabled: never escalates, no matter how long unclaimed', () => {
    const order = unclaimedPendingRepair({ id: jobId('job-1') });
    const state: WorkforceState = { staff: {}, queue: [order], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE };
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
    };
    expect(workforceRealModule.nextScheduledEventTick(state)).toBe(100 + BALANCE.contractorAutoEscalateAfterTicks + 2);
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
    };
    const dueTick = workforceRealModule.nextScheduledEventTick(state);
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
      workforceRealModule.nextScheduledEventTick({ staff: {}, queue: [disabled], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE }),
    ).toBeNull();

    const claimed = makeOrder({
      id: jobId('job-2'),
      payload: { kind: 'repair', targetAssetId: rackId('r1'), costCents: 80_000 },
      claimedBy: staffId('tech-1'),
      spendRequestedAtTick: 0,
    });
    expect(
      workforceRealModule.nextScheduledEventTick({
        staff: {},
        queue: [claimed],
        history: {},
        blueprints: [],
        contractorAutoEscalate: { ...ALL_FALSE_AUTO_ESCALATE, repairs: true },
      }),
    ).toBeNull();

    const alreadyContractor = makeOrder({
      id: jobId('job-3'),
      payload: { kind: 'repair', targetAssetId: rackId('r1'), costCents: 80_000 },
      contractor: true,
      spendRequestedAtTick: 0,
    });
    expect(
      workforceRealModule.nextScheduledEventTick({
        staff: {},
        queue: [alreadyContractor],
        history: {},
        blueprints: [],
        contractorAutoEscalate: { ...ALL_FALSE_AUTO_ESCALATE, repairs: true },
      }),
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
    };
    expect(workforceRealModule.nextScheduledEventTick(state)).toBeNull();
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
  });

  test('a v1 queued job (predating the contractor field) migrates to contractor: false, every other field preserved', () => {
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
      // no `contractor` field — this is exactly the v1 shape (predates task-B3.3-brief.md)
    };
    const v1State = { staff: {}, queue: [v1Order], history: {}, blueprints: [] };

    const migrated = migration?.(v1State) as WorkforceState;

    expect(migrated.queue).toEqual([{ ...v1Order, contractor: false }]);
  });

  test('an entirely missing workforce slice migrates to empty staff/queue/history/blueprints, contractorAutoEscalate all-false (save.test.ts\'s synthetic v0->v1 chaining shape)', () => {
    const migration = workforceRealModule.migrations?.[1];
    const migrated = migration?.(undefined) as WorkforceState;
    expect(migrated).toEqual({ staff: {}, queue: [], history: {}, blueprints: [], contractorAutoEscalate: ALL_FALSE_AUTO_ESCALATE });
  });
});

