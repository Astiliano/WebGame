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
