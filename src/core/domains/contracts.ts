// Contract board offers, Placement links, SLA/reputation state (arch §1.2).
// Real interfaces (task-T4.1-brief.md) + real reducer (task-T4.2-brief.md).
//
// --- Design notes recorded here because they shape several functions below ---
//
// 1. Stored absolute due-ticks: `nextScheduledEventTick(state: S, now: number):
//    number | null` (widened task-BI0 — `now` is only used to filter stale
//    candidates, not to derive a due tick from scratch) still has no
//    ctx/selectors access, so the only way to answer "when's the next board
//    refresh / rep-accrual pass" is to store the absolute due-tick directly
//    in state, exactly the pattern
//    contract-deltas.md prescribes ("Domains needing 'now' store absolute
//    due-ticks in state (assets does: scheduledFailure.dueTick; workforce
//    must: WorkOrder gains dueAtTick...)"). `nextBoardRefreshTick` (per
//    site) and `nextRepAccrualTick` (global — 1 tick = 1 second everywhere,
//    so rep accrual's day boundary is the same absolute tick for every
//    site) are T4.2 additive fields beyond T4.1's original ContractsState
//    field list, for exactly this reason. Offer expiry and fixed-term
//    contract completion need no such field — `expiresAtTick` and
//    `acceptedAtTick + durationTicks` are already absolute and stored.
// 2. anchor.sign's T4.1 payload (`{ offerId, variant }`) is incoherent: the
//    board never generates anchor offers (Offer.anchor's own comment), so
//    there is never an anchor offer sitting on `board` to look up by id.
//    Redesigned here (T4.2) to `{ siteId, variant, rackIds: [RackId,
//    RackId] }` — the 2 dedicated racks an anchor contract commits, which
//    anchor.sign validates and wraps in a synthesized Offer (no board
//    round-trip). A self-correction of my own T4.1 design, not a change to
//    another track's frozen contract.
// 3. SLA breach revenue penalty lives inside selectRevenueMultiplier
//    (selectors/contracts.ts), not as stored reducer state — see that
//    file's own comment. No extra state needed: the penalty is a live
//    function of selectIsSLAHealthy, already a pure trailing-window
//    computation.
// 4. Breach counting semantics (a genuine ambiguity between the brief's
//    "Produces" prose — "breach ⇒ revenue penalty, repeat breach ⇒ cancel +
//    rep hit capped" — and its Step-1 test-list phrasing, which reads as if
//    every breach costs rep): implemented as the "Produces" prose describes
//    — the FIRST breach only increments `breaches` and relies on the live
//    revenue penalty (note 3); rep loss and cancellation happen only on the
//    SECOND (repeat) breach. `breaches` is incremented at the moment an
//    open outage CLOSES (a discrete, testable checkpoint) if that outage's
//    close leaves the contract's trailing-window uptime under its SLA
//    target — not on every tick the level condition holds.
//
//    Evaluation MUST run at most once per contract per tick, batched — see
//    evaluateBreach's own comment for the double-count bug this guards
//    against. Round-2 finding: this isn't just a tick()-step-4-live-poll
//    concern — applyEvent(contracts.placementResumed) is dispatched once
//    per EVENT during settle(), and a player who has hired a second
//    technician (real from day ~15, well before anchor eligibility) can
//    have both of an anchor's dedicated racks repaired by two different
//    staff completing in the SAME tick, producing two
//    contracts.placementResumed events for the SAME contract in one settle
//    pass — the exact same double-evaluation bug via a different path.
//    "Founder-only serial labor" only bounds the LIVE-tick-boundary case
//    (assets/power's own tick()-detected suspension causes, closed by
//    tick()'s single step-4 pass), not the event path once a second
//    hire exists. Fix: applyEvent's closeOutage NEVER evaluates breach —
//    it only closes the placement's outage and appends the contract's id
//    to `pendingBreachEvaluation` (deduplicated) if it isn't already
//    queued. tick()'s step 4 drains `pendingBreachEvaluation` into the
//    same once-per-contract batch its own live-poll closes use, then
//    clears it — so an event-path close is evaluated on the NEXT tick()
//    call (a deliberate, accepted 1-tick delay), never inline during
//    settle(). This makes evaluation-batching call-pattern-agnostic: no
//    matter how many applyEvent(contracts.placementResumed) calls land in
//    one settle pass, or how many tick()-detected closes happen in one
//    live-poll pass, each affected contract is evaluated exactly once,
//    the next time tick() runs.
// 5. Room/rack enumeration gap (same class as T4.3's): there is no
//    "list all racks at a site" selector anywhere (assets/topology). The
//    guaranteed fill-able board offer (§3.7) is therefore sized to be
//    trivially fillable by any owned AC1+ capacity (1 compute slot, modest
//    draw) rather than precisely matched to the site's actual free
//    capacity — flagged in task-T4.2-report.md.
import { BALANCE } from '../balance';
import type { DomainEvent } from '../domain-events';
import type { DomainModule, TickContext } from '../domain-module';
import type { Archetype, HardwareTier, WorkloadClass } from '../domain-types';
import { contractId, offerId, placementId } from '../ids';
import type { ContractId, OfferId, PlacementId, RackId, SiteId } from '../ids';
import { hashRoll } from '../prng';
import { TICKS_PER_DAY, TICKS_PER_HOUR } from '../sim-time';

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

// Beta B4.2 (§5.1/§2 round-7): per-site anchor-offer eligibility/lag
// bookkeeping — see updateAnchorOfferForSite's own comment (below) for the
// full state machine. Exact shape per task-B4.2-brief.md, verbatim.
export interface AnchorOfferState {
  eligibleSinceTick: number | null;
  offeredAtTick: number | null;
}

export interface ContractsState {
  board: Record<OfferId, Offer>;
  active: Record<ContractId, ActiveContract>;
  placements: Record<PlacementId, Placement>;
  repPoints: Record<SiteId, number>;
  anchorSlot: Record<SiteId, ContractId | null>; // one per site (§5.1)
  history: ContractHistoryEntry[]; // rolling 100 + lifetime stats
  lifetime: { completed: number; cancelled: number; breached: number };
  nextBoardRefreshTick: Record<SiteId, number>; // T4.2 addition — see note 1
  nextRepAccrualTick: number | null; // T4.2 addition — see note 1
  // T4.2 review-round-2 addition — see note 4's updated text: distinct
  // contract ids whose outages closed via applyEvent(contracts.placementResumed)
  // since tick()'s step 4 last ran, awaiting a breach evaluation next tick.
  pendingBreachEvaluation: ContractId[];
  // Beta B4.2 addition (migrations[1] fills {} for pre-Beta saves).
  anchorOfferState: Record<SiteId, AnchorOfferState>;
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
    nextBoardRefreshTick: {},
    nextRepAccrualTick: null,
    pendingBreachEvaluation: [],
    anchorOfferState: {},
  };
}

export type ContractsAction =
  | { kind: 'contract.accept'; offerId: OfferId }
  | { kind: 'contract.assign'; contractId: ContractId; rackId: RackId }
  | { kind: 'contract.buyout'; contractId: ContractId }
  // Redesigned from T4.1's { offerId, variant } — see note 2.
  | { kind: 'anchor.sign'; siteId: SiteId; variant: 'premium' | 'standard'; rackIds: [RackId, RackId] } // real; UI-withheld in alpha
  // §5.1 round-8 voluntary renewal: steps anchorBonusStars up to current rep
  // stars, gated on the anchor rack pair's tier (4★ needs G2+, 5★ needs L1)
  // — real + unit-tested, UI-withheld in alpha.
  | { kind: 'anchor.renew'; contractId: ContractId };

// --- Shared pure helpers (exported so selectors/contracts.ts reuses the
// exact same formulas instead of re-deriving them — same pattern as
// domains/economy.ts's computeEffectiveEnvelopeCapCents). ---

const TIER_ORDER: Record<HardwareTier, number> = { AC1: 0, G1: 1, G2: 2, L1: 3 };

export function tierMeetsRequirement(rackTier: HardwareTier, requiredTier: HardwareTier): boolean {
  return TIER_ORDER[rackTier] >= TIER_ORDER[requiredTier];
}

// Display-only sub-3★ scale (task-T4.1-brief.md decision, not in balance.ts).
const REP_ONE_STAR_POINTS = 18;
const REP_TWO_STAR_POINTS = 36;

export function computeRepStars(points: number): 0 | 1 | 2 | 3 | 4 | 5 {
  const thresholds = BALANCE.reputation.starThresholds;
  if (points >= thresholds[5]) return 5;
  if (points >= thresholds[4]) return 4;
  if (points >= thresholds[3]) return 3;
  if (points >= REP_TWO_STAR_POINTS) return 2;
  if (points >= REP_ONE_STAR_POINTS) return 1;
  return 0;
}

// §5.1: base multiplier keys off the ASSIGNED RACK's tier (T4.1 follow-up,
// contract-deltas.md) — cpu-class only ever legally sits at AC1, so AC1
// always means cpuClassAtAC1 regardless of which archetype asked for it.
export function tierMultiplier(tier: HardwareTier): number {
  if (tier === 'AC1') return BALANCE.marginMultiplier.cpuClassAtAC1;
  return BALANCE.marginMultiplier[tier];
}

// §3.7 (task-B4.1): shared archetype-aware multiplier composition —
// training composes BALANCE.trainingPremium on top of the base tier rate
// ("inference-at-tier × (1 + trainingPremium)"); researchCpu always prices
// at the cpu-class AC1 rate regardless of which tier's rack actually hosts
// it ("AC1+ legal but always priced at cpuClassAtAC1"). Exported so
// selectRevenueMultiplier (selectors/contracts.ts) uses this exact formula
// against the ASSIGNED rack's live tier, and generateHashedOffer (below)
// uses it against the offer's requiredTier for its stored display estimate
// — same shared-helper precedent as tierMultiplier/computeUptimePct above.
export function archetypeRateMultiplier(archetype: Archetype, tier: HardwareTier): number {
  let multiplier = archetype === 'researchCpu' ? BALANCE.marginMultiplier.cpuClassAtAC1 : tierMultiplier(tier);
  if (archetype === 'training') multiplier *= 1 + BALANCE.trainingPremium;
  return multiplier;
}

// §3.7: uptime % over the trailing window, computed from timestamped
// outage intervals (never per-tick sampling). Shared by selectIsSLAHealthy
// and the reducer's own breach-on-outage-close check (note 4) so both use
// the exact same math.
//
// Review-round fix (post-T4.2): downtime is the UNION of the contract's
// clipped outage intervals, not a raw sum — a multi-placement contract
// (every anchor has 2) can have two placements' outages overlap in time
// (e.g. one shared row-breaker trip suspends both racks together), and
// summing raw interval lengths double-counts that shared window instead of
// measuring the contract's actual (deduplicated) unavailable time. A raw
// sum could push uptime below target from overlap alone, with no real
// additional downtime having occurred.
export function computeUptimePct(outages: readonly OutageInterval[], now: number): number {
  const windowStart = Math.max(0, now - BALANCE.sla.trailingWindowTicks);
  const windowLength = now - windowStart;
  if (windowLength <= 0) return 100;

  const clipped = outages
    .filter((o) => !o.slaExempt)
    .map((o) => ({ start: Math.max(o.startTick, windowStart), end: Math.min(o.endTick ?? now, now) }))
    .filter((iv) => iv.end > iv.start)
    .sort((a, b) => a.start - b.start);

  let downtimeTicks = 0;
  let mergedStart: number | null = null;
  let mergedEnd = 0;
  for (const iv of clipped) {
    if (mergedStart === null) {
      mergedStart = iv.start;
      mergedEnd = iv.end;
    } else if (iv.start <= mergedEnd) {
      mergedEnd = Math.max(mergedEnd, iv.end);
    } else {
      downtimeTicks += mergedEnd - mergedStart;
      mergedStart = iv.start;
      mergedEnd = iv.end;
    }
  }
  if (mergedStart !== null) downtimeTicks += mergedEnd - mergedStart;

  return ((windowLength - downtimeTicks) / windowLength) * 100;
}

// --- Reducer-local helpers ---

// BUG FIX (task-anchor-fix, found by BI2's balance-sim): `offer.computeSlots`/
// `offer.maxDrawMW` quantify the WHOLE contract — for a normal, 1-placement
// contract that whole IS the single rack's share, but an anchor contract's 2
// dedicated placements (anchor.sign) were each reading the FULL contract
// total instead of their own rack's half, double-counting both compute-slot
// usage (usedComputeSlotsOnRack) and live power draw (drawShareOnRack,
// selectPlacementDrawMW in selectors/contracts.ts) on EACH of the anchor's 2
// racks — e.g. a 4-slot G1 rack showed 8 used slots immediately after
// signing, and every anchor's row drew ~2x its real load, tripping the
// breaker on (or shortly after) every anchor.sign. Splitting the contract's
// totals evenly across `contract.placements.length` is exact, not an
// approximation: anchor.sign only ever pairs same-tier racks (rackA.tier ===
// rackB.tier is enforced there), so an anchor's 2 placements are always a
// genuinely uniform pair. For any 1-placement contract this divides by 1 —
// unchanged behavior. Exported so selectPlacementDrawMW (selectors/
// contracts.ts) uses the exact same split instead of re-deriving it.
export function contractPlacementShare(contract: Pick<ActiveContract, 'placements'>, wholeContractQuantity: number): number {
  const placementCount = contract.placements.length;
  return placementCount > 0 ? wholeContractQuantity / placementCount : wholeContractQuantity;
}

export function usedComputeSlotsOnRack(state: ContractsState, rackId: RackId): number {
  let used = 0;
  for (const placement of Object.values(state.placements)) {
    if (placement.rackId !== rackId) continue;
    const contract = state.active[placement.contractId];
    if (contract && !contract.cancelled) used += contractPlacementShare(contract, contract.offer.computeSlots);
  }
  return used;
}

// A contract has no stored siteId of its own (design: reachable only via
// its placements' racks) — this resolves it from the first placement, if
// any. Returns null for a contract with no placements yet (accepted but
// unassigned).
function siteOfContract(state: ContractsState, ctx: TickContext, contract: ActiveContract): SiteId | null {
  const firstPlacementId = contract.placements[0];
  if (!firstPlacementId) return null;
  const placement = state.placements[firstPlacementId];
  if (!placement) return null;
  return ctx.selectors.topology.selectSiteOfRack(ctx.prevState, placement.rackId);
}

// anchor.renew gating input (§5.1 round-8): the current live tier of the
// contract's dedicated rack pair, weakest-link (min) across its
// placements — anchorSignedTier is deliberately NOT used here, see the
// call site's comment. Defaults to AC1 (the lowest tier) for a placement
// whose rack can't be resolved, so a missing rack can never inflate
// eligibility.
//
// `getRack` is supplied by each caller (ctx.selectors.assets.selectRack
// bound to ctx.prevState from applyAction's 'anchor.renew' case; plain
// selectRack from selectors/contracts.ts's selectAnchorRenewalEligible,
// Beta B6.4) rather than baking in a TickContext directly — same
// shared-pure-helper-via-callback precedent as selectBestRackForContract
// above, so the UI's read-only renewal-eligibility check and the reducer's
// real gate can never drift apart. Exported for that reuse.
export function weakestPairTier(
  contract: ActiveContract,
  placements: Readonly<Record<PlacementId, Placement>>,
  getRack: (rackId: RackId) => { tier: HardwareTier } | null,
): HardwareTier {
  if (contract.placements.length === 0) return 'AC1';
  let weakest: HardwareTier = 'L1';
  for (const pid of contract.placements) {
    const placement = placements[pid];
    const rack = placement ? getRack(placement.rackId) : null;
    const tier = rack?.tier ?? 'AC1';
    if (TIER_ORDER[tier] < TIER_ORDER[weakest]) weakest = tier;
  }
  return weakest;
}

// Exported (Beta B6.4) so selectAnchorRenewalEligible (selectors/
// contracts.ts) applies the EXACT same star-eligibility-by-tier mapping the
// reducer's own 'anchor.renew' case uses, rather than re-deriving it.
export function anchorEligibleStars(pairTier: HardwareTier): 3 | 4 | 5 {
  if (pairTier === 'L1') return 5;
  if (pairTier === 'G2') return 4;
  return 3;
}

// Shared manual/auto assignment implementation (Beta B4.3, §3.10): the
// SAME code path used by applyAction's 'contract.assign' case (manual) AND
// contracts.tick's auto-assign step (below) — brief: "must reuse the SAME
// assignment code path as the manual action ... never a parallel
// reimplementation." Extracted verbatim from the pre-B4.3 inline
// 'contract.assign' case body — no legality change.
function assignContractToRack(state: ContractsState, targetContractId: ContractId, rackId: RackId, ctx: TickContext): { state: ContractsState; events: DomainEvent[] } {
  const contract = state.active[targetContractId];
  if (!contract || contract.cancelled) return { state, events: [] };

  const rack = ctx.selectors.assets.selectRack(ctx.prevState, rackId);
  if (!rack?.online) return { state, events: [] };
  if (!tierMeetsRequirement(rack.tier, contract.offer.requiredTier)) return { state, events: [] };

  const used = usedComputeSlotsOnRack(state, rackId);
  const capacity = BALANCE.tiers[rack.tier].computeSlots;
  if (used + contract.offer.computeSlots > capacity) return { state, events: [] };

  const newPlacementId = placementId(`placement-${contract.id}-${rackId}`);
  if (state.placements[newPlacementId]) return { state, events: [] }; // already assigned to this exact rack

  const placement: Placement = { id: newPlacementId, contractId: contract.id, rackId, suspended: false, suspendedReason: null };
  const updatedContract: ActiveContract = { ...contract, placements: [...contract.placements, newPlacementId] };

  return {
    state: {
      ...state,
      active: { ...state.active, [contract.id]: updatedContract },
      placements: { ...state.placements, [newPlacementId]: placement },
    },
    events: [],
  };
}

// --- Orchestration auto-assign ranking (Beta B4.3, §3.10) ---
//
// Nominal (contracted) draw share on `rackId`: sum of every live placement's
// contract.offer.maxDrawMW hosted there, divided by that rack's tier
// capacity. Deliberately NOT the live pattern-modulated instantaneous draw
// (selectPlacementDrawMW, selectors/contracts.ts) — this function must be
// callable identically from contracts.tick (mid-pass, no settled "now") and
// from selectAssignmentSuggestion (a plain GameState read with no imputed
// tick semantics beyond s.meta.tick); the nominal contracted figure is a
// stable, tick-independent measure of "how much of this rack's power budget
// is already spoken for," which is exactly what the ranking needs a
// secondary tiebreak on.
function drawShareOnRack(state: ContractsState, rackId: RackId, capacityMaxDrawMW: number): number {
  if (capacityMaxDrawMW <= 0) return 0;
  let drawMW = 0;
  for (const placement of Object.values(state.placements)) {
    if (placement.rackId !== rackId) continue;
    const contract = state.active[placement.contractId];
    if (contract && !contract.cancelled) drawMW += contractPlacementShare(contract, contract.offer.maxDrawMW);
  }
  return drawMW / capacityMaxDrawMW;
}

// THE single ranking implementation shared, byte-for-byte, between
// contracts.tick's auto-assign step and selectAssignmentSuggestion
// (selectors/contracts.ts) — the brief's "one shared pure function ... the
// selector and the tick path must be provably identical, tested as such"
// requirement. `candidateRackIds`/`getRack` are supplied by each caller
// (ctx.selectors.assets.selectAllRackIds/selectRack from the tick path;
// selectAllRackIds/selectRack imported directly from selectors/assets.ts by
// the selector path) — same values either way, since both read from the
// same committed GameState (ctx.prevState IS that state during tick()).
//
// Legality mirrors contract.assign's own manual gates exactly (tier, online,
// remaining compute-slot capacity for the WHOLE contract) — reused, never
// reimplemented, per this task's kickoff. Deterministic ranking (brief,
// verbatim): most free compute slots, then lowest current draw share, then
// rack id.
//
// Tier-agnostic by design — no verdigris read anywhere in this function:
// the brief's "selectAssignmentSuggestion exposes the same ranking ... at
// any tier" requires the ranking itself to carry no tier gate. Gating on
// selectAutomationEnabled lives solely in tick()'s decision of WHETHER to
// act on this ranking's answer (see the tick() call site's own comment),
// the same "check every site, act only if any qualifies" idiom
// progression.ts's buyEv2 already uses for a different tier-gated feature.
export function selectBestRackForContract(
  state: ContractsState,
  contract: ActiveContract,
  candidateRackIds: readonly RackId[],
  getRack: (rackId: RackId) => { tier: HardwareTier; online: boolean } | null,
): RackId | null {
  let best: { id: RackId; free: number; drawShare: number } | null = null;

  for (const rackId of candidateRackIds) {
    const rack = getRack(rackId);
    if (!rack?.online) continue;
    if (!tierMeetsRequirement(rack.tier, contract.offer.requiredTier)) continue;

    const capacity = BALANCE.tiers[rack.tier].computeSlots;
    const free = capacity - usedComputeSlotsOnRack(state, rackId);
    if (free < contract.offer.computeSlots) continue; // must fit the WHOLE contract on this one rack

    const drawShare = drawShareOnRack(state, rackId, BALANCE.tiers[rack.tier].maxDrawMW);

    const better =
      best === null ||
      free > best.free ||
      (free === best.free && drawShare < best.drawShare) ||
      (free === best.free && drawShare === best.drawShare && rackId < best.id);
    if (better) best = { id: rackId, free, drawShare };
  }

  return best?.id ?? null;
}

// Accepted-but-unplaced, non-anchor contracts, sorted by id (deterministic
// iteration order) — shared by tick()'s auto-assign step and
// selectAssignmentSuggestion's own eligibility gate (selectors/
// contracts.ts), so "which contracts are even candidates" can't drift
// between the two call sites either.
export function isAutoAssignEligible(contract: ActiveContract): boolean {
  return !contract.cancelled && contract.anchorVariant === null && contract.placements.length === 0;
}

// One contract-and-rack pairing to hand auto-assign this tick — "one
// contract per tick" (brief): only the FIRST eligible contract (id order)
// that ALSO has >=1 legal candidate rack is actually returned; earlier
// eligible contracts with no legal rack right now are skipped over (not
// "used up"), so one illegal-tier backlog item never blocks a later,
// assignable one, and no single tick ever performs more than one
// contract.assign-equivalent mutation.
function pickAutoAssignment(
  state: ContractsState,
  candidateRackIds: readonly RackId[],
  getRack: (rackId: RackId) => { tier: HardwareTier; online: boolean } | null,
): { contractId: ContractId; rackId: RackId } | null {
  const eligible = Object.values(state.active)
    .filter(isAutoAssignEligible)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  for (const contract of eligible) {
    const rackId = selectBestRackForContract(state, contract, candidateRackIds, getRack);
    if (rackId !== null) return { contractId: contract.id, rackId };
  }
  return null;
}

function pushHistory(state: ContractsState, entry: ContractHistoryEntry): Pick<ContractsState, 'history' | 'lifetime'> {
  const history = [entry, ...state.history].slice(0, BALANCE.retention.contracts);
  const lifetime = { ...state.lifetime };
  if (entry.outcome === 'completed' || entry.outcome === 'expired') lifetime.completed += 1;
  else lifetime.cancelled += 1; // 'cancelled' | 'boughtOut' — both early-termination outcomes
  return { history, lifetime };
}

// BUG FIX (task-anchor-fix, found by BI2's balance-sim): this is the ONE
// shared close path every contract termination routes through (buyout,
// repeat-SLA-breach cancellation, fixed-term completion) — but it never
// released the site's anchorSlot when the closing contract was the one
// occupying it, contradicting updateAnchorOfferForSite's own header comment
// ("a later buyout/cancellation starts a brand new eligibility episode").
// The gap silently and PERMANENTLY blocked any future anchor.sign at that
// site (anchor.sign's own single-slot gate never clears itself). Fixed here,
// once, for every close path at once, rather than patching each call site
// separately — a scan (not a lookup by known siteId) because callers close a
// contract before/without always having its site handy (siteOfContract
// resolves via a placement's rack, which this function is busy deleting),
// and anchorSlot is small (one entry per site).
function releaseAnchorSlotIfHeldBy(state: ContractsState, closingContractId: ContractId): ContractsState['anchorSlot'] {
  let anchorSlot = state.anchorSlot;
  for (const [site, heldContractId] of Object.entries(anchorSlot) as [SiteId, ContractId | null][]) {
    if (heldContractId === closingContractId) {
      anchorSlot = { ...anchorSlot, [site]: null };
    }
  }
  return anchorSlot;
}

function closeContract(
  state: ContractsState,
  contract: ActiveContract,
  outcome: ContractHistoryEntry['outcome'],
  atTick: number,
  lifetimeRevenueCents: number,
): ContractsState {
  const active = { ...state.active };
  Reflect.deleteProperty(active, contract.id);
  const placements = { ...state.placements };
  for (const pid of contract.placements) Reflect.deleteProperty(placements, pid);
  const anchorSlot = releaseAnchorSlotIfHeldBy(state, contract.id);

  const { history, lifetime } = pushHistory(state, {
    contractId: contract.id,
    archetype: contract.offer.archetype,
    outcome,
    closedAtTick: atTick,
    lifetimeRevenueCents,
    breaches: contract.breaches,
  });

  return { ...state, active, placements, anchorSlot, history, lifetime };
}

// Opens a new outage on `placement` (suspends it), returning the updated
// contract. slaExempt is always false here — the only two live-poll
// suspension causes (breaker trip, rack offline) are never DR (alpha's DR
// interval list is always empty, ctx.selectors.power.selectDrIntervals) —
// the classifier branch exists so a future DR-interval source only needs a
// new call site, never a change to this function's shape.
function openOutage(contract: ActiveContract, placement: Placement, reason: Placement['suspendedReason'], atTick: number): { contract: ActiveContract; placement: Placement } {
  const nextPlacement: Placement = { ...placement, suspended: true, suspendedReason: reason };
  const nextContract: ActiveContract = {
    ...contract,
    outages: [...contract.outages, { placementId: placement.id, startTick: atTick, endTick: null, slaExempt: false }],
  };
  return { contract: nextContract, placement: nextPlacement };
}

// Closes the most recent open outage on `placement` (resumes it) — pure
// interval/placement update, NO breach evaluation. Split out from breach
// evaluation (evaluateBreach, below) specifically so a caller closing
// SEVERAL of a contract's placements in one pass (tick()'s live-poll loop,
// step 4) can close them all first and evaluate breach exactly once — see
// that review-round fix's comment on evaluateBreach.
function closePlacementOutageOnly(contract: ActiveContract, placement: Placement, atTick: number): { contract: ActiveContract; placement: Placement } {
  const openIndex = [...contract.outages].reverse().findIndex((o) => o.placementId === placement.id && o.endTick === null);
  const outages =
    openIndex === -1
      ? contract.outages
      : contract.outages.map((o, i) => (i === contract.outages.length - 1 - openIndex ? { ...o, endTick: atTick } : o));

  const resumedPlacement: Placement = { ...placement, suspended: false, suspendedReason: null };
  return { contract: { ...contract, outages }, placement: resumedPlacement };
}

// Evaluates SLA breach for `contract` using its CURRENT outages array
// (computeUptimePct already unions overlapping intervals, so it's correct
// regardless of how many placements just closed). Per note 4: unhealthy ⇒
// increments `breaches`; a REPEAT breach (>=2) cancels the contract and
// returns the contract.slaBreached + incident.recorded sibling events.
//
// Review-round fix (post-T4.2, round 1 + round 2): MUST be called at most
// once per contract per tick, and ONLY from tick()'s step 4 batch — never
// inline from applyEvent. The bug round 1 fixed: calling this once per
// CLOSING PLACEMENT (the old closeOutage did, inline) double-increments
// `breaches` for any multi-placement contract (every anchor has 2) whose
// placements suspend and resume together on a shared cause (one
// row-breaker trip covering both racks) — two closes in the same tick()
// call each independently saw "unhealthy" and each incremented, jumping
// 0→2 breaches in a single tick and firing repeat-breach cancellation
// instantly, skipping the first-breach grace period entirely (defeats
// §8.4's anchor-rack offline-failure containment). tick()'s step 4 batches
// every placement its OWN live-poll closes this tick via a Set, evaluating
// each affected contract exactly once. Round 2 finding: applyEvent(
// contracts.placementResumed) — dispatched once per EVENT during settle(),
// independently of tick()'s single call — hit the identical bug via a
// different path once a second hire exists (two staff completing repairs
// on the same anchor's 2 racks in one settle pass). Fixed by never calling
// this from the event path at all: applyEvent's closeOutage only closes
// and queues the contract in `pendingBreachEvaluation`; tick()'s step 4
// drains that queue into the SAME once-per-contract batch its own live-poll
// closes use (see the file header's updated note 4).
function evaluateBreach(state: ContractsState, contract: ActiveContract, atTick: number, siteId: SiteId | null): { state: ContractsState; events: DomainEvent[] } {
  const nowUnhealthy = computeUptimePct(contract.outages, atTick) < contract.offer.slaUptimePct;
  if (!nowUnhealthy) {
    return { state: { ...state, active: { ...state.active, [contract.id]: contract } }, events: [] };
  }

  const bumped: ActiveContract = { ...contract, breaches: contract.breaches + 1 };
  if (bumped.breaches < 2) {
    return { state: { ...state, active: { ...state.active, [contract.id]: bumped } }, events: [] };
  }

  // Repeat breach — cancel, capped rep hit, contract.slaBreached + incident.recorded siblings (arch §2.10).
  let nextState = state;
  if (siteId) {
    const points = state.repPoints[siteId] ?? 0;
    nextState = { ...nextState, repPoints: { ...nextState.repPoints, [siteId]: Math.max(0, points - BALANCE.sla.repLossCapPerEvent) } };
  }
  nextState = closeContract(nextState, bumped, 'cancelled', atTick, 0);

  const events: DomainEvent[] = [];
  if (siteId) {
    events.push({ kind: 'contract.slaBreached', contractId: contract.id, siteId });
    events.push({ kind: 'incident.recorded', siteId, incidentKind: 'contract.slaBreached', severity: 'breach', refId: contract.id, atTick });
  }
  return { state: nextState, events };
}

// applyEvent's single-placement-close path (round 2): closes the outage
// and queues the contract for breach evaluation — NEVER evaluates inline
// (see evaluateBreach's comment on why). Idempotent queuing: a contract
// already pending isn't added twice, so several placements of the same
// contract closing via separate applyEvent calls in one settle pass still
// queue it exactly once.
function closeOutage(state: ContractsState, contract: ActiveContract, placement: Placement, atTick: number): ContractsState {
  const closed = closePlacementOutageOnly(contract, placement, atTick);
  const pendingBreachEvaluation = state.pendingBreachEvaluation.includes(contract.id)
    ? state.pendingBreachEvaluation
    : [...state.pendingBreachEvaluation, contract.id];
  return {
    ...state,
    active: { ...state.active, [contract.id]: closed.contract },
    placements: { ...state.placements, [placement.id]: closed.placement },
    pendingBreachEvaluation,
  };
}

// --- Board offer generation (deterministic; §3.7) ---

const OFFERS_PER_REFRESH = 2;

function offerIdForSlot(site: SiteId, periodIndex: number, slot: number): OfferId {
  return offerId(`offer-${site}-${String(periodIndex)}-${String(slot)}`);
}

const TIER_LIST: readonly HardwareTier[] = ['AC1', 'G1', 'G2', 'L1'];

// §3.7 tier-ceiling rule (task-B4.1): a training offer may demand at most
// (highest tier the player owns) + 1 — "demand leads supply by one tier,
// keeping upgrade pull real" — but never below training's own G1 floor. A
// fleet owning nothing yet (highestOwnedTier null) ceils at AC1+1 = G1,
// which is exactly the floor, so training simply always offers G1 until the
// player owns an AC1 rack. Exported so contracts.test.ts can assert this
// pure boundary directly, without needing many statistical board refreshes.
export function trainingTierCeiling(highestOwnedTier: HardwareTier | null): HardwareTier {
  const ownedIdx = highestOwnedTier === null ? -1 : TIER_ORDER[highestOwnedTier];
  const ceilingIdx = Math.min(ownedIdx + 1, TIER_ORDER.L1);
  return TIER_LIST[Math.max(ceilingIdx, TIER_ORDER.G1)] ?? 'G1';
}

// Picks training's requiredTier uniformly across [G1, ceiling] via a
// dedicated hashRoll purpose — new purpose string, never overloading the
// 'archetype'/'workloadClass' rolls' existing semantics (task-B4.1 brief).
function pickTrainingRequiredTier(seed: string, entity: string, periodIndex: number, ceiling: HardwareTier): HardwareTier {
  const floorIdx = TIER_ORDER.G1;
  const ceilingIdx = Math.max(TIER_ORDER[ceiling], floorIdx);
  const span = ceilingIdx - floorIdx + 1;
  const offset = Math.min(span - 1, Math.floor(hashRoll(seed, entity, 'trainingTier', periodIndex) * span));
  return TIER_LIST[floorIdx + offset] ?? 'G1';
}

// Board archetype mix (task-B4.1): the alpha-era 'archetype' roll's
// inference/non-inference 0.7 split is left completely intact (same purpose
// string, same threshold, same meaning — every offer that used to be
// 'inference' still is) rather than widened to a 4-way split in place,
// which would silently change that purpose string's existing semantics
// (brief: "never reuse an existing purpose string with different
// semantics"). The un-widened remainder — what used to be unconditionally
// 'batch' — is instead subdivided by a brand new 'archetypeMix' roll among
// batch/training/researchCpu. Weights are a board-generation-internal
// tuning choice, same class as the existing inline 0.6 threshold below —
// not a BALANCE tunable.
function pickArchetype(seed: string, entity: string, periodIndex: number): Archetype {
  if (hashRoll(seed, entity, 'archetype', periodIndex) < 0.7) return 'inference';
  const sub = hashRoll(seed, entity, 'archetypeMix', periodIndex);
  if (sub < 0.5) return 'batch';
  if (sub < 0.85) return 'training';
  return 'researchCpu';
}

// One deterministic hash-derived offer: same (seed, site, periodIndex, slot)
// always produces the identical Offer — the board-refresh determinism test.
// `highestOwnedTier` drives the §3.7 tier-ceiling rule for training offers
// (task-B4.1) — read once per tick() call via ctx.selectors.assets, passed
// down rather than re-derived per offer.
function generateHashedOffer(seed: string, site: SiteId, periodIndex: number, slot: number, nowTick: number, highestOwnedTier: HardwareTier | null): Offer {
  const entity = `${site}-${String(periodIndex)}-${String(slot)}`;
  const archetype = pickArchetype(seed, entity, periodIndex);

  let workloadClass: WorkloadClass;
  let requiredTier: HardwareTier;
  if (archetype === 'training') {
    // §3.7: always GPU-class, G1+ legal, bounded by the tier-ceiling rule.
    workloadClass = 'gpu';
    requiredTier = pickTrainingRequiredTier(seed, entity, periodIndex, trainingTierCeiling(highestOwnedTier));
  } else if (archetype === 'researchCpu') {
    // §3.7: always CPU-class, AC1+ legal — always requires (and is always
    // priced at) the AC1 cpu-class floor regardless of hosting tier legality.
    workloadClass = 'cpu';
    requiredTier = 'AC1';
  } else {
    workloadClass = hashRoll(seed, entity, 'workloadClass', periodIndex) < 0.6 ? 'cpu' : 'gpu';
    requiredTier = workloadClass === 'cpu' ? 'AC1' : 'G1';
  }
  const tierSpec = BALANCE.tiers[requiredTier];

  const computeSlots = 1 + Math.floor(hashRoll(seed, entity, 'slots', periodIndex) * Math.min(3, tierSpec.computeSlots));
  const drawFraction = 0.2 + hashRoll(seed, entity, 'draw', periodIndex) * 0.6; // 20%-80% of tier max
  const maxDrawMW = Math.round(tierSpec.maxDrawMW * drawFraction * 100) / 100;

  const ttlSpan = BALANCE.board.offerTtlTicks.max - BALANCE.board.offerTtlTicks.min;
  const ttl = BALANCE.board.offerTtlTicks.min + Math.floor(hashRoll(seed, entity, 'ttl', periodIndex) * ttlSpan);

  // §3.7: batch/training/researchCpu are all fixed-term; only inference is
  // open-ended (task-B4.1 extends the pre-existing batch-only fixed-term
  // handling to the two new archetypes — no new expiry mechanism).
  const isFixedTerm = archetype !== 'inference';
  const durationTicks = isFixedTerm ? BALANCE.board.offerTtlTicks.min + Math.floor(hashRoll(seed, entity, 'duration', periodIndex) * ttlSpan) : null;
  const slaUptimePct = archetype === 'batch' ? 95.0 : BALANCE.sla.standardUptimePct; // design §3.7: "Batch tolerates cheap/loose SLA"

  const ratePerHourCents = Math.round(maxDrawMW * BALANCE.powerRateCentsPerMWh * archetypeRateMultiplier(archetype, requiredTier));

  return {
    id: offerIdForSlot(site, periodIndex, slot),
    archetype,
    workloadClass,
    requiredTier,
    computeSlots,
    maxDrawMW,
    ratePerHourCents,
    durationTicks,
    slaUptimePct,
    expiresAtTick: nowTick + ttl,
    anchor: false,
  };
}

// §3.7 guaranteed-fillable floor — see note 5: sized to be trivially
// fillable by any owned AC1+ capacity rather than precisely matched to
// actual free capacity (no fleet-enumeration selector exists to measure
// that precisely).
function guaranteedFillableOffer(site: SiteId, periodIndex: number, nowTick: number): Offer {
  return {
    id: offerIdForSlot(site, periodIndex, OFFERS_PER_REFRESH),
    archetype: 'inference',
    workloadClass: 'cpu',
    requiredTier: 'AC1',
    computeSlots: 1,
    maxDrawMW: 0.2,
    ratePerHourCents: Math.round(0.2 * BALANCE.powerRateCentsPerMWh * tierMultiplier('AC1')),
    durationTicks: null,
    slaUptimePct: BALANCE.sla.standardUptimePct,
    expiresAtTick: nowTick + BALANCE.board.guaranteedFillableOfferTicks,
    anchor: false,
  };
}

// --- Anchor board offer generation (Beta B4.2, §5.1/§2 round-7) ---
//
// Eligibility = site's rep at 3★+ AND >=2 "dedicated-capable" racks (online,
// installed at the site, currently carrying 0 assigned compute slots — the
// exact predicate anchor.sign itself already enforces via
// usedComputeSlotsOnRack) at the FLEET's highest owned tier
// (ctx.selectors.assets.selectHighestOwnedTier, task-B4.1's own selector —
// reused rather than reinvented per this task's kickoff; Beta stays
// single-site, global-constraints.md, so "fleet's top tier" and "this
// site's top tier" coincide) — which must itself be G1+ per §5.1's own
// anchor.sign floor; a fleet topping out at AC1 is never eligible no
// matter how many AC1 racks it owns.
//
// Per-site state machine (anchorOfferState[siteId], driven by
// updateAnchorOfferForSite, called once per site from tick() AFTER rep
// accrual so eligibility reads this same tick's freshly-accrued rep):
//   - eligible + no offer pending (offeredAtTick null) -> stamp
//     eligibleSinceTick once (leave alone if already stamped).
//   - ineligible again BEFORE the offer surfaces (rep drop, rack sold/
//     moved away, top tier drops) -> reset eligibleSinceTick to null.
//     Regaining eligibility later re-stamps fresh — the lag restarts from
//     scratch. Documented interpretation (task-B4.2-brief.md kickoff).
//   - ctx.tick >= eligibleSinceTick + offerLagTicks -> surface the one
//     offer onto the board, stamp offeredAtTick.
//   - the surfaced offer's own expiry: it's a normal board entry once
//     placed, so tick()'s generic step-2 expiry removes it like any other
//     offer; this function detects that (the offer, reconstructed from the
//     stored (site, offeredAtTick) pair — no separate id field, per the
//     brief's exact AnchorOfferState shape — is no longer on the board) and
//     resets both fields, re-stamping eligibleSinceTick to `ctx.tick`
//     immediately if STILL eligible (the full lag runs again —
//     "regenerating on the same lag"), else leaving it null until
//     eligibility is regained.
//   - an anchor gets SIGNED (anchorSlot[siteId] filled, via the real,
//     unmodified anchor.sign action — note 2's redesign means signing never
//     consumes this board offer, so it must be cleared here explicitly):
//     single-slot rule — remove any pending offer from the board and fully
//     reset the site's anchorOfferState. A later buyout/cancellation starts
//     a brand new eligibility episode, same as any other eligibility loss.
// Exported so selectors/contracts.ts's selectAnchorOffer can reconstruct
// the id without a separate stored field (AnchorOfferState's exact shape
// per the brief has none) — single source of truth, same as the shared
// pure-helper precedent this file's own header describes.
export function anchorOfferId(site: SiteId, offeredAtTick: number): OfferId {
  return offerId(`offer-anchor-board-${site}-${String(offeredAtTick)}`);
}

// Pure — no hashRoll needed (unlike generateHashedOffer): every field is a
// fixed formula of (tier, offeredAtTick), same as the pre-existing
// guaranteedFillableOffer's hardcoded shape — there is nothing left to
// randomize once the site's top owned tier is known. Mirrors anchor.sign's
// own synthesized-offer formula (applyAction's 'anchor.sign' case) exactly,
// at the initial (3★) anchorBonus step and the standard SLA target — this
// is a PREVIEW/advertisement, not a binding quote; the real variant/SLA/
// bonus step are only fixed at anchor.sign time. Exported for direct pure
// boundary testing (same precedent as trainingTierCeiling).
export function generateAnchorOffer(site: SiteId, tier: HardwareTier, offeredAtTick: number): Offer {
  const tierSpec = BALANCE.tiers[tier];
  return {
    id: anchorOfferId(site, offeredAtTick),
    archetype: 'inference', // §5.1: anchor contracts are always the local Inference variant
    workloadClass: 'gpu',
    requiredTier: tier,
    computeSlots: tierSpec.computeSlots * 2, // sized 2 racks at the site's top owned tier
    maxDrawMW: tierSpec.maxDrawMW * 2,
    ratePerHourCents: Math.round(tierSpec.maxDrawMW * 2 * BALANCE.powerRateCentsPerMWh * (tierMultiplier(tier) + BALANCE.anchorBonus[3])),
    durationTicks: null,
    slaUptimePct: BALANCE.sla.standardUptimePct,
    expiresAtTick: offeredAtTick + BALANCE.anchorBoard.offerTtlTicks,
    anchor: true,
  };
}

// "Capable" (online + right tier + resolvable to this site) is
// selectOnlineRacksAtSiteByTier's job (selectors/assets.ts, Beta B4.2
// addition filling this file's own T4.2 header note 5 gap); "dedicated" (0
// assigned compute slots — reads `next`, contracts' own in-progress state,
// not ctx.prevState, since only contracts knows its own placements) is
// this file's usedComputeSlotsOnRack, already shared with anchor.sign's own
// validation above.
function dedicatedCapableRackCount(next: ContractsState, ctx: TickContext, site: SiteId, tier: HardwareTier): number {
  const candidates = ctx.selectors.assets.selectOnlineRacksAtSiteByTier(ctx.prevState, site, tier);
  return candidates.filter((rackId) => usedComputeSlotsOnRack(next, rackId) === 0).length;
}

function updateAnchorOfferForSite(next: ContractsState, ctx: TickContext, site: SiteId, highestOwnedTier: HardwareTier | null): ContractsState {
  const current: AnchorOfferState = next.anchorOfferState[site] ?? { eligibleSinceTick: null, offeredAtTick: null };

  // Single-slot rule (§5.1) pre-empts everything else — see this section's
  // header comment.
  if ((next.anchorSlot[site] ?? null) !== null) {
    let board = next.board;
    if (current.offeredAtTick !== null) {
      const id = anchorOfferId(site, current.offeredAtTick);
      if (board[id] !== undefined) {
        board = { ...board };
        Reflect.deleteProperty(board, id);
      }
    }
    if (current.eligibleSinceTick === null && current.offeredAtTick === null && board === next.board) return next; // already at rest
    return { ...next, board, anchorOfferState: { ...next.anchorOfferState, [site]: { eligibleSinceTick: null, offeredAtTick: null } } };
  }

  let eligibleSinceTick = current.eligibleSinceTick;
  let offeredAtTick = current.offeredAtTick;

  // Detect the surfaced offer's own expiry (already removed from the board
  // by tick()'s generic step-2 expiry, which always runs before this step).
  if (offeredAtTick !== null && next.board[anchorOfferId(site, offeredAtTick)] === undefined) {
    offeredAtTick = null;
    eligibleSinceTick = null; // re-stamped fresh below if still eligible — "regenerates on the same lag"
  }

  const qualifyingTier: HardwareTier | null =
    highestOwnedTier !== null && TIER_ORDER[highestOwnedTier] >= TIER_ORDER.G1 ? highestOwnedTier : null;
  const repStars = computeRepStars(next.repPoints[site] ?? 0);
  const isEligible = repStars >= 3 && qualifyingTier !== null && dedicatedCapableRackCount(next, ctx, site, qualifyingTier) >= 2;

  if (offeredAtTick === null) {
    if (isEligible) {
      eligibleSinceTick ??= ctx.tick;
    } else {
      eligibleSinceTick = null; // lost eligibility before the offer surfaced (or never had it)
    }
  }

  let board = next.board;
  if (qualifyingTier !== null && offeredAtTick === null && eligibleSinceTick !== null && ctx.tick >= eligibleSinceTick + BALANCE.anchorBoard.offerLagTicks) {
    const offer = generateAnchorOffer(site, qualifyingTier, ctx.tick);
    board = { ...board, [offer.id]: offer };
    offeredAtTick = ctx.tick;
  }

  if (eligibleSinceTick === current.eligibleSinceTick && offeredAtTick === current.offeredAtTick && board === next.board) return next; // nothing changed
  return { ...next, board, anchorOfferState: { ...next.anchorOfferState, [site]: { eligibleSinceTick, offeredAtTick } } };
}

// Beta final-review item 6 (beta-final-review.md §C): "live for this site" —
// non-anchor (id shape `offer-${site}-...`; anchor offers use the distinct
// `offer-anchor-board-${site}-...` shape from anchorOfferId, so this prefix
// check alone already excludes them — `!offer.anchor` kept too as the
// explicit, review-specified condition rather than relying on id shape
// alone) and not yet expired as of `nowTick` (an offer whose TTL already
// elapsed this same tick is about to be purged by tick()'s own step 2, which
// runs AFTER this function — counting it here would needlessly suppress a
// refresh that has genuine room). Returns the offers themselves (not just a
// count) so refreshBoardForSite can derive BOTH the cap check and the
// fillable-offer check from one scan.
function liveNonAnchorOffersForSite(board: ContractsState['board'], site: SiteId, nowTick: number): Offer[] {
  const prefix = `offer-${site}-`;
  const result: Offer[] = [];
  for (const offer of Object.values(board)) {
    if (offer.anchor) continue;
    if (offer.expiresAtTick <= nowTick) continue;
    if (!offer.id.startsWith(prefix)) continue;
    result.push(offer);
  }
  return result;
}

// Orchestrator correction round (post-item-6, "the crowd-out fix"): the
// §8.4 guarantee this exists to serve is "a fillable offer always exists
// on the board", NOT "generate one brand-new guaranteed offer every single
// refresh cycle" — those were equivalent before the cap existed (nothing
// else constrained how many offers could pile up), but once
// guaranteedFillableOffer's own output counts toward the SAME cap it's
// exempt from gating (required for the cap's own steady-state math to hold
// — excluding it from the count would let the board settle well above
// cap+1), an unconditional new one every cycle perpetually eats most of the
// cap budget for itself (its own TTL, guaranteedFillableOfferTicks =
// 10_800 = 6 refresh cycles, is comparable to the cap), crowding out hashed
// (G1/G2/L1/training/researchCpu/batch) variety almost entirely at steady
// state — confirmed empirically (827 AC1/guaranteed vs. 70 G1 offers over a
// 15-day passive board simulation) and the direct cause of 3 real
// balance-sim regressions (day0-11-cash-floor, saturation-day-bound,
// packing-band) once the naive "always generate" cap landed.
// Fix: generate the guaranteed offer only when no LIVE offer already
// satisfies the same "trivially fillable" shape it exists to guarantee —
// exactly guaranteedFillableOffer's own output shape (AC1, 1 compute slot,
// within AC1's own max draw), so a hashed offer that happens to roll the
// identical shape also satisfies the guarantee, same as a guaranteed offer
// would. This keeps the §8.4 floor property intact (checked every refresh,
// not just once) while letting hashed variety actually use the cap budget
// once one fillable offer is already live.
function isGuaranteedFillableShape(offer: Offer): boolean {
  return !offer.anchor && offer.requiredTier === 'AC1' && offer.computeSlots <= 1 && offer.maxDrawMW <= BALANCE.tiers.AC1.maxDrawMW;
}

function refreshBoardForSite(state: ContractsState, seed: string, site: SiteId, nowTick: number, highestOwnedTier: HardwareTier | null): ContractsState {
  const periodIndex = Math.floor(nowTick / BALANCE.board.refreshTicks);
  const newOffers: Offer[] = [];
  const liveBefore = liveNonAnchorOffersForSite(state.board, site, nowTick);
  // Beta final-review item 6: skip HASHED generation once the site is
  // already at/above the cap — guaranteedFillableOffer below stays the
  // legality backstop (a fleet that can't yet meet any hashed offer's
  // requirements must always have SOMETHING fillable on the board), just no
  // longer unconditionally regenerated every cycle (see
  // isGuaranteedFillableShape's own comment). Since the guaranteed offer,
  // when it does generate, is itself non-anchor and counts toward next
  // refresh's total, the steady state settles at approximately cap (not
  // cap - 1): a cycle that pushes the count to exactly the cap still lets
  // the NEXT refresh's hashed pair through once enough TTLs lapse, so the
  // bound is cap + 1, not a hard ceiling of cap.
  if (liveBefore.length < BALANCE.board.maxLiveNonAnchorOffersPerSite) {
    for (let slot = 0; slot < OFFERS_PER_REFRESH; slot++) {
      newOffers.push(generateHashedOffer(seed, site, periodIndex, slot, nowTick, highestOwnedTier));
    }
  }
  // Checked against liveBefore AND this cycle's own freshly-generated
  // hashed offers — a hashed offer rolled THIS same cycle that happens to
  // land on the fillable shape already satisfies the guarantee, so no
  // redundant guaranteed offer is added on top of it.
  const alreadyFillable = liveBefore.some(isGuaranteedFillableShape) || newOffers.some(isGuaranteedFillableShape);
  if (!alreadyFillable) {
    newOffers.push(guaranteedFillableOffer(site, periodIndex, nowTick));
  }

  const board = { ...state.board };
  for (const offer of newOffers) board[offer.id] = offer;

  return {
    ...state,
    board,
    nextBoardRefreshTick: { ...state.nextBoardRefreshTick, [site]: nowTick + BALANCE.board.refreshTicks },
  };
}

// --- DomainModule ---

export const contractsRealModule: DomainModule<ContractsState> = {
  initial: initialContractsState,

  tick(state, ctx) {
    let next = state;
    const events: DomainEvent[] = [];
    const seed = ctx.prevState.meta.seed;

    // 1. Board refresh — one or more sites due this tick.
    const highestOwnedTier = ctx.selectors.assets.selectHighestOwnedTier(ctx.prevState);
    for (const site of ctx.selectors.topology.selectAllSiteIds(ctx.prevState)) {
      const due = next.nextBoardRefreshTick[site];
      if (due === undefined || ctx.tick >= due) {
        next = refreshBoardForSite(next, seed, site, ctx.tick, highestOwnedTier);
      }
    }

    // 2. Offer expiry.
    const expiredIds = Object.values(next.board)
      .filter((o) => o.expiresAtTick <= ctx.tick)
      .map((o) => o.id);
    if (expiredIds.length > 0) {
      const board = { ...next.board };
      for (const id of expiredIds) Reflect.deleteProperty(board, id);
      next = { ...next, board };
    }

    // 3. Fixed-term contract completion.
    for (const contract of Object.values(next.active)) {
      if (contract.cancelled || contract.offer.durationTicks === null) continue;
      if (ctx.tick >= contract.acceptedAtTick + contract.offer.durationTicks) {
        next = closeContract(next, contract, 'completed', ctx.tick, 0);
      }
    }

    // 4. Live-poll outage open/close for breaker trips and rack failures
    //    (note: RACK_FAILED resumption also arrives via the
    //    contracts.placementResumed event, applyEvent below — this poll is
    //    the self-healing path for both suspension causes, and the event
    //    path additionally covers 'move', which has no independent live
    //    signal here). Closing is separated from breach evaluation
    //    (evaluateBreach) so a contract with several placements closing
    //    together in this same pass (every anchor has 2) gets evaluated
    //    exactly once, not once per closing placement — see
    //    evaluateBreach's own comment for the double-count bug this fixes
    //    (round 1) and the applyEvent path's own instance of it (round 2).
    //    Seeded with whatever applyEvent(contracts.placementResumed) queued
    //    into pendingBreachEvaluation since this domain's tick() last ran —
    //    that queue is drained (and cleared) below, alongside this pass's
    //    own live-poll closes, so every affected contract — however it got
    //    there — is evaluated exactly once per tick() call.
    const contractsToEvaluate = new Set<ContractId>(next.pendingBreachEvaluation);
    for (const placement of Object.values(next.placements)) {
      const contract = next.active[placement.contractId];
      if (!contract || contract.cancelled) continue;

      const rack = ctx.selectors.assets.selectRack(ctx.prevState, placement.rackId);
      const rackOffline = !rack?.online;
      let breakerTripped = false;
      if (rack?.location.kind === 'slot') {
        const row = ctx.selectors.topology.selectRowForSlot(ctx.prevState, rack.location.slotId);
        breakerTripped = row ? ctx.selectors.power.selectBreakerTripped(ctx.prevState, row.id) : false;
      }

      const shouldBeSuspended = rackOffline || breakerTripped;
      const reason: Placement['suspendedReason'] = rackOffline ? 'rackFailed' : breakerTripped ? 'breakerTrip' : null;

      if (shouldBeSuspended && !placement.suspended) {
        const opened = openOutage(contract, placement, reason, ctx.tick);
        next = {
          ...next,
          active: { ...next.active, [contract.id]: opened.contract },
          placements: { ...next.placements, [placement.id]: opened.placement },
        };
      } else if (!shouldBeSuspended && placement.suspended && placement.suspendedReason !== 'move') {
        const closed = closePlacementOutageOnly(contract, placement, ctx.tick);
        next = {
          ...next,
          active: { ...next.active, [contract.id]: closed.contract },
          placements: { ...next.placements, [placement.id]: closed.placement },
        };
        contractsToEvaluate.add(contract.id);
      }
    }

    for (const cId of contractsToEvaluate) {
      // Defensive: a queued/closed contract can be gone by the time this
      // runs (e.g. bought out, or completed in step 3 above this same
      // tick) — the Set already collapses duplicate sources (this pass's
      // own live-poll closes vs. the drained pendingBreachEvaluation queue)
      // down to one evaluation per contract id.
      const contract = next.active[cId];
      if (!contract) continue;
      const site = siteOfContract(next, ctx, contract);
      const result = evaluateBreach(next, contract, ctx.tick, site);
      next = result.state;
      events.push(...result.events);
    }
    if (next.pendingBreachEvaluation.length > 0) {
      next = { ...next, pendingBreachEvaluation: [] };
    }

    // 5. Rep accrual (1 pt / active-clean-rack-day) at the day boundary.
    if (next.nextRepAccrualTick === null) {
      next = { ...next, nextRepAccrualTick: ctx.tick + TICKS_PER_DAY };
    } else if (ctx.tick >= next.nextRepAccrualTick) {
      const gains: Partial<Record<SiteId, number>> = {};
      for (const placement of Object.values(next.placements)) {
        if (placement.suspended) continue;
        const site = ctx.selectors.topology.selectSiteOfRack(ctx.prevState, placement.rackId);
        if (!site) continue;
        gains[site] = (gains[site] ?? 0) + 1;
      }
      const repPoints = { ...next.repPoints };
      for (const [site, gain] of Object.entries(gains) as [SiteId, number][]) {
        repPoints[site] = (repPoints[site] ?? 0) + gain;
      }
      // Advance strictly past ctx.tick, not just by one day from the stale
      // due-tick — a catch-up jump can land tick() far past the old due
      // date, and nextScheduledEventTick must never return a tick <= "now"
      // (it would make catchup.ts's event-jump loop try to jump backward,
      // an infinite loop — this is exactly why advanceContinuous below
      // loops the same way instead of a single +=).
      let nextRepAccrualTick = next.nextRepAccrualTick;
      while (nextRepAccrualTick <= ctx.tick) nextRepAccrualTick += TICKS_PER_DAY;
      next = { ...next, repPoints, nextRepAccrualTick };
    }

    // 6. Anchor board offer generation (Beta B4.2, §5.1/§2 round-7) — see
    //    updateAnchorOfferForSite's own header comment for the full per-site
    //    state machine. Runs last so eligibility reads this same tick's
    //    freshly-accrued repPoints (step 5) and this tick's board (post
    //    step 2's generic offer expiry), not stale values.
    for (const site of ctx.selectors.topology.selectAllSiteIds(ctx.prevState)) {
      next = updateAnchorOfferForSite(next, ctx, site, highestOwnedTier);
    }

    // 7. Orchestration auto-assign (Beta B4.3, §3.10): "at verdigris tier
    //    >=3" is checked HERE, not inside selectBestRackForContract/
    //    pickAutoAssignment (see those functions' own comments on why the
    //    ranking itself must stay tier-agnostic) — same "check every site,
    //    act if any qualifies" idiom as progression.ts's buyEv2. Runs last
    //    so it never assigns a contract/rack pairing this same tick's
    //    earlier steps are about to invalidate (e.g. step 3 completing a
    //    fixed-term contract, or step 4 suspending a rack). At most ONE
    //    contract.assign-equivalent mutation per tick() call — see
    //    pickAutoAssignment's own comment.
    const automationEnabled = ctx.selectors.topology
      .selectAllSiteIds(ctx.prevState)
      .some((site) => ctx.selectors.verdigris.selectAutomationEnabled(ctx.prevState, site));
    if (automationEnabled) {
      const candidateRackIds = ctx.selectors.assets.selectAllRackIds(ctx.prevState);
      const getRack = (rackId: RackId): { tier: HardwareTier; online: boolean } | null => ctx.selectors.assets.selectRack(ctx.prevState, rackId);
      const picked = pickAutoAssignment(next, candidateRackIds, getRack);
      if (picked) {
        const assigned = assignContractToRack(next, picked.contractId, picked.rackId, ctx);
        next = assigned.state;
        events.push(...assigned.events);
      }
    }

    return { state: next, events };
  },

  applyAction(state, action, ctx) {
    switch (action.kind) {
      case 'contract.accept': {
        const offer = state.board[action.offerId];
        // Anchor offers are advertisement-only (note 2: anchor.sign is a
        // direct action that never consumes a board offer) — accepting one
        // here would create a bogus non-anchor ActiveContract that bypasses
        // anchor.sign's real variant/grandfathering/single-slot gates.
        if (!offer || offer.anchor) return { state, events: [] };

        const newContractId = contractId(`contract-${offer.id}`);
        const board = { ...state.board };
        Reflect.deleteProperty(board, offer.id);

        const contract: ActiveContract = {
          id: newContractId,
          offer,
          acceptedAtTick: ctx.tick,
          placements: [],
          outages: [],
          breaches: 0,
          cancelled: false,
          anchorVariant: null,
          anchorBonusStars: null,
          anchorSignedTier: null,
        };

        return { state: { ...state, board, active: { ...state.active, [newContractId]: contract } }, events: [] };
      }

      case 'contract.assign':
        return assignContractToRack(state, action.contractId, action.rackId, ctx);

      case 'contract.buyout': {
        const contract = state.active[action.contractId];
        if (!contract || contract.cancelled) return { state, events: [] };

        const site = siteOfContract(state, ctx, contract);

        let next = closeContract(state, contract, 'boughtOut', ctx.tick, 0);
        if (site) {
          const points = state.repPoints[site] ?? 0;
          next = { ...next, repPoints: { ...next.repPoints, [site]: Math.max(0, points - BALANCE.buyout.repPointsLost) } };
        }

        // §3.7 (task-B4.1): relocated from T4.2's module-local BUYOUT_FEE_HOURS/
        // BUYOUT_REP_LOSS constants to BALANCE.buyout — cost is now
        // costMultipleOfDailyRevenue × the contract's daily revenue (rate ×
        // 24h/day, 1 tick = 1 sim second per sim-time.ts).
        const dailyRevenueCents = contract.offer.ratePerHourCents * (TICKS_PER_DAY / TICKS_PER_HOUR);
        const costCents = Math.round(dailyRevenueCents * BALANCE.buyout.costMultipleOfDailyRevenue);
        return {
          state: next,
          events: [{ kind: 'economy.spendRequested', category: 'contractors', amountCents: costCents, refId: contract.id }],
        };
      }

      case 'anchor.sign': {
        if ((state.anchorSlot[action.siteId] ?? null) !== null) return { state, events: [] }; // one slot per site

        const [rackAId, rackBId] = action.rackIds;
        const rackA = ctx.selectors.assets.selectRack(ctx.prevState, rackAId);
        const rackB = ctx.selectors.assets.selectRack(ctx.prevState, rackBId);
        if (!rackA || !rackB || !rackA.online || !rackB.online) return { state, events: [] };
        if (rackA.tier !== rackB.tier) return { state, events: [] };
        if (TIER_ORDER[rackA.tier] < TIER_ORDER.G1) return { state, events: [] }; // §5.1: G1+

        if (ctx.selectors.topology.selectSiteOfRack(ctx.prevState, rackAId) !== action.siteId) return { state, events: [] };
        if (ctx.selectors.topology.selectSiteOfRack(ctx.prevState, rackBId) !== action.siteId) return { state, events: [] };
        if (usedComputeSlotsOnRack(state, rackAId) > 0 || usedComputeSlotsOnRack(state, rackBId) > 0) return { state, events: [] }; // "dedicated"

        const tier = rackA.tier;
        const tierSpec = BALANCE.tiers[tier];
        const newContractId = contractId(`contract-anchor-${rackAId}-${rackBId}`);
        const offer: Offer = {
          id: offerId(`offer-anchor-${newContractId}`),
          archetype: 'inference', // design §5.1: anchor contracts are always the local Inference variant
          workloadClass: 'gpu',
          requiredTier: tier,
          computeSlots: tierSpec.computeSlots * 2,
          maxDrawMW: tierSpec.maxDrawMW * 2,
          ratePerHourCents: Math.round(tierSpec.maxDrawMW * 2 * BALANCE.powerRateCentsPerMWh * (tierMultiplier(tier) + BALANCE.anchorBonus[3])),
          durationTicks: null,
          slaUptimePct: action.variant === 'premium' ? BALANCE.sla.anchorPremiumUptimePct : BALANCE.sla.standardUptimePct,
          expiresAtTick: ctx.tick, // not a board offer; not consulted post-acceptance
          anchor: true,
        };

        const placementA: Placement = { id: placementId(`placement-${newContractId}-${rackAId}`), contractId: newContractId, rackId: rackAId, suspended: false, suspendedReason: null };
        const placementB: Placement = { id: placementId(`placement-${newContractId}-${rackBId}`), contractId: newContractId, rackId: rackBId, suspended: false, suspendedReason: null };

        const contract: ActiveContract = {
          id: newContractId,
          offer,
          acceptedAtTick: ctx.tick,
          placements: [placementA.id, placementB.id],
          outages: [],
          breaches: 0,
          cancelled: false,
          anchorVariant: action.variant,
          anchorBonusStars: 3,
          anchorSignedTier: tier,
        };

        return {
          state: {
            ...state,
            active: { ...state.active, [newContractId]: contract },
            placements: { ...state.placements, [placementA.id]: placementA, [placementB.id]: placementB },
            anchorSlot: { ...state.anchorSlot, [action.siteId]: newContractId },
          },
          events: [],
        };
      }

      case 'anchor.renew': {
        const contract = state.active[action.contractId];
        if (!contract || contract.cancelled || contract.anchorVariant === null || contract.anchorBonusStars === null) return { state, events: [] };

        const site = siteOfContract(state, ctx, contract);
        if (!site) return { state, events: [] };

        const liveStars = computeRepStars(state.repPoints[site] ?? 0);
        // Gated on the pair's CURRENT tier, not contract.anchorSignedTier —
        // that field is the frozen signing-time grandfather (§5.1: an
        // existing anchor stays at its signed bonus step regardless of a
        // later hardware-generation launch), whereas renewal gating is
        // explicitly about whether the player has since upgraded the pair's
        // actual hardware. Weakest-link across both placements' live racks.
        const pairTier = weakestPairTier(contract, state.placements, (rid) => ctx.selectors.assets.selectRack(ctx.prevState, rid));
        const eligible = anchorEligibleStars(pairTier);
        const target = Math.min(liveStars, eligible) as 3 | 4 | 5;

        if (target <= contract.anchorBonusStars) return { state, events: [] };

        const updated: ActiveContract = { ...contract, anchorBonusStars: target };
        return { state: { ...state, active: { ...state.active, [contract.id]: updated } }, events: [] };
      }

      default:
        return { state, events: [] };
    }
  },

  applyEvent(state, event, ctx) {
    if (event.kind !== 'contracts.placementResumed') return { state, events: [] };

    const placement = state.placements[event.placementId];
    if (!placement?.suspended) return { state, events: [] }; // idempotent — already resumed or unknown

    const contract = state.active[placement.contractId];
    if (!contract || contract.cancelled) return { state, events: [] };

    // Never evaluates breach here — see closeOutage's own comment (round 2).
    return { state: closeOutage(state, contract, placement, ctx.tick), events: [] };
  },

  // Exact aggregates: rep accrual folded as (days crossed × active-clean-
  // racks-at-jump-start) — same "hold constant across the jump" simplification
  // economy.ts's advanceContinuous uses for power draw — and offer expiry
  // removal. Board refresh / fixed-term completion are discrete transitions
  // left to tick() at the scheduled boundary (same split as economy.ts).
  advanceContinuous(state, fromTick, toTick, ctx) {
    if (toTick <= fromTick) return state;
    let next = state;

    const expiredIds = Object.values(next.board)
      .filter((o) => o.expiresAtTick > fromTick && o.expiresAtTick <= toTick)
      .map((o) => o.id);
    if (expiredIds.length > 0) {
      const board = { ...next.board };
      for (const id of expiredIds) Reflect.deleteProperty(board, id);
      next = { ...next, board };
    }

    if (next.nextRepAccrualTick !== null) {
      const daysCrossed = Math.floor(toTick / TICKS_PER_DAY) - Math.floor(Math.max(fromTick, next.nextRepAccrualTick - TICKS_PER_DAY) / TICKS_PER_DAY);
      if (daysCrossed > 0) {
        const gains: Partial<Record<SiteId, number>> = {};
        for (const placement of Object.values(next.placements)) {
          if (placement.suspended) continue;
          const site = ctx.selectors.topology.selectSiteOfRack(ctx.prevState, placement.rackId);
          if (!site) continue;
          gains[site] = (gains[site] ?? 0) + daysCrossed;
        }
        const repPoints = { ...next.repPoints };
        for (const [site, gain] of Object.entries(gains) as [SiteId, number][]) {
          repPoints[site] = (repPoints[site] ?? 0) + gain;
        }
        let nextRepAccrualTick = next.nextRepAccrualTick;
        while (nextRepAccrualTick <= toTick) nextRepAccrualTick += TICKS_PER_DAY;
        next = { ...next, repPoints, nextRepAccrualTick };
      }
    }

    return next;
  },

  // Every candidate below is a "fires when ctx.tick >= dueTick" condition
  // checked inside tick() (steps 1/2/3/5 above). catchup.ts's event-jump
  // loop calls tick() with ctx.tick = toTick - 1 (it advances continuously
  // to toTick-1, THEN calls tick(), which reads ctx.tick from state.meta.tick
  // BEFORE incrementing it to toTick) — so returning dueTick verbatim would
  // land the discrete tick() call one tick short of the condition actually
  // firing, and — because the due value would then be unchanged and equal
  // to the new `from` on the next loop iteration — sends catchup.ts's event-
  // jump loop backward (toTick-1 < fromTick), an infinite loop. Returning
  // dueTick + 1 makes toTick - 1 == dueTick, exactly matching workforce.ts's
  // own `dueAtTick = ctx.tick + 1 + ...` convention for the identical reason
  // (that file's own comment references the same arch §2.6 catchup
  // contract) — same fix, applied at the read side here instead of every
  // write site.
  // task-BI0 fix round 2 (review finding, LOW but a real convention
  // outlier): every candidate below is pushed ALREADY +1'd — the SAME shape
  // every other domain's nextScheduledEventTick uses (assets/workforce/
  // construction/economy/power push already-"fire tick" values and filter
  // those directly against `now`) — rather than pushing raw dueTicks and
  // adding +1 once to the filtered min. The two are NOT equivalent at the
  // boundary: filtering raw candidates with `c > now` incorrectly excludes
  // a candidate whose raw dueTick equals `now` exactly, even though its
  // correct final value (dueTick + 1) is still > now and genuinely live —
  // discarding a live candidate one tick too early. Filtering the
  // already-+1'd value directly (`c > now`) is correct at that exact
  // boundary, matching every other domain's convention.
  nextScheduledEventTick(state, now) {
    const candidates: number[] = [];
    for (const offer of Object.values(state.board)) candidates.push(offer.expiresAtTick + 1);
    for (const contract of Object.values(state.active)) {
      if (!contract.cancelled && contract.offer.durationTicks !== null) {
        candidates.push(contract.acceptedAtTick + contract.offer.durationTicks + 1);
      }
    }
    for (const due of Object.values(state.nextBoardRefreshTick)) candidates.push(due + 1);
    if (state.nextRepAccrualTick !== null) candidates.push(state.nextRepAccrualTick + 1);
    // Beta B4.2: a site with a stamped-but-not-yet-surfaced anchor
    // eligibility episode needs its OWN candidate — nothing else schedules
    // "eligibleSinceTick + offerLagTicks" (the offer isn't on the board yet,
    // so the board-offer expiry loop above can't see it). The offer's own
    // expiry, once surfaced, needs no separate entry: it's a normal board
    // entry by then, already covered by the loop above.
    for (const anchorState of Object.values(state.anchorOfferState)) {
      if (anchorState.eligibleSinceTick !== null && anchorState.offeredAtTick === null) {
        candidates.push(anchorState.eligibleSinceTick + BALANCE.anchorBoard.offerLagTicks + 1);
      }
    }

    // Beta final-review item 5 (beta-final-review.md §E5): an accepted-but-
    // unplaced non-anchor contract (isAutoAssignEligible — shared with
    // tick()'s own auto-assign step and selectAssignmentSuggestion) is a
    // real future scheduled-event candidate too — tick()'s step 7 will place
    // it the moment automation is enabled at some site AND a legal rack
    // exists. But unlike every candidate above, this function has no
    // ctx/selectors (this file's own header note 1), so — exactly like
    // tick()'s own step 7 comment explains for why the tier check lives in
    // tick() and not in selectBestRackForContract/pickAutoAssignment — it
    // cannot read verdigris tier here to compute a precise due-tick the way
    // B3.3's escalation candidate does (workforce.ts:1815-1829). Without ANY
    // candidate, catchUp()'s discrete-event-jump loop (catchup.ts) has no
    // reason to stop anywhere near the tick a site reaches tier 3 (or a
    // legal rack frees up) — a backlogged contract can sail straight through
    // an entire offline span unplaced, silently stalling until an unrelated
    // event forces a tick() call. That's the exact bug class B3.3's fix
    // already solved for contractor auto-escalation; B4.3 never got the
    // equivalent fix. The correct-but-unconditional fix: report a plain
    // "wake next tick" candidate whenever ANY such contract exists, same
    // "+1" convention as every candidate above (task-BI0) — tick()'s own
    // automation-enabled gate re-checks tier every time it actually runs, so
    // a wake at a sub-tier-3 site (or with no legal rack yet) is a harmless
    // no-op tick, not a wrong placement. Cheap: at most one extra tick() per
    // catch-up span while a backlog exists, since a successful placement (or
    // the backlog draining to empty) removes this candidate on the next
    // recompute.
    if (Object.values(state.active).some(isAutoAssignEligible)) candidates.push(now + 1);

    const live = candidates.filter((c) => c > now);
    return live.length > 0 ? Math.min(...live) : null;
  },

  // Beta B4.2 (global-constraints.md's migration-mechanism table): CURRENT_
  // VERSION 1 -> 2, contracts' own filler — same shape as assets.ts's
  // precedent (a single additive field, defaulted for every pre-Beta save).
  migrations: {
    1: (prev: unknown): ContractsState => {
      const v1 = prev as Omit<ContractsState, 'anchorOfferState'>;
      return { ...v1, anchorOfferState: {} };
    },
  },
};
