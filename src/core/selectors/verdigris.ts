// Frozen selector signatures for verdigris (task-F9-brief.md, arch §4).
// Trivial bodies only — Track 1 replaces them in place; signatures never
// change (a signature change is a review-blocking diff).
import type { SiteId } from '../ids';
import type { VerdigrisTier } from '../domain-types';
import type { GameState } from '../types';

export function selectTier(_s: Readonly<GameState>, _siteId: SiteId): VerdigrisTier {
  return 0;
}

export function selectTierAtLeast(_s: Readonly<GameState>, _siteId: SiteId, _tier: VerdigrisTier): boolean {
  return false;
}

export function selectPowerVisible(_s: Readonly<GameState>, _siteId: SiteId): boolean {
  return false;
}

export function selectWarningsEnabled(_s: Readonly<GameState>, _siteId: SiteId): boolean {
  return false;
}

export function selectAutomationEnabled(_s: Readonly<GameState>, _siteId: SiteId): boolean {
  return false;
}

export function selectTrialRemainingTicks(_s: Readonly<GameState>, _siteId: SiteId): number {
  return 0;
}
