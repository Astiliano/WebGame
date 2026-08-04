// Contract board offers, Placement links, SLA/reputation state (arch §1.2).
// Minimal-but-real starting shape for F6 — refined additively by Track 4 as
// the real reducer lands.
import type { ContractId, OfferId, PlacementId } from '../ids';

export interface ContractsState {
  offers: Record<OfferId, never>;
  contracts: Record<ContractId, never>;
  placements: Record<PlacementId, never>;
}

export function initialContractsState(): ContractsState {
  return { offers: {}, contracts: {}, placements: {} };
}

// No day-1 action kinds in F6 — Track 4 appends real variants (e.g. 'contract.accept',
// 'contract.assign', 'anchor.sign', arch §2.4) alongside its real reducer.
export type ContractsAction = never;

// Placeholder shapes (task-F9-brief.md) — src/core/selectors/contracts.ts's
// frozen signatures need concrete named types without inventing the real
// shape ahead of Track 4's reducer. Track 4 replaces (additive) these with
// the plan's real interfaces; the selector signatures that reference them
// do not change.
export interface Placement {
  readonly __pending?: never;
}

export interface Offer {
  readonly __pending?: never;
}
