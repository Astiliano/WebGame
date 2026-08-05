// Display-copy layer (task-B6.0-brief.md, design §6). This is the ONLY
// place a machine id (rack/slot/room/offer/contract id) or a raw domain
// event-kind string (`thermal.overTemp`, `rack.failed`, ...) is ever
// translated into player-facing copy. Every touched panel renders
// EXCLUSIVELY through these functions — never interpolates a raw `*Id` or
// event `kind` string directly into JSX text.
//
// Enforced by ui/noMachineIds.test.tsx: it renders every primary panel
// against the midgame fixture and asserts the rendered document TEXT
// matches none of /site-pdx|contract-offer|rack-ac1|-row-\d|-slot-\d|
// \w+\.\w+Entered/ — data-testid/key attributes are exempt (they aren't
// document text), only visible copy is graded.
//
// Functions that need cross-entity context (e.g. "which row is this rack
// in") take `(state, id)` — selector-style, same shape as core/selectors/*
// — rather than duplicating the topology/asset joins in every caller.
// Functions whose caller already holds the full entity (Offer, Room, a
// WorkOrder's payload kind) just take that value directly.
import { BALANCE } from '@core/balance';
import type { Archetype, EnvelopeCategory, HardwareTier } from '@core/domain-types';
import type { ToolCatalogKey } from '@core/domains/assets';
import type { ActiveContract, Offer } from '@core/domains/contracts';
import type { Incident } from '@core/domains/incidents';
import type { DrInterval } from '@core/domains/power';
import type { Room, Row } from '@core/domains/topology';
import type { HireableStaffRole, StaffRole, WorkOrder, WorkOrderPayload } from '@core/domains/workforce';
import type { ContractId, CoolingUnitId, RackId, RoomId, RowId, SlotId } from '@core/ids';
import { selectSlotsForRow } from '@core/selectors/topology';
import { TICKS_PER_DAY, TICKS_PER_HOUR, TICKS_PER_MINUTE } from '@core/sim-time';
import type { GameState } from '@core/types';

// --- Money / duration -------------------------------------------------

export function moneyFmt(cents: number, opts: { decimals?: boolean } = {}): string {
  const decimals = opts.decimals ?? cents % 100 !== 0;
  return (cents / 100).toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: decimals ? 2 : 0,
    maximumFractionDigits: decimals ? 2 : 0,
  });
}

export function durationFmt(ticks: number): string {
  if (ticks <= 0) return 'Expired';
  const days = Math.floor(ticks / TICKS_PER_DAY);
  const hours = Math.floor((ticks % TICKS_PER_DAY) / TICKS_PER_HOUR);
  return `${String(days)}d ${String(hours)}h`;
}

// --- Topology / assets --------------------------------------------------

// 1-indexed floor position -> a stable letter ('A', 'B', ... 'Z', then
// wraps — no site has anywhere near 26 rows in scope, wrap is defensive
// only, never expected to matter).
const ROW_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
function rowLetter(floorPosition: number): string {
  const letter = ROW_LETTERS[(floorPosition - 1) % ROW_LETTERS.length];
  return letter ?? '?';
}

export function rowLabel(row: Pick<Row, 'floorPosition'>): string {
  return `Row ${String(row.floorPosition)}`;
}

// "Rack A1": row-letter + 1-indexed position within that row's slots — a
// compact, stable, human identity for a rack that never repeats the raw
// id. Falls back to a plain "Rack" for a rack in storage (no row/slot to
// derive a code from) or a dangling reference.
export function rackLabel(state: GameState, id: RackId): string {
  const rack = state.assets.racks[id];
  if (!rack) return 'Unknown rack';
  if (rack.location.kind === 'storage') {
    const site = state.topology.sites[rack.location.siteId];
    return site ? `Rack in storage (${site.name})` : 'Rack in storage';
  }
  const slot = state.topology.slots[rack.location.slotId];
  const row = slot ? state.topology.rows[slot.rowId] : null;
  if (!slot || !row) return 'Rack';
  const slotsInRow = selectSlotsForRow(state, row.id);
  const index = slotsInRow.findIndex((candidate) => candidate.id === slot.id);
  return `Rack ${rowLetter(row.floorPosition)}${String(index + 1)}`;
}

// "Row 1 · Slot 2" — an empty slot has no rack to key a "Rack A1" style
// code off, so it's addressed by row + its own position instead.
export function slotLabel(state: GameState, id: SlotId): string {
  const slot = state.topology.slots[id];
  if (!slot) return 'Unknown slot';
  const row = state.topology.rows[slot.rowId];
  if (!row) return 'Unknown slot';
  const slotsInRow = selectSlotsForRow(state, row.id);
  const index = slotsInRow.findIndex((candidate) => candidate.id === id);
  return `${rowLabel(row)} · Slot ${String(index + 1)}`;
}

export function coolingUnitLabel(state: GameState, id: CoolingUnitId): string {
  const unit = state.assets.coolingUnits[id];
  return unit ? `Cooling ${String(unit.floorPosition)}` : 'Cooling unit';
}

// Scene entities (src/scene/types.ts's SceneEntity) are keyed by a bare
// `{ kind, id }` pair, not a branded id type — a narrow local shape here
// avoids format.ts importing the scene module just for one union type.
// Dispatches to the same per-kind label functions above, so the Scene
// view's hover label and every DOM panel read the identical copy for the
// same entity (design §6.2: "the same rack must read the same color/
// label in both views").
export function sceneEntityLabel(
  state: GameState,
  entity: { kind: 'rack' | 'coolingUnit' | 'row' | 'slot' | 'staff' | 'construction'; id: string },
): string {
  switch (entity.kind) {
    case 'rack':
      return rackLabel(state, entity.id as RackId);
    case 'slot':
      return slotLabel(state, entity.id as SlotId);
    case 'coolingUnit':
      return coolingUnitLabel(state, entity.id as CoolingUnitId);
    case 'row': {
      const row = state.topology.rows[entity.id as RowId];
      return row ? rowLabel(row) : 'Row';
    }
    case 'staff':
      return 'Staff';
    // task-B6.2-brief.md: buildScene's single per-room placeholder entity
    // for an underConstruction room — entity.id is the room's own id here
    // (not a Build id), so this resolves the SAME way roomLabel/roomName do
    // everywhere else, never leaking the raw id.
    case 'construction': {
      const room = state.topology.rooms[entity.id as RoomId];
      return room ? roomName(room) : 'A room';
    }
  }
}

const ROOM_ACQUISITION_LABEL: Record<Room['acquisition'], string> = {
  leased: 'Leased Room',
  purchased: 'Owned Room',
  built: 'Built Room',
};

const ROOM_STATUS_LABEL: Record<Room['status'], string> = {
  active: 'Active',
  underConstruction: 'Under construction',
  abandoned: 'Abandoned',
};

// Just the room's name, with no status suffix — used standalone (e.g. as
// an alert's subject) as well as by roomLabel() below.
export function roomName(room: Pick<Room, 'isStarterRoom' | 'acquisition'>): string {
  return room.isStarterRoom ? 'Starter Room' : ROOM_ACQUISITION_LABEL[room.acquisition];
}

export function roomLabel(room: Pick<Room, 'isStarterRoom' | 'acquisition' | 'status'>): string {
  return `${roomName(room)} — ${ROOM_STATUS_LABEL[room.status]}`;
}

// --- Contracts / offers ---------------------------------------------------

const ARCHETYPE_LABEL: Record<Archetype, string> = {
  inference: 'Inference',
  batch: 'Batch',
  training: 'Training',
  researchCpu: 'Research (CPU)',
};

function racksCountLabel(computeSlots: number): string {
  return `${String(computeSlots)} rack${computeSlots === 1 ? '' : 's'}`;
}

// "Inference — 2 racks · 14d 0h · $432.00/hr"
export function offerLabel(offer: Pick<Offer, 'archetype' | 'computeSlots' | 'durationTicks' | 'ratePerHourCents'>): string {
  const duration = offer.durationTicks === null ? 'Ongoing' : durationFmt(offer.durationTicks);
  return `${ARCHETYPE_LABEL[offer.archetype]} — ${racksCountLabel(offer.computeSlots)} · ${duration} · ${moneyFmt(offer.ratePerHourCents)}/hr`;
}

// ordinal: a caller-assigned 1-based position (e.g. index in a sorted
// list) — active contracts have no human-facing serial of their own, so
// callers supply one for disambiguation across a list of contract rows.
export function contractLabel(contract: Pick<ActiveContract, 'offer' | 'placements' | 'cancelled'>, ordinal: number): string {
  const status = contract.cancelled ? 'Cancelled' : contract.placements.length > 0 ? 'Placed' : 'Unplaced';
  return `Contract #${String(ordinal)} — ${offerLabel(contract.offer)} (${status})`;
}

// --- Incidents / alerts ---------------------------------------------------

// Phrase fragments shared by AlertFeed's debounced condition strings
// ('thermal.overTemp', 'power.breakerTripped' — UI-local, not real
// IncidentKinds) and every real IncidentKind except budget.breach (see
// eventCopy's special case below). Combined with a resolved subject label
// via eventCopy()/incidentCopy() below, e.g. eventCopy('thermal.overTemp',
// 'Room 1') -> "Room 1 over temperature".
const EVENT_KIND_PHRASE: Record<string, string> = {
  'thermal.overTemp': 'over temperature',
  'power.breakerTripped': 'breaker tripped',
  'rack.failed': 'rack failure',
  'cooling.failed': 'cooling failure',
  'breaker.tripped': 'breaker tripped',
  'power.brownout': 'power brownout',
  'contract.slaBreached': 'SLA breach',
  'link.cut': 'fiber link cut',
};

export function eventCopy(kind: string, subjectLabel: string): string {
  // budget.breach doesn't fit the "<subject> <phrase>" template: its
  // subjectLabel (from alertSubjectLabel's budgetBreachCopy) is already a
  // complete sentence, because refId never carries a real subject to name
  // (see alertSubjectLabel's budget.breach case). Concatenating a phrase
  // onto it produced the broken "A budget category budget breach".
  if (kind === 'budget.breach') return subjectLabel;
  const phrase = EVENT_KIND_PHRASE[kind] ?? 'issue';
  return `${subjectLabel} ${phrase}`;
}

export function incidentCopy(incident: Pick<Incident, 'kind'>, subjectLabel: string): string {
  return eventCopy(incident.kind, subjectLabel);
}

// Resolves a (kind, refId) pair — AlertFeed's own debounced-condition
// vocabulary, and real Incident.refId values — to a human subject,
// without ever falling back to the raw refId string. refId's semantics
// are kind-dependent (a room for thermal.overTemp, a row for breaker
// conditions, a rack/cooling id for asset failures, a contract for SLA
// breaches); anything this can't resolve gets a generic-but-still-human
// fallback rather than leaking the id.
export function alertSubjectLabel(state: GameState, kind: string, refId: string): string {
  switch (kind) {
    case 'thermal.overTemp': {
      const room = state.topology.rooms[refId as RoomId];
      return room ? roomName(room) : 'A room';
    }
    case 'power.breakerTripped':
    case 'breaker.tripped': {
      const row = state.topology.rows[refId as RowId];
      return row ? rowLabel(row) : 'A row';
    }
    case 'rack.failed':
      return rackLabel(state, refId as RackId);
    case 'cooling.failed':
      return coolingUnitLabel(state, refId as CoolingUnitId);
    case 'contract.slaBreached': {
      const contract = state.contracts.active[refId as ContractId];
      return contract ? `${ARCHETYPE_LABEL[contract.offer.archetype]} contract` : 'A contract';
    }
    case 'power.brownout':
      return 'The site';
    case 'budget.breach':
      return budgetBreachCopy(refId);
    case 'link.cut':
      return 'A fiber link';
    default:
      return 'Something';
  }
}

// budget.breach has no real subject to resolve: incidents.ts's file-header
// note 2 documents that economy.ts's two emission sites set refId to a
// work-order-style id or a RoomId, never the breached EnvelopeCategory — a
// domain-layer gap this UI function can't fix (that's the "clean fix"
// incidents.ts flags for whoever next touches economy.ts). Rendered as one
// complete sentence rather than a subject fed into eventCopy's generic
// template: the category-specific form on the off chance refId already IS a
// category string (nothing emits it that way today, but this reads forward-
// compatibly if economy.ts is ever changed to pass one), a subject-free
// generic sentence otherwise — never a broken concat, never a leaked id.
function budgetBreachCopy(refId: string): string {
  const category = Object.hasOwn(ENVELOPE_CATEGORY_LABEL, refId) ? (refId as EnvelopeCategory) : null;
  return category ? `${envelopeCategoryLabel(category)} budget over cap` : 'A budget envelope was breached';
}

// --- Workforce -------------------------------------------------------------

const WORK_ORDER_KIND_LABEL: Record<WorkOrderPayload['kind'], string> = {
  repair: 'Repair',
  maintenance: 'Maintenance',
  install: 'Install',
  move: 'Move',
  electricalFitOut: 'Electrical fit-out',
  fiberPull: 'Fiber pull',
  coolingInstall: 'Cooling install',
  construction: 'Construction',
};

export function workOrderKindLabel(kind: WorkOrderPayload['kind']): string {
  return WORK_ORDER_KIND_LABEL[kind];
}

const SPEND_AUTH_LABEL: Record<WorkOrder['spendAuth'], string> = {
  notRequired: 'No authorization needed',
  pending: 'Awaiting authorization',
  authorized: 'Authorized',
  rejected: 'Rejected — over budget',
};

export function spendAuthLabel(spendAuth: WorkOrder['spendAuth']): string {
  return SPEND_AUTH_LABEL[spendAuth];
}

export function workOrderCopy(order: Pick<WorkOrder, 'payload' | 'spendAuth'>): string {
  return `${workOrderKindLabel(order.payload.kind)} — ${spendAuthLabel(order.spendAuth)}`;
}

// WorkOrderPanel's claimed-by column (routed finding, B3.3's review round):
// a job converted to external labor (workforce.ts's job.assignContractor /
// its own auto-escalation step) is progressing — just not by any in-house
// staff member — so it must never read "Unclaimed" (claimedBy IS null for
// every contractor job by design, workforce.ts's own comment: "a contractor
// job never has a claimedBy"). `claimantRole` is the resolved
// StaffMember.role for a real claim (or null for an unclaimed/unresolvable
// one) — callers resolve `order.claimedBy` against their own staff map and
// pass the role through, same "caller already holds the full entity"
// convention as sceneEntityLabel's staff case above.
export function workOrderClaimantLabel(order: Pick<WorkOrder, 'claimedBy' | 'contractor'>, claimantRole: StaffRole | null): string {
  if (order.contractor) return 'Contractor';
  if (order.claimedBy === null || claimantRole === null) return 'Unclaimed';
  return staffRoleLabel(claimantRole);
}

// --- Room acquisition / construction (task-B6.2-brief.md) ------------------

// "42% built" — the underConstruction room's build-progress caption, shared
// by RoomTable's table row and the Scene view's hover label (both read the
// same selectBuildProgress() 0..1 value, format.ts is the one place it
// becomes copy). Clamped defensively — selectBuildProgress already clamps
// to [0, 1], but a raw float here would be as much a display bug as the
// rack-condition float-noise issue rowLabel/RoomTable already guards
// against (see RoomTable.tsx's own condition.toFixed(1) comment).
export function buildProgressLabel(progress: number): string {
  const clamped = Math.max(0, Math.min(1, progress));
  return `${String(Math.round(clamped * 100))}% built`;
}

// Shared hours+minutes duration render (sub-day granularity, never drops to
// a bare "0d" the way durationFmt's day+hour-only format would for anything
// under a day) — factored out of roomBuildDurationLabel below so B6.5's DR
// warning countdown (a lead time or in-progress remainder, both far short
// of durationFmt's day-scale contract/offer horizon) can reuse the exact
// same minutes-preserving format rather than re-deriving it.
function hoursMinutesLabel(ticks: number): string {
  if (!Number.isFinite(ticks) || ticks <= 0) return '0h 0m';
  const totalMinutes = Math.round(ticks / TICKS_PER_MINUTE);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${String(hours)}h ${String(minutes)}m`;
}

// "2h 38m" — a construction build's projected duration, given in TICKS (1
// tick = 1 sim second, sim-time.ts). Hours/minutes only (never days): every
// reachable crew-scaling outcome for BALANCE.roomBuildBaselineTicks (1-4
// crew, exponent 0.6, floor 0.25) stays well under 24h, so a day component
// would only ever read as a stray "0d" prefix — durationFmt's own
// day-inclusive format is for the much longer offer/contract timescales it
// was built for, not this.
export function roomBuildDurationLabel(ticks: number): string {
  return hoursMinutesLabel(ticks);
}

// "2 crew — ~2h 38m" — one row of the crew-assignment prompt (design
// decision recorded in task-B6.2-brief.md: 1-4 crew, projected duration a
// pure function of the same §4.5 curve construction.ts's own
// computeRequiredEffectiveTicks implements). The leading `~` marks this as
// a projection, not a guarantee — the SAME caveat MonitoringPanel's trial
// countdown and every other projected-duration readout in this app carries,
// since a build's actual crew can still change tick-to-tick after assignment
// (crew reassigned/released elsewhere).
export function crewOptionLabel(crewCount: number, requiredEffectiveTicks: number): string {
  return `${String(crewCount)} crew — ~${roomBuildDurationLabel(requiredEffectiveTicks)}`;
}

// "Buys back in ~180 leased days" — the lease-vs-buy payback comparison
// (design §5.2): how many days of the lease's ongoing rent the purchase
// price is equivalent to. Pure arithmetic over already-resolved cents
// values (no BALANCE import here — format.ts's other money/duration
// functions are likewise unit-agnostic about their callers' source of
// truth), so it stays correct even if the two BALANCE constants it's
// compared against are re-tuned later (I6 balance pass).
export function roomPaybackCopy(purchaseCents: number, leasePerDayCents: number): string {
  const days = Math.round(purchaseCents / leasePerDayCents);
  return `Buys back in ~${String(days)} leased days`;
}

// --- Budget envelopes --------------------------------------------------

const ENVELOPE_CATEGORY_LABEL: Record<string, string> = {
  repairs: 'Repairs',
  maintenance: 'Maintenance',
  freight: 'Freight',
  contractors: 'Contractors',
  capex: 'Capex',
  salaries: 'Salaries',
};

export function envelopeCategoryLabel(category: string): string {
  return ENVELOPE_CATEGORY_LABEL[category] ?? category;
}

// --- Now Panel / counts -----------------------------------------------

// A bare count with no surrounding words reads as an unexplained stray
// number (the exact defect this task fixes elsewhere in NowPanel) — every
// caller that displays a count derived from this layer gets a full
// sentence, never a naked digit.
export function unacknowledgedIncidentsCopy(count: number): string {
  if (count === 0) return 'No unacknowledged incidents';
  return `${String(count)} unacknowledged incident${count === 1 ? '' : 's'}`;
}

// --- Refresh queue / generation launches (Beta B6.3, design §3.6/§6.6) -----

// NowPanel's refresh-queue item copy — rendered only once showRefreshQueue
// (disclosure.ts) is true, so (per §6.6 "absent, not zeroed") a zero count
// here means an active, empty queue ("all caught up"), not a hidden item —
// hiding the item entirely is the disclosure predicate's job, not this
// function's.
export function refreshQueueItemLabel(count: number): string {
  if (count === 0) return 'Refresh queue empty — no previous-gen hardware';
  return `${String(count)} rack${count === 1 ? '' : 's'} awaiting refresh`;
}

// AlertFeed's generation-launch notice (debounced via the existing (kind,
// refId) pattern, refId = the launched tier) — supersededCount is the
// current selectSuperseded(s).length at render time, not a snapshot frozen
// at the moment of launch, so the count stays truthful as the refresh
// queue is worked down.
export function generationLaunchCopy(tier: HardwareTier, supersededCount: number): string {
  return `New hardware generation: ${tier} launched — ${String(supersededCount)} rack${supersededCount === 1 ? '' : 's'} now previous-gen`;
}

// --- Staff / hiring (Beta B6.1, design §4.1/§6.1) --------------------------

const STAFF_ROLE_LABEL: Record<StaffRole, string> = {
  founder: 'Founder',
  technician: 'Technician',
  electrician: 'Electrician',
  pm: 'PM',
};

export function staffRoleLabel(role: StaffRole): string {
  return STAFF_ROLE_LABEL[role];
}

// Short, accurate-but-simple blurbs (task-B6.1-brief.md's PM stacking note
// verbatim for pm — "multiple PMs stack (linear concurrency, 1.1^n speed) ...
// keep it accurate but simple"). technician/electrician summarize
// workforce.ts's own canClaim eligibility rule (electricalFitOut requires an
// electrician or the founder; every other kind is open to any non-PM role) —
// electricians are general labor too, not electrical-only.
const STAFF_ROLE_EFFECT_COPY: Record<HireableStaffRole, string> = {
  technician: 'General repair, install, and maintenance labor.',
  electrician: 'Handles electrical fit-out jobs; also does general repair and install work.',
  pm: 'Adds +1 concurrent job per tech; site-wide speed bonus.',
};

export function staffRoleEffectCopy(role: HireableStaffRole): string {
  return STAFF_ROLE_EFFECT_COPY[role];
}

export function skillLabel(skill: 1 | 2 | 3): string {
  return `Level ${String(skill)}`;
}

export function salaryPerDayCopy(salaryPerDayCents: number): string {
  return `${moneyFmt(salaryPerDayCents, { decimals: false })}/day`;
}

// "8/12 jobs to level 2" (task-B6.1-brief.md verbatim) — derived from the
// SAME jobsCompleted -> skill formula workforce.ts's computeSkill uses
// (BALANCE.skills.jobsPerLevel: level = min(3, 1 + floor(jobsCompleted /
// jobsPerLevel))), so this copy and the actual skill-up moment can never
// drift out of sync. Skill 3 is computeSkill's ceiling (never returns
// higher) — nothing left to progress toward, so this reads as a plain "Max
// level" rather than a nonsensical "12/12 jobs to level 4".
export function jobsToNextLevelCopy(jobsCompleted: number, skill: 1 | 2 | 3): string {
  if (skill >= 3) return 'Max level';
  const perLevel = BALANCE.skills.jobsPerLevel;
  const withinLevel = jobsCompleted - (skill - 1) * perLevel;
  return `${String(withinLevel)}/${String(perLevel)} jobs to level ${String(skill + 1)}`;
}

// --- Hardware catalog (rack tiers, Beta verification-finding fix: rack.
// purchase had zero UI call sites) --------------------------------------

// "4 compute slots · 1.0MW max draw" — the Asset Ledger's Buy Hardware
// row, straight from BALANCE.tiers[tier] (the same table rack.purchase's
// own costCents comes from) so the advertised specs can never drift from
// what a purchased rack actually gets. maxDrawMW is always rendered to 1
// decimal (BALANCE.tiers' own values are already at most 1 decimal place —
// see balance.ts — so this never truncates real precision, just guarantees
// a stable "1.0" over a bare "1" for the AC1/G2/L1 whole-number tiers).
export function tierSpecCopy(tier: HardwareTier): string {
  const entry = BALANCE.tiers[tier];
  // No pluralization branch: BALANCE.tiers' own frozen literal typing
  // means computeSlots is always 4/6/8 for a real tier, never 1.
  return `${String(entry.computeSlots)} compute slots · ${entry.maxDrawMW.toFixed(1)}MW max draw`;
}

// --- Tools shop (Beta B6.1, design §4.1) -----------------------------------

const TOOL_LABEL: Record<ToolCatalogKey, string> = {
  serverLift: 'Server Lift',
  palletJack: 'Pallet Jack',
  diagnosticKit: 'Diagnostic Kit',
  electricalToolset: 'Electrical Toolset',
};

export function toolLabel(key: ToolCatalogKey): string {
  return TOOL_LABEL[key];
}

// e.g. "+25% speed on Install, Move" — derived straight from the SAME
// BALANCE.tools catalog entry selectToolMultiplier (core/selectors/assets.ts)
// reads to compute the actually-applied multiplier, so a tool's advertised
// effect can never drift from what it really does.
export function toolEffectCopy(key: ToolCatalogKey): string {
  const entry = BALANCE.tools[key];
  const pct = Math.round((entry.multiplier - 1) * 100);
  const kinds = entry.appliesTo.map((kind) => workOrderKindLabel(kind)).join(', ');
  return `+${String(pct)}% speed on ${kinds}`;
}

// --- Power pricing / demand response (Beta B6.5, design §3.4) -------------

// "$80/MWh" — StatsBar's active-band rate chip: selectCurrentRateCentsPerMWh's
// raw cents-per-MWh value, through the same moneyFmt() every other cents
// value in this file goes through (decimals: false, same convention as the
// cash chip — every BALANCE.tod band multiplier times BALANCE.
// powerRateCentsPerMWh lands on a whole-cent, usually whole-dollar amount).
export function rateCopy(centsPerMWh: number): string {
  return `${moneyFmt(centsPerMWh, { decimals: false })}/MWh`;
}

// AlertFeed's upcoming/active DR-interval warning (task-B6.5-brief.md):
// "warn from the moment the interval is telegraphed until it ends, with
// 'active' styling during the interval (curtail % + payment note)." A
// DrInterval is only ever created already telegraphed (domains/power.ts's
// scheduleNextDrInterval always sets startTick >= schedulingTick +
// minLeadTicks), so the caller's mere possession of one IS the telegraph —
// this function only distinguishes "before start" (a countdown) from
// "during" (a curtailment notice + remaining time), never a raw machine id
// (interval.id is never rendered) or the site's own name (mirrors
// alertSubjectLabel's existing 'power.brownout' -> generic "The site"
// convention — DR is a whole-site condition, same as brownout).
export function drWarningCopy(
  interval: Pick<DrInterval, 'startTick' | 'durationTicks' | 'curtailFraction' | 'paymentCentsPerMWhAvoided'>,
  tick: number,
): string {
  const endTick = interval.startTick + interval.durationTicks;
  const pct = Math.round(interval.curtailFraction * 100);
  const payment = `${moneyFmt(interval.paymentCentsPerMWhAvoided, { decimals: false })}/MWh avoided`;
  if (tick >= interval.startTick && tick < endTick) {
    return `The site is curtailing power (demand response) — ${String(pct)}% curtailment, ${payment} — ends in ${hoursMinutesLabel(endTick - tick)}`;
  }
  return `The site has a scheduled demand-response event in ${hoursMinutesLabel(interval.startTick - tick)} — ${String(pct)}% curtailment, ${payment}`;
}

// --- Parts / spares depot (Beta B3.4/B6.5, design §4.4) --------------------

// "5 parts in stock" — PartsPanel's per-site stock readout.
export function partsStockCopy(stock: number): string {
  return `${String(stock)} part${stock === 1 ? '' : 's'} in stock`;
}

// "5 parts — arriving in 0d 4h" — a single pending freight order's ETA,
// shared by PartsPanel's own pending-orders list and NowPanel's
// single-earliest-order item (task-B6.5-brief.md: "durationFmt of
// arrivesAtTick − now" verbatim) — durationFmt, not hoursMinutesLabel,
// per the brief's explicit instruction (freight orders run on the same
// day-scale horizon as contracts/offers, not DR's sub-day countdown).
export function partsEtaCopy(qty: number, etaTicks: number): string {
  return `${String(qty)} part${qty === 1 ? '' : 's'} — arriving in ${durationFmt(etaTicks)}`;
}

// NowPanel's stockout item (design §6.6 "absent, not zeroed" — the item
// itself is only rendered at all when count > 0, this function's job is
// just the sentence, same bare-count-needs-a-sentence convention as
// unacknowledgedIncidentsCopy above).
export function partsStockoutCopy(blockedRepairCount: number): string {
  return `${String(blockedRepairCount)} repair${blockedRepairCount === 1 ? '' : 's'} blocked — parts stockout`;
}

// --- Row leasing / breaker / feed upgrades / cooling (whole-branch review
// fix wave, findings A1-A3: row.leaseOpen, row.upgradeBreaker,
// site.upgradeFeed, cooling.purchase were real+tested at the domain level
// with zero UI dispatch surface) ---------------------------------------

// "Open Row — $4,000" — topology.ts's row.leaseOpen (fix-now follow-on,
// whole-branch review adjudication): BALANCE.rowFitOutCents is now wired to
// a real economy.spendRequested capex charge on success, matching design
// §3.5.1/BI2's lever list intent ("rows (fit-out)" as a real capex line).
// Still also needs crew time to energize (workforce.ts's electricalFitOut
// job, dispatched alongside — see RoomTable's handleOpenRow) — that part
// carries no separate $ line (every WorkOrderPayload kind besides
// repair/crossSiteMove folds labor into staff time, per workforce.ts's own
// baseCostCentsFor comment), so only the one real cash price is shown here.
export function openRowCopy(costCents: number): string {
  return `Open Row — ${moneyFmt(costCents, { decimals: false })}`;
}

// "Upgrade Breaker to G2 — $10,000" — topology.ts's row.upgradeBreaker only
// ever accepts the single next legal level (strict progression, domain-
// enforced); callers compute that one legal next level and pass it here,
// never a menu of both.
export function rowBreakerUpgradeLabel(level: 'g2' | 'l1', costCents: number): string {
  return `Upgrade Breaker to ${level.toUpperCase()} — ${moneyFmt(costCents, { decimals: false })}`;
}

// "Upgrade Site Feed +10MW — $25,000" — site.upgradeFeed's escalating-price
// 1st/2nd upgrade; callers pass BALANCE.site1.feedUpgrade1/2's own addMW/
// costCents pair (selectFeedUpgradeState resolves which one is next).
export function siteFeedUpgradeLabel(addMW: number, costCents: number): string {
  return `Upgrade Site Feed +${String(addMW)}MW — ${moneyFmt(costCents, { decimals: false })}`;
}

// "Add Cooling — $12,000" — assets.ts's cooling.purchase, BALANCE.site1.
// coolingUnitCents.
export function coolingPurchaseLabel(costCents: number): string {
  return `Add Cooling — ${moneyFmt(costCents, { decimals: false })}`;
}

// room.abandon's confirm-step warning (destructive, task-B6.0/whole-branch
// review's zero-UI trio) — topology.ts's abandonRoom has no isStarterRoom
// carve-out for the VOLUNTARY action (only the forced 21-day-negative-cash
// path is starter-room-exempt, economy.ts), so a player genuinely CAN
// abandon their starter room; this copy calls that out explicitly rather
// than silently allowing it to read like any other room.
export function roomAbandonWarningCopy(room: Pick<Room, 'isStarterRoom'>): string {
  return room.isStarterRoom
    ? 'This is your starter room. Abandoning it strands any equipment inside and cannot be undone. Are you sure?'
    : 'Abandoning this room strands any equipment inside and cannot be undone. Are you sure?';
}

// --- Contract buyout / manual contractor assignment (whole-branch review
// fix wave, zero-UI trio) ------------------------------------------------

// "Buy Out — $1,296.00 (3x daily revenue)" — contracts.ts's contract.buyout,
// costed at BALANCE.buyout.costMultipleOfDailyRevenue × the contract's own
// daily revenue (rate × 24h). Cents-precise (not whole-dollar rounded) since
// a contract's hourly rate can land on an odd cent value.
export function contractBuyoutLabel(costCents: number): string {
  return `Buy Out — ${moneyFmt(costCents)} (${String(BALANCE.buyout.costMultipleOfDailyRevenue)}x daily revenue)`;
}

// "Assign Contractor — $160.00 (2x cost)" — workforce.ts's job.
// assignContractor; only 'repair' jobs carry a real cash cost
// (baseCostCentsFor), so most jobs read as free-to-convert (crew still
// costs staff-time, just no separate cash line) rather than a fabricated
// $0.00.
export function assignContractorLabel(costCents: number): string {
  if (costCents === 0) return 'Assign Contractor — no direct cost';
  return `Assign Contractor — ${moneyFmt(costCents)} (${String(BALANCE.contractor.costMultiplier)}x cost)`;
}
