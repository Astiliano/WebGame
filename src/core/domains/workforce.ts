// Staff, work-order queue, history, blueprint templates (arch §1.2/§2.9).
// Real interfaces (task-T3.1-brief.md) — WorkOrderPayload/WorkOrder/
// WorkforceState/BlueprintTemplate transcribed verbatim from arch §2.9, plus
// the brief's plan-level extensions: WorkOrder.spendAuth (the T3.2
// authorization handshake's state — costed jobs block while
// pending/rejected), CoolingUnitSpec (arch §2.9 leaves
// BlueprintTemplate.rowSpec's cooling spec undefined), StaffMember,
// WorkOrderHistoryEntry. Real reducer body (task-T3.2-brief.md) below the
// type section.
import {
  buildId,
  coolingUnitId,
  jobId,
  rackId as rackIdOf,
  rowId as rowIdOf,
  slotId as slotIdOf,
  staffId,
  type CoolingUnitId,
  type JobId,
  type LinkId,
  type RackId,
  type RoomId,
  type RowId,
  type SiteId,
  type SlotId,
  type StaffId,
} from '../ids';
import type { EnvelopeCategory, HardwareTier } from '../domain-types';
import { BALANCE } from '../balance';
import type { DomainEvent } from '../domain-events';
import type { DomainModule, TickContext } from '../domain-module';
import { logger } from '../log';
import { TICKS_PER_HOUR } from '../sim-time';

export type WorkOrderPayload =
  | { kind: 'repair'; targetAssetId: RackId | CoolingUnitId; costCents: number }
  | { kind: 'maintenance'; targetAssetId: RackId | CoolingUnitId }
  | { kind: 'install'; rackId: RackId; slotId: SlotId }
  | { kind: 'move'; rackId: RackId; fromSlotId: SlotId; toSlotId: SlotId; scope: 'inRoom' | 'crossRoom' | 'crossSite' }
  | { kind: 'electricalFitOut'; rowId: RowId }
  | { kind: 'fiberPull'; linkId: LinkId }
  | { kind: 'coolingInstall'; coolingUnitId: CoolingUnitId; roomId: RoomId }
  | { kind: 'construction'; targetKind: 'room' | 'site'; targetId: RoomId | SiteId };
  // ^ each payload kind fans out to its own named, consumer-owned completion
  //   event(s) on finish (arch §2.10) — workforce.ts's own tick/reducer
  //   logic is T3.2 scope, not this task.

export interface WorkOrder {
  id: JobId;
  siteId: SiteId;
  payload: WorkOrderPayload;
  priorityBand: 0 | 1 | 2 | 3; // anchor-rack work orders get band 0 (§4.3)
  claimedBy: StaffId | null; // atomic claim, replay-tested (§4.3)
  progressTicks: number;
  requiredTicks: number; // base labor-hours ÷ (crew rate × tool multipliers), §4
  // Plan-level extension (task-T3.1-brief.md): costed jobs block while
  // pending/rejected — the T3.2 authorization handshake's state.
  spendAuth: 'notRequired' | 'pending' | 'authorized' | 'rejected';
  // Plan-level extension (T3.2 fix round, contract-deltas.md): ABSOLUTE tick
  // this job is next due to complete at its current progress rate — null
  // until claimed. arch §2.6's catch-up contract needs nextScheduledEventTick
  // to return an absolute tick (it's Math.min'd against other domains'
  // absolute due-ticks), not a relative delta — dueAtTick is what makes that
  // possible without needing "now" passed into nextScheduledEventTick's
  // signature. Recomputed every tick()/advanceContinuous call a claimed job
  // progresses (rate can change tick-to-tick on isCatchUp transitions), so
  // it's always accurate as of the state's own meta.tick.
  dueAtTick: number | null;
  // Plan-level extension (T3.2 fix round 2, contract-deltas.md's
  // SETTLE-DEPTH-3 RULING, arch §2.5 doctrine): ABSOLUTE tick the
  // economy.spendRequested for this job was (or will be) emitted at — null
  // until requested. A job enqueued reactively (applyEvent, the
  // workforce.repairJobRequested consumer) must NOT emit
  // economy.spendRequested in that same settle pass: assets.tick's
  // depth-1 repairJobRequested -> our depth-2 spendRequested -> economy's
  // depth-3 spendAuthorized/spendRejected would exceed MAX_SETTLE_DEPTH=2
  // and throw. Instead it enqueues with spendRequestedAtTick null, and
  // workforce.tick() emits the request (its own depth-1 emission) on the
  // NEXT tick, stamping this field exactly once so it's never re-emitted.
  // The ACTION path (job.enqueue) still emits immediately (depth 2 total
  // from an action dispatch — legal) but stamps this field too, for
  // uniformity with the reactive path.
  spendRequestedAtTick: number | null;
  // Beta B3.3 (§4.1/§4.4/§4.7): true once this job has been converted to an
  // external contractor — either manually (job.assignContractor) or via
  // envelope-capped auto-escalation (workforce.tick, depth-1). A contractor
  // job never gets a claimedBy (progresses unclaimed at
  // BALANCE.contractor.speedMultiplier, no staff/skill/PM interplay,
  // task-B3.3-brief.md's recorded decision) and, once true, never reverts —
  // there's no un-escalate action. Migration default: false (a v1 save
  // predates contractor fallback entirely).
  contractor: boolean;
}

// BlueprintTemplate.rowSpec references this; arch §2.9 leaves it undefined.
export interface CoolingUnitSpec {
  ratingMW: number;
  costCents: number;
}

export type StaffRole = 'founder' | 'technician' | 'electrician' | 'pm';

// Roles a player can actually hire (task-B3.2-brief.md) — the founder is
// seeded at game start (task-T3.1-brief.md), never hired via staff.hire.
export type HireableStaffRole = Exclude<StaffRole, 'founder'>;

export interface StaffMember {
  id: StaffId;
  name: string;
  role: StaffRole;
  skill: 1 | 2 | 3;
  siteId: SiteId;
  salaryPerDayCents: number; // founder: 0
  // Beta B3.2 (§4.1): count of completed (non-construction) work orders this
  // staff member has EXECUTED (claimedBy at completion) — the main input to
  // `skill`, which is a CACHED/derived field kept in sync by tickImpl's
  // completion step every time jobsCompleted changes (computeSkill), rather
  // than recomputed ad hoc everywhere `skill` is read (claimJobs/
  // computeRequiredTicks and every existing fixture already key off the
  // stored `skill` field directly). The recompute is MONOTONIC (never
  // downgrades — see tickImpl's completion step) so a starting-competence
  // grant above what jobsCompleted alone would earn (the founder: skill 3,
  // jobsCompleted 0, task-T3.1-brief.md's "decent generalist") survives.
  jobsCompleted: number;
}

export interface WorkOrderHistoryEntry {
  jobId: JobId;
  siteId: SiteId;
  payloadKind: WorkOrderPayload['kind'];
  completedAtTick: number;
  durationTicks: number;
  executedBy: StaffId;
  costCents: number;
}

// Blueprint stamping (§4.6) — single-owner ruling: workforce.ts owns both
// the template and the stamping action, rather than splitting storage from
// behavior across domains. Pure data referencing topology ENTITY KINDS,
// never live ids — a template is a recipe, not a pointer into a specific
// room.
export interface BlueprintTemplate {
  id: string;
  name: string;
  rowSpec: { rackTier: HardwareTier; coolingUnitSpec: CoolingUnitSpec };
}

export interface WorkforceState {
  staff: Record<StaffId, StaffMember>; // includes the founder as a permanent StaffId, §4.1
  queue: WorkOrder[]; // per-site, priority-band-ordered
  history: Record<SiteId, WorkOrderHistoryEntry[]>; // rolling 200/site + lifetime aggregates, §5.5
  blueprints: BlueprintTemplate[]; // §4.6, coverage fix
  // Beta B3.3 (§4.4/§4.7): per-category "auto-escalate unclaimed jobs to
  // contractor after BALANCE.contractorAutoEscalateAfterTicks" toggle,
  // fleet-wide (not per-site — mirrors economy's own fleet-wide envelope
  // shares, arch §5.4). Keyed by the JOB's own envelope category (only
  // 'repair'-kind jobs have one today, envelopeCategoryForOrder below), not
  // the resulting 'contractors' spend category. Migration default: every
  // category false (off by default, task-B3.3-brief.md/design §4.7).
  contractorAutoEscalate: Record<EnvelopeCategory, boolean>;
}

// The full EnvelopeCategory enumeration (domain-types.ts), duplicated here
// rather than imported from economy.ts — domains never import each other's
// modules directly (arch doctrine, cross-domain reads go through
// ctx.selectors only); economy.ts's own ENVELOPE_CATEGORIES const is not
// exported for this reason.
const ALL_ENVELOPE_CATEGORIES: readonly EnvelopeCategory[] = [
  'repairs',
  'maintenance',
  'freight',
  'contractors',
  'capex',
  'salaries',
];

function allFalseAutoEscalate(): Record<EnvelopeCategory, boolean> {
  const result = {} as Record<EnvelopeCategory, boolean>;
  for (const category of ALL_ENVELOPE_CATEGORIES) result[category] = false;
  return result;
}

export function initialWorkforceState(): WorkforceState {
  return { staff: {}, queue: [], history: {}, blueprints: [], contractorAutoEscalate: allFalseAutoEscalate() };
}

export type WorkforceAction =
  | { kind: 'job.enqueue'; payload: WorkOrderPayload; siteId: SiteId; priorityBand?: 0 | 1 | 2 | 3 }
  | { kind: 'job.cancel'; jobId: JobId }
  | { kind: 'staff.hire'; siteId: SiteId; role: HireableStaffRole } // real; UI-unreachable in alpha
  | { kind: 'blueprint.save'; template: BlueprintTemplate } // real; UI-unreachable until 1.0
  | { kind: 'blueprint.stamp'; templateId: string; targetRoomId: RoomId }
  // Beta B3.3 (§4.1): manual contractor conversion — rejects (unchanged
  // state, zero events) if the job doesn't exist, is already claimed, or is
  // already a contractor job (same no-op convention as job.cancel's unknown
  // jobId).
  | { kind: 'job.assignContractor'; jobId: JobId }
  // Beta B3.3 (§4.4/§4.7): per-category auto-escalation toggle, off by
  // default.
  | { kind: 'contractor.setAutoEscalate'; category: EnvelopeCategory; enabled: boolean };

// ============================================================================
// Real reducer body (task-T3.2-brief.md)
// ============================================================================

// Skill → crew-rate multiplier moved to BALANCE.skills.rateByLevel (Beta
// B0.2/B3.2, §4.1) — this file's own SKILL_RATE module constant (task-T3.2)
// is deleted; every call site below reads ctx.balance.skills.rateByLevel
// instead. Still divides into the labor-hours formula, so a higher skill
// rate SHORTENS requiredTicks rather than speeding up per-tick progress —
// progress itself always advances by a flat 1 tick/tick (0.5 for a
// catch-up-fatigued founder), consistent across every job regardless of
// who's assigned.

const HISTORY_RETENTION_PER_SITE = BALANCE.retention.workOrdersPerSite; // 200, §5.5

// Beta B3.3: a contractor job never has a claimedBy (progresses unclaimed,
// task-B3.3-brief.md), but WorkOrderHistoryEntry.executedBy is a required
// StaffId — no UI or other domain reads this field today (verified: it's
// consumed nowhere outside this file's own history bookkeeping), so a
// sentinel "external contractor" id is the minimal honest fill, rather than
// widening executedBy to `StaffId | null` across every existing consumer/
// fixture for a field nothing currently reads.
const CONTRACTOR_STAFF_ID = staffId('contractor');

// jobsCompleted -> skill (Beta B3.2, §4.1 verbatim): level = min(3, 1 +
// floor(jobsCompleted / BALANCE.skills.jobsPerLevel)) — boundary flips at
// EXACTLY jobsPerLevel (12) and 2×jobsPerLevel (24), never one job early/late.
function computeSkill(jobsCompleted: number, ctx: TickContext): 1 | 2 | 3 {
  const level = 1 + Math.floor(jobsCompleted / ctx.balance.skills.jobsPerLevel);
  return Math.min(3, level) as 1 | 2 | 3;
}

// Count of PM-role staff stationed at `site` — the sole input to both halves
// of the PM_BONUS_SEAM replacement (§4.1): concurrency capacity
// (concurrencyCapacityForSite, claimJobs) and the site-wide speed multiplier
// (pmBonusForSite, computeRequiredTicks). "Each PM ... adds/multiplies"
// (brief verbatim) is read as PER-PM stacking, not a flat presence check —
// consistent across both halves (2 PMs give +2×extraConcurrentJobs capacity
// AND siteSpeedBonus²), never one stacking rule for one half and a different
// rule for the other.
function countPmAtSite(staffList: readonly StaffMember[], site: SiteId): number {
  let count = 0;
  for (const member of staffList) {
    if (member.role === 'pm' && member.siteId === site) count++;
  }
  return count;
}

function pmBonusForSite(staffList: readonly StaffMember[], site: SiteId, ctx: TickContext): number {
  const pmCount = countPmAtSite(staffList, site);
  return pmCount === 0 ? 1 : Math.pow(ctx.balance.pm.siteSpeedBonus, pmCount);
}

// Base capacity 1 (every staff member can hold exactly one job absent any
// PM), +BALANCE.pm.extraConcurrentJobs per PM stationed at that site.
function concurrencyCapacityForSite(staffList: readonly StaffMember[], site: SiteId, ctx: TickContext): number {
  return 1 + ctx.balance.pm.extraConcurrentJobs * countPmAtSite(staffList, site);
}

// requiredTicks = laborHours[kind]×3600 ÷ (rateByLevel[skill] × toolMult ×
// pmBonus) (task-B3.2-brief.md verbatim). toolMult comes from B1.2's real
// selector (ctx.selectors.assets — this file's former hardcoded
// TOOL_MULTIPLIER=1 seam is replaced here); pmBonus is workforce's own data
// (every PM currently on staff.siteId===siteId), computed from the local
// `state` parameter rather than ctx.selectors.workforce/ctx.prevState — a
// staff.hire ACTION and this domain's own tick() both see their OWN
// just-mutated `state.staff` before any OTHER domain's ctx.prevState
// snapshot would (same reasoning as claimJobs' pre-existing direct
// `state.staff` reads, never routed through the selector layer for
// same-domain data).
function computeRequiredTicks(
  kind: WorkOrderPayload['kind'],
  skill: 1 | 2 | 3,
  siteId: SiteId,
  state: WorkforceState,
  ctx: TickContext,
): number {
  const skillRate = ctx.balance.skills.rateByLevel[skill];
  const toolMult = ctx.selectors.assets.selectToolMultiplier(ctx.prevState, siteId, kind);
  const pmBonus = pmBonusForSite(Object.values(state.staff), siteId, ctx);
  return Math.round((ctx.balance.laborHours[kind] * TICKS_PER_HOUR) / (skillRate * toolMult * pmBonus));
}

// requiredTicks for a job ONCE CONVERTED to contractor (task-B3.3-brief.md,
// §4.1 recorded decision): "no claim, no skill, no PM interplay" — skill
// rate is the flat baseline (1.0, no in-house skill ever applies to
// external labor) and pmBonus is excluded entirely (a site's PM roster has
// no authority over a contractor's own crew), unlike computeRequiredTicks
// above which bakes the CURRENT site pmBonus in even for an unclaimed
// in-house job. toolMult still applies — tools are site equipment available
// to whoever's doing the work, contractor included; only the staffing-
// specific multipliers (skill, PM) are stripped. The actual progress-rate
// handicap (0.6×, "slower") is applied separately, per tick, in the
// progression loop below (BALANCE.contractor.speedMultiplier) — this
// function only controls the baseline duration.
function computeContractorRequiredTicks(kind: WorkOrderPayload['kind'], siteId: SiteId, ctx: TickContext): number {
  const toolMult = ctx.selectors.assets.selectToolMultiplier(ctx.prevState, siteId, kind);
  return Math.round((ctx.balance.laborHours[kind] * TICKS_PER_HOUR) / toolMult);
}

// The only WorkOrderPayload kind that carries an explicit cash cost today is
// 'repair' (costCents) — every other kind's labor is folded into staff time
// with no direct $ line (same reading enqueueOrder's own `isCosted`/
// history's `costCents` derivation already uses). "Base job cost" for the
// contractor cost formula (task-B3.3-brief.md: "cost = base job cost ×
// BALANCE.contractor.costMultiplier") is this same value — 0 for every
// non-repair kind, so converting one of those to contractor carries no
// spend (and, symmetrically, envelopeCategoryForOrder below never gates
// auto-escalation on a category those kinds don't have).
function baseCostCentsFor(order: WorkOrder): number {
  return order.payload.kind === 'repair' ? order.payload.costCents : 0;
}

// The job's OWN envelope category (task-B3.3-brief.md: "'Category' here =
// the job's own envelope category, which is what the toggle keys on") —
// distinct from 'contractors', the category the resulting spend always
// posts against. Only 'repair' jobs have a real one today (they're the only
// kind that ever posts a spendRequested at all, 'repairs' — see
// enqueueOrder's `isCosted`); every other kind returns null, meaning it can
// never participate in per-category auto-escalation (there's no toggle to
// check) even though it CAN still be converted manually via
// job.assignContractor (at zero cost, baseCostCentsFor above).
function envelopeCategoryForOrder(order: WorkOrder): EnvelopeCategory | null {
  return order.payload.kind === 'repair' ? 'repairs' : null;
}

// Shared by the manual job.assignContractor action and workforce.tick's own
// auto-escalation step (task-B3.3-brief.md) — the one place a WorkOrder
// actually flips to contractor: true, so "contractor jobs never claim, and
// recompute their required-ticks baseline without skill/PM" is true by
// construction rather than every call site remembering to do it.
// Idempotency (never re-convert an already-contractor job, never double-
// charge) is the CALLER's responsibility (both call sites already guard on
// `!order.contractor` before reaching here).
function convertToContractor(order: WorkOrder, ctx: TickContext): { order: WorkOrder; events: DomainEvent[] } {
  const costCents = Math.round(baseCostCentsFor(order) * ctx.balance.contractor.costMultiplier);
  const requiredTicks = computeContractorRequiredTicks(order.payload.kind, order.siteId, ctx);

  const events: DomainEvent[] = [];
  let spendAuth = order.spendAuth;
  let spendRequestedAtTick = order.spendRequestedAtTick;
  if (costCents > 0) {
    events.push({ kind: 'economy.spendRequested', category: 'contractors', amountCents: costCents, refId: String(order.id) });
    spendAuth = 'pending'; // blocks progress until economy answers, same handshake as any other costed job
    spendRequestedAtTick = ctx.tick;
  }

  return {
    order: { ...order, contractor: true, requiredTicks, spendAuth, spendRequestedAtTick },
    events,
  };
}

// task-B3.3-brief.md: "converts any unclaimed job (reject claimed ones...)".
// Reject shape mirrors job.cancel's own unknown-jobId no-op (below): the
// SAME state reference back, zero events — not a new object with identical
// contents. Also rejects an already-contractor job (re-converting would
// double-charge and re-emit a spend request for a job that already has one
// in flight).
//
// RECORDED DECISION (fix round 1, MEDIUM — coordinator review): also rejects
// a 'construction'-kind order. Contractors handle discrete jobs, not
// standing crew assignments — a converted construction order would never be
// claimable again (claimJobs excludes contractor:true), would fall straight
// into tickImpl's separate construction-kind branch (keyed purely on
// payload.kind, checked BEFORE this file's contractor progression logic),
// which requires claimedBy !== null to ever signal crew labor — and would
// therefore sit in the queue forever: never progressing, never
// contributing construction.laborContributed, never removed. Silent
// soft-brick, not a crash, which is exactly why it needs an explicit guard
// rather than relying on some other path to catch it.
function assignContractorAction(
  state: WorkforceState,
  action: Extract<WorkforceAction, { kind: 'job.assignContractor' }>,
  ctx: TickContext,
): { state: WorkforceState; events: DomainEvent[] } {
  const index = state.queue.findIndex((order) => order.id === action.jobId);
  if (index === -1) return { state, events: [] };
  const order = state.queue[index];
  if (order === undefined) return { state, events: [] };
  if (order.claimedBy !== null || order.contractor || order.payload.kind === 'construction') return { state, events: [] };

  const { order: converted, events } = convertToContractor(order, ctx);
  const queue = [...state.queue];
  queue[index] = converted;
  return { state: { ...state, queue }, events };
}

// task-B3.3-brief.md (workforce.tick, depth-1): a job unclaimed for longer
// than BALANCE.contractorAutoEscalateAfterTicks, whose OWN envelope category
// has its contractorAutoEscalate toggle enabled, converts to contractor
// automatically — AT MOST ONE conversion per tick (brief verbatim), and
// never a claimed job. Elapsed time is measured from spendRequestedAtTick
// (the only "when did this job become active" timestamp WorkOrder carries,
// stamped at/near enqueue for every costed — i.e. category-bearing — job;
// see the file header's dueAtTick/spendRequestedAtTick commentary) rather
// than a new persisted field, since global-constraints.md's migration list
// for this task names exactly two new fields (contractorAutoEscalate,
// WorkOrder.contractor), neither of which is an enqueue timestamp. This
// also means only 'repair' jobs (the only kind with both a category AND a
// populated spendRequestedAtTick) are ever auto-escalation candidates —
// consistent with envelopeCategoryForOrder's null return for every other
// kind. Ordering when several qualify: state.queue's own insertion order
// IS enqueue order (arch §2.9, no explicit sequence field — same reasoning
// selectQueueForSite's FIFO comment documents), so a plain left-to-right
// scan already visits the oldest-enqueued qualifying job first.
// Deliberately NOT gated on order.spendAuth: a job stuck 'pending'/
// 'rejected' (e.g. the original in-house spend was rejected offline, over
// the 'repairs' cap) is exactly the deadlock this mechanism exists to break
// — converting emits a FRESH request against the separate 'contractors'
// cap, which may well have room even when 'repairs' doesn't.
function autoEscalateContractorStep(state: WorkforceState, ctx: TickContext): { state: WorkforceState; events: DomainEvent[] } {
  for (let i = 0; i < state.queue.length; i++) {
    const order = state.queue[i];
    if (order === undefined) continue;
    // 'construction'-kind is excluded explicitly (fix round 1, MEDIUM,
    // RECORDED DECISION — same reasoning as assignContractorAction above:
    // contractors handle discrete jobs, not standing crew) — redundant with
    // envelopeCategoryForOrder already returning null for that kind, but
    // explicit here too so this stays correct even if a future task ever
    // gives construction its own category.
    if (order.claimedBy !== null || order.contractor || order.payload.kind === 'construction') continue;

    const category = envelopeCategoryForOrder(order);
    if (category === null || !state.contractorAutoEscalate[category]) continue;
    if (order.spendRequestedAtTick === null) continue;

    const elapsed = ctx.tick - order.spendRequestedAtTick;
    if (elapsed <= ctx.balance.contractorAutoEscalateAfterTicks) continue; // "> 2h", boundary itself does NOT escalate yet

    const { order: converted, events } = convertToContractor(order, ctx);
    const queue = [...state.queue];
    queue[i] = converted;
    logger.debug('workforce', { jobId: String(order.id), elapsed: String(elapsed) }, 'auto-escalated to contractor', ctx.tick);
    return { state: { ...state, queue }, events }; // one conversion per tick, max
  }
  return { state, events: [] };
}

// Role eligibility (task-B3.2-brief.md, §4.1): PMs never claim any job kind;
// electricalFitOut additionally requires an electrician or the founder (the
// generalist "do it yourself" role, §4.1) — every other kind is open to any
// non-PM role.
function canClaim(member: StaffMember, order: WorkOrder): boolean {
  if (member.role === 'pm') return false;
  if (order.payload.kind === 'electricalFitOut' && member.role !== 'electrician' && member.role !== 'founder') return false;
  return true;
}

function trimHistory(entries: WorkOrderHistoryEntry[], limit: number): WorkOrderHistoryEntry[] {
  return entries.length > limit ? entries.slice(entries.length - limit) : entries;
}

function byId(a: { id: string }, b: { id: string }): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

// Deterministic id generation (global-constraints.md: no Math.random()/
// Date.now() — all randomness via hash(seed, entityId, purpose, timeIndex),
// here reached through ctx.rng). `entityId` must be chosen by the caller to
// vary across sibling calls made within the same tick (e.g. incorporating a
// running queue length or a batch index) — ctx.rng has no internal call
// counter, so two calls with the same (purpose, entityId) always collide.
function makeId<T extends string>(ctx: TickContext, purpose: string, entityId: string, brand: (raw: string) => T): T {
  const hash = ctx.rng(purpose, entityId);
  const suffix = Math.floor(hash * 1e15).toString(36);
  return brand(`${purpose}-${suffix}`);
}

// Shared by job.enqueue and the workforce.repairJobRequested event handler —
// the one place a brand-new WorkOrder is constructed, so "costed jobs start
// spendAuth: 'pending'" is true by construction rather than by every caller
// remembering to do it.
//
// `emitSpendRequestNow` (SETTLE-DEPTH-3 RULING, contract-deltas.md) controls
// whether the costed-job economy.spendRequested fires immediately (true —
// the job.enqueue ACTION path, applyAction; that's depth 2 total from an
// action dispatch, legal under MAX_SETTLE_DEPTH=2) or is deferred to the
// next tick() call (false — the workforce.repairJobRequested EVENT path,
// applyEvent; assets.tick's depth-1 repairJobRequested must not chain into
// a depth-2 spendRequested here, since economy's depth-3
// spendAuthorized/spendRejected response would then exceed
// MAX_SETTLE_DEPTH=2 and throw in the settle pass). Either way,
// spendRequestedAtTick is stamped at the moment the request actually fires,
// never left un-stamped once requested.
function enqueueOrder(
  state: WorkforceState,
  payload: WorkOrderPayload,
  siteId: SiteId,
  priorityBand: 0 | 1 | 2 | 3,
  ctx: TickContext,
  emitSpendRequestNow = true,
): { state: WorkforceState; events: DomainEvent[] } {
  // requiredTicks starts at the skill-1 baseline (no assignee yet to know a
  // real skill rate from) and is finalized once a staff member claims the
  // job (claimJobs, below) — the same formula, that staff member's skill.
  const requiredTicks = computeRequiredTicks(payload.kind, 1, siteId, state, ctx);
  const id = makeId(ctx, 'job', `${String(ctx.tick)}:${String(state.queue.length)}:${payload.kind}:${String(siteId)}`, jobId);
  const isCosted = payload.kind === 'repair';
  const requestNow = isCosted && emitSpendRequestNow;

  const order: WorkOrder = {
    id,
    siteId,
    payload,
    priorityBand,
    claimedBy: null,
    progressTicks: 0,
    requiredTicks,
    spendAuth: isCosted ? 'pending' : 'notRequired',
    dueAtTick: null, // unclaimed — set once a staff member claims it (tick()'s progression step)
    spendRequestedAtTick: requestNow ? ctx.tick : null,
    contractor: false, // every job starts in-house; conversion is an explicit later step (job.assignContractor / auto-escalation)
  };

  const costCents = payload.kind === 'repair' ? payload.costCents : 0;
  const events: DomainEvent[] = [];
  if (requestNow) {
    events.push({ kind: 'economy.spendRequested', category: 'repairs', amountCents: costCents, refId: String(id) });
  }

  return { state: { ...state, queue: [...state.queue, order] }, events };
}

// Atomic, deterministic claiming (task-T3.2-brief.md): unclaimed, unblocked
// jobs are visited in band-then-FIFO priority order (arch §4.3); for each,
// every idle staff member at that job's site is a candidate, and the winner
// is whichever candidate's ctx.rng('job.claim', `${jobId}:${staffId}`) hash
// is largest — deterministic and replay-safe (same seed ⇒ same hashes ⇒ same
// winner every time), but not simply "first in sorted order" every time.
function claimJobs(state: WorkforceState, ctx: TickContext): WorkforceState {
  const staffList = Object.values(state.staff).sort(byId);
  if (staffList.length === 0) return state;

  // Concurrent-claim tracking (PM_BONUS_SEAM's concurrency half, §4.1) — a
  // Map<StaffId, count> replaces the old busy Set<StaffId>: base capacity is
  // 1 job per staff member, +BALANCE.pm.extraConcurrentJobs per PM stationed
  // at that member's site (concurrencyCapacityForSite). Seeded from
  // ALREADY-claimed orders first, then incremented as THIS pass assigns new
  // ones, so a capacity-2 tech can pick up two different waiting jobs within
  // the same tick() call (not one now, one next tick).
  const claimCounts = new Map<StaffId, number>();
  for (const order of state.queue) {
    if (order.claimedBy !== null) {
      claimCounts.set(order.claimedBy, (claimCounts.get(order.claimedBy) ?? 0) + 1);
    }
  }
  const capacityCache = new Map<SiteId, number>();
  const capacityForSite = (site: SiteId): number => {
    let cached = capacityCache.get(site);
    if (cached === undefined) {
      cached = concurrencyCapacityForSite(staffList, site, ctx);
      capacityCache.set(site, cached);
    }
    return cached;
  };

  const claimable = state.queue
    .map((order, index) => ({ order, index }))
    .filter(
      ({ order }) =>
        order.claimedBy === null && !order.contractor && order.spendAuth !== 'pending' && order.spendAuth !== 'rejected',
    )
    .sort((a, b) =>
      a.order.priorityBand !== b.order.priorityBand ? a.order.priorityBand - b.order.priorityBand : a.index - b.index,
    );

  if (claimable.length === 0) return state;

  const queue = [...state.queue];
  let changed = false;

  for (const { order, index } of claimable) {
    const idleCandidates = staffList.filter(
      (member) =>
        member.siteId === order.siteId &&
        canClaim(member, order) &&
        (claimCounts.get(member.id) ?? 0) < capacityForSite(member.siteId),
    );
    if (idleCandidates.length === 0) continue;

    let winner: StaffMember | null = null;
    let winnerHash = -Infinity;
    for (const candidate of idleCandidates) {
      const hash = ctx.rng('job.claim', `${String(order.id)}:${String(candidate.id)}`);
      if (winner === null || hash > winnerHash) {
        winner = candidate;
        winnerHash = hash;
      }
    }
    if (winner === null) continue;

    const requiredTicks = computeRequiredTicks(order.payload.kind, winner.skill, order.siteId, state, ctx);
    queue[index] = { ...order, claimedBy: winner.id, requiredTicks };
    claimCounts.set(winner.id, (claimCounts.get(winner.id) ?? 0) + 1);
    changed = true;
    logger.debug('workforce', { jobId: String(order.id), staffId: String(winner.id) }, 'job claimed', ctx.tick);
  }

  return changed ? { ...state, queue } : state;
}

// Job-completion fan-out (arch §2.10) — the exact per-kind sibling event
// sets. `assets`/`incidents` are still stub domains as of this task (Track
// 1/4 land their real reducers later) — see task-T3.2-report.md for the two
// recorded decisions this runs into:
//  1. repair's rack-vs-cooling-unit branch reads ctx.selectors.assets.selectRack,
//     which is real, checkable, and correctly routes once Track 1 lands (it
//     always resolves "not a rack" today, a documented, inert stub read).
//  2. incident.resolved is emitted unconditionally on every repair
//     completion (rather than gated on "is there a tracked incident"),
//     because incidents.ts's Incident selector type has no queryable fields
//     yet to gate on — incidents.applyEvent (once real) is the natural place
//     to no-op a resolution that doesn't match an active incident.
function completionEvents(order: WorkOrder, ctx: TickContext): DomainEvent[] {
  const payload = order.payload;
  switch (payload.kind) {
    case 'repair': {
      const events: DomainEvent[] = [];
      const isRack = ctx.selectors.assets.selectRack(ctx.prevState, payload.targetAssetId as RackId) !== null;
      if (isRack) {
        const rack = payload.targetAssetId as RackId;
        events.push({ kind: 'assets.rackRepaired', rackId: rack, jobId: order.id });
        const suspended = ctx.selectors.contracts.selectPlacementsForRack(ctx.prevState, rack).filter((p) => p.suspended);
        for (const placement of suspended) {
          events.push({ kind: 'contracts.placementResumed', placementId: placement.id });
        }
        events.push({ kind: 'incident.resolved', incidentKind: 'rack.failed', refId: String(rack) });
      } else {
        const cooling = payload.targetAssetId as CoolingUnitId;
        events.push({ kind: 'assets.coolingUnitRepaired', coolingUnitId: cooling, jobId: order.id });
        events.push({ kind: 'incident.resolved', incidentKind: 'cooling.failed', refId: String(cooling) });
      }
      return events;
    }
    case 'maintenance':
      return [{ kind: 'assets.maintenanceCompleted', assetId: payload.targetAssetId }];
    case 'install':
      return [
        { kind: 'topology.slotOccupancyChanged', rackId: payload.rackId, fromSlotId: null, toSlotId: payload.slotId },
        { kind: 'assets.rackInstalled', rackId: payload.rackId, slotId: payload.slotId },
      ];
    case 'move': {
      // I1 pairwise fix (topology<->assets): topology's slot occupancy
      // AND the rack's own record in assets.racks must both track a
      // completed move — assets.rackInstalled is the exact event
      // applyRackInstalled already interprets as "this rack is now
      // online at this slot" (it correctly logs 'moved' rather than
      // 'installed' once prior install/move history exists). Without
      // this, an assets.rack.move action's "online: false while ...
      // being moved" flip (assets.ts's applyRackMove) never gets
      // reversed, permanently stranding the rack offline even though
      // topology now (correctly) shows it occupying the new slot.
      const events: DomainEvent[] = [
        { kind: 'topology.slotOccupancyChanged', rackId: payload.rackId, fromSlotId: payload.fromSlotId, toSlotId: payload.toSlotId },
        { kind: 'assets.rackInstalled', rackId: payload.rackId, slotId: payload.toSlotId },
      ];
      const suspended = ctx.selectors.contracts
        .selectPlacementsForRack(ctx.prevState, payload.rackId)
        .filter((p) => p.suspended);
      for (const placement of suspended) {
        events.push({ kind: 'contracts.placementResumed', placementId: placement.id });
      }
      return events;
    }
    case 'electricalFitOut':
      return [{ kind: 'topology.rowEnergized', rowId: payload.rowId }];
    case 'fiberPull':
      return [{ kind: 'network.fiberLinkActivated', linkId: payload.linkId }];
    case 'coolingInstall':
      return [
        { kind: 'thermal.coolingCapacityAdded', roomId: payload.roomId, coolingUnitId: payload.coolingUnitId },
        { kind: 'assets.coolingUnitRegistered', coolingUnitId: payload.coolingUnitId, roomId: payload.roomId },
      ];
    case 'construction':
      // Unreachable in practice (task-B3.1-brief.md) — tickImpl's
      // progression loop intercepts every 'construction'-kind order before
      // it can reach this file's own completion path (see the crew-signal
      // block below); construction jobs are persistent standing crew
      // assignments, not one-shot completions (BALANCE.laborHours.construction
      // is 0 by design — construction's real duration is governed entirely
      // by construction.ts's own crew-scaling formula, never by this file's
      // labor-hours-per-job-kind model). Kept only for
      // WorkOrderPayload['kind'] exhaustiveness.
      return [];
  }
}

function applySpendResolution(state: WorkforceState, refId: string, outcome: 'authorized' | 'rejected'): WorkforceState {
  const hasMatch = state.queue.some((order) => String(order.id) === refId && order.spendAuth === 'pending');
  if (!hasMatch) return state;

  const queue = state.queue.map((order) =>
    String(order.id) === refId && order.spendAuth === 'pending' ? { ...order, spendAuth: outcome } : order,
  );
  return { ...state, queue };
}

function stampBlueprintAction(
  state: WorkforceState,
  action: Extract<WorkforceAction, { kind: 'blueprint.stamp' }>,
  ctx: TickContext,
): { state: WorkforceState; events: DomainEvent[] } {
  const siteId = ctx.selectors.topology.selectSiteForRoom(ctx.prevState, action.targetRoomId);
  if (siteId === null) {
    logger.warn('workforce', { templateId: action.templateId, targetRoomId: String(action.targetRoomId) }, 'blueprint.stamp: unknown room', ctx.tick);
    return { state, events: [] };
  }
  if (!ctx.selectors.verdigris.selectTierAtLeast(ctx.prevState, siteId, 3)) {
    logger.warn('workforce', { templateId: action.templateId, siteId: String(siteId) }, 'blueprint.stamp: below Orchestration tier', ctx.tick);
    return { state, events: [] };
  }

  const template = state.blueprints.find((t) => t.id === action.templateId);
  if (!template) {
    logger.warn('workforce', { templateId: action.templateId }, 'blueprint.stamp: unknown template', ctx.tick);
    return { state, events: [] };
  }

  // topology isn't real yet (Track 1) to allocate an actual row/slot set for
  // the template's rack tier — a deterministic placeholder row/slot/cooling
  // id set is generated the same ctx.rng-derived way new WorkOrder ids are,
  // recorded as a task-T3.2 decision (task-T3.2-report.md) pending a real
  // topology allocation call once that track lands.
  const rowIdValue = makeId(ctx, 'blueprint-row', `${String(action.targetRoomId)}:row`, rowIdOf);

  let working = state;
  const events: DomainEvent[] = [];
  const pushOrder = (payload: WorkOrderPayload): void => {
    const result = enqueueOrder(working, payload, siteId, 1, ctx); // "ordinary orders" (brief) — band 1, not anchor priority
    working = result.state;
    events.push(...result.events);
  };

  pushOrder({ kind: 'electricalFitOut', rowId: rowIdValue });

  for (let i = 0; i < ctx.balance.rowSlots; i++) {
    const slotIdValue = makeId(ctx, 'blueprint-slot', `${String(action.targetRoomId)}:${String(i)}`, slotIdOf);
    const rackIdValue = makeId(ctx, 'blueprint-rack', `${String(action.targetRoomId)}:${String(i)}`, rackIdOf);
    pushOrder({ kind: 'install', rackId: rackIdValue, slotId: slotIdValue });
  }

  const coolingUnitIdValue = makeId(ctx, 'blueprint-cooling', `${String(action.targetRoomId)}:cooling`, coolingUnitId);
  pushOrder({ kind: 'coolingInstall', coolingUnitId: coolingUnitIdValue, roomId: action.targetRoomId });

  return { state: working, events };
}

function tickImpl(state: WorkforceState, ctx: TickContext): { state: WorkforceState; events: DomainEvent[] } {
  const events: DomainEvent[] = [];

  // 0. Deferred reactive spend requests (SETTLE-DEPTH-3 RULING,
  // contract-deltas.md; arch §2.5 doctrine — "next-tick poll, not
  // MAX_SETTLE_DEPTH increase"). A job enqueued via the
  // workforce.repairJobRequested EVENT path starts spendAuth 'pending'
  // with spendRequestedAtTick null and emits nothing at enqueue time (see
  // enqueueOrder). This tick() call's own emission is always depth 1
  // (never a chained reaction), so it's the safe place to finally send
  // that job's economy.spendRequested — stamping spendRequestedAtTick in
  // the SAME pass means a job is never requested twice.
  const needsRequest = (order: WorkOrder): boolean => order.spendAuth === 'pending' && order.spendRequestedAtTick === null;
  let requested = state;
  if (state.queue.some(needsRequest)) {
    const withRequests = state.queue.map((order) => {
      if (!needsRequest(order)) return order;
      if (order.payload.kind === 'repair') {
        events.push({ kind: 'economy.spendRequested', category: 'repairs', amountCents: order.payload.costCents, refId: String(order.id) });
      }
      return { ...order, spendRequestedAtTick: ctx.tick };
    });
    requested = { ...state, queue: withRequests };
  }

  // 0.5. Release completed-build crew assignments (task-B3.1 fix round 1 —
  // review-confirmed BLOCKER). A claimed 'construction' order is a
  // PERSISTENT standing crew assignment (step 2 below) that never completes
  // through the normal progressTicks path — without this release,
  // claimJobs' `busy` set (below) would mark that staff member permanently
  // unavailable for ANY other job forever, even after their build finishes,
  // because construction.completed is owned/consumed by topology (arch
  // §2.10) — there's no event path back into workforce's queue to tell it
  // "this crew assignment is done." Same next-tick-poll pattern
  // construction.ts itself uses to discover new underConstruction rooms: a
  // frozen ctx.prevState read via ctx.selectors.construction, checking each
  // claimed construction order's OWN target build's status. Runs BEFORE
  // claimJobs (not folded into step 2's loop below) specifically so a
  // freed-up staff member is eligible to claim a DIFFERENT waiting job in
  // this SAME tick, not one tick later. A build that doesn't exist YET
  // (still forming — construction.ts creates it on the tick after
  // room.build, its own next-tick poll) is left alone: only an EXPLICIT
  // status:'complete' releases the crew, never "no build found".
  // Single pass (perf: an extra `.some()` + `.filter()` double-scan here
  // showed up as measurable overhead in the SAME bot-sim budget round 1's
  // crew-signal merge was fixed for) — only allocates a new queue array
  // when a release actually happens; a queue with no claimed construction
  // orders (the common case) costs one cheap `kind` check per entry and
  // nothing else.
  let released = requested;
  let releasedQueue: WorkOrder[] | null = null;
  for (let i = 0; i < requested.queue.length; i++) {
    const order = requested.queue[i];
    if (!order) continue;
    const isReleasable =
      order.payload.kind === 'construction' &&
      order.claimedBy !== null &&
      ctx.selectors.construction.selectBuildForTarget(ctx.prevState, order.payload.targetId)?.status === 'complete';
    if (isReleasable) {
      releasedQueue ??= requested.queue.slice(0, i);
    } else if (releasedQueue) {
      releasedQueue.push(order);
    }
  }
  if (releasedQueue) {
    released = { ...requested, queue: releasedQueue };
  }

  // 1. Claim — unclaimed, unblocked jobs pick up idle staff.
  let claimed = claimJobs(released, ctx);

  // 1.5. Auto-escalation (task-B3.3-brief.md, §4.4/§4.7) — runs AFTER
  // claiming, not before: an available in-house responder should still pick
  // up an eligible job this same tick if one exists (claimJobs above already
  // ran), so this step only ever sees jobs claimJobs left unclaimed. At most
  // one conversion per tick (autoEscalateContractorStep's own contract);
  // this IS the settle pass's depth-1 emission (never a chained reaction).
  const escalated = autoEscalateContractorStep(claimed, ctx);
  claimed = escalated.state;
  events.push(...escalated.events);

  // 2. Progress + complete — every claimed, unblocked job advances by 1
  // tick's worth of work (0.5 for a founder during any isCatchUp tick,
  // including the fine-resolution catch-up hour — design §4.1's founder-
  // fatigue modifier, BALANCE.founderOfflineEffectiveness). A job that
  // reaches requiredTicks completes in the same pass: removed from the
  // queue, appended (retention-trimmed) to history, and its exact per-kind
  // sibling events (completionEvents) are pushed into this tick's single
  // events array (arch §2.10 — one depth-1 batch, never a chained emission).
  const stillQueued: WorkOrder[] = [];
  let queueChanged = false; // tracks whether stillQueued actually diverges from claimed.queue's contents
  let historyBySite: Record<SiteId, WorkOrderHistoryEntry[]> | null = null;

  // Construction crew signal (task-B3.1-brief.md, arch §2.10 construction
  // row), folded into this same pass over claimed.queue rather than a
  // separate scan (perf: this loop already runs every tick regardless of
  // queue size, and doubling it here showed up as a measurable regression
  // against the 72h-catch-up/bot-sim perf budgets, global-constraints.md).
  // A claimed 'construction' order never completes through the normal
  // progressTicks>=requiredTicks path below (BALANCE.laborHours.construction
  // is 0 by design — construction's own duration is governed entirely by
  // construction.ts's crew-scaling formula, not a per-job labor-hours
  // budget). Instead it's a PERSISTENT standing crew assignment: every tick
  // it stays claimed, it signals labor availability to its target build.
  // Deduped to exactly ONE construction.laborContributed event per BUILD per
  // tick (not one per crew member, accumulated below then flushed once the
  // loop ends) — several staff working the same build shrink the build's
  // REQUIRED tick count (construction.ts's own crew^exponent divisor), not
  // the per-tick ACCRUAL rate; emitting one event per crew member here would
  // double-count that benefit. `rate` still reflects founder catch-up
  // fatigue (0.5 during isCatchUp), taking the MAX across a build's
  // simultaneous crew rather than summing, so an offline founder-only build
  // slows down the same way every other founder-worked job does, without
  // multiplying the fatigue by crew size.
  //
  // Assignments for already-complete builds are released BEFORE this loop
  // even sees them (step 0.5, above) — a completed build's construction
  // order never reaches `claimed.queue`, so it never emits a labor signal
  // here either (task-B3.1 fix round 1 — review-confirmed blocker).
  let constructionRatesByBuild: Map<string, number> | null = null;

  // Skill growth (task-B3.2-brief.md, §4.1): a running staff map, mutated
  // in-place-by-replacement as each completion increments its executor's
  // jobsCompleted/skill — NOT read from a static `claimed.staff` snapshot,
  // so two DIFFERENT jobs completing for the SAME staff member within this
  // one tick() call (possible once a PM grants >1 concurrent capacity) both
  // count, rather than the second completion clobbering the first's
  // increment with a stale base value.
  let staffState = claimed.staff;
  let staffChanged = false;

  for (const order of claimed.queue) {
    if (order.payload.kind === 'construction') {
      stillQueued.push(order); // persistent crew assignment — never goes through the standard completion path below
      if (order.claimedBy === null || order.spendAuth === 'pending' || order.spendAuth === 'rejected') continue;
      const claimant = staffState[order.claimedBy];
      const rate = claimant?.role === 'founder' && ctx.isCatchUp ? ctx.balance.founderOfflineEffectiveness : 1;
      const key = `build-${String(order.payload.targetId)}`;
      constructionRatesByBuild ??= new Map();
      constructionRatesByBuild.set(key, Math.max(constructionRatesByBuild.get(key) ?? 0, rate));
      continue;
    }

    // Beta B3.3: a contractor job's claimedBy stays null forever (never
    // claimed, task-B3.3-brief.md), so the usual "unclaimed -> stillQueued,
    // skip" gate must not apply to it — only spendAuth still blocks it
    // (a fresh, unresolved contractor spend request behaves exactly like
    // any other costed job's pending/rejected block).
    const claimedBy = order.claimedBy;
    if (!order.contractor && claimedBy === null) {
      stillQueued.push(order);
      continue;
    }
    if (order.spendAuth === 'pending' || order.spendAuth === 'rejected') {
      stillQueued.push(order);
      continue;
    }

    const claimant = claimedBy !== null ? staffState[claimedBy] : undefined;
    // Contractor progress is a flat BALANCE.contractor.speedMultiplier —
    // no skill, no PM interplay, no founder catch-up fatigue (recorded
    // decision, task-B3.3-brief.md: "contractors are external").
    const rate = order.contractor
      ? ctx.balance.contractor.speedMultiplier
      : claimant?.role === 'founder' && ctx.isCatchUp
        ? ctx.balance.founderOfflineEffectiveness
        : 1;
    const progressTicks = order.progressTicks + rate;

    if (progressTicks < order.requiredTicks) {
      // ABSOLUTE due tick (contract-deltas.md/arch §2.6) — recomputed every
      // tick a job progresses, since `rate` can change tick-to-tick on
      // isCatchUp transitions (founder fatigue). "Now" for this computation
      // is ctx.tick + 1, matching completedAtTick's own convention below.
      const dueAtTick = ctx.tick + 1 + Math.ceil((order.requiredTicks - progressTicks) / rate);
      stillQueued.push({ ...order, progressTicks, dueAtTick });
      queueChanged = true;
      continue;
    }

    // Completion — the order is NOT re-pushed to stillQueued (removed from the queue).
    queueChanged = true;
    const completedOrder: WorkOrder = { ...order, progressTicks };
    events.push(...completionEvents(completedOrder, ctx));
    logger.debug(
      'workforce',
      { jobId: String(completedOrder.id), payloadKind: completedOrder.payload.kind },
      'job completed',
      ctx.tick,
    );

    // Skill growth (§4.1): the executor's jobsCompleted increments exactly
    // once per completed (non-construction) job; skill is recomputed from
    // the new total, but never DOWNGRADED (Math.max against the current
    // stored skill) — the founder is seeded at skill:3/jobsCompleted:0 (a
    // starting-competence grant, task-T3.1-brief.md's "decent generalist",
    // not something earned via this formula), so a naive unconditional
    // recompute would regress them to skill 1 the moment their first ever
    // completion recomputed skill from a jobsCompleted total that hasn't
    // caught up to that grant yet. Monotonic growth is also simply the
    // correct semantics for every hired role: nobody's competence should
    // visibly REGRESS from one completed job to the next.
    if (claimant) {
      const jobsCompleted = claimant.jobsCompleted + 1;
      const skill = Math.max(claimant.skill, computeSkill(jobsCompleted, ctx)) as 1 | 2 | 3;
      staffState = { ...staffState, [claimant.id]: { ...claimant, jobsCompleted, skill } };
      staffChanged = true;
    }

    const entry: WorkOrderHistoryEntry = {
      jobId: completedOrder.id,
      siteId: completedOrder.siteId,
      payloadKind: completedOrder.payload.kind,
      completedAtTick: ctx.tick + 1,
      durationTicks: completedOrder.requiredTicks,
      executedBy: claimedBy ?? CONTRACTOR_STAFF_ID,
      // Contractor repairs cost the MULTIPLIED (2×) amount actually charged
      // to the 'contractors' envelope, not the in-house payload.costCents —
      // recomputed here (rather than stored) since the multiplier is
      // deterministic from balance + the order's own `contractor` flag.
      costCents:
        completedOrder.payload.kind === 'repair'
          ? completedOrder.contractor
            ? Math.round(completedOrder.payload.costCents * ctx.balance.contractor.costMultiplier)
            : completedOrder.payload.costCents
          : 0,
    };
    historyBySite ??= {};
    const existingBucket = historyBySite[completedOrder.siteId] ?? claimed.history[completedOrder.siteId] ?? [];
    historyBySite[completedOrder.siteId] = trimHistory([...existingBucket, entry], HISTORY_RETENTION_PER_SITE);
  }

  if (constructionRatesByBuild) {
    for (const [key, rate] of constructionRatesByBuild) {
      events.push({ kind: 'construction.laborContributed', buildId: buildId(key), ticks: rate });
    }
  }

  // Reference-identity preserved when nothing actually changed (e.g. an
  // empty queue, or every job blocked/already-at-capacity) — arch §5's
  // domain-sliced diffing relies on stub/no-op ticks returning the same
  // object, not a content-equal-but-new one.
  let nextState: WorkforceState = queueChanged ? { ...claimed, queue: stillQueued } : claimed;
  if (staffChanged) {
    nextState = { ...nextState, staff: staffState };
  }
  if (historyBySite) {
    nextState = { ...nextState, history: { ...nextState.history, ...historyBySite } };
  }

  // Salary accrual is NOT emitted here (contract-deltas.md, T3.2 fix round):
  // economy posts lease + salary opex directly at day boundaries, reading
  // the staff roster via ctx.selectors.workforce — a plan double-count this
  // resolves. The 'salaries' envelope category stays informational (no
  // authorization path for salaries).

  return { state: nextState, events };
}

function applyActionImpl(state: WorkforceState, action: WorkforceAction, ctx: TickContext): { state: WorkforceState; events: DomainEvent[] } {
  switch (action.kind) {
    case 'job.enqueue':
      return enqueueOrder(state, action.payload, action.siteId, action.priorityBand ?? 1, ctx);

    case 'job.cancel': {
      const queue = state.queue.filter((order) => order.id !== action.jobId);
      return queue.length === state.queue.length ? { state, events: [] } : { state: { ...state, queue }, events: [] };
    }

    case 'staff.hire': {
      const id = makeId(
        ctx,
        'staff',
        `${String(ctx.tick)}:${String(Object.keys(state.staff).length)}:${String(action.siteId)}`,
        staffId,
      );
      const member: StaffMember = {
        id,
        name: `${ROLE_LABEL[action.role]} ${id}`,
        role: action.role,
        skill: 1,
        siteId: action.siteId,
        salaryPerDayCents: salaryCentsFor(action.role, ctx),
        jobsCompleted: 0,
      };
      // Per-role capex spend (task-B3.2-brief.md) — hiring is a one-time
      // capital cost, not a recurring opex line, so it posts to the 'capex'
      // envelope (same category assets.ts's rack purchases use), never
      // 'salaries' (that's the DAILY recurring cost, posted by economy.ts's
      // own dailySalaryCents, not this one-shot spend).
      const events: DomainEvent[] = [
        { kind: 'economy.spendRequested', category: 'capex', amountCents: hireCostCentsFor(action.role, ctx), refId: String(id) },
      ];
      return { state: { ...state, staff: { ...state.staff, [id]: member } }, events };
    }

    case 'blueprint.save': {
      const existingIndex = state.blueprints.findIndex((t) => t.id === action.template.id);
      const blueprints =
        existingIndex === -1
          ? [...state.blueprints, action.template]
          : state.blueprints.map((t, i) => (i === existingIndex ? action.template : t));
      return { state: { ...state, blueprints }, events: [] };
    }

    case 'blueprint.stamp':
      return stampBlueprintAction(state, action, ctx);

    case 'job.assignContractor':
      return assignContractorAction(state, action, ctx);

    case 'contractor.setAutoEscalate':
      return {
        state: { ...state, contractorAutoEscalate: { ...state.contractorAutoEscalate, [action.category]: action.enabled } },
        events: [],
      };
  }
}

// Per-role hire capex / salary (task-B3.2-brief.md): technician's hireCents/
// salaryPerDayCents are the EXISTING alpha top-level constants
// (ctx.balance.hireCents / ctx.balance.technicianSalaryPerDayCents) —
// electrician/pm read the new Beta B0.2 balance sub-tables
// (ctx.balance.electrician/pm) instead.
const ROLE_LABEL: Record<HireableStaffRole, string> = { technician: 'Technician', electrician: 'Electrician', pm: 'PM' };

function hireCostCentsFor(role: HireableStaffRole, ctx: TickContext): number {
  switch (role) {
    case 'technician':
      return ctx.balance.hireCents;
    case 'electrician':
      return ctx.balance.electrician.hireCents;
    case 'pm':
      return ctx.balance.pm.hireCents;
  }
}

function salaryCentsFor(role: HireableStaffRole, ctx: TickContext): number {
  switch (role) {
    case 'technician':
      return ctx.balance.technicianSalaryPerDayCents;
    case 'electrician':
      return ctx.balance.electrician.salaryPerDayCents;
    case 'pm':
      return ctx.balance.pm.salaryPerDayCents;
  }
}

function applyEventImpl(state: WorkforceState, event: DomainEvent, ctx: TickContext): { state: WorkforceState; events: DomainEvent[] } {
  switch (event.kind) {
    case 'workforce.repairJobRequested': {
      const anchorRackIds = ctx.selectors.contracts.selectAnchorRackIds(ctx.prevState);
      const isAnchor = anchorRackIds.includes(event.targetAssetId as RackId);
      const payload: WorkOrderPayload = { kind: 'repair', targetAssetId: event.targetAssetId, costCents: event.costCents };
      // emitSpendRequestNow: false — SETTLE-DEPTH-3 RULING (contract-deltas.md).
      // This is a settle-pass reaction to another domain's depth-1 event; emitting
      // economy.spendRequested here would be a depth-2 chain that economy's
      // depth-3 spendAuthorized/spendRejected response would push past
      // MAX_SETTLE_DEPTH=2. workforce.tick() emits the deferred request instead.
      return enqueueOrder(state, payload, event.siteId, isAnchor ? 0 : 1, ctx, false);
    }
    case 'economy.spendAuthorized':
      return { state: applySpendResolution(state, event.refId, 'authorized'), events: [] };
    case 'economy.spendRejected': {
      logger.warn('workforce', { refId: event.refId }, 'spend rejected — job stays blocked', ctx.tick);
      return { state: applySpendResolution(state, event.refId, 'rejected'), events: [] };
    }
    default:
      return { state, events: [] };
  }
}

// "Earliest job-completion tick" (task-T3.2-brief.md) as an ABSOLUTE tick
// (contract-deltas.md / T3.2 fix round, arch §2.6): the catch-up scheduler
// Math.min's every domain's nextScheduledEventTick against s.meta.tick +
// remaining, which only works if every domain returns the same (absolute)
// unit. WorkOrder.dueAtTick carries that absolute value, recomputed every
// tick a job progresses (see tickImpl/advanceContinuousImpl) — this hook
// just takes the minimum across claimed, unblocked jobs.
function nextScheduledEventTickImpl(state: WorkforceState): number | null {
  let min: number | null = null;
  for (const order of state.queue) {
    if (order.dueAtTick !== null && (min === null || order.dueAtTick < min)) {
      min = order.dueAtTick;
    }

    // Beta B3.3 fix round 1 (HIGH, coordinator review): an unclaimed job
    // whose own envelope category has auto-escalation enabled has a real
    // upcoming scheduled transition too — its escalation deadline — even
    // though it carries no dueAtTick (dueAtTick is only ever populated once
    // claimed or already converted). Without surfacing this, catchUp()'s
    // discrete-event jump loop has no reason to stop anywhere near
    // BALANCE.contractorAutoEscalateAfterTicks (the fine-resolution window
    // is only 1h, half the 2h default threshold) and sails straight through
    // it — auto-escalation would only ever fire on the first LIVE tick()
    // call after catch-up ends, defeating its entire offline purpose
    // (design §4.7). Anchored on spendRequestedAtTick, the SAME field
    // autoEscalateContractorStep itself reads for its own elapsed-time
    // check, so the two stay consistent by construction (no separate
    // "enqueued at" field exists — global-constraints.md's migration list
    // for this task names only `contractor`/`contractorAutoEscalate`).
    // Construction-kind orders are explicitly excluded (task-B3.3 fix round
    // 1, MEDIUM — same recorded decision as assignContractorAction/
    // autoEscalateContractorStep below: contractors handle discrete jobs,
    // not standing crew); redundant with envelopeCategoryForOrder already
    // returning null for that kind, but explicit here too so this stays
    // correct even if a future task ever gives construction its own
    // category.
    if (order.claimedBy !== null || order.contractor || order.payload.kind === 'construction') continue;
    if (order.spendRequestedAtTick === null) continue;
    const category = envelopeCategoryForOrder(order);
    if (category === null || !state.contractorAutoEscalate[category]) continue;

    // The tick catchUp() must land on is the ABSOLUTE tick its own
    // documented contract expects: "the tick() call that brings meta.tick
    // from dueTick-1 to dueTick is where the due transition fires"
    // (catchup.test.ts). autoEscalateContractorStep's own condition is
    // STRICT (`elapsed > threshold`, task-B3.3-brief.md's "> 2h",
    // boundary-tested) — the tick() call that actually performs the
    // conversion is the one whose ctx.tick equals
    // spendRequestedAtTick + threshold + 1 (the first tick at which elapsed
    // exceeds the threshold), one MORE than the naive
    // "spendRequestedAtTick + threshold". The reported dueTick is that
    // firing ctx.tick PLUS this file's own dueAtTick "+1" convention on top
    // — +2 total. (A "+1" candidate was tried and empirically lands
    // catchUp()'s jump one tick short of the strict boundary, where
    // autoEscalateContractorStep correctly still declines to fire; since a
    // job that didn't convert re-reports the SAME candidate, the event-jump
    // loop's own `t > from` staleness guard then filters it out forever —
    // stranding the job. The catchUp() x workforce integration test,
    // task-catchup.test.ts, exercises exactly this boundary.)
    const escalationDueTick = order.spendRequestedAtTick + BALANCE.contractorAutoEscalateAfterTicks + 2;
    if (min === null || escalationDueTick < min) min = escalationDueTick;
  }
  return min;
}

// Bulk catch-up jump (arch §3.2): exact aggregate progress over
// [fromTick, toTick), same founder-fatigue rule as tick()'s progression
// step. advanceContinuous's return type is bare `S` (domain-module.ts) — it
// cannot emit events, so a job can finish (progressTicks >= requiredTicks)
// here without completing: completion (removal, history, sibling events) is
// deliberately deferred to whichever tick() call next observes it, since
// only tick()/applyAction/applyEvent are allowed to emit events. This keeps
// "exact aggregates" (the numeric math) and "discrete completion" (the
// event-emitting side-effect) cleanly separated, matching what the type
// signatures actually allow.
// 'construction'-kind orders are excluded (task-B3.1-brief.md): they're
// persistent standing crew assignments whose own progressTicks/requiredTicks/
// dueAtTick fields are meaningless (BALANCE.laborHours.construction is 0 by
// design) — their real progress lives entirely in construction.ts's own
// Build.laborTicksContributed/dueAtTick, advanced by construction.ts's own
// advanceContinuous, not this one. Leaving them out here keeps
// nextScheduledEventTickImpl from ever reporting a meaningless dueAtTick for
// a job that never actually completes through this file's own path.
// Beta B3.3: a contractor job is progressable UNCLAIMED (claimedBy stays
// null forever, task-B3.3-brief.md) — `order.contractor` substitutes for
// the claimedBy-!==-null check every other job still needs.
function isProgressable(order: WorkOrder): boolean {
  return (
    order.payload.kind !== 'construction' &&
    (order.claimedBy !== null || order.contractor) &&
    order.spendAuth !== 'pending' &&
    order.spendAuth !== 'rejected'
  );
}

function advanceContinuousImpl(state: WorkforceState, fromTick: number, toTick: number, ctx: TickContext): WorkforceState {
  const elapsed = toTick - fromTick;
  if (elapsed <= 0) return state;
  if (!state.queue.some(isProgressable)) return state;

  const queue = state.queue.map((order) => {
    if (!isProgressable(order)) return order;
    const claimant = order.claimedBy !== null ? state.staff[order.claimedBy] : undefined;
    const rate = order.contractor
      ? ctx.balance.contractor.speedMultiplier
      : claimant?.role === 'founder' && ctx.isCatchUp
        ? ctx.balance.founderOfflineEffectiveness
        : 1;
    const progressTicks = order.progressTicks + elapsed * rate;
    // Same ABSOLUTE dueAtTick refresh as tickImpl's progression step
    // (contract-deltas.md) — "now" here is toTick, this call's end point.
    const dueAtTick = toTick + Math.ceil(Math.max(0, order.requiredTicks - progressTicks) / rate);
    return { ...order, progressTicks, dueAtTick };
  });

  return { ...state, queue };
}

function retentionPolicyImpl(state: WorkforceState): WorkforceState {
  let changed = false;
  const history: Record<SiteId, WorkOrderHistoryEntry[]> = {};
  for (const [site, entries] of Object.entries(state.history) as [SiteId, WorkOrderHistoryEntry[]][]) {
    const trimmed = trimHistory(entries, HISTORY_RETENTION_PER_SITE);
    history[site] = trimmed;
    if (trimmed !== entries) changed = true;
  }
  return changed ? { ...state, history } : state;
}

export const workforceRealModule: DomainModule<WorkforceState> = {
  initial: initialWorkforceState,
  tick: tickImpl,
  applyAction: (state, action, ctx) => {
    // Action is the GLOBAL union (domain-module.ts) — only route kinds this
    // domain actually owns (ACTION_OWNER, reducer.ts); anything else reaching
    // here would be a routing bug upstream, not workforce's to interpret.
    switch (action.kind) {
      case 'job.enqueue':
      case 'job.cancel':
      case 'staff.hire':
      case 'blueprint.save':
      case 'blueprint.stamp':
      case 'job.assignContractor':
      case 'contractor.setAutoEscalate':
        return applyActionImpl(state, action, ctx);
      default:
        return { state, events: [] };
    }
  },
  applyEvent: applyEventImpl,
  nextScheduledEventTick: nextScheduledEventTickImpl,
  advanceContinuous: advanceContinuousImpl,
  retentionPolicy: retentionPolicyImpl,

  // global-constraints.md save-migration mechanism: v1 -> v2 (Beta B3.2,
  // EXTENDED by B3.3 — same filler function, per global-constraints.md's
  // "B3.2 + B3.3 + B3.4 (workforce — later tasks EXTEND the same filler)").
  // B3.2's half: fills the new required StaffMember.jobsCompleted field with
  // 0 on every staff record — a v1 save predates job-completion tracking
  // entirely, so 0 is the only honest default (this mirrors construction.ts's
  // own migrations[1] reasoning for its own new fields). `role` is NOT
  // filled here — it already exists on every v1 StaffMember (verified
  // against save-v1-minimal.json: the alpha founder's raw JSON already
  // stores `"role": "founder"`), and 'founder' is still a valid StaffRole
  // value under this task's broadened enum (StaffRole just gained
  // 'electrician'/'pm' as ADDITIONAL values technician/founder already had
  // company with — no existing value needs remapping).
  // B3.3's half: fills WorkOrder.contractor false on every v1 queue entry
  // (a v1 save predates contractor fallback entirely — no job was ever
  // converted) and WorkforceState.contractorAutoEscalate all-false (every
  // category starts disabled, matching a brand-new game's default per
  // initialWorkforceState).
  // `prev`/`prev.staff` can be undefined (save.test.ts's synthetic v0->v1
  // chaining test constructs a save with no `workforce` key at all) —
  // treated the same as an already-empty staff map/queue rather than
  // throwing.
  migrations: {
    1: (prev: unknown): WorkforceState => {
      const v1 = prev as
        | {
            staff?: Record<string, Omit<StaffMember, 'jobsCompleted'>>;
            queue?: Omit<WorkOrder, 'contractor'>[];
            history?: WorkforceState['history'];
            blueprints?: WorkforceState['blueprints'];
          }
        | undefined;
      const staff: Record<string, StaffMember> = {};
      for (const [id, member] of Object.entries(v1?.staff ?? {})) {
        staff[id] = { ...member, jobsCompleted: 0 };
      }
      const queue: WorkOrder[] = (v1?.queue ?? []).map((order) => ({ ...order, contractor: false }));
      return {
        staff,
        queue,
        history: v1?.history ?? {},
        blueprints: v1?.blueprints ?? [],
        contractorAutoEscalate: allFalseAutoEscalate(),
      };
    },
  },
};
