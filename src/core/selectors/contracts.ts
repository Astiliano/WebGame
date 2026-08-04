// Frozen selector signatures for contracts (task-F9-brief.md, arch §4).
// Trivial bodies only — Track 4 replaces them in place; signatures never
// change (a signature change is a review-blocking diff).
import type { ContractId, PlacementId, RackId, SiteId } from '../ids';
import type { Offer, Placement } from '../domains/contracts';
import type { GameState } from '../types';

export function selectIsSLAHealthy(_s: Readonly<GameState>, _contractId: ContractId): boolean {
  return false;
}

export function selectRepStars(_s: Readonly<GameState>, _siteId: SiteId): 0 | 1 | 2 | 3 | 4 | 5 {
  return 0;
}

export function selectActivePlacements(_s: Readonly<GameState>): Placement[] {
  return [];
}

export function selectPlacementsForRack(_s: Readonly<GameState>, _rackId: RackId): Placement[] {
  return [];
}

export function selectAnchorRackIds(_s: Readonly<GameState>): RackId[] {
  return [];
}

export function selectRevenueMultiplier(_s: Readonly<GameState>, _contractId: ContractId): number {
  return 0;
}

export function selectBoardOffers(_s: Readonly<GameState>): Offer[] {
  return [];
}

export function selectPlacementDrawMW(_s: Readonly<GameState>, _placementId: PlacementId, _tick: number): number {
  return 0;
}
