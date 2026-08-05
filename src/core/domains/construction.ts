// Room/site build progress state machine (arch §1.2). Real reducer body
// (task-B3.1-brief.md) — Build creation is a next-tick poll of topology
// state (no buildStarted event, no topology.ts edit — Track 1's file stays
// untouched): any `underConstruction` room lacking a Build gets one, id
// `build-<roomId>`, deterministic. Crew-scaling duration formula (arch/design
// §4.5, brief verbatim): requiredEffectiveTicks = baselineTicks ÷
// min(crew^crewScalingExponent × toolMult × pmBonus, 1/crewScalingFloor).
// toolMult/pmBonus don't exist yet (B1.2/B3.2 land them later) — hardcoded
// to 1.0 via named seam constants below so those tasks find exactly what to
// replace.
import type { BuildId, RoomId, SiteId } from '../ids';
import { buildId } from '../ids';
import { BALANCE } from '../balance';
import type { DomainEvent } from '../domain-events';
import type { DomainModule, TickContext } from '../domain-module';
import { logger } from '../log';

export interface Build {
  id: BuildId;
  targetKind: 'room' | 'site';
  targetId: RoomId | SiteId;
  laborTicksContributed: number;
  baselineTicks: number;
  startedAtTick: number;
  status: 'inProgress' | 'complete';
  // Plan-level extension (task-B3.1-brief.md, same convention as workforce's
  // WorkOrder.dueAtTick / contracts'/economy's own absolute due-tick fields):
  // ABSOLUTE tick this build is next projected to complete at its current
  // crew, recomputed every tick()/advanceContinuous call that observes
  // progress (crew can change tick-to-tick as staff are (re)assigned). null
  // when no crew is assigned (no projection possible). Required because
  // nextScheduledEventTick(state) takes no ctx/selectors — it cannot compute
  // a crew-dependent projection live, so the projection must be precomputed
  // and stored, exactly like every other domain's catch-up scheduler hook.
  dueAtTick: number | null;
}

export interface ConstructionState {
  builds: Record<BuildId, Build>;
}

export function initialConstructionState(): ConstructionState {
  return { builds: {} };
}

// No action kinds are owned by construction (ACTION_OWNER's construction
// region, reducer.ts, stays empty) — Build creation is a next-tick poll of
// topology state, not a player-dispatched action.
export type ConstructionAction = never;

// ============================================================================
// Real reducer body (task-B3.1-brief.md)
// ============================================================================

const TOOL_MULTIPLIER_SEAM = 1.0; // seam for B1.2's real construction tool multiplier

// Pure crew-scaling curve (brief verbatim, §4.5) — exported so
// selectors/construction.ts's selectBuildProgress can reuse the identical
// formula rather than re-deriving it. `pmBonus` defaults to 1.0 (task-B3.2
// replacement for the former hardcoded PM_BONUS_SEAM) so this pure
// function's own direct unit tests (construction.test.ts's crew-scaling-
// curve describe block, which only exercises the crew term) keep calling it
// with 2 args unchanged; the two REAL call sites below (progressAndComplete-
// Builds/advanceContinuousImpl) always pass the real value.
export function computeRequiredEffectiveTicks(baselineTicks: number, crew: number, pmBonus = 1.0): number {
  if (crew <= 0) return Infinity; // no crew ⇒ never completes ("no-crew build makes no progress")
  const rawMultiplier = Math.pow(crew, BALANCE.crewScalingExponent) * TOOL_MULTIPLIER_SEAM * pmBonus;
  const cappedMultiplier = Math.min(rawMultiplier, 1 / BALANCE.crewScalingFloor);
  return baselineTicks / cappedMultiplier;
}

// Resolves a Build's target down to the SiteId its PM roster lives at
// (task-B3.2-brief.md): targetKind 'site' already IS a SiteId; targetKind
// 'room' needs one topology hop (the same selectSiteForRoom hop workforce.ts's
// own stampBlueprintAction already uses). null only if topology has no
// record of the room at all (shouldn't happen structurally — a Build is only
// ever created for a real topology room, createMissingBuilds below — kept
// defensive rather than throwing); pmBonus falls back to the no-PM baseline
// (1.0) in that case, same as "no crew assigned" falls back to 0 progress
// rather than crashing.
function siteIdForBuild(build: Build, ctx: TickContext): SiteId | null {
  return build.targetKind === 'site' ? (build.targetId as SiteId) : ctx.selectors.topology.selectSiteForRoom(ctx.prevState, build.targetId as RoomId);
}

function pmBonusForBuild(build: Build, ctx: TickContext): number {
  const site = siteIdForBuild(build, ctx);
  return site === null ? 1 : ctx.selectors.workforce.selectPmBonusForSite(ctx.prevState, site);
}

function deriveBuildId(targetId: RoomId | SiteId): BuildId {
  return buildId(`build-${String(targetId)}`);
}

// crew.length === 0 -> rate 0 (no progress). Live (non-catchup): full rate
// regardless of role. Catch-up: full rate UNLESS every assigned crew member
// is the founder, in which case the founder-fatigue multiplier applies
// (§4.1) — same effectiveness hit every other founder-worked job takes
// during catch-up (ctx.balance.founderOfflineEffectiveness). Using max-like
// "any non-founder-or-non-catchup crew member keeps it at full rate" here
// (rather than summing per crew member) is what keeps crew SIZE affecting
// only the requiredEffectiveTicks threshold above, never the per-tick
// accrual rate — see workforce.ts's own construction-crew-signal comment for
// why: emitting/accruing more than 1 tick of labor per real tick would
// double-count the crew-scaling benefit already applied to the threshold.
function crewRate(crew: readonly { role: string }[], ctx: TickContext): number {
  if (crew.length === 0) return 0;
  if (!ctx.isCatchUp) return 1;
  return crew.some((member) => member.role !== 'founder') ? 1 : ctx.balance.founderOfflineEffectiveness;
}

function createMissingBuilds(state: ConstructionState, ctx: TickContext): ConstructionState {
  let builds = state.builds;
  let changed = false;

  for (const site of ctx.selectors.topology.selectAllSiteIds(ctx.prevState)) {
    for (const room of ctx.selectors.topology.selectRoomsForSite(ctx.prevState, site)) {
      if (room.status !== 'underConstruction') continue;
      const id = deriveBuildId(room.id);
      if (builds[id]) continue; // already created — next-tick poll fires exactly once per room

      const build: Build = {
        id,
        targetKind: 'room',
        targetId: room.id,
        laborTicksContributed: 0,
        baselineTicks: BALANCE.roomBuildBaselineTicks,
        startedAtTick: ctx.tick,
        status: 'inProgress',
        dueAtTick: null, // no crew observed yet — next tick's progress step recomputes once staffed
      };
      builds = { ...builds, [id]: build };
      changed = true;
      logger.debug('construction', { buildId: String(id), roomId: String(room.id) }, 'build created', ctx.tick);
    }
  }

  return changed ? { ...state, builds } : state;
}

// Progresses dueAtTick projections and fires construction.completed for any
// build whose accumulated labor has met its crew-adjusted threshold.
// laborTicksContributed itself is NOT updated here — that's
// applyEventImpl's job, driven by workforce's construction.laborContributed
// (arch §2.10 construction row: "workforce emits; construction.applyEvent
// accrues; construction.tick decides completion").
function progressAndCompleteBuilds(state: ConstructionState, ctx: TickContext): { state: ConstructionState; events: DomainEvent[] } {
  const events: DomainEvent[] = [];
  let builds = state.builds;
  let changed = false;

  for (const build of Object.values(state.builds)) {
    if (build.status !== 'inProgress') continue;

    const crew = ctx.selectors.workforce.selectConstructionCrew(ctx.prevState, build.targetId);
    const pmBonus = pmBonusForBuild(build, ctx);
    const requiredEffectiveTicks = computeRequiredEffectiveTicks(build.baselineTicks, crew.length, pmBonus);

    if (build.laborTicksContributed >= requiredEffectiveTicks) {
      builds = { ...builds, [build.id]: { ...build, status: 'complete', dueAtTick: null } };
      changed = true;
      events.push({ kind: 'construction.completed', buildId: build.id, targetKind: build.targetKind, targetId: build.targetId });
      logger.debug('construction', { buildId: String(build.id) }, 'build complete', ctx.tick);
      continue;
    }

    const rate = crewRate(crew, ctx);
    // Same ABSOLUTE +1 fire-tick convention as workforce's/contracts'/
    // economy's own due-tick fields (contract-deltas.md): catchup.ts's
    // event-jump loop calls the discrete tick() with ctx.tick = toTick − 1,
    // so the projection must land ONE TICK PAST the naive "ticks remaining"
    // arithmetic for the jump to land exactly where tick() actually fires
    // the completion.
    const dueAtTick = rate > 0 ? ctx.tick + 1 + Math.ceil((requiredEffectiveTicks - build.laborTicksContributed) / rate) : null;
    if (dueAtTick !== build.dueAtTick) {
      builds = { ...builds, [build.id]: { ...build, dueAtTick } };
      changed = true;
    }
  }

  return { state: changed ? { ...state, builds } : state, events };
}

function tickImpl(state: ConstructionState, ctx: TickContext): { state: ConstructionState; events: DomainEvent[] } {
  const withNewBuilds = createMissingBuilds(state, ctx);
  return progressAndCompleteBuilds(withNewBuilds, ctx);
}

function applyEventImpl(state: ConstructionState, event: DomainEvent): { state: ConstructionState; events: DomainEvent[] } {
  if (event.kind !== 'construction.laborContributed') return { state, events: [] };

  const build = state.builds[event.buildId];
  if (build?.status !== 'inProgress') return { state, events: [] };

  const updated: Build = { ...build, laborTicksContributed: build.laborTicksContributed + event.ticks };
  return { state: { ...state, builds: { ...state.builds, [build.id]: updated } }, events: [] };
}

// task-BI0: `now` widening — dueAtTick is filtered to `> now` before folding
// into `min`, so a stale (already-elapsed) build's dueAtTick can never mask
// another still-pending build's (domain-module.ts's nextScheduledEventTick
// doc).
function nextScheduledEventTickImpl(state: ConstructionState, now: number): number | null {
  let min: number | null = null;
  for (const build of Object.values(state.builds)) {
    if (build.status !== 'inProgress' || build.dueAtTick === null || build.dueAtTick <= now) continue;
    if (min === null || build.dueAtTick < min) min = build.dueAtTick;
  }
  return min;
}

// Bulk catch-up jump (arch §3.2/R16) — exact aggregate progress over
// [fromTick, toTick), mirroring workforce.ts's advanceContinuousImpl: no
// events emitted (advanceContinuous's return type is bare `S`), so a build
// can numerically reach its threshold here without "completing" — that
// (status flip + construction.completed) is deliberately deferred to
// whichever tick() call next observes it. Crew composition can't change
// mid-span (no player actions fire during a continuous catch-up span), so
// reading it once via ctx.prevState (state as of the span's start) is exact,
// not an approximation.
function advanceContinuousImpl(state: ConstructionState, fromTick: number, toTick: number, ctx: TickContext): ConstructionState {
  const elapsed = toTick - fromTick;
  if (elapsed <= 0) return state;

  let builds = state.builds;
  let changed = false;

  for (const build of Object.values(state.builds)) {
    if (build.status !== 'inProgress') continue;

    const crew = ctx.selectors.workforce.selectConstructionCrew(ctx.prevState, build.targetId);
    const rate = crewRate(crew, ctx);
    if (rate <= 0) continue; // no crew — no progress over this span

    const laborTicksContributed = build.laborTicksContributed + elapsed * rate;
    const pmBonus = pmBonusForBuild(build, ctx);
    const requiredEffectiveTicks = computeRequiredEffectiveTicks(build.baselineTicks, crew.length, pmBonus);
    // task-B3.1 fix round 1 (review finding, Medium): MUST use the same +1
    // fire-tick convention tickImpl's own dueAtTick refresh uses, NOT the
    // bare `toTick + ceil(...)` this originally copied from workforce.ts's
    // advanceContinuousImpl. Reason this matters here specifically: when
    // `remaining` (requiredEffectiveTicks - laborTicksContributed) hits
    // exactly 0 at a continuous-span's end (accrual lands exactly on the
    // threshold at a bucket edge/budget boundary), the bare formula yields
    // `dueAtTick === toTick` — and `toTick` is exactly what catchup.ts's
    // event-jump loop uses as its NEXT `from`. Its `t > from` staleness
    // filter then discards that candidate as stale on every SUBSEQUENT
    // iteration too (remaining stays clamped at 0, so the recomputed
    // dueAtTick keeps re-latching onto whatever the new `from` is, forever)
    // — the build's own laborTicksContributed keeps accruing correctly, but
    // nothing ever schedules the discrete tick() that actually detects
    // "threshold met" and fires construction.completed, so it never
    // completes within that catch-up span, instead sitting at
    // status:'inProgress' until some unrelated domain's due event happens to
    // force a discrete tick() (or, if nothing else is scheduled, forever).
    // +1 keeps this ALWAYS strictly greater than the span's own end tick, so
    // it's still a valid "due" candidate one loop iteration later —
    // consistent with tickImpl's identical +1 (contract-deltas.md's
    // documented convention for exactly this class of off-by-one).
    const dueAtTick = toTick + 1 + Math.ceil(Math.max(0, requiredEffectiveTicks - laborTicksContributed) / rate);

    builds = { ...builds, [build.id]: { ...build, laborTicksContributed, dueAtTick } };
    changed = true;
  }

  return changed ? { ...state, builds } : state;
}

export const constructionRealModule: DomainModule<ConstructionState> = {
  initial: initialConstructionState,
  tick: tickImpl,
  // construction owns zero action kinds (ACTION_OWNER never routes here) —
  // applyAction's signature takes the full cross-domain Action union for
  // exhaustiveness, matching every other domain's "not mine" default.
  applyAction: (state) => ({ state, events: [] }),
  applyEvent: applyEventImpl,
  nextScheduledEventTick: nextScheduledEventTickImpl,
  advanceContinuous: advanceContinuousImpl,

  // task-B3.1-brief.md / global-constraints.md: new required fields
  // (status, dueAtTick) on an existing persisted interface need a
  // migrations[1] filler in the same PR. A v1 Build predates both fields —
  // v1's construction domain was a no-op stub that never completed a build,
  // so 'inProgress' is the only honest default; dueAtTick is recomputed for
  // real on this save's very next tick() call regardless of what's stored
  // here, so `null` is always safe. `prev` can be `undefined`/missing
  // `builds` (migrate() runs every registered domain's migrations[1] against
  // whatever raw shape the save actually has — save.test.ts's synthetic
  // v0->v1 chaining test constructs a save with no `construction` key at
  // all) — treated the same as an already-empty builds map rather than
  // throwing.
  migrations: {
    1: (prev: unknown): ConstructionState => {
      const v1 = prev as { builds?: Record<string, Omit<Build, 'status' | 'dueAtTick'>> } | undefined;
      const builds: Record<string, Build> = {};
      for (const [id, build] of Object.entries(v1?.builds ?? {})) {
        builds[id] = { ...build, status: 'inProgress', dueAtTick: null };
      }
      return { builds };
    },
  },
};
