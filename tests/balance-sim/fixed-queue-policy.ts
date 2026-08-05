// I5/Beta BI2 fixed-queue policy (design §2's own milestone order): a
// SCRIPTED purchase order, day-keyed, rather than greedy-ROI's live ranking
// — the tutorial-faithful policy. Days 0-15 follow design §2's own
// hire-schedule table (§2, fixed-queue column) literally, day by day. Past
// day 15 (second hire), the design's own script gets vaguer about exact
// days ("G1 fills row 1 and row 2, third row opened", "Orchestration
// purchased") — rather than inventing precise day numbers the design
// itself doesn't commit to, this policy switches to the SAME real,
// capacity-aware mechanics greedy-roi-policy.ts uses (feed-capacity-aware
// G1 purchase, densification swap, anchor sign/renew) reused via its
// exports, just on fixed-queue's own slower cadence (one purchase attempt
// per check-in, same as greedy) — this is what makes G2/L1 and the anchor
// beats reachable by BOTH named policies (design §8.4: "within the
// mandated ~3-day realistic-policy spread"), not just greedy-ROI.
import { BALANCE } from '@core/balance';
import { rowId } from '@core/ids';
import { selectAnchorOffer, selectAnchorRenewalEligible } from '@core/selectors/contracts';
import { selectAllSiteIds, selectOpenFloorPositions, selectRoomsForSite, selectRowsInRoom } from '@core/selectors/topology';
import type { Action } from '@core/types';
import {
  anchorReserveRackIds,
  densificationSwapActions,
  fitsFeed,
  TIERS_BY_ROI,
} from './greedy-roi-policy';
import type { Policy } from './bot-player';
import {
  acceptAndAssignActions,
  breakerRecoveryActions,
  findOpenSlotForTier,
  installFromStorageActions,
  repairActions,
} from './shared-policy-actions';

// design §2's fixed-queue hire-schedule table, days 0-15 (the only span the
// design commits to exact days for): 2xAC1 day0, EV2 day1, hire day3, first
// 2xG1 day5-7, Signals day9, second row + G1 day13, second hire + G1 day15.
const G1_FIRST_DAY = 5;
const G1_SECOND_DAY = 7;
const SIGNALS_DAY = 9;
const SECOND_ROW_DAY = 13;
const SECOND_HIRE_DAY = 15;

// Same $5k floor as greedy-roi-policy.ts's own CASH_RESERVE_CENTS —
// day0-11-cash-floor.test.ts's "loaded scenario" (starter lease charged
// daily + 2 forced repairs) stacks real costs on top of this policy's own
// scripted capex, so every scripted purchase past the opening (day 0-3)
// beats must check affordability rather than firing unconditionally — an
// unconditional day-7 second G1 buy (design §2's own "2x G1, day 5-7" beat)
// pushed cash negative under the loaded scenario before this guard existed.
const RESERVE_CENTS = 500_000;
function affordable(cashCents: number, costCents: number): boolean {
  return cashCents - costCents >= RESERVE_CENTS;
}

// The day 5-7 "first 2x G1" beat and day 9 Signals purchase run on a
// genuinely tight margin in design §2's own reference trace (cash bottoms
// out around $4,970 there) — narrower than RESERVE_CENTS's $5k buffer
// would allow. A smaller, still-positive floor (not a full reserve — this
// is a scripted narrative beat design's own table commits to, not a
// speculative buy) keeps these two beats reachable without risking actual
// bankruptcy (BALANCE.abandonment's own negative-cash trigger needs a full
// day sustained negative, so a one-tick dip near zero is not itself unsafe).
const TIGHT_MARGIN_RESERVE_CENTS = 10_000; // $100
function affordableTight(cashCents: number, costCents: number): boolean {
  return cashCents - costCents >= TIGHT_MARGIN_RESERVE_CENTS;
}

export const fixedQueuePolicy: Policy = {
  name: 'fixed-queue',

  decide(state, day) {
    const siteId = selectAllSiteIds(state)[0];
    if (!siteId) return [];

    const reserved = anchorReserveRackIds(state, siteId);

    const actions: Action[] = [
      ...repairActions(state, siteId),
      ...breakerRecoveryActions(state, siteId),
      ...acceptAndAssignActions(state, reserved),
    ];

    if (day === 0) {
      actions.push({ kind: 'rack.purchase', tier: 'AC1', siteId });
      actions.push({ kind: 'rack.purchase', tier: 'AC1', siteId });
    }

    if (day === 1) {
      actions.push({ kind: 'verdigris.purchaseTier', siteId, tier: 1 }); // EV2
    }

    if (day === 3) {
      actions.push({ kind: 'staff.hire', siteId, role: 'technician' });
    }

    if ((day === G1_FIRST_DAY || day === G1_SECOND_DAY) && affordableTight(state.economy.cashCents, BALANCE.tiers.G1.costCents)) {
      actions.push({ kind: 'rack.purchase', tier: 'G1', siteId });
    }

    if (day === SIGNALS_DAY && affordableTight(state.economy.cashCents, BALANCE.verdigrisTierCents.signals)) {
      actions.push({ kind: 'verdigris.purchaseTier', siteId, tier: 2 }); // Signals
    }

    if (day === SECOND_ROW_DAY) {
      const room = selectRoomsForSite(state, siteId).find((candidate) => selectOpenFloorPositions(state, candidate.id) >= 2);
      if (room) actions.push({ kind: 'row.leaseOpen', roomId: room.id });
      if (affordable(state.economy.cashCents, BALANCE.tiers.G1.costCents)) actions.push({ kind: 'rack.purchase', tier: 'G1', siteId });
    }

    if (day === SECOND_HIRE_DAY) {
      actions.push({ kind: 'staff.hire', siteId, role: 'technician' });
      if (affordable(state.economy.cashCents, BALANCE.tiers.G1.costCents)) actions.push({ kind: 'rack.purchase', tier: 'G1', siteId });
    }

    // Past design §2's own exact-day commitments (day 15): the same
    // capacity-aware G1 purchase / densification-swap logic greedy-roi-
    // policy.ts uses, on fixed-queue's own cadence — G1 while it still fits
    // site-1's feed ceiling (design §3.5.1), a one-tier-step densification
    // swap once it doesn't (design §8.4 round-8's G1->G2 organic swap,
    // confirmed reachable by BOTH named policies, not just greedy-ROI).
    if (day > SECOND_HIRE_DAY) {
      const cash = state.economy.cashCents;
      const g1CostCents = BALANCE.tiers.G1.costCents;
      const reserveCents = 500_000; // same $5k floor as greedy-roi-policy.ts's own CASH_RESERVE_CENTS
      if (cash - g1CostCents >= reserveCents) {
        if (fitsFeed(state, siteId, BALANCE.tiers.G1.maxDrawMW)) {
          const openSlot = findOpenSlotForTier(state, siteId, 'G1');
          if (openSlot) {
            actions.push({ kind: 'rack.purchase', tier: 'G1', siteId });
          } else {
            const room = selectRoomsForSite(state, siteId).find((candidate) => selectOpenFloorPositions(state, candidate.id) >= 2);
            if (room) {
              const existingRows = selectRowsInRoom(state, room.id).length;
              const newRowId = rowId(`${String(room.id)}-row-${String(existingRows + 1)}`);
              actions.push({ kind: 'row.leaseOpen', roomId: room.id });
              actions.push({ kind: 'job.enqueue', siteId, payload: { kind: 'electricalFitOut', rowId: newRowId } });
            }
          }
        } else {
          actions.push(...densificationSwapActions(state, siteId, cash, reserved));
        }
      }

      // Orchestration (verdigris tier 3, design §2: "day 18-23") — a flat
      // Fleet-Command-prerequisite purchase both policies eventually make;
      // fixed-queue attempts it the first day it's affordable past day 15.
      if (
        (state.verdigris.perSite[siteId]?.tier ?? 0) === 2 && // strict tier+1 progression (verdigris.purchaseTier's own gate) — only legal right after Signals
        cash - BALANCE.verdigrisTierCents.orchestration >= reserveCents
      ) {
        actions.push({ kind: 'verdigris.purchaseTier', siteId, tier: 3 });
      }
    }

    // Anchor sign/renew — same mechanics as greedy-roi-policy.ts (design
    // §8.4: the anchor beat is reachable by both named policies, within the
    // mandated ~3-day realistic-policy spread of each other).
    const anchorOffer = selectAnchorOffer(state, siteId);
    if (anchorOffer && reserved.size >= 2) {
      const [rackA, rackB] = [...reserved];
      if (rackA && rackB) actions.push({ kind: 'anchor.sign', siteId, variant: 'premium', rackIds: [rackA, rackB] });
    }
    for (const contract of Object.values(state.contracts.active)) {
      if (contract.anchorVariant === null) continue;
      if (selectAnchorRenewalEligible(state, contract.id)) actions.push({ kind: 'anchor.renew', contractId: contract.id });
    }

    actions.push(...installFromStorageActions(state, siteId));

    return actions;
  },
};

// TIERS_BY_ROI re-exported for tests that want fixed-queue's own tier
// preference readable without importing greedy-roi-policy.ts directly.
export { TIERS_BY_ROI };
