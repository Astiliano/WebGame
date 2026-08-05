// Milestone detection + tutorial-step state (arch §1.2, design §2/§6.6,
// task-T6.3-brief.md). A pure tick-poll domain: every milestone/tutorial
// transition is detected by polling OTHER domains' selectors each tick()
// call (never by reacting to their events — arch §1.2) and comparing
// against "already recorded" state, so it needs no scheduled catch-up
// jumps (`nextScheduledEventTick: null`) and no continuous-quantity
// aggregation (`advanceContinuous` is identity). During long no-event
// catch-up spans the scheduler only calls `advanceContinuousAll`
// (identity here), so a milestone that became true mid-span isn't
// detected until the next real `tick()` call (a discrete-event tick
// during catch-up, or the final live tick after it) — accepted per this
// task's brief ("milestones firing one-tick-late post-catchup").
import type { MilestoneKind } from '../domain-types';
import type { DomainModule, TickContext } from '../domain-module';
import type { DomainEvent } from '../domain-events';

export type TutorialStep = 'acceptStarterContract' | 'dragToRack' | 'tripBreaker' | 'buyEv2' | 'placeSecond' | 'done';

export interface ProgressionState {
  milestones: Record<MilestoneKind, number | null>; // tick first reached, or null if not yet
  tutorialStep: TutorialStep;
}

export function initialProgressionState(): ProgressionState {
  return {
    milestones: {
      firstContractRevenue: null,
      firstRackPost: null,
      firstPreventedFailure: null,
      firstMillionMonth: null,
      firstMegawatt: null,
      fiveNines: null,
      threeSites: null,
      firstSiteConstruction: null,
      // 1.0 C0.2 additions — see MILESTONE_CHECKS below for why these are
      // hardcoded-false today.
      secondSiteOnline: null,
      firstFiberLink: null,
      firstDistributedContract: null,
      fleetCommandUnlocked: null,
    },
    tutorialStep: 'acceptStarterContract',
  };
}

// No day-1 action kinds (task-T6.3-brief.md: "append nothing to
// ACTION_OWNER — no actions"). Progression is detection-only; nothing
// dispatches into it directly.
export type ProgressionAction = never;

// --- Milestone detection --------------------------------------------------
//
// Each check reads ONLY via ctx.selectors/ctx.prevState (never another
// domain's reducer file — arch §2.2) and answers "is this milestone's
// condition true right now". The tick loop below only calls a check while
// that milestone is still unrecorded (milestones[kind] === null), which is
// what gives "emits milestone.reached exactly once per save" for free —
// no separate 0->1 edge-tracking state is needed since every condition
// here is monotonic (once true, these never revert to false).
type MilestoneCheck = (ctx: TickContext) => boolean;

const MILESTONE_CHECKS: Record<MilestoneKind, MilestoneCheck> = {
  // First rack ever posted (installed + online). No "list all racks"
  // selector exists (assets.ts only exposes selectOnlineRacksInRoom(s,
  // roomId)); alpha's only reachable room is the starter room
  // (selectStarterRoom is global, not per-site — same limitation
  // economy.ts's T4.3 already documented/worked around), so that's the
  // one this reads.
  firstRackPost: (ctx) => {
    const room = ctx.selectors.topology.selectStarterRoom(ctx.prevState);
    if (!room) return false;
    return ctx.selectors.assets.selectOnlineRacksInRoom(ctx.prevState, room.id).length > 0;
  },

  // 0->1 transition, summed across every site (task-T6.3-brief.md: "across
  // ALL sites via selectAllSiteIds") — a fleet-wide "has this EVER
  // happened anywhere" milestone, not per-site. selectPreventedFailureCount
  // currently returns the same domain-wide counter regardless of siteId
  // (alpha is single-site, assets.ts's own doc comment), so this sums to
  // exactly that one value today; once a true per-site split lands this
  // still sums correctly across the whole fleet.
  firstPreventedFailure: (ctx) => {
    const total = ctx.selectors.topology
      .selectAllSiteIds(ctx.prevState)
      .reduce((sum, siteId) => sum + ctx.selectors.assets.selectPreventedFailureCount(ctx.prevState, siteId), 0);
    return total >= 1;
  },

  // Any site's total (IT + facility) draw reaches 1 MW.
  firstMegawatt: (ctx) =>
    ctx.selectors.topology.selectAllSiteIds(ctx.prevState).some((siteId) => ctx.selectors.power.selectSiteDraw(ctx.prevState, siteId) >= 1),

  // Real revenue-ever-earned > 0 (task-T6.3-brief.md: "use trailing
  // revenue", not a cash-balance proxy — cash also falls with opex/capex,
  // so it wouldn't reliably signal "first revenue ever"). NOT
  // selectTrailing30dRevenueCents: that field (economy.ts) is a once-a-
  // month SNAPSHOT — written only by closeMonth(), off the JUST-CLOSED
  // month's totals — not a continuously-updated rolling window, despite
  // its name. Reading it here would leave this milestone permanently
  // `null` for an entire month even after real contract revenue has been
  // accruing since tick 1 (confirmed: a starter-contract accept+assign at
  // game start still shows `firstContractRevenue: null` a full in-game
  // hour later, cash climbing the whole time) — exactly backwards for a
  // milestone named "FIRST contract revenue". `plHistory`'s own last entry
  // is the correct live signal (economy.ts note 1: "continuously updated
  // by creditLiveMonth every tick/day-boundary"), so this reads that
  // instead — the same fix bot-player.ts's own DayTraceEntry needed for
  // the identical reason (I5 balance-sim harness, task-I5-brief.md).
  firstContractRevenue: (ctx) => {
    const history = ctx.selectors.economy.selectMonthlyPL(ctx.prevState);
    const openMonth = history[history.length - 1];
    return openMonth !== undefined && openMonth.revenueCents > 0;
  },

  // Latest (open, in-progress) month's revenue line reaches $1,000,000.
  firstMillionMonth: (ctx) => {
    const history = ctx.selectors.economy.selectMonthlyPL(ctx.prevState);
    const latest = history[history.length - 1];
    return latest !== undefined && latest.revenueCents >= 100_000_000;
  },

  // Real detection (selectAllSiteIds exists and is exact), but alpha is
  // single-site (global-constraints.md) — this is checked every tick like
  // any other milestone, it just never actually evaluates true within
  // alpha's reachable content. Not a stub: the code is correct for
  // whenever multi-site content exists.
  threeSites: (ctx) => ctx.selectors.topology.selectAllSiteIds(ctx.prevState).length >= 3,

  // No selector exposes a fleet- or site-wide uptime percentage — the only
  // uptime-shaped selector is contracts' selectIsSLAHealthy(s,
  // contractId), which checks ONE contract's actual uptime against THAT
  // contract's own required threshold (whatever offer.slaUptimePct is),
  // not a raw "99.999% fleet-wide" figure. Structurally present in
  // MilestoneKind/ProgressionState; never fires in alpha (task-T6.3-brief.md).
  fiveNines: () => false,

  // No action or selector exists anywhere for constructing a NEW SITE —
  // topology's only construction-shaped action is room.build (within an
  // EXISTING site); multi-site is a post-alpha unlock (global-
  // constraints.md: alpha ships exactly 1 site). Structurally present;
  // never fires in alpha.
  firstSiteConstruction: () => false,

  // 1.0 C0.2 (task-C0.2-brief.md's milestones1_0 table row): these 4 kinds
  // are landed here ONLY as MilestoneKind entries + this structural
  // placeholder shape — real detection (a second site reaching 'active'
  // status, a fiber link finishing construction, a distributed-training/
  // geo-inference contract's first placement, Fleet Command's unlock gate)
  // is explicitly C6.6's task, not this one's (task-C0.2-brief.md: "you
  // land only the kinds + any MILESTONE_CHECKS placeholder shape the
  // existing pattern requires"). Same hardcoded-false precedent as
  // firstSiteConstruction/fiveNines above — structurally present, never
  // fires until C6.6 replaces these bodies with real selector reads.
  secondSiteOnline: () => false,
  firstFiberLink: () => false,
  firstDistributedContract: () => false,
  fleetCommandUnlocked: () => false,
};

// Stable, deterministic order (object literal declaration order — JS
// guarantees string-keyed insertion order) even though detection order
// has no gameplay effect here (each check is independent and side-effect
// free); consistent with this codebase's general iteration-order discipline.
const MILESTONE_KINDS = Object.keys(MILESTONE_CHECKS) as MilestoneKind[];

function detectMilestones(state: ProgressionState, ctx: TickContext): { state: ProgressionState; events: DomainEvent[] } {
  const events: DomainEvent[] = [];
  let milestones = state.milestones;

  for (const kind of MILESTONE_KINDS) {
    if (milestones[kind] !== null) continue; // already recorded — never re-fires (no double-fire)
    if (!MILESTONE_CHECKS[kind](ctx)) continue;

    if (milestones === state.milestones) milestones = { ...state.milestones };
    milestones[kind] = ctx.tick;
    events.push({ kind: 'milestone.reached', milestone: kind });
  }

  if (milestones === state.milestones) return { state, events };
  return { state: { ...state, milestones }, events };
}

// --- Tutorial-step advancement --------------------------------------------
//
// One step transition evaluated per tick() call, off the SAME kind of
// selector polls as milestone detection (task-T6.3-brief.md: "off the
// same selector polls"). If a step's condition is already true again on
// the very next tick (e.g. the shared acceptStarterContract/dragToRack
// signal below), it advances again next call — a natural 1-tick-apart
// cascade, not a multi-step jump within one tick() call.
const TUTORIAL_SEQUENCE: readonly TutorialStep[] = ['acceptStarterContract', 'dragToRack', 'tripBreaker', 'buyEv2', 'placeSecond', 'done'];

type TutorialAdvanceCheck = (ctx: TickContext) => boolean;

// contracts.ts's frozen selector surface has no "any active contract"
// listing/count (only lookups by an already-known contractId, or
// selectActivePlacements/selectBoardOffers) — task-T6.3-report.md
// documents this as an accepted interim limitation. selectActivePlacements
// length > 0 is used as the closest available signal for BOTH
// acceptStarterContract and dragToRack's advance conditions: a placement
// can't exist without an antecedent accepted contract, so this is sound,
// just coarser-grained than a true "contract accepted" signal — worst
// case the tutorial advances through both steps a tick apart instead of
// holding at dragToRack for a full tick first.
const hasAnyPlacement: TutorialAdvanceCheck = (ctx) => ctx.selectors.contracts.selectActivePlacements(ctx.prevState).length > 0;

const TUTORIAL_ADVANCE: Record<Exclude<TutorialStep, 'done'>, TutorialAdvanceCheck> = {
  acceptStarterContract: hasAnyPlacement,
  dragToRack: hasAnyPlacement,
  tripBreaker: (ctx) => {
    const room = ctx.selectors.topology.selectStarterRoom(ctx.prevState);
    if (!room) return false;
    return ctx.selectors.topology
      .selectRowsInRoom(ctx.prevState, room.id)
      .some((row) => ctx.selectors.power.selectBreakerTripped(ctx.prevState, row.id));
  },
  buyEv2: (ctx) =>
    ctx.selectors.topology
      .selectAllSiteIds(ctx.prevState)
      .some((siteId) => ctx.selectors.verdigris.selectTierAtLeast(ctx.prevState, siteId, 1)),
  placeSecond: (ctx) => ctx.selectors.contracts.selectActivePlacements(ctx.prevState).length >= 2,
};

function advanceTutorial(step: TutorialStep, ctx: TickContext): TutorialStep {
  if (step === 'done') return step;
  if (!TUTORIAL_ADVANCE[step](ctx)) return step;
  const index = TUTORIAL_SEQUENCE.indexOf(step);
  return TUTORIAL_SEQUENCE[index + 1] ?? 'done';
}

export const progressionRealModule: DomainModule<ProgressionState> = {
  initial: initialProgressionState,

  tick(state, ctx) {
    const { state: afterMilestones, events } = detectMilestones(state, ctx);
    const nextTutorialStep = advanceTutorial(afterMilestones.tutorialStep, ctx);
    if (nextTutorialStep === afterMilestones.tutorialStep) {
      return { state: afterMilestones, events };
    }
    return { state: { ...afterMilestones, tutorialStep: nextTutorialStep }, events };
  },

  // ProgressionAction is `never` — nothing ever dispatches into this domain.
  applyAction: (state) => ({ state, events: [] }),

  // milestone.reached is EMITTED (and, per EVENT_OWNER, routed back to
  // progression in the same settle pass) by tick() above, which already
  // wrote the milestone's tick directly into state. This is a no-op
  // passthrough — same pattern as verdigris.ts's applyEvent for its own
  // verdigris.trialExpired: the event exists for OTHER domains'/UI's
  // future consumption (e.g. an achievement toast), not self-reprocessing.
  applyEvent: (state) => ({ state, events: [] }),

  // Pure tick-poll domain — nothing to schedule a jump to.
  nextScheduledEventTick: () => null, // task-BI0: (state, now) contract widened; unused params, always null

  // Identity (task-T6.3-brief.md) — see file header for the accepted
  // "one tick late post-catchup" consequence.
  advanceContinuous: (state) => state,

  // global-constraints.md save-migration mechanism: v2 -> v3 (1.0 C0.2)
  // fills the 4 new MilestoneKind entries (secondSiteOnline, firstFiberLink,
  // firstDistributedContract, fleetCommandUnlocked) with null on a v2
  // slice's milestones record — a v2 save predates these kinds entirely and
  // never recorded any of them (they're all hardcoded-false/unreachable
  // pending C6.6 regardless, so null is also simply correct: "not yet
  // reached").
  migrations: {
    // `prev` typed `| undefined` (not just cast) — save.test.ts's synthetic
    // v0->v1 chaining test feeds a partial save missing whole domain keys
    // entirely, same defensive shape workforce.ts's own migrations[1]
    // already uses for the identical reason.
    2: (prev: unknown): ProgressionState => {
      const v2 = prev as
        | (Omit<ProgressionState, 'milestones'> & {
            milestones?: Omit<ProgressionState['milestones'], 'secondSiteOnline' | 'firstFiberLink' | 'firstDistributedContract' | 'fleetCommandUnlocked'>;
          })
        | undefined;
      return {
        ...(v2 as ProgressionState),
        milestones: {
          ...v2?.milestones,
          secondSiteOnline: null,
          firstFiberLink: null,
          firstDistributedContract: null,
          fleetCommandUnlocked: null,
        },
      } as ProgressionState;
    },
  },
};
