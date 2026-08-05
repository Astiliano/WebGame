/**
 * The cross-domain event vocabulary (arch §1.1/§2.5/§2.10) — the *only*
 * channel domains use to affect each other. Append-only, per-domain-region
 * (13 regions, one per domain) — a PR appends only inside its owning
 * domain's labeled region; a CI region-diff check enforces this
 * (global-constraints.md).
 *
 * Event-kind strings are verbatim from arch §2.5/§2.10, including the
 * singular `contract.slaBreached` beside plural `contracts.placementResumed`
 * — do not normalize.
 *
 * Deviation from task-F6-brief.md: the brief's payload sketches for
 * `incident.recorded`/`incident.resolved` name a field `kind: IncidentKind`,
 * which collides with the union's own `kind` discriminant (every
 * `DomainEvent` needs `kind` to be its own event-name literal, per
 * `EVENT_OWNER: Record<DomainEvent['kind'], DomainKey>`, arch §2.5). Resolved
 * by naming the payload field `incidentKind` instead; the discriminant stays
 * `kind: 'incident.recorded' | 'incident.resolved'`.
 */
import type {
  BuildId,
  ContractId,
  CoolingUnitId,
  JobId,
  LinkId,
  PlacementId,
  RackId,
  RoomId,
  RowId,
  SiteId,
  SlotId,
} from './ids';
import type { EnvelopeCategory, HardwareTier, IncidentKind, MilestoneKind } from './domain-types';

// === topology region — owner: topology — append-only ===
export interface TopologySlotOccupancyChangedEvent {
  readonly kind: 'topology.slotOccupancyChanged';
  readonly rackId: RackId;
  readonly fromSlotId: SlotId | null;
  readonly toSlotId: SlotId | null;
}

export interface TopologyRowEnergizedEvent {
  readonly kind: 'topology.rowEnergized';
  readonly rowId: RowId;
}

export interface TopologyRoomAbandonForcedEvent {
  readonly kind: 'topology.roomAbandonForced';
  readonly roomId: RoomId;
}

// Emitted by economy on the §5.3 abandonment trigger; owned/consumed by topology.
export interface ConstructionCompletedEvent {
  readonly kind: 'construction.completed';
  readonly buildId: BuildId;
  readonly targetKind: 'room' | 'site';
  readonly targetId: RoomId | SiteId;
}

// === assets region — owner: assets — append-only ===
export interface AssetsRackRepairedEvent {
  readonly kind: 'assets.rackRepaired';
  readonly rackId: RackId;
  readonly jobId: JobId;
}

export interface AssetsCoolingUnitRepairedEvent {
  readonly kind: 'assets.coolingUnitRepaired';
  readonly coolingUnitId: CoolingUnitId;
  readonly jobId: JobId;
}

export interface AssetsMaintenanceCompletedEvent {
  readonly kind: 'assets.maintenanceCompleted';
  readonly assetId: RackId | CoolingUnitId;
}

export interface AssetsRackInstalledEvent {
  readonly kind: 'assets.rackInstalled';
  readonly rackId: RackId;
  readonly slotId: SlotId;
}

export interface AssetsCoolingUnitRegisteredEvent {
  readonly kind: 'assets.coolingUnitRegistered';
  readonly coolingUnitId: CoolingUnitId;
  readonly roomId: RoomId;
}

// Beta B1.1 (§3.6): fired once, exactly at BALANCE.generations.launches'
// matching atTick — consumer is assets itself (a no-op state stamp; tick()
// already updates AssetsState.generationLaunches.fired in the same call
// that emits this). UI notification / B6.3's refresh-queue view derive from
// selectSuperseded deltas, not this event's payload — no new IncidentKind.
export interface AssetsGenerationLaunchedEvent {
  readonly kind: 'assets.generationLaunched';
  readonly tier: HardwareTier;
  readonly atTick: number;
}

// === power region — owner: power — append-only ===
export interface PowerRackDrawZeroedEvent {
  readonly kind: 'power.rackDrawZeroed';
  readonly rackId: RackId;
}

export interface PowerBreakerResetEvent {
  readonly kind: 'power.breakerReset';
  readonly rowId: RowId;
}

// === thermal region — owner: thermal — append-only ===
export interface ThermalOverTempEnteredEvent {
  readonly kind: 'thermal.overTempEntered';
  readonly roomId: RoomId;
}

export interface ThermalOverTempClearedEvent {
  readonly kind: 'thermal.overTempCleared';
  readonly roomId: RoomId;
}

export interface ThermalCoolingCapacityAddedEvent {
  readonly kind: 'thermal.coolingCapacityAdded';
  readonly roomId: RoomId;
  readonly coolingUnitId: CoolingUnitId;
}

// === workforce region — owner: workforce — append-only ===
export interface WorkforceRepairJobRequestedEvent {
  readonly kind: 'workforce.repairJobRequested';
  readonly targetAssetId: RackId | CoolingUnitId;
  readonly siteId: SiteId;
  readonly costCents: number;
}

// Cross-region move (orchestrator-sanctioned; same precedent as
// construction.completed living in topology's region above): emitted by
// economy, owned/consumed by workforce (arch §2.10's consumer-owns
// convention) — workforce.applyEvent maps these onto a WorkOrder's
// spendAuth field. Kind strings unchanged from their original economy
// region placement.
export interface EconomySpendAuthorizedEvent {
  readonly kind: 'economy.spendAuthorized';
  readonly category: EnvelopeCategory;
  readonly amountCents: number;
  readonly refId: string;
}

export interface EconomySpendRejectedEvent {
  readonly kind: 'economy.spendRejected';
  readonly category: EnvelopeCategory;
  readonly amountCents: number;
  readonly refId: string;
}

// === construction region — owner: construction — append-only ===
// construction.completed lives in the topology region above — its consumer/owner is topology.
export interface ConstructionLaborContributedEvent {
  readonly kind: 'construction.laborContributed';
  readonly buildId: BuildId;
  readonly ticks: number;
}

// === contracts region — owner: contracts — append-only ===
export interface ContractSlaBreachedEvent {
  readonly kind: 'contract.slaBreached';
  readonly contractId: ContractId;
  readonly siteId: SiteId;
}

export interface ContractsPlacementResumedEvent {
  readonly kind: 'contracts.placementResumed';
  readonly placementId: PlacementId;
}

// === economy region — owner: economy — append-only ===
// economy.spendRequested is emitted by workforce to request spend; owned/consumed by economy.
// economy.spendAuthorized/economy.spendRejected moved to the workforce region above
// (cross-region move, orchestrator-sanctioned) — economy emits them, workforce owns/consumes them.
export interface EconomySpendRequestedEvent {
  readonly kind: 'economy.spendRequested';
  readonly category: EnvelopeCategory;
  readonly amountCents: number;
  readonly refId: string;
}

// Beta B0.2 DR-payment scaffold (§3.4): owner-declared here so Track 2 can
// emit it without touching the economy region — economy.applyEvent credits
// cash and posts the MonthlyPL.drPaymentsCents line.
export interface EconomyDrPaymentEarnedEvent {
  readonly kind: 'economy.drPaymentEarned';
  readonly siteId: SiteId;
  readonly amountCents: number;
}

// 1.0 C0.2 refund scaffold (Beta debt — see task-C0.2-brief.md): owner-
// declared here so workforce can emit it without touching the economy
// region — C3.1's workforce.ts wires the emitting side (an in-flight
// half-paid parts order explicitly cancelled via the new parts.cancelOrder
// action); economy.applyEvent credits cash, decrements
// spendThisMonthCents[category] (floored at 0), and posts a NEGATIVE to the
// matching P&L line via closeMonth's category->line mapping (the inverse of
// economy.spendRequested's own posting) — recorded decision: a refund
// posts to the CURRENT live month's line, even when the original charge
// closed in an earlier month; cross-month refunds legitimately show as a
// negative line item on the refund's own month — simplest honest books.
export interface EconomySpendRefundedEvent {
  readonly kind: 'economy.spendRefunded';
  readonly category: EnvelopeCategory;
  readonly amountCents: number;
  readonly refId: string;
}

// === network region — owner: network — append-only ===
export interface NetworkFiberLinkActivatedEvent {
  readonly kind: 'network.fiberLinkActivated';
  readonly linkId: LinkId;
}

// === events region — owner: events — append-only ===
// (empty region, 1.0)

// === verdigris region — owner: verdigris — append-only ===
export interface VerdigrisTrialExpiredEvent {
  readonly kind: 'verdigris.trialExpired';
  readonly siteId: SiteId;
}

// === incidents region — owner: incidents — append-only ===
export interface IncidentRecordedEvent {
  readonly kind: 'incident.recorded';
  readonly siteId: SiteId;
  readonly incidentKind: IncidentKind;
  readonly severity: 'info' | 'warn' | 'breach';
  readonly refId: string;
  readonly atTick: number;
}

export interface IncidentResolvedEvent {
  readonly kind: 'incident.resolved';
  readonly incidentKind: IncidentKind;
  readonly refId: string;
}

// === progression region — owner: progression — append-only ===
export interface MilestoneReachedEvent {
  readonly kind: 'milestone.reached';
  readonly milestone: MilestoneKind;
}

export type DomainEvent =
  | TopologySlotOccupancyChangedEvent
  | TopologyRowEnergizedEvent
  | TopologyRoomAbandonForcedEvent
  | ConstructionCompletedEvent
  | AssetsRackRepairedEvent
  | AssetsCoolingUnitRepairedEvent
  | AssetsMaintenanceCompletedEvent
  | AssetsRackInstalledEvent
  | AssetsCoolingUnitRegisteredEvent
  | AssetsGenerationLaunchedEvent
  | PowerRackDrawZeroedEvent
  | PowerBreakerResetEvent
  | ThermalOverTempEnteredEvent
  | ThermalOverTempClearedEvent
  | ThermalCoolingCapacityAddedEvent
  | WorkforceRepairJobRequestedEvent
  | ConstructionLaborContributedEvent
  | ContractSlaBreachedEvent
  | ContractsPlacementResumedEvent
  | EconomySpendRequestedEvent
  | EconomyDrPaymentEarnedEvent
  | EconomySpendRefundedEvent
  | EconomySpendAuthorizedEvent
  | EconomySpendRejectedEvent
  | NetworkFiberLinkActivatedEvent
  | VerdigrisTrialExpiredEvent
  | IncidentRecordedEvent
  | IncidentResolvedEvent
  | MilestoneReachedEvent;

// Source-of-truth runtime vocabulary — domain-events.test.ts asserts this is exactly
// DomainEvent['kind'] (type-level) and that every entry is unique (runtime walk).
export const KNOWN_EVENT_KINDS = [
  // topology
  'topology.slotOccupancyChanged',
  'topology.rowEnergized',
  'topology.roomAbandonForced',
  'construction.completed',
  // assets
  'assets.rackRepaired',
  'assets.coolingUnitRepaired',
  'assets.maintenanceCompleted',
  'assets.rackInstalled',
  'assets.coolingUnitRegistered',
  'assets.generationLaunched',
  // power
  'power.rackDrawZeroed',
  'power.breakerReset',
  // thermal
  'thermal.overTempEntered',
  'thermal.overTempCleared',
  'thermal.coolingCapacityAdded',
  // workforce
  'workforce.repairJobRequested',
  'economy.spendAuthorized', // cross-region: emitted by economy, owned/consumed by workforce
  'economy.spendRejected', // cross-region: emitted by economy, owned/consumed by workforce
  // construction
  'construction.laborContributed',
  // contracts
  'contract.slaBreached',
  'contracts.placementResumed',
  // economy
  'economy.spendRequested',
  'economy.drPaymentEarned',
  'economy.spendRefunded',
  // network
  'network.fiberLinkActivated',
  // events
  // (empty region, 1.0)
  // verdigris
  'verdigris.trialExpired',
  // incidents
  'incident.recorded',
  'incident.resolved',
  // progression
  'milestone.reached',
] as const;
