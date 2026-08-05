// I2 — Level-2 tick-pipeline invariants: a 6h run over gameState.midgame,
// checked every 1000 ticks, never violates:
//  1. every occupied slot's rackId still resolves to a real rack
//  2. every placement's rackId still resolves to a real rack
//  3. the cash equation: Δcash === Δrevenue − Δpower − Δleases − Δ(tracked
//     expenses), reconstructed from economy's own accounting fields
//     (selectCashCents/selectMonthlyPL + spendThisMonthCents) — see
//     "cash equation" below for why this is exact, not a fallback, for this
//     specific (no-player-action) run.
//  4. settle depth never exceeds MAX_SETTLE_DEPTH (2) — proven by the run
//     never throwing (settle() throws unconditionally on the first cascade
//     that would exceed it, reducer.ts), not by separate instrumentation.
//  5. every incident-worthy occurrence (incident.recorded, emitted
//     alongside its primary domain event — arch §2.10) has a matching
//     incidents.feed entry.
//  6. Beta B0.2/B3.4 (§4.4): every known parts depot's stock never goes
//     negative.
//  7. Beta B3.1 (§4.5): a build's laborTicksContributed never increases
//     across a checkpoint unless a claimed 'construction'-kind workforce
//     order targeted it at either end of that checkpoint's span.
//  8. Beta B2.2 (§3.4): per site, power's own drCurtailment array never
//     holds two time-overlapping DR intervals.
//
// Invariants 6-8 are Beta additions (task-BI1-brief.md) layered onto the
// existing 1-5. Each carries an explicit non-vacuous-precondition check
// (same discipline invariant 5's own "zero incident.recorded events" guard
// already uses): gameStateMidgame's OWN fixtures already exercise 6 and 8
// for real (its claimed anchor-repair job completes mid-run and consumes a
// real part; power.tick() bootstraps a real DR schedule for every known site
// from its very first tick, no action needed) — verified below, not
// assumed. Invariant 7 needed one further construction: the midgame
// fixture's own in-flight build (construction.realistic.ts's build-room-2)
// has NO crew ever assigned to it in this run (workforce.realistic.ts's
// queue has no 'construction'-kind order at all), which only ever exercises
// the negative direction (unclaimed ⇒ frozen) — a genuinely crewed SECOND
// build (added locally below, self-consistent: a real underConstruction
// room + Build + staffed crew order, none of it riding on gameStateMidgame's
// own pre-existing cross-file room/build id mismatch — construction.
// realistic.ts's build-room-2 targets a room id that topology.realistic.ts
// never actually defines) is what proves the positive direction too.
//
// Uses catchUp() for each 1000-tick span (task-I2-brief.md: "mind the 2s
// catchup budget... use catchUp for coarse spans where the test intent
// allows") rather than 21,600 individual tick() calls — the checkpoint
// cadence itself (every 1000 ticks) is what the brief asks to verify at,
// not fine-tick resolution.
import { describe, expect, test } from 'vitest';
import type { DomainModule } from '@core/domain-module';
import type { DomainEvent } from '@core/domain-events';
import { BALANCE } from '@core/balance';
import { catchUp } from '@core/catchup';
import { FIXTURE_ROOM_BUILD_ID } from '@core/domains/__fixtures__/construction.realistic';
import { FIXTURE_SITE_ID } from '@core/domains/__fixtures__/workforce.realistic';
import type { Build } from '@core/domains/construction';
import type { DrInterval } from '@core/domains/power';
import type { Room } from '@core/domains/topology';
import type { StaffMember, WorkOrder } from '@core/domains/workforce';
import { gameStateMidgame } from '@core/fixtures/gameState.midgame';
import { buildId, jobId, roomId, staffId } from '@core/ids';
import { DOMAIN_ORDER, MAX_SETTLE_DEPTH, modules } from '@core/reducer';
import { selectCashCents, selectMonthlyPL } from '@core/selectors/economy';
import type { DomainKey, GameState } from '@core/types';

const SIX_HOURS = 6 * 3600;
const CHECKPOINT_TICKS = 1000;

// --- Beta addition: a genuinely crewed second build (invariant 7's positive
// direction — see file header) --------------------------------------------
//
// A real underConstruction room + Build + staffed 'construction' crew order,
// added directly to workforce/construction/topology state (never via a
// dispatched action, so it introduces zero capex/hire spend for the cash
// equation to reconcile — same "start already staffed" idiom
// gameState.midgame's own fixtures use for the founder). 1 technician (not
// the founder — technicians carry no isCatchUp fatigue discount,
// construction.ts's own crewRate) against BALANCE.roomBuildBaselineTicks
// (14_400) needs exactly 14_400 real ticks of labor to complete — inside
// this file's own 21_600-tick (6h) window with margin either side, so this
// build both STARTS crewed and REACHES 'complete' partway through the run,
// with genuine labor accrual to check invariant 7's positive direction
// against.
const CREWED_ROOM_ID = roomId(`${FIXTURE_SITE_ID}-bi1-crewed-room`);
const CREWED_BUILD_ID = buildId(`build-${CREWED_ROOM_ID}`);
const CREWED_STAFF_ID = staffId('staff-bi1-crew-technician');
const CREWED_JOB_ID = jobId('job-bi1-construction-crew');

function withCrewedBuild(state: GameState): GameState {
  const room: Room = {
    id: CREWED_ROOM_ID,
    siteId: FIXTURE_SITE_ID,
    acquisition: 'built', // not 'leased' — selectLeasedRooms only ever counts acquisition:'leased' && status:'active' rooms, so this never posts a daily lease charge (moot anyway while status stays 'underConstruction', but explicit)
    leasePerDayCents: 0,
    floorPositions: 0,
    status: 'underConstruction',
    openedAtTick: state.meta.tick,
    isStarterRoom: false,
    facilityFeedCapacityMW: 0,
  };
  const build: Build = {
    id: CREWED_BUILD_ID,
    targetKind: 'room',
    targetId: CREWED_ROOM_ID,
    laborTicksContributed: 0,
    baselineTicks: BALANCE.roomBuildBaselineTicks,
    startedAtTick: state.meta.tick,
    status: 'inProgress',
    dueAtTick: null,
  };
  const technician: StaffMember = {
    id: CREWED_STAFF_ID,
    name: 'BI1 Crew Technician',
    role: 'technician',
    skill: 1,
    siteId: FIXTURE_SITE_ID,
    salaryPerDayCents: BALANCE.technicianSalaryPerDayCents,
    jobsCompleted: 0,
  };
  // requiredTicks: 0 — genuinely unused for 'construction'-kind orders
  // (workforce.ts's own tickImpl special-cases this payload kind before ever
  // reading progressTicks/requiredTicks; only the crew SIGNAL — claimedBy
  // non-null, this same kind — matters, per BALANCE.laborHours.construction
  // being 0 by design).
  const crewOrder: WorkOrder = {
    id: CREWED_JOB_ID,
    siteId: FIXTURE_SITE_ID,
    payload: { kind: 'construction', targetKind: 'room', targetId: CREWED_ROOM_ID },
    priorityBand: 1,
    claimedBy: CREWED_STAFF_ID,
    progressTicks: 0,
    requiredTicks: 0,
    spendAuth: 'notRequired',
    dueAtTick: null,
    spendRequestedAtTick: null,
    contractor: false,
    partsBlocked: false,
  };

  return {
    ...state,
    topology: { ...state.topology, rooms: { ...state.topology.rooms, [CREWED_ROOM_ID]: room } },
    construction: { ...state.construction, builds: { ...state.construction.builds, [CREWED_BUILD_ID]: build } },
    workforce: {
      ...state.workforce,
      staff: { ...state.workforce.staff, [CREWED_STAFF_ID]: technician },
      queue: [...state.workforce.queue, crewOrder],
    },
  };
}

// --- Structural invariants (1) and (2) --------------------------------------

function findStructuralViolations(state: GameState): string[] {
  const violations: string[] = [];
  for (const slot of Object.values(state.topology.slots)) {
    if (slot.rackId !== null && !(slot.rackId in state.assets.racks)) {
      violations.push(`topology.slots['${slot.id}'].rackId ('${slot.rackId}') has no matching assets.racks entry`);
    }
  }
  for (const placement of Object.values(state.contracts.placements)) {
    if (!(placement.rackId in state.assets.racks)) {
      violations.push(`contracts.placements['${placement.id}'].rackId ('${placement.rackId}') has no matching assets.racks entry`);
    }
  }
  return violations;
}

// --- Cash equation (3) -------------------------------------------------------
//
// EconomyState.plHistory's OPEN (last) month entry tracks revenue/power/
// leases live, every tick/advanceContinuous call (domains/economy.ts's
// creditLiveMonth) — including the task-I2-report.md fix that made
// advanceContinuous do this too (it previously only moved cashCents,
// silently under-reporting plHistory for catch-up-jumped spans). Repair/
// maintenance/freight/contractor/capex/salary spend is tracked live in
// spendThisMonthCents (updated in the SAME state transition that debits
// cashCents, both in tick()'s economy.spendRequested handling and in
// advanceContinuous's salary posting) — NOT mirrored into plHistory until
// closeMonth() (30 days out, arch §2.9's "live current-month accumulator"),
// so spendThisMonthCents, not plHistory, is this reconciliation's expense
// source. Exact to the cent for THIS run specifically because: (a) 6h is
// far short of a month boundary (plHistory.length asserted constant below,
// so there's no month-close zeroing/re-basing to account for), and (b) this
// run dispatches zero player actions, so the one expense path this
// reconciliation can't see — rack.resell's NEGATIVE-amount credit, which
// bypasses spendThisMonthCents by design (contract-deltas.md's RESELL
// CREDIT decision) — never fires. A run that dispatched actions (capex
// purchases, resells) would need to also track those via
// economy.spendAuthorized/economy.spendRejected events or exclude them.
interface EconomySnapshot {
  cashCents: number;
  plHistoryLength: number;
  revenueCents: number;
  powerCents: number;
  leasesCents: number;
  trackedExpenseCents: number;
}

function snapshotEconomy(state: GameState): EconomySnapshot {
  const plHistory = selectMonthlyPL(state);
  const openMonth = plHistory[plHistory.length - 1];
  const spend = state.economy.spendThisMonthCents;
  return {
    cashCents: selectCashCents(state),
    plHistoryLength: plHistory.length,
    revenueCents: openMonth?.revenueCents ?? 0,
    powerCents: openMonth?.powerCents ?? 0,
    leasesCents: openMonth?.leasesCents ?? 0,
    trackedExpenseCents: spend.repairs + spend.maintenance + spend.freight + spend.contractors + spend.capex + spend.salaries,
  };
}

function assertCashEquation(before: EconomySnapshot, after: EconomySnapshot): void {
  expect(after.plHistoryLength).toBe(before.plHistoryLength); // no month boundary crossed this chunk — see file header
  const expectedDeltaCents =
    after.revenueCents - before.revenueCents - (after.powerCents - before.powerCents) - (after.leasesCents - before.leasesCents) -
    (after.trackedExpenseCents - before.trackedExpenseCents);
  const actualDeltaCents = after.cashCents - before.cashCents;
  expect(actualDeltaCents).toBe(expectedDeltaCents);
  expect(Number.isNaN(after.cashCents)).toBe(false);
}

// --- Parts stock never negative (6) ------------------------------------------

function findPartsStockViolations(state: GameState): string[] {
  const violations: string[] = [];
  for (const [site, depot] of Object.entries(state.workforce.parts)) {
    if (depot.stock < 0) violations.push(`workforce.parts['${site}'].stock is negative (${String(depot.stock)})`);
  }
  return violations;
}

// --- No build progress without labor (7) -------------------------------------

// The set of build target ids (stringified RoomId|SiteId) with an actively
// claimed 'construction'-kind workforce order right now — the one thing
// construction.ts's own crewRate/selectConstructionCrew actually reads
// (selectors/workforce.ts's selectConstructionCrew), reconstructed here
// directly off the plain queue array rather than through ctx.selectors
// (this file has no TickContext to hand it — same "read the plain state
// shape directly" precedent replay.test.ts's own scriptedPlaythrough uses
// for racks/rows/offers).
function crewedBuildTargetIds(state: GameState): Set<string> {
  const targets = new Set<string>();
  for (const order of state.workforce.queue) {
    if (order.payload.kind === 'construction' && order.claimedBy !== null) {
      targets.add(String(order.payload.targetId));
    }
  }
  return targets;
}

// Checked once per checkpoint against BOTH ends of the span (before ∪
// after): a build that completes partway through a checkpoint has its crew
// released the tick after completion (workforce.ts's own step 0.5, task-B3.1
// fix round 1), so "crewed at the START of this checkpoint" alone would miss
// a build that ONLY gets assigned crew partway through (not this run's own
// scenario, but not something this check should assume never happens
// elsewhere); "crewed at the END" alone would miss the mirror case (crewed
// at the start, released before the end). The union is the correct, safe
// check either way.
function findBuildProgressViolations(before: GameState, after: GameState): string[] {
  const violations: string[] = [];
  const crewedBefore = crewedBuildTargetIds(before);
  const crewedAfter = crewedBuildTargetIds(after);

  for (const [id, afterBuild] of Object.entries(after.construction.builds)) {
    const beforeLabor = before.construction.builds[id as keyof typeof before.construction.builds]?.laborTicksContributed ?? 0;
    if (afterBuild.laborTicksContributed <= beforeLabor) continue;

    const target = String(afterBuild.targetId);
    if (!crewedBefore.has(target) && !crewedAfter.has(target)) {
      violations.push(
        `construction.builds['${id}'] gained labor (${String(beforeLabor)} -> ${String(afterBuild.laborTicksContributed)}) with no claimed 'construction' crew order targeting '${target}' at either end of this checkpoint`,
      );
    }
  }
  return violations;
}

// --- DR intervals disjoint per site (8) --------------------------------------

// power.ts's own PowerState comment documents the design invariant directly
// ("Holds AT MOST one entry per known site at all times") — this checks the
// STRONGER, more literal reading ("disjoint", task-BI1-brief.md verbatim):
// pairwise time-overlap across whatever entries a site actually has, rather
// than just trusting the count-<=1 design note; a regression that let two
// entries coexist for one site would still be caught here even if it somehow
// didn't also violate the count invariant.
function findDrOverlapViolations(state: GameState): string[] {
  const bySite = new Map<string, DrInterval[]>();
  for (const interval of state.power.drCurtailment) {
    const list = bySite.get(interval.siteId) ?? [];
    list.push(interval);
    bySite.set(interval.siteId, list);
  }

  const violations: string[] = [];
  for (const [site, intervals] of bySite) {
    const sorted = [...intervals].sort((a, b) => a.startTick - b.startTick);
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1];
      const cur = sorted[i];
      if (!prev || !cur) continue;
      if (cur.startTick < prev.startTick + prev.durationTicks) {
        violations.push(
          `power.drCurtailment: site '${site}' has overlapping DR intervals ('${prev.id}' [${String(prev.startTick)},${String(prev.startTick + prev.durationTicks)})` +
            ` and '${cur.id}' [${String(cur.startTick)},${String(cur.startTick + cur.durationTicks)}))`,
        );
      }
    }
  }
  return violations;
}

// --- Incident-feed coverage (5) ----------------------------------------------

interface RecordedKey {
  incidentKind: string;
  refId: string;
}

function isIncidentRecorded(event: DomainEvent): event is Extract<DomainEvent, { kind: 'incident.recorded' }> {
  return event.kind === 'incident.recorded';
}

// Wraps every domain's tick/applyEvent to capture incident.recorded events
// as they flow through, without altering behavior — same registry-injection
// seam reducer.ts's tick()/apply() (T5.1) and catchup.ts's catchUp() (T5.2)
// use for testability, reused here for observation rather than substitution.
function buildIncidentObservingRegistry(recorded: RecordedKey[]): typeof modules {
  function wrap<K extends DomainKey>(key: K): DomainModule<GameState[K]> {
    const real = modules[key];
    return {
      ...real,
      tick: (state, ctx) => {
        const result = real.tick(state, ctx);
        for (const event of result.events) {
          if (isIncidentRecorded(event)) recorded.push({ incidentKind: event.incidentKind, refId: event.refId });
        }
        return result;
      },
      applyEvent: (state, event, ctx) => {
        const result = real.applyEvent(state, event, ctx);
        for (const emitted of result.events) {
          if (isIncidentRecorded(emitted)) recorded.push({ incidentKind: emitted.incidentKind, refId: emitted.refId });
        }
        return result;
      },
    };
  }
  return Object.fromEntries(DOMAIN_ORDER.map((key) => [key, wrap(key)])) as typeof modules;
}

// At least one feed entry per (kind, refId) that was ever recorded — not a
// 1:1 count match. incidents.ts's own dedupe rule (domains/incidents.ts:
// "an already-ACTIVE incident with the same key is never duplicated by a
// repeat incident.recorded") means a SECOND recorded event for a still-open
// incident is a legitimate no-op, not a missed feed entry.
function findMissingFeedEntries(recorded: readonly RecordedKey[], feed: readonly { kind: string; refId: string }[]): string[] {
  const missing: string[] = [];
  const checked = new Set<string>();
  for (const { incidentKind, refId } of recorded) {
    const key = `${incidentKind}:${refId}`;
    if (checked.has(key)) continue;
    checked.add(key);
    const hasFeedEntry = feed.some((entry) => entry.kind === incidentKind && entry.refId === refId);
    if (!hasFeedEntry) missing.push(key);
  }
  return missing;
}

// Flake hardening (task-BI1-brief.md added scope): this file's own 6h-
// simulation case was the recurring (~1-in-3 FULL-suite runs) transient
// failure — it carries NO explicit per-test timeout, so it inherits
// vitest's 5_000ms default (vitest.config.ts sets no override). The run
// itself does real work every one of the 22 catchUp() checkpoints (each
// wraps EVERY domain's tick/applyEvent via buildIncidentObservingRegistry,
// on top of catchUp()'s own event-jump loop) — comfortably under 5s in
// isolation, but under parallel-worker CPU contention (many integration
// files' own heavy runs — replay.test.ts's ~500-action script,
// power-catchup.test.ts's multi-thousand-tick fine loops, etc. — all
// competing for the same CPU cores) it can occasionally cross that default
// budget with no correctness issue at all, exactly the flake profile
// reported (never reproduces in isolation, only under full-suite load).
// Fixed the same way replay.test.ts's own multi-thousand-action script
// already is (that file's two describe blocks each carry `{ timeout:
// 30_000 }`) — an explicit, generous per-suite timeout budget for the one
// genuinely long-running case, not a blind global bump that would mask a
// real hang anywhere else in the suite.
describe('tick-pipeline invariants over a 6h midgame run (checked every 1000 ticks)', { timeout: 30_000 }, () => {
  test('no invariant violation across the full 6h run', () => {
    const recorded: RecordedKey[] = [];
    const registry = buildIncidentObservingRegistry(recorded);

    const initialState = withCrewedBuild(gameStateMidgame);
    let state = initialState;
    let economyBefore = snapshotEconomy(state);
    let elapsed = 0;

    // MAX_SETTLE_DEPTH (reducer.ts) — referenced so this test breaks loudly
    // if that constant ever changes without this file being revisited, not
    // used as a runtime spy target (see file header on why "never throws"
    // is itself the depth-2 proof).
    expect(MAX_SETTLE_DEPTH).toBe(2);

    expect(() => {
      while (elapsed < SIX_HOURS) {
        const before = state;
        const span = Math.min(CHECKPOINT_TICKS, SIX_HOURS - elapsed);
        state = catchUp(state, span, registry).state;
        elapsed += span;

        const structuralViolations = findStructuralViolations(state);
        expect(structuralViolations).toEqual([]);

        const economyAfter = snapshotEconomy(state);
        assertCashEquation(economyBefore, economyAfter);
        economyBefore = economyAfter;

        const partsViolations = findPartsStockViolations(state);
        expect(partsViolations).toEqual([]);

        const buildProgressViolations = findBuildProgressViolations(before, state);
        expect(buildProgressViolations).toEqual([]);

        const drViolations = findDrOverlapViolations(state);
        expect(drViolations).toEqual([]);
      }
    }).not.toThrow(); // the definitive settle-depth-never-exceeds-2 proof (invariant 4)

    expect(state.meta.tick - gameStateMidgame.meta.tick).toBe(SIX_HOURS);

    // Non-vacuous preconditions for invariants 6-8 (same "fails loudly, not
    // silently vacuous" discipline invariant 5's own zero-incidents guard
    // below already uses — task-BI1-brief.md's own explicit warning: a span
    // with no DR interval/build labor/parts consumption would pass
    // disjointness/no-progress-without-labor/non-negative-stock trivially).
    // Checked against the FINAL state rather than a running flag: both
    // workforce.parts entries and power.drCurtailment entries are, by
    // design, never removed once created (a depot persists once touched;
    // drCurtailment always carries forward or replaces a site's one entry,
    // never drops it to zero) — so "populated in the final state" and
    // "populated at some point during the run" are the same fact here.
    if (Object.keys(state.workforce.parts).length === 0) {
      throw new Error(
        'test sanity check failed: workforce.parts never had a single populated depot across the whole 6h run — invariant 6 would pass vacuously. gameStateMidgame\'s own claimed anchor-repair job (FIXTURE_JOB_REPAIR_ANCHOR_ID) is expected to complete mid-run and consume exactly 1 part, materializing a depot entry — the fixture/run needs adjusting, not this assertion removed.',
      );
    }
    if (state.power.drCurtailment.length === 0) {
      throw new Error(
        'test sanity check failed: power.drCurtailment was empty at the end of the 6h run — invariant 8 would pass vacuously. power.tick() is expected to bootstrap a real DR schedule for every known site from its very first tick, well within the fine-resolution window — the fixture/run needs adjusting, not this assertion removed.',
      );
    }
    const crewedBuildFinal = state.construction.builds[CREWED_BUILD_ID];
    if (!crewedBuildFinal || crewedBuildFinal.laborTicksContributed <= 0) {
      throw new Error(
        'test sanity check failed: the deliberately-crewed build never accrued any labor at all across the whole 6h run — invariant 7\'s POSITIVE direction (progress genuinely correlates with an assigned crew) would never be exercised, only the negative (unclaimed ⇒ frozen) direction the orphan fixture build already proves for free.',
      );
    }
    // The positive direction, made concrete: the crewed build actually
    // reaches completion inside this window (14_400 ticks of labor needed,
    // 21_600 available) — not just "some nonzero delta happened once".
    expect(crewedBuildFinal.status).toBe('complete');
    // The negative direction, made concrete: the fixture's OWN pre-existing,
    // never-crewed build (construction.realistic.ts's build-room-2) stayed
    // completely frozen the entire run — proving findBuildProgressViolations
    // isn't just passing because nothing in construction.builds ever changed
    // at all.
    const orphanBuildFinal = state.construction.builds[FIXTURE_ROOM_BUILD_ID];
    const orphanBuildInitial = gameStateMidgame.construction.builds[FIXTURE_ROOM_BUILD_ID];
    expect(orphanBuildFinal?.laborTicksContributed).toBe(orphanBuildInitial?.laborTicksContributed);

    const missingFeedEntries = findMissingFeedEntries(recorded, state.incidents.feed);
    expect(missingFeedEntries).toEqual([]);
    // Sanity: the run actually exercised the incident-recording path at
    // least once — otherwise invariant 5 would pass vacuously. midgame's
    // assets fixture ships a scheduled rack failure (assets.realistic.ts's
    // RACK_AC1_3_SCHEDULED_FAILURE, dueTick 14_400 — inside this 21_600-tick
    // window from meta.tick 5_000... note the fixture's dueTick is an
    // absolute tick authored independently of midgame's own "now"; whether
    // it actually fires this run depends on hazard rolls / due-tick timing
    // that may or may not land inside the window, so this asserts on
    // whatever the real (possibly zero) count is via the >0 check below
    // rather than a specific expected count.
    if (recorded.length === 0) {
      throw new Error(
        'test sanity check failed: zero incident.recorded events fired across the whole 6h run — invariant 5 would pass vacuously; the run/fixture needs adjusting, not this assertion removed.',
      );
    }
  });
});
