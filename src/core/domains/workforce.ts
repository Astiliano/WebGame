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
  // possible without this domain needing ctx/selectors to derive a
  // crew-dependent completion tick live (task-BI0's later `now` widening
  // only filters stale candidates against the current tick; it still
  // doesn't let nextScheduledEventTick compute a fresh projection from
  // scratch — the absolute value still has to be precomputed and stored).
  // Recomputed every tick()/advanceContinuous call a claimed job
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
  // Beta B3.4 (§4.4): true when this job is a non-contractor 'repair' with
  // its site's parts stock at 0 — DERIVED each tick (recomputePartsBlocked,
  // tickImpl) from the site's live PartsDepot.stock, never authored by an
  // action, always false for every other payload kind and for contractor
  // repairs (§4.4: "premium includes parts" — contractor repairs never
  // check stock at all). Gates claimJobs the same way spendAuth's
  // pending/rejected states do — an unclaimed job the queue otherwise would
  // hand to an idle tech stays put until parts are back in stock. Migration
  // default: false (recomputed for real on the very next tick() call
  // regardless — same "safe because immediately recomputed" reasoning
  // construction.ts's own dueAtTick migration default uses).
  partsBlocked: boolean;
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

// Beta B3.4 (§4.4): per-site spare-parts inventory — "parts are labor
// consumables" (task-B3.4-brief.md), so workforce owns them rather than
// assets (which owns the racks/cooling units the parts eventually repair).
// `pending` is the in-transit freight queue (each entry a single
// parts.order's worth, since one order can be authorized independently of
// any other); `autoRestock`/`restockThreshold` are the per-site automation
// toggle workforce.tick's own auto-restock step (below) reads every tick.
export interface PartsDepot {
  stock: number;
  pending: { qty: number; arrivesAtTick: number }[];
  autoRestock: boolean;
  restockThreshold: number;
}

// Beta B3.4 — FLAGGED DEVIATION from the brief's literal "Produces"
// interfaces (task-B3.4-brief.md only names PartsDepot/WorkOrder.
// partsBlocked as persisted shapes): a parts.order emits TWO INDEPENDENT
// economy.spendRequested events (repairs + freight), each resolved by its
// own economy.spendAuthorized/spendRejected — and the recorded decision is
// "the order is created only when BOTH spends authorize; reject either =>
// no depot change". The existing spendAuth machinery (WorkOrder.spendAuth)
// only ever tracks ONE pending spend per entity; there is no built-in way to
// know "has the OTHER half of this dual-spend order resolved yet, and how"
// without somewhere to park that information between the two
// applyEvent(economy.spendAuthorized/Rejected) calls settle() makes for the
// SAME tick (reducer.ts's settle() processes a tick's/action's emitted
// event batch sequentially, threading state through each call — verified
// against reducer.ts: both spend requests are emitted from the SAME
// applyAction/tick call, so both land in the SAME settle() queue at the
// same depth and their two resolutions are processed one after the other
// within the SAME depth-2 pass, never crossing a tick boundary). This
// record is that parking spot, keyed by the refId both spend events share.
// It is genuinely internal bookkeeping — no selector exposes it, no UI
// needs it, and it is deleted the moment both halves resolve.
interface PartsOrderInFlight {
  siteId: SiteId;
  qty: number;
  orderedAtTick: number; // "now" for arrivesAtTick = orderedAtTick + freightTicks once both spends authorize
  repairsOutcome: 'pending' | 'authorized' | 'rejected';
  freightOutcome: 'pending' | 'authorized' | 'rejected';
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
  // Beta B3.4 (§4.4): per-site spare-parts depots. A SPARSE map — see
  // getDepot's own comment for why "every site in the save's topology" is
  // deliberately NOT eagerly seeded here (migrations[1] leaves this `{}`);
  // every read/write goes through getDepot, which lazily materializes
  // BALANCE.parts's defaults for any site with no explicit entry yet, so an
  // absent entry is behaviorally identical to an explicitly-seeded one.
  parts: Record<SiteId, PartsDepot>;
  // Beta B3.4 — internal only (see PartsOrderInFlight's own comment above).
  partsOrdersInFlight: Record<string, PartsOrderInFlight>;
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
  return {
    staff: {},
    queue: [],
    history: {},
    blueprints: [],
    contractorAutoEscalate: allFalseAutoEscalate(),
    parts: {},
    partsOrdersInFlight: {},
  };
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
  | { kind: 'contractor.setAutoEscalate'; category: EnvelopeCategory; enabled: boolean }
  // Beta B3.4 (§4.4): manual parts order — qty <= 0 is a no-op (same
  // defensive convention as job.cancel's unknown-jobId no-op).
  | { kind: 'parts.order'; siteId: SiteId; qty: number }
  // Beta B3.4 (§4.4): per-site auto-restock toggle; `threshold` is optional
  // (omitted leaves the site's current/default restockThreshold untouched).
  | { kind: 'parts.setAutoRestock'; siteId: SiteId; enabled: boolean; threshold?: number };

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

// Beta B3.6 (§3.3): the one scope-sensitive multiplier on a move order's
// duration — a cross-site relocation carries real freight/logistics
// overhead a same-room or same-site cross-room move doesn't, so its
// baseline labor-hours are stretched by BALANCE.move.crossSiteDurationMultiplier
// (3x). Every other payload kind, and every other move scope (inRoom/
// crossRoom), returns 1 (a no-op multiplier) — those stay exactly the
// "free and fast" duration they always were (task-B3.6-brief.md: "inRoom/
// crossRoom stay free and fast (unchanged)").
function moveDurationMultiplier(payload: WorkOrderPayload, ctx: TickContext): number {
  return payload.kind === 'move' && payload.scope === 'crossSite' ? ctx.balance.move.crossSiteDurationMultiplier : 1;
}

// requiredTicks = laborHours[kind]×3600 ÷ (rateByLevel[skill] × toolMult ×
// pmBonus) (task-B3.2-brief.md verbatim), extended by moveDurationMultiplier
// (task-B3.6-brief.md, §3.3) — multiplied into the SAME Math.round call
// (rather than rounded separately and then scaled) so a skill-1/tool-1/pm-1
// baseline cross-site move is EXACTLY 3x its inRoom/crossRoom counterpart,
// with no rounding drift between the two paths. toolMult comes from B1.2's
// real selector (ctx.selectors.assets — this file's former hardcoded
// TOOL_MULTIPLIER=1 seam is replaced here); pmBonus is workforce's own data
// (every PM currently on staff.siteId===siteId), computed from the local
// `state` parameter rather than ctx.selectors.workforce/ctx.prevState — a
// staff.hire ACTION and this domain's own tick() both see their OWN
// just-mutated `state.staff` before any OTHER domain's ctx.prevState
// snapshot would (same reasoning as claimJobs' pre-existing direct
// `state.staff` reads, never routed through the selector layer for
// same-domain data).
function computeRequiredTicks(
  payload: WorkOrderPayload,
  skill: 1 | 2 | 3,
  siteId: SiteId,
  state: WorkforceState,
  ctx: TickContext,
): number {
  const kind = payload.kind;
  const skillRate = ctx.balance.skills.rateByLevel[skill];
  const toolMult = ctx.selectors.assets.selectToolMultiplier(ctx.prevState, siteId, kind);
  const pmBonus = pmBonusForSite(Object.values(state.staff), siteId, ctx);
  const durationMult = moveDurationMultiplier(payload, ctx);
  return Math.round((ctx.balance.laborHours[kind] * TICKS_PER_HOUR * durationMult) / (skillRate * toolMult * pmBonus));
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
// function only controls the baseline duration. moveDurationMultiplier
// (Beta B3.6, §3.3) still applies here too — a contractor doing a
// cross-site move still incurs the same 3x duration overhead; only the
// staffing multipliers are stripped by contractor conversion, not the
// scope-inherent duration cost.
function computeContractorRequiredTicks(payload: WorkOrderPayload, siteId: SiteId, ctx: TickContext): number {
  const toolMult = ctx.selectors.assets.selectToolMultiplier(ctx.prevState, siteId, payload.kind);
  const durationMult = moveDurationMultiplier(payload, ctx);
  return Math.round((ctx.balance.laborHours[payload.kind] * TICKS_PER_HOUR * durationMult) / toolMult);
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
// posts against. 'repair' jobs post a real spendRequested ('repairs' — see
// enqueueOrder's `isCosted`); 'maintenance' jobs never cost cash but DO carry
// the 'maintenance' category as of Beta B3.5 (§3.10) — the pre-existing
// `contractorAutoEscalate.maintenance` toggle (task-B3.3-brief.md's
// all-categories map) was otherwise permanently dead, since nothing before
// B3.5 ever gave a maintenance-kind order a category to key it on. Every
// other kind returns null, meaning it can never participate in per-category
// auto-escalation (there's no toggle to check) even though it CAN still be
// converted manually via job.assignContractor (at zero cost, baseCostCentsFor
// above).
function envelopeCategoryForOrder(order: WorkOrder): EnvelopeCategory | null {
  if (order.payload.kind === 'repair') return 'repairs';
  if (order.payload.kind === 'maintenance') return 'maintenance';
  return null;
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
  const requiredTicks = computeContractorRequiredTicks(order.payload, order.siteId, ctx);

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
// also means only jobs with BOTH a category AND a populated
// spendRequestedAtTick are ever auto-escalation candidates — as of task-B3.3,
// that was 'repair' alone; Beta B3.5 (§3.10) extends it to 'maintenance' too
// (enqueueOrder stamps spendRequestedAtTick for maintenance jobs immediately
// at enqueue, uncosted or not — see enqueueOrder's own comment), so an
// auto-enqueued (or manually job.enqueue'd) maintenance order composes into
// this SAME mechanism with zero changes needed here — consistent with
// envelopeCategoryForOrder's null return for every OTHER kind. Ordering when
// several qualify: state.queue's own insertion order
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
//
// Beta B3.5 (§3.10): 'maintenance' jobs are never costed (isCosted stays
// repair-only — no cash spend, no economy.spendRequested), but DO now carry
// a real envelope category (envelopeCategoryForOrder) so B3.3's per-category
// auto-escalation can apply to them — that mechanism's elapsed-time anchor
// IS spendRequestedAtTick (autoEscalateContractorStep's own comment), so a
// maintenance job must get one stamped too, or it could never become an
// auto-escalation candidate regardless of the toggle. Unlike a deferred
// repair (spendRequestedAtTick stays null until tickImpl's step 0 catches
// up), maintenance never goes through that reactive applyEvent path at all
// (only workforce.repairJobRequested does, and that only ever creates
// 'repair' orders) — so stamping immediately and unconditionally here is
// always correct, with no separate "catch up the stamp" step ever needed.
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
  const requiredTicks = computeRequiredTicks(payload, 1, siteId, state, ctx);
  const id = makeId(ctx, 'job', `${String(ctx.tick)}:${String(state.queue.length)}:${payload.kind}:${String(siteId)}`, jobId);
  // Beta B3.6 (§3.3): a 'crossSite' move is costed exactly like a repair —
  // freight (BALANCE.move.crossSiteFreightCentsPerRack, flat per rack) posts
  // to the 'freight' envelope, gated by the same spendAuth handshake
  // (pending at enqueue, blocks progress, authorization/rejection resolved
  // by applySpendResolution — that resolver already matches purely on
  // refId===order.id, no category-specific branching needed there).
  // inRoom/crossRoom stay uncosted ("free and fast", task-B3.6-brief.md).
  const isCrossSiteMove = payload.kind === 'move' && payload.scope === 'crossSite';
  const isCosted = payload.kind === 'repair' || isCrossSiteMove;
  const requestNow = isCosted && emitSpendRequestNow;
  const stampSpendRequestedAtTick = requestNow || payload.kind === 'maintenance';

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
    spendRequestedAtTick: stampSpendRequestedAtTick ? ctx.tick : null,
    contractor: false, // every job starts in-house; conversion is an explicit later step (job.assignContractor / auto-escalation)
    // Always false at enqueue — recomputePartsBlocked (tickImpl) runs before
    // claimJobs on every tick() call, and claiming never happens outside
    // tickImpl, so this is corrected before it could ever gate anything.
    partsBlocked: false,
  };

  const events: DomainEvent[] = [];
  if (requestNow) {
    if (payload.kind === 'repair') {
      events.push({ kind: 'economy.spendRequested', category: 'repairs', amountCents: payload.costCents, refId: String(id) });
    } else if (isCrossSiteMove) {
      events.push({ kind: 'economy.spendRequested', category: 'freight', amountCents: ctx.balance.move.crossSiteFreightCentsPerRack, refId: String(id) });
    }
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
        order.claimedBy === null &&
        !order.contractor &&
        order.spendAuth !== 'pending' &&
        order.spendAuth !== 'rejected' &&
        !order.partsBlocked, // Beta B3.4 (§4.4): a stock-0 repair stays queued until parts are back in stock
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

    const requiredTicks = computeRequiredTicks(order.payload, winner.skill, order.siteId, state, ctx);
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

// Beta B3.4 (§4.4) — the depot defaults BALANCE.parts specifies ("Migration
// seeds EVERY site ... with { stock: orderBatch, pending: [], autoRestock:
// false, restockThreshold: defaultRestockThreshold } so v1 saves don't
// strand mid-repair jobs", task-B3.4-brief.md). FLAGGED DEVIATION: this task
// applies that default LAZILY (every read/write goes through getDepot
// below) rather than eagerly at migration time. Verified against
// domain-module.ts (`migrations?: Record<number, (prev: unknown) =>
// unknown>`) and save.ts's migrate() (`nextState[domain] =
// migration(rawState[domain])`, called with ONLY that one domain's own raw
// slice): a domain's migrations[1] has no access to any OTHER domain's raw
// state, so "seed a PartsDepot for every site in the save's TOPOLOGY" is not
// implementable from within workforce's own migration without widening the
// shared migration signature and save.ts's call site — both outside this
// task's Files list (workforce.ts/selectors/workforce.ts/ACTION_OWNER only),
// and a change that would ripple into every other domain's already-shipped
// migrations[1]. The lazy default achieves the identical OBSERVABLE
// contract instead — "does not strand a mid-repair job" holds because
// getDepot returns exactly these values for ANY site absent from
// `state.parts`, migrated or brand-new — and is arguably more correct than
// eager per-site seeding would have been anyway: a site created AFTER
// migration (impossible in Beta's single-site scope, but not something this
// function should assume) gets a working depot too, with no separate
// "site created" seeding hook required.
function defaultPartsDepot(ctx: TickContext): PartsDepot {
  return { stock: ctx.balance.parts.orderBatch, pending: [], autoRestock: false, restockThreshold: ctx.balance.parts.defaultRestockThreshold };
}

function getDepot(state: WorkforceState, site: SiteId, ctx: TickContext): PartsDepot {
  return state.parts[site] ?? defaultPartsDepot(ctx);
}

// Shared by the parts.order ACTION and the auto-restock tick step (below) —
// the one place a dual-spend parts order is actually created, so "every
// order emits exactly these two spendRequested events and starts tracked in
// partsOrdersInFlight" is true by construction. `idSeed` must vary across
// sibling calls made within the same tick (same ctx.rng-collision caveat as
// makeId's own doc comment) — callers pass in enough of (tick, siteId, qty,
// a running count) to guarantee that.
function createPartsOrder(
  state: WorkforceState,
  siteId: SiteId,
  qty: number,
  ctx: TickContext,
  idSeed: string,
): { state: WorkforceState; events: DomainEvent[] } {
  const repairsCents = qty * ctx.balance.parts.unitCostCents;
  const freightCents = Math.round(qty * ctx.balance.parts.unitCostCents * ctx.balance.parts.freightFeeFraction);
  const refId = makeId(ctx, 'parts-order', idSeed, (raw) => raw);

  const inFlight: PartsOrderInFlight = {
    siteId,
    qty,
    orderedAtTick: ctx.tick,
    repairsOutcome: 'pending',
    freightOutcome: 'pending',
  };

  const events: DomainEvent[] = [
    { kind: 'economy.spendRequested', category: 'repairs', amountCents: repairsCents, refId },
    { kind: 'economy.spendRequested', category: 'freight', amountCents: freightCents, refId },
  ];

  return {
    state: { ...state, partsOrdersInFlight: { ...state.partsOrdersInFlight, [refId]: inFlight } },
    events,
  };
}

// task-B3.4-brief.md's recorded decision: "the order is created only when
// BOTH spends authorize; reject either => no depot change, retry via
// auto-restock next tick if enabled." FLAGGED DEVIATION (brief: "document
// whatever the spendAuth machinery actually permits"): economy's
// applyEvent(economy.spendRequested) is unconditional and immediate — an
// authorized spend deducts cash and posts spendThisMonthCents in the SAME
// call that emits spendAuthorized, with no refund/reversal event anywhere
// in this codebase. So when repairs and freight resolve DIFFERENTLY (only
// possible offline — online spend never rejects, economy.ts's own
// `wouldBreach && ctx.isCatchUp` gate), the authorized half's cash is
// already spent with nothing to show for it: true both-or-neither
// atomicity would need a refund mechanism this task does not have license
// to invent (no such event is in the brief's interfaces, and adding one
// would need EVENT_OWNER/domain-events.ts changes outside this task's
// Files list). What IS achieved, and what this function implements: the
// DEPOT never reflects a half-authorized order (no phantom parts, no
// phantom pending arrival) — only the ledger may show a small, rare,
// documented leak.
// Fix round 1 (coordinator-adjudicated MUST-FIX, reviewer-proven bug): a
// MIXED resolution (one half authorized, the other rejected — only reachable
// offline, since online spend never rejects) must NOT be treated the same as
// a both-rejected clean slate. The original version of this function dropped
// the tracking entry unconditionally once both halves were non-pending,
// regardless of WHICH outcome each carried — but the authorized half's cash
// is already spent (economy's spendRequested handler deducts immediately,
// unconditionally). Discarding the entry left nothing distinguishing "never
// tried" from "half-paid-for": autoRestockStep's own condition (stock <
// threshold && autoRestock && no PENDING DELIVERY) still held next tick
// (the depot's `pending` array was never touched either way), so it created
// a BRAND NEW order re-requesting BOTH halves again — silently re-charging
// the half that already succeeded, repeatedly, for as long as cap pressure
// persisted. Exactly the failure mode budget caps exist to prevent.
//
// Fixed shape: only a fully-resolved SAME-outcome pair is terminal —
// both-authorized commits the depot arrival; both-rejected discards the
// entry (today's original clean-slate behavior, unchanged — neither half
// was ever charged, so a completely fresh retry is correct and safe). A
// MIXED pair is kept tracked (falls through to the same "not yet terminal"
// branch a still-pending half uses) so retryMixedPartsOrders (below) can
// re-request ONLY the missing half against the SAME refId/qty, never a new
// order. See autoRestockStep's own updated "no pending AND no in-flight
// order for this site" guard for the other half of this fix (preventing the
// duplicate-order path in the first place).
function applyPartsSpendResolution(
  state: WorkforceState,
  refId: string,
  category: EnvelopeCategory,
  outcome: 'authorized' | 'rejected',
  ctx: TickContext,
): WorkforceState {
  const existing = state.partsOrdersInFlight[refId];
  if (existing === undefined) return state;
  if (category !== 'repairs' && category !== 'freight') return state; // defensive — parts orders only ever use these two

  const updated: PartsOrderInFlight =
    category === 'repairs' ? { ...existing, repairsOutcome: outcome } : { ...existing, freightOutcome: outcome };

  const bothAuthorized = updated.repairsOutcome === 'authorized' && updated.freightOutcome === 'authorized';
  const bothRejected = updated.repairsOutcome === 'rejected' && updated.freightOutcome === 'rejected';

  if (bothRejected) {
    // Clean slate — neither half was ever charged; nothing to retry, and
    // nothing prevents a completely fresh order attempt later.
    const { [refId]: _settled, ...remaining } = state.partsOrdersInFlight;
    return { ...state, partsOrdersInFlight: remaining };
  }

  if (!bothAuthorized) {
    // Either still awaiting the other half's FIRST resolution (one still
    // 'pending'), or a MIXED settled pair (one authorized, one rejected) —
    // both cases keep the entry tracked exactly as-is; only
    // retryMixedPartsOrders (below) knows how to move a mixed pair forward
    // (this function only ever reacts to an actual economy response, never
    // re-requests on its own).
    return { ...state, partsOrdersInFlight: { ...state.partsOrdersInFlight, [refId]: updated } };
  }

  const { [refId]: _settled, ...remaining } = state.partsOrdersInFlight;
  const depot = getDepot(state, updated.siteId, ctx);
  const nextDepot: PartsDepot = {
    ...depot,
    pending: [...depot.pending, { qty: updated.qty, arrivesAtTick: updated.orderedAtTick + ctx.balance.parts.freightTicks }],
  };
  logger.debug(
    'workforce',
    { siteId: String(updated.siteId), qty: String(updated.qty), arrivesAtTick: String(updated.orderedAtTick + ctx.balance.parts.freightTicks) },
    'parts order authorized — freight in transit',
    ctx.tick,
  );
  return { ...state, partsOrdersInFlight: remaining, parts: { ...state.parts, [updated.siteId]: nextDepot } };
}

// Fix round 1 (coordinator-adjudicated MUST-FIX) — the other half of the fix:
// re-requests ONLY the still-rejected category of a mixed (one authorized,
// one rejected) tracked order, reusing the SAME refId/qty, so the eventual
// second success resolves against the SAME order exactly once (never a new
// refId, never a re-charge of the already-authorized half). Deliberately NOT
// throttled by autoRestockStep's own "one NEW order per tick" cap — this
// isn't a fresh discretionary spend decision, it's completing an obligation
// the fleet is already on the hook for (half the cash is already gone), so
// every mixed entry gets its missing half re-requested every tick until it
// resolves. Runs unconditionally every tick() call — not gated on the site's
// own `autoRestock` toggle, deliberately: this order may have been placed
// manually (parts.order) with autoRestock off entirely, and the fix must
// still retry it (the alternative — silently abandoning an already-paid-for
// half — is the exact "residual leak" documented in the report as a
// follow-up needing an economy-owned refund event, not a reason to widen
// this leak further by skipping retries too).
function retryMixedPartsOrders(state: WorkforceState, ctx: TickContext): { state: WorkforceState; events: DomainEvent[] } {
  const events: DomainEvent[] = [];
  let partsOrdersInFlight: Record<string, PartsOrderInFlight> | null = null;

  for (const [refId, order] of Object.entries(state.partsOrdersInFlight)) {
    const missingCategory: EnvelopeCategory | null =
      order.repairsOutcome === 'rejected' && order.freightOutcome === 'authorized'
        ? 'repairs'
        : order.freightOutcome === 'rejected' && order.repairsOutcome === 'authorized'
          ? 'freight'
          : null;
    if (missingCategory === null) continue;

    const amountCents =
      missingCategory === 'repairs'
        ? order.qty * ctx.balance.parts.unitCostCents
        : Math.round(order.qty * ctx.balance.parts.unitCostCents * ctx.balance.parts.freightFeeFraction);

    events.push({ kind: 'economy.spendRequested', category: missingCategory, amountCents, refId });
    partsOrdersInFlight ??= { ...state.partsOrdersInFlight };
    partsOrdersInFlight[refId] =
      missingCategory === 'repairs' ? { ...order, repairsOutcome: 'pending' } : { ...order, freightOutcome: 'pending' };
    logger.debug(
      'workforce',
      { refId, siteId: String(order.siteId), missingCategory },
      'parts order: retrying the still-rejected half (never re-charging the authorized half)',
      ctx.tick,
    );
  }

  return partsOrdersInFlight ? { state: { ...state, partsOrdersInFlight }, events } : { state, events };
}

// tickImpl step 0.2 (task-B3.4-brief.md): pending freight arrivals resolve
// into stock — "arrival processed when ctx.tick >= arrivesAtTick" (per this
// task's kickoff instructions, the SAME B1.1-precedent `>=` self-healing
// convention assets.ts's processGenerationLaunches uses, NOT B3.3's
// strict-inequality "+2" auto-escalation case: an arrivesAtTick is a
// STATE-SCHEDULED tick computed exactly at order-authorization time, not a
// derived "first tick some condition becomes newly true" boundary, so there
// is no "+1 too early" strict-vs-inclusive subtlety to account for here —
// nextScheduledEventTickImpl below reports `arrivesAtTick + 1` as the
// candidate (same as assets.ts's `launch.atTick + 1`), and firing here uses
// `>=` so a late-processed (or migrated-past-due) arrival still resolves
// rather than being silently skipped forever.
function processPartsArrivals(state: WorkforceState, ctx: TickContext): WorkforceState {
  let changed = false;
  const parts: Record<SiteId, PartsDepot> = { ...state.parts };
  for (const [site, depot] of Object.entries(state.parts) as [SiteId, PartsDepot][]) {
    const ready = depot.pending.filter((p) => ctx.tick >= p.arrivesAtTick);
    if (ready.length === 0) continue;
    const stillPending = depot.pending.filter((p) => ctx.tick < p.arrivesAtTick);
    const arrivedQty = ready.reduce((sum, p) => sum + p.qty, 0);
    parts[site] = { ...depot, stock: depot.stock + arrivedQty, pending: stillPending };
    changed = true;
    logger.debug('workforce', { siteId: String(site), qty: String(arrivedQty) }, 'parts arrived', ctx.tick);
  }
  return changed ? { ...state, parts } : state;
}

// tickImpl step 0.3 (task-B3.4-brief.md): "repair orders claimable requires
// stock >= 1 ... WorkOrder gains partsBlocked: boolean, derived each tick."
// Runs AFTER processPartsArrivals (so a stockout resolved by this SAME
// tick's arrival immediately unblocks claiming this same tick, rather than
// one tick late) and BEFORE claimJobs (so claimJobs' own claimable filter
// can simply read the freshly-derived flag). Only 'repair'-kind, unclaimed,
// non-contractor orders are ever gated — every other kind/state stays false
// (contractor repairs ignore stock entirely, §4.4: "premium includes
// parts").
function recomputePartsBlocked(state: WorkforceState, ctx: TickContext): WorkforceState {
  let queue: WorkOrder[] | null = null;
  for (let i = 0; i < state.queue.length; i++) {
    const order = state.queue[i];
    if (!order) continue;
    const shouldBeBlocked =
      order.payload.kind === 'repair' &&
      order.claimedBy === null &&
      !order.contractor &&
      getDepot(state, order.siteId, ctx).stock < 1;
    if (order.partsBlocked === shouldBeBlocked) continue;
    queue ??= [...state.queue];
    queue[i] = { ...order, partsBlocked: shouldBeBlocked };
  }
  return queue ? { ...state, queue } : state;
}

// tickImpl step 3 (task-B3.4-brief.md, depth-1): "stock < threshold &&
// autoRestock && no pending => emit the order ... at most one request per
// tick." Runs AFTER the completion loop (tickImpl step 2), not before — this
// tick's own parts consumption (a repair completing this same call) must be
// visible to this check, or a threshold crossed by THIS tick's completion
// would only be caught one tick late; since stock only ever changes via a
// completion (which always has its own scheduled dueAtTick) or an arrival
// (which always has its own scheduled arrivesAtTick+1), and both are
// already-guaranteed tick() calls per nextScheduledEventTickImpl below,
// running the check last within the SAME tick() call that just moved stock
// means no separate "retry" scheduling signal is needed — a rejected order
// simply leaves `pending` empty, so the identical condition re-fires
// (naturally "retries") the very next time tick() runs, task-B3.4-brief.md's
// "retry via auto-restock next tick if enabled." Only sites with an EXISTING
// explicit depot entry ever qualify — a lazily-defaulted (absent) depot
// always reads autoRestock: false (defaultPartsDepot), so
// parts.setAutoRestock is what first materializes a site's real entry.
// Sorted site order keeps this deterministic; returns after the FIRST
// qualifying site (fleet-wide cap, same one-per-tick shape as
// autoEscalateContractorStep).
function autoRestockStep(state: WorkforceState, ctx: TickContext): { state: WorkforceState; events: DomainEvent[] } {
  const siteIds = (Object.keys(state.parts) as SiteId[]).sort();
  for (const site of siteIds) {
    const depot = state.parts[site];
    if (depot === undefined) continue;
    if (!depot.autoRestock || depot.pending.length > 0 || depot.stock >= depot.restockThreshold) continue;
    // Fix round 1 (coordinator-adjudicated MUST-FIX, part 2): an order
    // already tracked for this site — fully pending OR mixed (one half
    // authorized, one rejected, awaiting retryMixedPartsOrders) — must block
    // a brand-new order here. `depot.pending` alone isn't enough: a mixed
    // order never touches `pending` (that only happens once BOTH halves
    // authorize), so without this check a rejected freight half would leave
    // "no pending" true forever, and this step would place a SECOND, entirely
    // new order every tick — re-requesting (and re-charging) the ALREADY
    // authorized repairs half of the first order, on top of the second
    // order's own repairs charge. One order per site in flight at a time.
    const hasInFlightOrderForSite = Object.values(state.partsOrdersInFlight).some((order) => order.siteId === site);
    if (hasInFlightOrderForSite) continue;

    const idSeed = `${String(ctx.tick)}:${String(site)}:auto`;
    const result = createPartsOrder(state, site, ctx.balance.parts.orderBatch, ctx, idSeed);
    logger.debug('workforce', { siteId: String(site), stock: String(depot.stock) }, 'auto-restock ordered', ctx.tick);
    return result; // one auto-restock request per tick, max
  }
  return { state, events: [] };
}

// Beta B3.5 (§3.10, tier ≥3 "Orchestration" — verdigris.selectAutomationEnabled,
// same gate B2.3's auto-restart and B4.3's auto-assign already read):
// resolves the SiteId for ANY currently-owned rack, installed or in storage.
// Mirrors assets.ts's own internal resolveRackSiteId, which this file cannot
// import directly (cross-domain reads only via ctx.selectors, global-
// constraints.md) — reconstructed here from already-exposed selectors only,
// and deliberately O(1) (three Record lookups), NOT
// ctx.selectors.topology.selectSiteOfRack: that selector instead does an
// O(slots) linear `Object.values(topology.slots).find(...)` scan for the
// matching rackId, which — called once per BELOW-THRESHOLD rack, every
// tick, over a multi-hour/72h run with a real slot count — blew well past
// the 72h-catch-up perf budget (global-constraints.md) in first-pass
// testing. A slotted rack already knows its OWN slotId (Rack.location), so
// walking slot -> row -> room -> site via selectRowForSlot/selectSiteForRoom
// (both direct Record lookups) never needs to search at all; a storage rack
// carries its own siteId directly on Rack.location.
// Derived (not imported) — a domain file may not import another domain's
// reducer file directly (eslint's no-restricted-imports fence, global-
// constraints.md's arch §2.2), so this reads assets.ts's real Rack shape
// structurally off TickContext's own selector-bag type instead of a
// `../domains/assets` import.
type RackForSiteResolution = NonNullable<ReturnType<TickContext['selectors']['assets']['selectRack']>>;

function resolveRackSiteIdForMaintenance(ctx: TickContext, rack: RackForSiteResolution): SiteId | null {
  if (rack.location.kind === 'storage') return rack.location.siteId;
  const row = ctx.selectors.topology.selectRowForSlot(ctx.prevState, rack.location.slotId);
  if (!row) return null;
  return ctx.selectors.topology.selectSiteForRoom(ctx.prevState, row.roomId);
}

// task-B3.5-brief.md (§3.10): every rack OR cooling unit (§3.5 — cooling
// explicitly included) below BALANCE.autoMaintenance.conditionThreshold, at
// a site where Orchestration (tier ≥3) is live, with no currently-open
// maintenance/repair order already targeting that asset. "No open order"
// reads the queue as of the point this runs in tickImpl (before claiming) —
// ANY order still in state.queue for that asset counts as open, regardless
// of claim/spendAuth/contractor status, since only a COMPLETED order is ever
// removed from the queue (tickImpl's own completion step, above).
// Deterministic, replay-safe ordering: selectAllRackIds/
// selectAllCoolingUnitIds both already return pre-sorted ids, so a plain
// left-to-right scan over each visits candidates in a stable order
// regardless of the underlying Record's own (unordered) key iteration.
//
// Perf (global-constraints.md: 72h catch-up <2s, ≤200KB gzip budgets;
// first-pass testing regressed tick-pipeline/catchup-perf/bot-sim runs past
// their budgets): bails out BEFORE touching a single rack/cooling unit
// unless AT LEAST ONE site has actually reached Orchestration — same
// fleet-wide pre-check task-B4.3-brief.md's own auto-assign step uses
// (contracts.ts, `selectAllSiteIds(...).some(selectAutomationEnabled)`)
// before its own full-rack scan. Every run's entire pre-Orchestration
// stretch (the vast majority of a typical playthrough, and of every
// synthetic multi-hour/day test run that never reaches tier 3 at all) never
// pays selectAllRackIds/selectAllCoolingUnitIds' per-tick scan-and-sort cost,
// let alone this file's own per-asset condition/site/hasOpenOrder checks.
function autoMaintenanceCandidates(
  state: WorkforceState,
  ctx: TickContext,
): { assetId: RackId | CoolingUnitId; siteId: SiteId; priorityBand: 0 | 1 }[] {
  const anyAutomationEnabled = ctx.selectors.topology
    .selectAllSiteIds(ctx.prevState)
    .some((site) => ctx.selectors.verdigris.selectAutomationEnabled(ctx.prevState, site));
  if (!anyAutomationEnabled) return [];

  const threshold = ctx.balance.autoMaintenance.conditionThreshold;
  const hasOpenOrder = (assetId: RackId | CoolingUnitId): boolean =>
    state.queue.some(
      (order) => (order.payload.kind === 'maintenance' || order.payload.kind === 'repair') && order.payload.targetAssetId === assetId,
    );

  // Fix round 1 (coordinator-adjudicated MEDIUM): datacenter-v2-design.md:297
  // elevates ANY repair/maintenance order touching an anchor-carrying rack to
  // the higher priority band, online and offline, with no auto-vs-manual
  // carve-out — the workforce.repairJobRequested handler (applyEventImpl,
  // below) already implements exactly this for repairs. Read once per tick
  // (not per-candidate) since selectAnchorRackIds returns the same fleet-wide
  // list for every rack checked this call.
  const anchorRackIds = ctx.selectors.contracts.selectAnchorRackIds(ctx.prevState);

  const candidates: { assetId: RackId | CoolingUnitId; siteId: SiteId; priorityBand: 0 | 1 }[] = [];

  for (const id of ctx.selectors.assets.selectAllRackIds(ctx.prevState)) {
    const rack = ctx.selectors.assets.selectRack(ctx.prevState, id);
    if (!rack || rack.condition >= threshold) continue;
    const site = resolveRackSiteIdForMaintenance(ctx, rack);
    if (site === null || !ctx.selectors.verdigris.selectAutomationEnabled(ctx.prevState, site)) continue;
    if (hasOpenOrder(id)) continue;
    candidates.push({ assetId: id, siteId: site, priorityBand: anchorRackIds.includes(id) ? 0 : 1 });
  }

  for (const id of ctx.selectors.assets.selectAllCoolingUnitIds(ctx.prevState)) {
    const unit = ctx.selectors.assets.selectCoolingUnit(ctx.prevState, id);
    if (!unit || unit.condition >= threshold) continue;
    const site = ctx.selectors.topology.selectSiteForRoom(ctx.prevState, unit.roomId);
    if (site === null || !ctx.selectors.verdigris.selectAutomationEnabled(ctx.prevState, site)) continue;
    if (hasOpenOrder(id)) continue;
    // Cooling units have no anchor concept (anchorRackIds is rack-only,
    // contracts.ts) — always band 1, same as an ordinary (non-anchor) rack.
    candidates.push({ assetId: id, siteId: site, priorityBand: 1 });
  }

  return candidates;
}

// tickImpl step 0.9 (task-B3.5-brief.md): enqueues a plain, uncosted,
// claimable 'maintenance' order (enqueueOrder — the SAME handshake every
// other job kind goes through; maintenance's own isCosted is false, so this
// resolves to spendAuth: 'notRequired' and never blocks a claim) for EVERY
// qualifying candidate this tick — NOT capped fleet-wide the way
// autoRestockStep/autoEscalateContractorStep's own "one per tick" caps are.
// The per-asset cap ("at most one enqueue per asset per tick") is true by
// construction here: each candidate is visited exactly once, and cross-asset
// enqueues within the SAME tick are explicitly allowed (two different assets
// both crossing the threshold in the same tick both enqueue, rather than one
// waiting a full tick behind the other). Priority band (0 for an
// anchor-carrying rack, 1 otherwise) is decided per-candidate by
// autoMaintenanceCandidates, above (datacenter-v2-design.md:297).
function autoMaintenanceStep(state: WorkforceState, ctx: TickContext): { state: WorkforceState; events: DomainEvent[] } {
  const candidates = autoMaintenanceCandidates(state, ctx);
  if (candidates.length === 0) return { state, events: [] };

  let working = state;
  const events: DomainEvent[] = [];
  for (const { assetId, siteId, priorityBand } of candidates) {
    const result = enqueueOrder(working, { kind: 'maintenance', targetAssetId: assetId }, siteId, priorityBand, ctx);
    working = result.state;
    events.push(...result.events);
    logger.debug(
      'workforce',
      { assetId: String(assetId), siteId: String(siteId), priorityBand: String(priorityBand) },
      'auto-enqueued maintenance order (Orchestration tier)',
      ctx.tick,
    );
  }
  return { state: working, events };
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

  // 0.7. Parts arrivals + partsBlocked derivation (task-B3.4-brief.md,
  // §4.4) — arrivals resolve into stock FIRST so a stockout this exact tick
  // resolves immediately unblocks claiming this same tick (see
  // processPartsArrivals/recomputePartsBlocked's own comments for why each
  // ordering choice matters).
  const arrived = processPartsArrivals(released, ctx);
  const blocked = recomputePartsBlocked(arrived, ctx);

  // 0.9. Auto-maintenance (task-B3.5-brief.md, §3.10, tier ≥3) — runs BEFORE
  // claiming so a newly auto-enqueued job can be picked up by an idle tech
  // this same tick (same "enqueue before claim" ordering every other step
  // above already follows).
  const autoMaintained = autoMaintenanceStep(blocked, ctx);
  events.push(...autoMaintained.events);

  // 1. Claim — unclaimed, unblocked jobs pick up idle staff.
  let claimed = claimJobs(autoMaintained.state, ctx);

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
  // Beta B3.4 (§4.4): "1 part consumed at completion" — a running
  // site->depot overlay, mutated as each in-house repair completes below
  // (mirrors historyBySite's own accumulate-then-flush-once shape).
  let partsBySite: Record<SiteId, PartsDepot> | null = null;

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

    // Beta B3.4 (§4.4): "1 part consumed at completion" — in-house repairs
    // only (contractor repairs consume NO site parts, "premium includes
    // parts"). Clamped at 0 rather than allowed to go negative: claimJobs'
    // partsBlocked gate only prevents NEW claims when stock is already at 0
    // at claim time — several jobs already claimed in the SAME tick (or
    // across ticks) can still complete against a stock count that dropped
    // in between, and this is accepted as-designed (consumption happens at
    // completion, not reserved at claim time), so a clamp is just a display/
    // invariant safety net, not a gameplay rule.
    if (completedOrder.payload.kind === 'repair' && !completedOrder.contractor) {
      // Reads any earlier-in-this-SAME-loop overlay first (partsBySite), so
      // two same-site repair completions within one tick() call both
      // decrement from the correct running total, not both from the same
      // stale claimed.parts snapshot.
      const currentDepot = partsBySite?.[completedOrder.siteId] ?? getDepot(claimed, completedOrder.siteId, ctx);
      partsBySite ??= {};
      partsBySite[completedOrder.siteId] = { ...currentDepot, stock: Math.max(0, currentDepot.stock - 1) };
    }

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
  if (partsBySite) {
    nextState = { ...nextState, parts: { ...nextState.parts, ...partsBySite } };
  }

  // Salary accrual is NOT emitted here (contract-deltas.md, T3.2 fix round):
  // economy posts lease + salary opex directly at day boundaries, reading
  // the staff roster via ctx.selectors.workforce — a plan double-count this
  // resolves. The 'salaries' envelope category stays informational (no
  // authorization path for salaries).

  // 2.5. Retry mixed (half-authorized/half-rejected) parts orders (fix
  // round 1, coordinator-adjudicated MUST-FIX) — BEFORE auto-restock, so
  // autoRestockStep's "no in-flight order for this site" guard sees this
  // tick's retry already re-marked 'pending' (order-independence: the guard
  // itself checks for ANY tracked entry regardless of state, so this
  // ordering isn't load-bearing, but keeping "resolve existing obligations
  // before considering new ones" first is the more honest read order).
  const retriedMixed = retryMixedPartsOrders(nextState, ctx);
  nextState = retriedMixed.state;
  events.push(...retriedMixed.events);

  // 3. Auto-restock (task-B3.4-brief.md, §4.4, depth-1) — LAST, so this same
  // tick's own parts consumption above is visible (see autoRestockStep's own
  // comment for why ordering here matters for catch-up correctness).
  const restocked = autoRestockStep(nextState, ctx);
  nextState = restocked.state;
  events.push(...restocked.events);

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

    case 'parts.order': {
      if (action.qty <= 0) return { state, events: [] }; // same no-op convention as job.cancel's unknown-jobId
      const idSeed = `${String(ctx.tick)}:${String(action.siteId)}:${String(action.qty)}:${String(Object.keys(state.partsOrdersInFlight).length)}`;
      return createPartsOrder(state, action.siteId, action.qty, ctx, idSeed);
    }

    case 'parts.setAutoRestock': {
      const depot = getDepot(state, action.siteId, ctx);
      const nextDepot: PartsDepot = {
        ...depot,
        autoRestock: action.enabled,
        restockThreshold: action.threshold ?? depot.restockThreshold,
      };
      return { state: { ...state, parts: { ...state.parts, [action.siteId]: nextDepot } }, events: [] };
    }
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
    case 'economy.spendAuthorized': {
      // refId namespaces never collide (job ids: "job-…"; parts-order refIds:
      // "parts-order-…", makeId's own purpose-prefix — see PartsOrderInFlight's
      // comment) — each resolution function is a no-op if refId isn't its own,
      // so routing an event through both unconditionally is safe.
      const afterJob = applySpendResolution(state, event.refId, 'authorized');
      return { state: applyPartsSpendResolution(afterJob, event.refId, event.category, 'authorized', ctx), events: [] };
    }
    case 'economy.spendRejected': {
      logger.warn('workforce', { refId: event.refId }, 'spend rejected — job stays blocked', ctx.tick);
      const afterJob = applySpendResolution(state, event.refId, 'rejected');
      return { state: applyPartsSpendResolution(afterJob, event.refId, event.category, 'rejected', ctx), events: [] };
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
// task-BI0: `now` widening — every candidate below is filtered to `> now`
// before folding into `min`, so a stale (already-elapsed) one can never mask
// this domain's OTHER, still-live candidates (domain-module.ts's
// nextScheduledEventTick doc).
function nextScheduledEventTickImpl(state: WorkforceState, now: number): number | null {
  let min: number | null = null;
  for (const order of state.queue) {
    if (order.dueAtTick !== null && order.dueAtTick > now && (min === null || order.dueAtTick < min)) {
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
    if (escalationDueTick > now && (min === null || escalationDueTick < min)) min = escalationDueTick;
  }

  // Beta B3.4 (§4.4): pending freight arrivals — a STATE-SCHEDULED event
  // (arrivesAtTick computed exactly at authorization time), so this uses
  // the standard dueAtTick-style "+1" convention (per this task's kickoff
  // instructions: NOT B3.3's strict-inequality "+2" case above, which exists
  // only because that candidate is a derived "first tick some condition
  // becomes newly true" boundary — an arrival has no such derivation, it
  // fires on a plain `ctx.tick >= arrivesAtTick` self-healing check,
  // processPartsArrivals above). Same `launch.atTick + 1` shape as
  // assets.ts's processGenerationLaunches candidate.
  for (const depot of Object.values(state.parts)) {
    for (const pending of depot.pending) {
      const candidate = pending.arrivesAtTick + 1;
      if (candidate > now && (min === null || candidate < min)) min = candidate;
    }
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
      case 'parts.order':
      case 'parts.setAutoRestock':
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
  //
  // B3.4's half (EXTENDS the same filler, per global-constraints.md's "B3.2
  // + B3.3 + B3.4 (workforce — later tasks EXTEND the same filler)"): fills
  // WorkOrder.partsBlocked false on every v1 queue entry (recomputed for
  // real on this save's very next tick() call regardless, same "safe
  // because immediately recomputed" reasoning as B3.1's dueAtTick default)
  // and WorkforceState.parts/partsOrdersInFlight both `{}`. `parts: {}` is a
  // FLAGGED DEVIATION from the brief's literal "seed EVERY site in the
  // save's topology" — see getDepot's own comment above for the full
  // writeup (short version: a domain's migrations[1] receives only its own
  // raw slice, never another domain's, so eager per-site seeding from
  // topology's site list is not implementable here; getDepot's lazy default
  // makes an absent entry behave identically for every consumer, so "a v1
  // save doesn't strand mid-repair jobs" still holds).
  migrations: {
    1: (prev: unknown): WorkforceState => {
      const v1 = prev as
        | {
            staff?: Record<string, Omit<StaffMember, 'jobsCompleted'>>;
            queue?: Omit<WorkOrder, 'contractor' | 'partsBlocked'>[];
            history?: WorkforceState['history'];
            blueprints?: WorkforceState['blueprints'];
          }
        | undefined;
      const staff: Record<string, StaffMember> = {};
      for (const [id, member] of Object.entries(v1?.staff ?? {})) {
        staff[id] = { ...member, jobsCompleted: 0 };
      }
      const queue: WorkOrder[] = (v1?.queue ?? []).map((order) => ({ ...order, contractor: false, partsBlocked: false }));
      return {
        staff,
        queue,
        history: v1?.history ?? {},
        blueprints: v1?.blueprints ?? [],
        contractorAutoEscalate: allFalseAutoEscalate(),
        parts: {},
        partsOrdersInFlight: {},
      };
    },
  },
};
