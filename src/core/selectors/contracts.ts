// Frozen selector signatures for contracts (task-F9-brief.md, arch §4).
// Real bodies (task-T4.1-brief.md interfaces, task-T4.2-brief.md reducer +
// the T4.1 selectRevenueMultiplier follow-up) — Track 4 replaces them in
// place; signatures never change (a signature change is a review-blocking
// diff).
import { BALANCE } from '../balance';
import type { Archetype } from '../domain-types';
import type { ContractId, PlacementId, RackId, SiteId } from '../ids';
import {
  anchorEligibleStars,
  anchorOfferId,
  archetypeRateMultiplier,
  computeRepStars,
  computeUptimePct,
  contractPlacementShare,
  isAutoAssignEligible,
  selectBestRackForContract,
  weakestPairTier,
} from '../domains/contracts';
import type { ActiveContract, ContractHistoryEntry, Offer, Placement } from '../domains/contracts';
import { selectAllRackIds, selectRack } from './assets';
import { selectSiteOfRack } from './topology';
import type { GameState } from '../types';

// §3.7: uptime % over a trailing window, computed from timestamped outage
// intervals (not per-tick sampling). "Now" is the state's own sim clock —
// selectIsSLAHealthy takes no explicit tick param (frozen signature).
export function selectIsSLAHealthy(s: Readonly<GameState>, contractId: ContractId): boolean {
  const contract = s.contracts.active[contractId];
  if (!contract || contract.cancelled) return false;
  return computeUptimePct(contract.outages, s.meta.tick) >= contract.offer.slaUptimePct;
}

export function selectRepStars(s: Readonly<GameState>, siteId: SiteId): 0 | 1 | 2 | 3 | 4 | 5 {
  return computeRepStars(s.contracts.repPoints[siteId] ?? 0);
}

function byId<T extends { id: string }>(a: T, b: T): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function selectActivePlacements(s: Readonly<GameState>): Placement[] {
  return Object.values(s.contracts.placements).sort(byId);
}

// Additive (coordinator mid-task addition alongside task-T4.2-brief.md):
// non-cancelled active contracts, sorted by id. Progression (T6.3) uses
// this for "any accepted contract exists" tutorial-step detection, in
// place of its prior placement-based fallback.
export function selectActiveContracts(s: Readonly<GameState>): ActiveContract[] {
  return Object.values(s.contracts.active)
    .filter((contract) => !contract.cancelled)
    .sort(byId);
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
//
// T4.1 follow-up (contract-deltas.md): base multiplier keys off the
// ASSIGNED RACK's tier, not the offer's own requiredTier — design §5.1's
// formula reads marginMultiplier(archetype, tier) where "tier" is the
// tier of the hardware actually serving the contract, which can be higher
// than the offer's stated minimum (e.g. a cpu-inference offer, requiredTier
// AC1, placed on a G1 rack earns the G1 rate). Reads `s.assets.racks`
// directly — selector files may read any slice of s (global-constraints.md)
// — via the contract's first placement (anchor contracts' 2 placements are
// always same-tier by anchor.sign's own validation). Falls back to
// offer.requiredTier for a contract with no placement yet (accepted but
// unassigned) — the best available estimate before a rack is chosen.
export function selectRevenueMultiplier(s: Readonly<GameState>, contractId: ContractId): number {
  const contract = s.contracts.active[contractId];
  if (!contract) return 0;

  const firstPlacementId = contract.placements[0];
  const firstPlacement = firstPlacementId ? s.contracts.placements[firstPlacementId] : undefined;
  const assignedRack = firstPlacement ? s.assets.racks[firstPlacement.rackId] : undefined;
  const tier = assignedRack ? assignedRack.tier : contract.offer.requiredTier;

  // §3.7 (task-B4.1): archetypeRateMultiplier composes training's premium
  // and researchCpu's always-cpuClassAtAC1 override on top of the assigned
  // rack's tier — same shared formula generateHashedOffer (domains/
  // contracts.ts) uses for its stored display estimate against requiredTier.
  let multiplier = archetypeRateMultiplier(contract.offer.archetype, tier);

  // Anchor bonus reads the contract's STORED anchorBonusStars — never live
  // reputation — per §5.1 round-8 (steps up only via anchor.renew).
  if (contract.anchorBonusStars !== null) {
    multiplier += BALANCE.anchorBonus[contract.anchorBonusStars];
    if (contract.anchorVariant === 'standard') {
      multiplier += BALANCE.anchorStandardVariantDelta;
    }
  }

  // §3.7: SLA breach ⇒ revenue penalty — live, derived from the current
  // trailing-window health (task-T4.2-brief.md), not stored reducer state.
  if (!selectIsSLAHealthy(s, contractId)) {
    multiplier *= 1 - BALANCE.sla.breachRevenuePenaltyPct / 100;
  }

  return multiplier;
}

export function selectBoardOffers(s: Readonly<GameState>): Offer[] {
  return Object.values(s.contracts.board).sort((a, b) => a.expiresAtTick - b.expiresAtTick);
}

// Beta B4.2 (task-B4.2-brief.md's explicit selector addition): the site's
// currently-surfaced (pending, unsigned) anchor board offer, or null when
// none has surfaced yet, it already expired, or an anchor is already
// signed there (updateAnchorOfferForSite, domains/contracts.ts, clears the
// board entry the same tick anchorSlot gets filled). Reconstructs the
// offer's id from the stored (siteId, offeredAtTick) pair via
// anchorOfferId — same shared-helper precedent as this file's other
// domains/contracts.ts imports; AnchorOfferState carries no id field.
export function selectAnchorOffer(s: Readonly<GameState>, siteId: SiteId): Offer | null {
  const offeredAtTick = s.contracts.anchorOfferState[siteId]?.offeredAtTick;
  if (offeredAtTick === undefined || offeredAtTick === null) return null;
  return s.contracts.board[anchorOfferId(siteId, offeredAtTick)] ?? null;
}

// Routes each archetype to its own BALANCE.patterns curve (task-B4.1 wires
// training/researchCpu, landed as literals by B0.2 — see balance.ts). Falls
// back to the inference curve for any future archetype this switch hasn't
// been taught yet, rather than throwing.
function patternFor(archetype: Archetype): readonly number[] {
  if (archetype === 'batch') return BALANCE.patterns.batch;
  if (archetype === 'training') return BALANCE.patterns.training;
  if (archetype === 'researchCpu') return BALANCE.patterns.researchCpu;
  return BALANCE.patterns.inference;
}

// Pattern step × this placement's own share of offer.maxDrawMW — no jitter
// here. Power's own reducer read path is the one that layers
// BALANCE.contractJitter on top (frozen signature note, task-T4.1-brief.md).
//
// BUG FIX (task-anchor-fix): used to apply the pattern step to the FULL
// contract.offer.maxDrawMW regardless of how many placements the contract
// has — correct for a normal 1-placement contract, but an anchor's 2
// dedicated placements each got the FULL (already-doubled) contract draw
// instead of their own rack's half, so an anchor's hosting row drew ~2x its
// real load. contractPlacementShare (domains/contracts.ts) divides evenly
// across contract.placements.length — exact for anchors since anchor.sign
// only ever pairs same-tier racks, and a no-op divide-by-1 for every other
// contract.
export function selectPlacementDrawMW(s: Readonly<GameState>, placementId: PlacementId, tick: number): number {
  const placement = s.contracts.placements[placementId];
  if (!placement) return 0;
  const contract = s.contracts.active[placement.contractId];
  if (!contract) return 0;

  const pattern = patternFor(contract.offer.archetype);
  const index = ((tick % pattern.length) + pattern.length) % pattern.length;
  const step = pattern[index] ?? 0;
  return step * contractPlacementShare(contract, contract.offer.maxDrawMW);
}

// Beta B4.3 (orchestration auto-assign, §3.10, task-B4.3-brief.md's explicit
// signature): "what rack would auto-assign pick for this contract right
// now" — exposed at ANY tier (no verdigris read here), so the UI can show
// this as a manual-assign hint even before Orchestration unlocks. Calls the
// EXACT SAME shared ranking function contracts.tick's auto-assign step
// calls (selectBestRackForContract, domains/contracts.ts) with equivalent
// arguments (selectAllRackIds/selectRack here vs.
// ctx.selectors.assets.selectAllRackIds/selectRack there, both reading the
// same committed GameState) — "provably identical," not just same formula.
// Eligibility mirrors auto-assign's own gate (isAutoAssignEligible): a
// contract that's unknown, cancelled, an anchor, or already placed has
// nothing to suggest.
export function selectAssignmentSuggestion(s: Readonly<GameState>, contractId: ContractId): RackId | null {
  const contract = s.contracts.active[contractId];
  if (!contract || !isAutoAssignEligible(contract)) return null;
  return selectBestRackForContract(s.contracts, contract, selectAllRackIds(s), (rackId) => selectRack(s, rackId));
}

// Beta B6.4 (task-B6.4-brief.md): read-only exposure of the anchor.renew
// action's OWN gate ("rep tier > stored anchorBonusStars AND the pair's
// live tier qualifies for a HIGHER step than the one already applied") —
// so ContractBoard can show the renew control only when pressing it would
// actually change something. Reuses the exact same weakestPairTier/
// anchorEligibleStars helpers applyAction's 'anchor.renew' case calls
// (domains/contracts.ts) — never re-derives the tier/rep comparison
// independently. A contract that's unknown, cancelled, not an anchor, or
// whose site can't be resolved (no placements yet — impossible for a real
// anchor, which is always signed with 2 placements, but defensive anyway)
// is never eligible.
export function selectAnchorRenewalEligible(s: Readonly<GameState>, contractId: ContractId): boolean {
  const contract = s.contracts.active[contractId];
  if (!contract || contract.cancelled || contract.anchorVariant === null || contract.anchorBonusStars === null) return false;

  const firstPlacementId = contract.placements[0];
  const firstPlacement = firstPlacementId ? s.contracts.placements[firstPlacementId] : undefined;
  const site = firstPlacement ? selectSiteOfRack(s, firstPlacement.rackId) : null;
  if (!site) return false;

  const liveStars = selectRepStars(s, site);
  const pairTier = weakestPairTier(contract, s.contracts.placements, (rackId) => selectRack(s, rackId));
  const eligibleStars = anchorEligibleStars(pairTier);

  return liveStars > contract.anchorBonusStars && eligibleStars > contract.anchorBonusStars;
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
