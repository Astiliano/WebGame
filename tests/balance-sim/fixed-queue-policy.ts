// I5 fixed-queue policy (task-I5-brief.md, design §2's own milestone
// order): a SCRIPTED purchase order, day-keyed, rather than greedy-ROI's
// live ranking — "as far as alpha's action set reaches" (construction/
// network/second-site/Fleet Command beats past day ~18 have no real alpha
// domain to execute against, arch §9.1's stub table, so this policy's
// script stops at the last alpha-reachable beat and falls back to the
// same maintenance behavior — repairs, offer acceptance, install-from-
// storage — greedy-ROI always does).
import { BALANCE } from '@core/balance';
import { selectAllSiteIds } from '@core/selectors/topology';
import type { Action } from '@core/types';
import type { Policy } from './bot-player';
import { acceptAndAssignActions, installFromStorageActions, repairActions } from './shared-policy-actions';

// design §2's target pacing table, alpha-reachable prefix only:
//   day 0: 2x AC1 purchased (+1 free starter)
//   day 1: EV2 purchased (verdigris.purchaseTier 1)
//   day 3: first hire
//   day 5-7: first G1 purchases (attempted — see manifest.md Finding 1)
//   day 9: Signals purchased (verdigris.purchaseTier 2)
// Everything past this (second row day 10-13, second hire day 15, anchor
// day 16-17, Orchestration day 18-23, G2/second-site/Fleet Command/L1) is
// either itself blocked transitively by the G1 gap or gated on Beta/1.0
// domains per tests/assertions/manifest.md's ⛔ rows — this policy simply
// keeps doing its baseline maintenance (repair/accept/install) from day 9
// onward rather than scripting further, since alpha's action set can't
// faithfully reach those later beats regardless of policy.
const G1_ATTEMPT_DAY = 5;
const SIGNALS_DAY = 9;

export const fixedQueuePolicy: Policy = {
  name: 'fixed-queue',

  decide(state, day) {
    const siteId = selectAllSiteIds(state)[0];
    if (!siteId) return [];

    const actions: Action[] = [
      ...repairActions(state, siteId),
      ...acceptAndAssignActions(state),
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

    if (day === G1_ATTEMPT_DAY) {
      // Genuinely attempted, not skipped — a real, silent no-op today
      // (manifest.md Finding 1: unlockedTiers never gains 'G1'), exactly
      // matching what a player following this exact script would actually
      // experience, rather than a policy that quietly knows to skip it.
      actions.push({ kind: 'rack.purchase', tier: 'G1', siteId });
    }

    if (day === SIGNALS_DAY && state.economy.cashCents >= BALANCE.verdigrisTierCents.signals) {
      actions.push({ kind: 'verdigris.purchaseTier', siteId, tier: 2 }); // Signals
    }

    actions.push(...installFromStorageActions(state, siteId));

    return actions;
  },
};
