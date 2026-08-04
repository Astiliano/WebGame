// Contract board offers, Placement links, SLA/reputation state (arch §1.2).
// Real interfaces + action union (task-T4.1-brief.md). Track 4 owns the
// reducer body landing in a follow-up task (T4.2+); this file is the
// state/action shape only.
import type { ContractId, OfferId, PlacementId, RackId, SiteId } from '../ids';
import type { Archetype, HardwareTier, WorkloadClass } from '../domain-types';

export interface Offer {
  id: OfferId;
  archetype: Archetype;
  workloadClass: WorkloadClass;
  requiredTier: HardwareTier; // min tier: cpu-class → AC1+; gpu-class → G1+ (§3.7)
  computeSlots: number;
  maxDrawMW: number;
  ratePerHourCents: number; // derived: drawShare × rate × multiplier — stored for display
  durationTicks: number | null; // null = open-ended (inference); fixed-term (batch)
  slaUptimePct: number;
  expiresAtTick: number;
  anchor: boolean; // real in type; board never generates anchor offers in alpha UI scope
}

export interface Placement {
  id: PlacementId;
  contractId: ContractId;
  rackId: RackId;
  suspended: boolean;
  suspendedReason: 'breakerTrip' | 'rackFailed' | 'move' | null;
}

// DR-exempt classification, §3.2/R8
export interface OutageInterval {
  placementId: PlacementId;
  startTick: number;
  endTick: number | null;
  slaExempt: boolean;
}

export interface ActiveContract {
  id: ContractId;
  offer: Offer;
  acceptedAtTick: number;
  placements: PlacementId[];
  outages: OutageInterval[];
  breaches: number;
  cancelled: boolean;
  anchorVariant: 'premium' | 'standard' | null;
  // STORED applied bonus step (§5.1 round-8) — never auto-scales with live
  // rep; steps up only via the anchor.renew action.
  anchorBonusStars: 3 | 4 | 5 | null;
  anchorSignedTier: HardwareTier | null; // signing-time grandfathering (§5.1)
}

export interface ContractHistoryEntry {
  contractId: ContractId;
  archetype: Archetype;
  outcome: 'completed' | 'cancelled' | 'boughtOut' | 'expired';
  closedAtTick: number;
  lifetimeRevenueCents: number;
  breaches: number;
}

export interface ContractsState {
  board: Record<OfferId, Offer>;
  active: Record<ContractId, ActiveContract>;
  placements: Record<PlacementId, Placement>;
  repPoints: Record<SiteId, number>;
  anchorSlot: Record<SiteId, ContractId | null>; // one per site (§5.1)
  history: ContractHistoryEntry[]; // rolling 100 + lifetime stats
  lifetime: { completed: number; cancelled: number; breached: number };
}

export function initialContractsState(): ContractsState {
  return {
    board: {},
    active: {},
    placements: {},
    repPoints: {},
    anchorSlot: {},
    history: [],
    lifetime: { completed: 0, cancelled: 0, breached: 0 },
  };
}

export type ContractsAction =
  | { kind: 'contract.accept'; offerId: OfferId }
  | { kind: 'contract.assign'; contractId: ContractId; rackId: RackId }
  | { kind: 'contract.buyout'; contractId: ContractId }
  | { kind: 'anchor.sign'; offerId: OfferId; variant: 'premium' | 'standard' } // real; UI-withheld in alpha
  // §5.1 round-8 voluntary renewal: steps anchorBonusStars up to current rep
  // stars, gated on the anchor rack pair's tier (4★ needs G2+, 5★ needs L1)
  // — real + unit-tested, UI-withheld in alpha.
  | { kind: 'anchor.renew'; contractId: ContractId };
