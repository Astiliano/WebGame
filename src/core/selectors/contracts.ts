// Frozen selector signatures for contracts (task-F9-brief.md, arch §4).
// Real bodies (task-T4.1-brief.md) — Track 4 replaces them in place;
// signatures never change (a signature change is a review-blocking diff).
import { BALANCE } from '../balance';
import type { Archetype, HardwareTier } from '../domain-types';
import type { ContractId, PlacementId, RackId, SiteId } from '../ids';
import type { ContractHistoryEntry, Offer, Placement } from '../domains/contracts';
import type { GameState } from '../types';

// §3.7: uptime % over a trailing window, computed from timestamped outage
// intervals (not per-tick sampling). "Now" is the state's own sim clock —
// selectIsSLAHealthy takes no explicit tick param (frozen signature).
export function selectIsSLAHealthy(s: Readonly<GameState>, contractId: ContractId): boolean {
  const contract = s.contracts.active[contractId];
  if (!contract || contract.cancelled) return false;

  const now = s.meta.tick;
  const windowStart = Math.max(0, now - BALANCE.sla.trailingWindowTicks);
  const windowLength = now - windowStart;
  if (windowLength <= 0) return true; // no elapsed time yet to have gone wrong in

  const downtimeTicks = contract.outages.reduce((total, outage) => {
    if (outage.slaExempt) return total; // DR-exempt intervals never count against SLA (§3.2/R8)
    const start = Math.max(outage.startTick, windowStart);
    const end = Math.min(outage.endTick ?? now, now); // still-open outage counts through "now"
    return total + Math.max(0, end - start);
  }, 0);

  const uptimePct = ((windowLength - downtimeTicks) / windowLength) * 100;
  return uptimePct >= contract.offer.slaUptimePct;
}

// Display-only sub-3★ scale (task-T4.1-brief.md decision, not in balance.ts):
// below the real 55-point 3★ threshold, 0/1/2 stars step at 0/18/36 points.
const REP_ONE_STAR_POINTS = 18;
const REP_TWO_STAR_POINTS = 36;

export function selectRepStars(s: Readonly<GameState>, siteId: SiteId): 0 | 1 | 2 | 3 | 4 | 5 {
  const points = s.contracts.repPoints[siteId] ?? 0;
  const thresholds = BALANCE.reputation.starThresholds;
  if (points >= thresholds[5]) return 5;
  if (points >= thresholds[4]) return 4;
  if (points >= thresholds[3]) return 3;
  if (points >= REP_TWO_STAR_POINTS) return 2;
  if (points >= REP_ONE_STAR_POINTS) return 1;
  return 0;
}

function byId<T extends { id: string }>(a: T, b: T): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function selectActivePlacements(s: Readonly<GameState>): Placement[] {
  return Object.values(s.contracts.placements).sort(byId);
}

export function selectPlacementsForRack(s: Readonly<GameState>, rackId: RackId): Placement[] {
  return selectActivePlacements(s).filter((placement) => placement.rackId === rackId);
}

export function selectAnchorRackIds(s: Readonly<GameState>): RackId[] {
  const anchorContracts = Object.values(s.contracts.active)
    .filter((contract) => contract.anchorVariant !== null)
    .sort(byId);

  const rackIds = new Set<RackId>();
  for (const contract of anchorContracts) {
    for (const placementId of contract.placements) {
      const placement = s.contracts.placements[placementId];
      if (placement) rackIds.add(placement.rackId);
    }
  }
  return [...rackIds].sort();
}

// §5.1: revenue/hr = drawShare_MW × $80/MWh × (marginMultiplier(archetype, tier) + anchorBonus(repStars)).
// This selector returns just the multiplier factor; drawShare/rate are applied by economy's read path.
function tierMultiplier(tier: HardwareTier): number {
  // All CPU-class archetypes are legal only at AC1 (§3.7); GPU-class starts
  // at G1+. balance.ts's table keys AC1 by class instead of tier for that
  // reason — G1/G2/L1 apply uniformly above it (design §5.1).
  if (tier === 'AC1') return BALANCE.marginMultiplier.cpuClassAtAC1;
  return BALANCE.marginMultiplier[tier];
}

export function selectRevenueMultiplier(s: Readonly<GameState>, contractId: ContractId): number {
  const contract = s.contracts.active[contractId];
  if (!contract) return 0;

  let multiplier = tierMultiplier(contract.offer.requiredTier);
  if (contract.offer.archetype === 'training') {
    multiplier *= 1 + BALANCE.trainingPremium;
  }

  // Anchor bonus reads the contract's STORED anchorBonusStars — never live
  // reputation — per §5.1 round-8 (steps up only via anchor.renew).
  if (contract.anchorBonusStars !== null) {
    multiplier += BALANCE.anchorBonus[contract.anchorBonusStars];
    if (contract.anchorVariant === 'standard') {
      multiplier += BALANCE.anchorStandardVariantDelta;
    }
  }

  return multiplier;
}

export function selectBoardOffers(s: Readonly<GameState>): Offer[] {
  return Object.values(s.contracts.board).sort((a, b) => a.expiresAtTick - b.expiresAtTick);
}

// BALANCE.patterns only carries inference/batch curves — alpha's whole
// offer generator only ever produces those two archetypes (global-
// constraints.md alpha scope). training/researchCpu fall back to the
// inference curve rather than throwing, since Archetype is wider than
// what alpha actually emits.
function patternFor(archetype: Archetype): readonly number[] {
  return archetype === 'batch' ? BALANCE.patterns.batch : BALANCE.patterns.inference;
}

// Pattern step × offer.maxDrawMW — no jitter here. Power's own reducer read
// path is the one that layers BALANCE.contractJitter on top (frozen
// signature note, task-T4.1-brief.md).
export function selectPlacementDrawMW(s: Readonly<GameState>, placementId: PlacementId, tick: number): number {
  const placement = s.contracts.placements[placementId];
  if (!placement) return 0;
  const contract = s.contracts.active[placement.contractId];
  if (!contract) return 0;

  const pattern = patternFor(contract.offer.archetype);
  const index = ((tick % pattern.length) + pattern.length) % pattern.length;
  const step = pattern[index] ?? 0;
  return step * contract.offer.maxDrawMW;
}

// Added by task-T5.2-brief.md (catchup.ts's buildAwayReport needs a
// selector-only read of closed contracts to count completed/expired since
// departure — arch §2.2/§2.3 forbid reading `s.contracts.history` directly
// from another domain's code) — same shape/naming convention as
// core/selectors/incidents.ts's selectIncidentsSince. Additive only; not a
// change to any existing frozen signature.
export function selectContractHistorySince(s: Readonly<GameState>, sinceTick: number): ContractHistoryEntry[] {
  return s.contracts.history.filter((entry) => entry.closedAtTick > sinceTick);
}
