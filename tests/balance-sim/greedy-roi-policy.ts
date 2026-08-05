// I5/Beta BI2 greedy-ROI policy (design §8.4 round-8): "buys whatever
// maximizes margin-per-dollar-of-capex, capacity-constrained; accepts
// fill-able offers; assigns placements; repairs on failure; signs the
// anchor and densifies at the capacity wall". No scripted triggers — every
// purchase/swap/sign decision is a live ranking over whatever tiers/
// capacity/offers are ACTUALLY reachable this tick, which is what makes
// this policy (not fixed-queue) the one that proves a tier unlock or beat
// lands "organically" (design §8.4's round-8 restatement) rather than by
// assumption — see tests/assertions/manifest.md's Findings for what that
// ranking loop turns up when a beat's path doesn't actually exist yet.
import { BALANCE } from '@core/balance';
import { tierMultiplier } from '@core/domains/contracts';
import type { HardwareTier } from '@core/domain-types';
import type { RackId } from '@core/ids';
import { rowId } from '@core/ids';
import { selectHighestOwnedTier, selectOnlineRacksAtSiteByTier, selectBookValueCents } from '@core/selectors/assets';
import { selectAnchorOffer, selectAnchorRackIds, selectAnchorRenewalEligible } from '@core/selectors/contracts';
import { selectSiteFeedCapacityMW } from '@core/selectors/power';
import { selectAllSiteIds, selectRowForSlot, selectRowsInRoom } from '@core/selectors/topology';
import type { Action, GameState } from '@core/types';
import type { Policy } from './bot-player';
import {
  acceptAndAssignActions,
  breakerRecoveryActions,
  findOpenSlotForTier,
  findRoomWithFloorHeadroom,
  installFromStorageActions,
  nameplateRowDrawMW,
  nameplateSiteDrawMW,
  repairActions,
  usedComputeSlots,
} from './shared-policy-actions';

// A cash buffer greedy-ROI always keeps on hand before spending on capex —
// without this a maximizing bot would zero its own cash every check-in and
// starve itself of the buffer day0-11-cash-floor.test.ts's $4k-floor
// assertion exists to prove holds. Not a scripted trigger (it's a constant
// risk margin, not a day/tier-specific rule) — every OTHER decision below
// is still a live ROI/capacity ranking.
//
// Calibrated (not guessed) against day0-11-cash-floor.test.ts's own $4k
// (400,000c) floor: an earlier $2k reserve let a purely-greedy bot spend
// down to ~$3,199 by day 4 on pure rack-purchase pacing alone (5 AC1
// purchases in 5 days against a $45k starting balance) — BEFORE either
// forced repair even fired — a real over-aggressive-spending bug in this
// policy, not a game-balance problem (repairActions' own job costs are
// mandatory maintenance, never reserve-gated, so they land on top of
// whatever the reserve leaves standing). $5k keeps the bot at least $1k of
// headroom above the $4k floor after a purchase, wide enough to absorb one
// in-flight AC1-tier repair (BALANCE.tiers.AC1.repairCostCents = $800)
// without breaching it.
const CASH_RESERVE_CENTS = 500_000; // $5k

const ALL_TIERS: readonly HardwareTier[] = ['AC1', 'G1', 'G2', 'L1'];
const TIER_ORDER: Record<HardwareTier, number> = { AC1: 0, G1: 1, G2: 2, L1: 3 };

// $ margin per $1,000 of capex, at full (max-draw) utilization — the exact
// ranking design §8.4/round-8's own bot-sim used to find "G1 dominates
// AC1/G2/L1 with no capacity constraint to force the issue" (§2's round-8
// note). Derived from BALANCE, not hardcoded to the design doc's own
// worked numbers, so this stays correct if balance.ts's tuning changes.
export function marginPerThousandCapex(tier: HardwareTier): number {
  const spec = BALANCE.tiers[tier];
  const multiplier = tierMultiplier(tier);
  const marginPerHourCents = spec.maxDrawMW * BALANCE.powerRateCentsPerMWh * (multiplier - 1);
  const marginPerDayCents = marginPerHourCents * 24;
  return (marginPerDayCents / spec.costCents) * 1000;
}

export const TIERS_BY_ROI: readonly HardwareTier[] = [...ALL_TIERS].sort((a, b) => marginPerThousandCapex(b) - marginPerThousandCapex(a));

// The single-tier-step densification ladder (design §3.5.1/§2's round-8
// saturation redesign): once the top-ROI tier can no longer be ADDED fresh
// (site-1's feed is the real binding constraint, §3.5.1's own saturation
// math), the best remaining ROI move is upgrading an already-installed
// rack one tier up in place (resell + repurchase into the freed slot) —
// worse $/capex than a fresh buy would have been, but the only slot- AND
// feed-neutral way left to add margin. G2->L1 is included for completeness
// (BALANCE already prices it) even though this task's target window is
// G1->G2 specifically (design §8.4 round-8, day 19-22).
const DENSIFICATION_STEPS: readonly [HardwareTier, HardwareTier][] = [
  ['G1', 'G2'],
  ['G2', 'L1'],
];

// Anchor eligibility (contracts.ts's own updateAnchorOfferForSite) requires
// 2 DEDICATED (0 assigned compute slots) ONLINE racks at the fleet's
// current highestOwnedTier, itself G1+. A bot that greedily fills every
// rack's every slot with contract placements would never have 2 idle
// racks lying around for anchor.sign to ever find — so this reserves 2
// qualifying racks from ordinary contract assignment, keeping them
// genuinely dedicated until the anchor is actually signed (after which
// they're permanently locked into the anchor's own placements anyway, so
// reservation is moot). This is a real ROI call, not a scripted trigger:
// an anchor's own margin bonus (BALANCE.anchorBonus, up to +1.4x) dwarfs 2
// ordinary racks' contract margin, so a genuinely profit-maximizing
// operator holds them back on purpose once holding them back is what
// unlocks the anchor at all.
//
// Reservation is a real revenue cost while in effect (each reserved rack
// earns nothing), so it's staged rather than taking both racks the instant
// 2 G1s exist: two earlier alternatives were both tried and empirically
// failed —
//   (1) reserving both racks unconditionally as soon as they exist starves
//       a still-tiny 2-3-rack fleet of most of its own revenue for two
//       weeks-plus, which self-defeatingly delays the very reputation
//       accrual (1 point/active-placement-day) the anchor depends on
//       (confirmed: a 14+ day fleet-growth stall);
//   (2) buying 2 EXTRA, purpose-built racks instead of diverting existing
//       ones sounds cleaner, but this function still has to decide which
//       racks count as "reserved" for the exclusion set passed to
//       acceptAndAssignActions, and while the ordinary growth pipeline is
//       cash-starved early on (the same G1-only pacing that makes this
//       policy correctly avoid downgrading to AC1, see the decide() body's
//       own comment), the "extra" racks end up being the fleet's ONLY G1s
//       anyway — reintroducing failure mode (1) under a different name
//       (confirmed: the same 14-day stall reappeared).
// The fix that actually holds up: only reserve once the fleet has grown
// enough ON ITS OWN (5+ racks total) that losing 2 to reservation is a
// modest fraction of total capacity, not a majority of it — 1 rack is
// reserved as soon as any G1+ exists (a smaller, bounded cost), the 2nd
// only once that 5-rack floor is crossed. Candidates must be CURRENTLY
// idle (usedComputeSlots === 0) — a rack that already picked up a
// placement before this function ever looked at it can't retroactively
// become "dedicated" (matches contracts.ts's own anchor.sign gate exactly).
export function anchorReserveRackIds(state: Readonly<GameState>, siteId: ReturnType<typeof selectAllSiteIds>[number]): Set<RackId> {
  if (selectAnchorRackIds(state).length > 0) return new Set(); // already signed — those 2 racks are locked in by contracts.ts itself now
  const highestOwnedTier = selectHighestOwnedTier(state);
  if (!highestOwnedTier || TIER_ORDER[highestOwnedTier] < TIER_ORDER.G1) return new Set();

  const idleQualifying = selectOnlineRacksAtSiteByTier(state, siteId, highestOwnedTier)
    .filter((id) => usedComputeSlots(state, id) === 0)
    .sort();
  const totalFleetSize = Object.keys(state.assets.racks).length;
  const targetReserveCount = totalFleetSize >= 5 ? 2 : 1;
  return new Set(idleQualifying.slice(0, targetReserveCount));
}

// Design §3.5.1's saturation math is nameplate-based ("IT draw = 23 MW"),
// so a capacity-planning decision (buy vs. skip vs. densify) compares
// nameplate (worst-case, always-at-peak) MW against the site's feed
// capacity — the same convention packing-band.test.ts's own naive packer
// uses for a row-breaker check, applied here at the site-feed scope.
export function fitsFeed(state: Readonly<GameState>, siteId: ReturnType<typeof selectAllSiteIds>[number], addedMW: number): boolean {
  const feedCapacityMW = selectSiteFeedCapacityMW(state, siteId);
  const currentMW = nameplateSiteDrawMW(state, siteId);
  return currentMW + addedMW <= feedCapacityMW;
}

// A resell (rack.resell, applyRackResell in assets.ts) never touches
// state.contracts.placements — it just deletes the rack, leaving any
// existing placement's rackId dangling. Reselling a BUSY rack would
// therefore orphan its live contract(s), not just free a slot — so a swap
// candidate must always be CURRENTLY idle. But a fully-utilized ("always
// fill every slot") fleet never naturally HAS an idle G1 sitting around
// once established — same root problem anchorReserveRackIds solves for the
// anchor's own pair, one tier up: once the top tier is feed-blocked (the
// densification wall itself), this reserves ONE MORE idle same-tier rack
// from ordinary assignment (on top of whatever the anchor already holds)
// specifically so the swap has a real candidate to act on, rather than
// silently never firing. Never reserves more than 1 at a time, and only
// once genuinely at the wall — this is what makes G2/L1 organically
// reachable at all (design §8.4 round-8) rather than a permanently
// unreachable dead branch.
export function swapReserveRackIds(
  state: Readonly<GameState>,
  siteId: ReturnType<typeof selectAllSiteIds>[number],
  alreadyReserved: ReadonlySet<RackId>,
  feedBlockedTier: HardwareTier | null,
): Set<RackId> {
  if (!feedBlockedTier || TIER_ORDER[feedBlockedTier] < TIER_ORDER.G1) return new Set();
  const candidate = selectOnlineRacksAtSiteByTier(state, siteId, feedBlockedTier)
    .filter((id) => !alreadyReserved.has(id))
    .filter((id) => usedComputeSlots(state, id) === 0)
    .sort()[0];
  return candidate ? new Set([candidate]) : new Set();
}

// One-tier-step densification swap: resell an idle (0 assigned slots, not
// anchor-reserved) rack of `fromTier` and repurchase `toTier` into the
// freed slot (installFromStorageActions completes the move next check-in,
// same two-step purchase-then-install sequence every other rack purchase
// uses). Upgrades the row's breaker first if the row can't yet carry the
// new tier's nameplate draw (design §3.5.1's row-breaker upgrade
// mechanism) — strict none->g2->l1 progression, mirrored from topology.ts's
// own 'row.upgradeBreaker' legality gate. `reserved` here is the ANCHOR's
// own reservation only (never a valid swap source) — a separate
// swap-reserve rack (see swapReserveRackIds above) is deliberately NOT
// excluded here, since it's the swap's own intended candidate.
export function densificationSwapActions(
  state: Readonly<GameState>,
  siteId: ReturnType<typeof selectAllSiteIds>[number],
  cash: number,
  reserved: ReadonlySet<RackId>,
): Action[] {
  const feedCapacityMW = selectSiteFeedCapacityMW(state, siteId);
  const currentMW = nameplateSiteDrawMW(state, siteId);
  const feedHeadroomMW = feedCapacityMW - currentMW;

  for (const [fromTier, toTier] of DENSIFICATION_STEPS) {
    if (!state.assets.unlockedTiers.includes(toTier)) continue;
    const deltaMW = BALANCE.tiers[toTier].maxDrawMW - BALANCE.tiers[fromTier].maxDrawMW;
    if (deltaMW > feedHeadroomMW) continue; // even the incremental delta doesn't fit — try the next ladder step (won't fit either, but keeps this generic)

    const candidate = Object.values(state.assets.racks)
      .filter((rack) => rack.tier === fromTier && rack.online && rack.location.kind === 'slot')
      .filter((rack) => !reserved.has(rack.id))
      .filter((rack) => usedComputeSlots(state, rack.id) === 0) // never orphan a live contract's placement by reselling a busy rack
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))[0];
    if (candidate?.location.kind !== 'slot') continue;

    const row = selectRowForSlot(state, candidate.location.slotId);
    if (!row) continue;

    const swapActions: Action[] = [];
    const rowNameplateExcludingCandidate = nameplateRowDrawMW(state, row.id) - BALANCE.tiers[fromTier].maxDrawMW;
    let breakerUpgradeCostCents = 0;
    if (rowNameplateExcludingCandidate + BALANCE.tiers[toTier].maxDrawMW > row.breakerLimitMW) {
      // Strict none->g2->l1 progression (topology.ts's own 'row.upgradeBreaker'
      // legality gate) — a row targeting L1 that's never been upgraded to g2
      // needs both steps.
      if (row.breakerUpgrade === 'none') {
        swapActions.push({ kind: 'row.upgradeBreaker', rowId: row.id, level: 'g2' });
        breakerUpgradeCostCents += BALANCE.site1.rowBreakerUpgradeCents;
      }
      if (toTier === 'L1' && row.breakerUpgrade !== 'l1') {
        swapActions.push({ kind: 'row.upgradeBreaker', rowId: row.id, level: 'l1' });
        breakerUpgradeCostCents += BALANCE.site1.l1RowBreakerUpgradeCents;
      }
    }

    const resaleValueCents = selectBookValueCents(state, candidate.id);
    const netCostCents = BALANCE.tiers[toTier].costCents - resaleValueCents + breakerUpgradeCostCents;
    if (cash - netCostCents < CASH_RESERVE_CENTS) continue;

    swapActions.push({ kind: 'rack.resell', rackId: candidate.id }, { kind: 'rack.purchase', tier: toTier, siteId });
    return swapActions;
  }

  return [];
}

export const greedyRoiPolicy: Policy = {
  name: 'greedy-roi',

  decide(state, _day) {
    const siteId = selectAllSiteIds(state)[0];
    if (!siteId) return [];

    // Feed-block status is a pure function of the CURRENTLY OWNED fleet's
    // nameplate draw (rack purchases/resells are what change it — ordinary
    // contract assignment never does), so it can be computed up front,
    // before deciding today's assignment exclusions.
    const topTierForFeedCheck = TIERS_BY_ROI.find((tier) => state.assets.unlockedTiers.includes(tier));
    const feedBlockedTier =
      topTierForFeedCheck && !fitsFeed(state, siteId, BALANCE.tiers[topTierForFeedCheck].maxDrawMW) ? topTierForFeedCheck : null;

    const anchorReserved = anchorReserveRackIds(state, siteId);
    const swapReserved = swapReserveRackIds(state, siteId, anchorReserved, feedBlockedTier);
    const excludeFromAssignment = new Set([...anchorReserved, ...swapReserved]);

    const actions: Action[] = [
      ...repairActions(state, siteId),
      ...breakerRecoveryActions(state, siteId),
      ...acceptAndAssignActions(state, excludeFromAssignment),
    ];

    // Sign the anchor the moment the board actually surfaces one (design
    // §5.1/§8.4: 2 dedicated racks at the fleet's top owned tier, board-lag-
    // adjusted) — always Premium, the reference case a player optimizing
    // for pacing would pick (design §2's round-6 note).
    const anchorOffer = selectAnchorOffer(state, siteId);
    if (anchorOffer && anchorReserved.size >= 2) {
      const [rackA, rackB] = [...anchorReserved];
      if (rackA && rackB) actions.push({ kind: 'anchor.sign', siteId, variant: 'premium', rackIds: [rackA, rackB] });
    }

    // Step up an already-signed anchor's bonus the moment its dedicated
    // pair's live tier and the site's live reputation both qualify for a
    // higher step (design §5.1 round-8) — read-only eligibility check
    // (selectAnchorRenewalEligible) mirrors anchor.renew's own gate exactly,
    // so this never fires a doomed no-op.
    for (const contract of Object.values(state.contracts.active)) {
      if (contract.anchorVariant === null) continue;
      if (selectAnchorRenewalEligible(state, contract.id)) actions.push({ kind: 'anchor.renew', contractId: contract.id });
    }

    // Buy the highest-ROI-per-dollar tier. Two regimes:
    //
    // BOOTSTRAP (fleet < 4 racks total): fall through the ROI-ranked list on
    // a momentary affordability gap, same as any cash-constrained early
    // operator establishing baseline capacity fast and cheap before
    // graduating to bigger bets — this is design §2's own "2x AC1 (+1 free
    // starter)" opening beat in spirit, even though this policy's live
    // ranking picks G1 first when it's affordable (tier-window-organic-
    // g1.test.ts's own accepted divergence from the design's narrative).
    //
    // ESTABLISHED (fleet >= 4): buy ONLY the single top-ranked tier — never
    // downgrade on a momentary affordability gap. A bot that keeps
    // impulse-buying AC1 every time G1 is a day or two out of reach never
    // lets cash cross G1's threshold at all, converging on an all-AC1 fleet
    // that never remotely approaches site-1's feed ceiling (confirmed
    // empirically: nameplateSiteDrawMW stalled at 20MW/30MW by day 30 under
    // the fall-through variant). A genuine CAPACITY block (feed or floor,
    // design §3.5.1) is different from an affordability gap — the top tier
    // structurally has nowhere to go, so deploying capital into a still-
    // profitable smaller tier that DOES fit, while also looking for a
    // densification swap, is the correct greedy move once established.
    // `TIERS_BY_ROI` itself (the pure ranking, unfiltered) is what
    // tier-window-organic-g1.test.ts reads to prove G1 is this policy's
    // actual pick once unlocked.
    const cash = state.economy.cashCents;
    const buyableTiers = TIERS_BY_ROI.filter((tier) => state.assets.unlockedTiers.includes(tier));
    const bootstrapPhase = Object.keys(state.assets.racks).length < 7;
    let topTierCapacityBlocked = false;
    let purchased = false;

    for (const tier of buyableTiers) {
      const affordable = cash - BALANCE.tiers[tier].costCents >= CASH_RESERVE_CENTS;
      const isTopTier = tier === buyableTiers[0];

      if (!affordable) {
        if (bootstrapPhase) continue; // try a cheaper tier
        break; // established regime: only ever wait for the top tier, never downgrade on cash alone
      }

      if (!fitsFeed(state, siteId, BALANCE.tiers[tier].maxDrawMW)) {
        if (isTopTier) topTierCapacityBlocked = true; // design §3.5.1's real wall — site feed can't take another top-tier rack
        if (!bootstrapPhase) break; // established regime: a capacity block on the top tier means "densify," not "buy something cheaper"
        continue;
      }

      const openSlot = findOpenSlotForTier(state, siteId, tier);
      if (!openSlot) {
        // No open (breaker-safe) slot anywhere — try to open a new row in
        // whichever room has floor-position headroom (design §3.5.1: each
        // row consumes 2 floor positions, paired cooling included). The
        // row/slots won't exist in `state` until this action is actually
        // applied (this function only DECIDES, never applies) — next
        // check-in's decide() call will see the new row (energized once the
        // fit-out job completes) and can then target its slots.
        const roomId = findRoomWithFloorHeadroom(state, siteId);
        if (roomId) {
          const existingRows = selectRowsInRoom(state, roomId).length;
          const newRowId = rowId(`${String(roomId)}-row-${String(existingRows + 1)}`);
          actions.push({ kind: 'row.leaseOpen', roomId });
          actions.push({ kind: 'job.enqueue', siteId, payload: { kind: 'electricalFitOut', rowId: newRowId } });
          purchased = true;
        } else if (isTopTier) {
          topTierCapacityBlocked = true; // no breaker-safe slot AND no floor headroom left — genuinely out of room for the top tier
        }
        if (roomId || !bootstrapPhase) break;
        continue;
      }

      actions.push({ kind: 'rack.purchase', tier, siteId });
      purchased = true;
      break; // one purchase attempt per check-in keeps the ranking honest tick-to-tick as cash/capacity actually change
    }

    // The capacity wall (design §3.5.1): the top-ROI tier specifically has
    // nowhere to go as a FRESH purchase. The best remaining ROI move is a
    // one-tier-step densification swap (worse $/capex than a fresh buy
    // would have been, but slot- and feed-neutral) — tried FIRST, since it's
    // what actually organically unlocks G2/L1 (design §8.4 round-8). Only if
    // no swap is currently possible (no idle same-tier candidate, say) does
    // this fall back to deploying capital into a still-fitting lower-ROI
    // tier instead. The two are mutually exclusive on purpose — both firing
    // the same check-in would spend against the same stale `cash` snapshot
    // twice, an over-commit bug this policy had (confirmed: a swap plus a
    // same-tick fallback purchase together pushed cash negative).
    if (topTierCapacityBlocked && !purchased) {
      const swapActions = densificationSwapActions(state, siteId, cash, anchorReserved);
      if (swapActions.length > 0) {
        actions.push(...swapActions);
      } else {
        for (const tier of buyableTiers.slice(1)) {
          if (cash - BALANCE.tiers[tier].costCents < CASH_RESERVE_CENTS) continue;
          if (!fitsFeed(state, siteId, BALANCE.tiers[tier].maxDrawMW)) continue;
          const openSlot = findOpenSlotForTier(state, siteId, tier);
          if (!openSlot) continue;
          actions.push({ kind: 'rack.purchase', tier, siteId });
          break;
        }
      }
    }

    // Install any rack sitting in storage (purchased, not yet installed) —
    // the second half of the purchase-then-install two-action sequence
    // (assets.ts: a purchased rack starts `online: false` in storage; only
    // a completed workforce install job brings it online).
    actions.push(...installFromStorageActions(state, siteId));

    // Hire a technician once the founder alone can't keep the queue
    // moving (a simple, ROI-agnostic staffing heuristic — design §2 lists
    // "first hire"/"second hire" as early, near-universal beats, not a
    // tier-ROI decision) — capped at 2 total (design §2's own "second hire
    // day 15" ceiling).
    const paidStaffCount = Object.values(state.workforce.staff).filter((member) => member.role !== 'founder').length;
    const queueBacklog = state.workforce.queue.filter((order) => order.claimedBy === null).length;
    if (paidStaffCount < 2 && queueBacklog >= 2 && cash - BALANCE.hireCents >= CASH_RESERVE_CENTS) {
      actions.push({ kind: 'staff.hire', siteId, role: 'technician' });
    }

    return actions;
  },
};
