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
import type { Archetype, HardwareTier } from '@core/domain-types';
import type { ActiveContract, Offer } from '@core/domains/contracts';
import type { Incident } from '@core/domains/incidents';
import type { Room, Row } from '@core/domains/topology';
import type { WorkOrder, WorkOrderPayload } from '@core/domains/workforce';
import type { ContractId, CoolingUnitId, RackId, RoomId, RowId, SlotId } from '@core/ids';
import { selectSlotsForRow } from '@core/selectors/topology';
import { TICKS_PER_DAY, TICKS_PER_HOUR } from '@core/sim-time';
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
export function sceneEntityLabel(state: GameState, entity: { kind: 'rack' | 'coolingUnit' | 'row' | 'slot' | 'staff'; id: string }): string {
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
// IncidentKinds) and every real IncidentKind. Combined with a resolved
// subject label via eventCopy()/incidentCopy() below, e.g.
// eventCopy('thermal.overTemp', 'Room 1') -> "Room 1 over temperature".
const EVENT_KIND_PHRASE: Record<string, string> = {
  'thermal.overTemp': 'over temperature',
  'power.breakerTripped': 'breaker tripped',
  'rack.failed': 'rack failure',
  'cooling.failed': 'cooling failure',
  'breaker.tripped': 'breaker tripped',
  'power.brownout': 'power brownout',
  'contract.slaBreached': 'SLA breach',
  'budget.breach': 'budget breach',
  'link.cut': 'fiber link cut',
};

export function eventCopy(kind: string, subjectLabel: string): string {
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
      return 'A budget category';
    case 'link.cut':
      return 'A fiber link';
    default:
      return 'Something';
  }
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
