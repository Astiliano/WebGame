// Frozen selector signatures for verdigris (task-F9-brief.md, arch §4).
// Real bodies (task-T1.5-brief.md) — the gating API every surface reads
// (arch §1.2), matching design §3.10's tier table exactly. Signatures
// never change (a signature change is a review-blocking diff).
import type { SiteId } from '../ids';
import type { VerdigrisTier } from '../domain-types';
import type { GameState } from '../types';

// A site with no perSite entry is tier 0 / no trial (src/core/domains/verdigris.ts).
export function selectTier(s: Readonly<GameState>, siteId: SiteId): VerdigrisTier {
  return s.verdigris.perSite[siteId]?.tier ?? 0;
}

export function selectTierAtLeast(s: Readonly<GameState>, siteId: SiteId, tier: VerdigrisTier): boolean {
  return selectTier(s, siteId) >= tier;
}

// Design §3.10: EV2 (tier 1) grants live power; the Trial EV2 beat grants
// the same visibility early, before any real purchase.
export function selectPowerVisible(s: Readonly<GameState>, siteId: SiteId): boolean {
  return selectTierAtLeast(s, siteId, 1) || s.verdigris.perSite[siteId]?.trial != null;
}

// Design §3.10: Signals (tier 2) — failure warnings, anomaly alerts, etc.
export function selectWarningsEnabled(s: Readonly<GameState>, siteId: SiteId): boolean {
  return selectTierAtLeast(s, siteId, 2);
}

// Design §3.10: Orchestration (tier 3) — auto-placement/auto-assign/etc.
export function selectAutomationEnabled(s: Readonly<GameState>, siteId: SiteId): boolean {
  return selectTierAtLeast(s, siteId, 3);
}

export function selectTrialRemainingTicks(s: Readonly<GameState>, siteId: SiteId): number {
  return s.verdigris.perSite[siteId]?.trial?.remainingTicks ?? 0;
}
