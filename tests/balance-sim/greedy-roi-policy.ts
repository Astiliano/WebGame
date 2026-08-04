// I5 greedy-ROI policy (task-I5-brief.md, design §8.4 round-8): "buys
// whatever maximizes margin-per-dollar capacity-constrained; accepts
// fill-able offers; assigns placements; repairs on failure". No scripted
// triggers — every purchase decision is a live ROI ranking over whatever
// tiers/capacity are ACTUALLY reachable this tick, which is exactly what
// makes this policy (not fixed-queue) the one that proves a tier unlock
// lands "organically" (design §8.4's round-8 restatement) rather than by
// assumption — see tests/assertions/manifest.md's Finding 1 for what that
// ranking loop turns up when a tier's unlock path doesn't exist yet.
import { BALANCE } from '@core/balance';
import { tierMultiplier } from '@core/domains/contracts';
import type { HardwareTier } from '@core/domain-types';
import { rowId } from '@core/ids';
import { selectAllSiteIds, selectOpenFloorPositions, selectRoomsForSite, selectRowsInRoom } from '@core/selectors/topology';
import type { Action } from '@core/types';
import type { Policy } from './bot-player';
import { acceptAndAssignActions, findOpenSlot, installFromStorageActions, repairActions } from './shared-policy-actions';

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

export const greedyRoiPolicy: Policy = {
  name: 'greedy-roi',

  decide(state, _day) {
    const siteId = selectAllSiteIds(state)[0];
    if (!siteId) return [];

    const actions: Action[] = [
      ...repairActions(state, siteId),
      ...acceptAndAssignActions(state),
    ];

    // Buy the highest-ROI-per-dollar tier that's affordable, has somewhere
    // to go (an open slot, or room to open a new row), AND is actually
    // unlocked — a real player facing a real greyed-out/unavailable tier
    // buys the best tier they CAN, they don't burn every future check-in
    // re-clicking a disabled purchase. `TIERS_BY_ROI` itself (the pure
    // ranking, unfiltered) is what tier-window-organic-g1.test.ts reads to
    // prove G1 WOULD be this policy's actual pick once unlocked — see
    // tests/assertions/manifest.md's Finding 1 for why it currently never
    // gets the chance.
    const cash = state.economy.cashCents;
    const buyableTiers = TIERS_BY_ROI.filter((tier) => state.assets.unlockedTiers.includes(tier));
    for (const tier of buyableTiers) {
      const costCents = BALANCE.tiers[tier].costCents;
      if (cash - costCents < CASH_RESERVE_CENTS) continue;

      const openSlot = findOpenSlot(state, siteId);
      if (!openSlot) {
        // No open slot anywhere — try to open a new row in whichever room
        // has floor-position headroom (design §3.5.1's own capacity model:
        // each row consumes 2 floor positions, paired cooling included).
        const room = selectRoomsForSite(state, siteId).find((candidate) => selectOpenFloorPositions(state, candidate.id) >= 2);
        if (room) {
          const existingRows = selectRowsInRoom(state, room.id).length;
          const newRowId = rowId(`${String(room.id)}-row-${String(existingRows + 1)}`);
          actions.push({ kind: 'row.leaseOpen', roomId: room.id });
          actions.push({ kind: 'job.enqueue', siteId, payload: { kind: 'electricalFitOut', rowId: newRowId } });
          // The row/slots won't exist in `state` until this action is
          // actually applied (this function only DECIDES, never applies) —
          // stop here for this check-in; next check-in's decide() call
          // will see the new row (energized once the fit-out job
          // completes) and can then target its slots.
        }
        break; // either opened a row (wait for it) or genuinely out of site capacity — try again next check-in
      }

      actions.push({ kind: 'rack.purchase', tier, siteId });
      break; // one purchase attempt per check-in keeps the ranking honest tick-to-tick as cash/capacity actually change, rather than spending the whole day's cash in one pass
    }

    // Install any rack sitting in storage (purchased, not yet installed) —
    // the second half of the purchase-then-install two-action sequence
    // (assets.ts: a purchased rack starts `online: false` in storage; only
    // a completed workforce install job brings it online).
    actions.push(...installFromStorageActions(state, siteId));

    // Hire a technician once the founder alone can't keep the queue
    // moving (a simple, ROI-agnostic staffing heuristic — design §2 lists
    // "first hire" as an early, near-universal beat, not a tier-ROI
    // decision) — capped at 2 total (matches design §2's "second hire day
    // 15" ceiling; alpha has no scripted third).
    const paidStaffCount = Object.values(state.workforce.staff).filter((member) => member.role !== 'founder').length;
    const queueBacklog = state.workforce.queue.filter((order) => order.claimedBy === null).length;
    if (paidStaffCount < 2 && queueBacklog >= 2 && cash - BALANCE.hireCents >= CASH_RESERVE_CENTS) {
      actions.push({ kind: 'staff.hire', siteId, role: 'technician' });
    }

    return actions;
  },
};
