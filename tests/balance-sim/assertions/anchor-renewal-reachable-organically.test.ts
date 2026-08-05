// I5/Beta BI2 assertion (⛔ STILL gated) — anchor-renewal-reachable-
// organically (design §5.1 round-8: a G2+ pair is required for the 4-star
// renewal bonus step, reached via an organic G1->G2 saturation swap). See
// tests/assertions/manifest.md for the full row.
//
// HISTORY: alpha's gate reason was Finding 1 (G1 permanently unreachable,
// transitively blocking any G1->G2 swap). Beta resolves that — G1 is real
// and G1->G2 densification swaps are now genuinely reachable (see this
// task's tier-window-organic-g2-l1.test.ts, un-gated for real this round).
//
// NEW gate reason (BI2, investigated in depth, NOT a balance.ts/policy
// question — a real structural gap in contracts.ts, out of this task's
// file scope): anchor.renew's own gate (applyAction's 'anchor.renew' case)
// checks `weakestPairTier`, which reads the CURRENT LIVE TIER of the
// anchor contract's ORIGINAL 2 placements — and there is NO domain
// mechanism anywhere that can ever change what those 2 placements point
// at, or what tier those 2 specific racks are:
//   - `Rack.tier` is set once at `applyRackPurchase` and never mutated
//     anywhere else in assets.ts — a rack's tier is permanent for its
//     entire lifetime.
//   - `Placement.rackId` is likewise never reassigned — `contract.assign`
//     only ever ADDS a new placement, never replaces an existing one.
//   - `rack.resell` (the only way to remove a rack) does NOT check for or
//     clean up existing placements referencing it — reselling one of the
//     anchor's own 2 dedicated racks leaves that placement's rackId
//     dangling, and `weakestPairTier` defaults an unresolvable rack to
//     AC1 (the WEAKEST tier) for exactly this case — so reselling an
//     anchor rack makes renewal eligibility WORSE, permanently, not better
//     (confirmed by reading weakestPairTier's own fallback, domains/
//     contracts.ts).
//   - A "buyout + re-sign fresh with already-G2 racks" workaround was
//     considered (both contract.buyout and a fresh anchor.sign are real,
//     already-implemented actions) but is ALSO blocked: `contract.buyout`
//     (applyAction's 'contract.buyout' case) closes the contract via
//     `closeContract` but never clears `state.anchorSlot[siteId]` — so
//     `anchor.sign`'s own "one slot per site" guard
//     (`if ((state.anchorSlot[action.siteId] ?? null) !== null) return`)
//     permanently rejects any attempt to sign a new anchor at that site
//     after a buyout, for the rest of the run. This is itself a second,
//     independent bug (a buyout should free the slot for a fresh
//     eligibility episode, per updateAnchorOfferForSite's own header
//     comment describing exactly that as the intended behavior).
//
// Conclusion: once an anchor is signed (necessarily at whatever tier is
// currently owned — G1, per anchor-beat-window.test.ts's own timing),
// there is NO reachable path, using only the already-implemented action
// set, for that anchor's bonus step to ever advance past its signing tier.
// This is not a balance.ts tunable and not a policy sequencing problem —
// no ordering of rack.purchase/rack.resell/contract.buyout/anchor.sign/
// anchor.renew actions can route around it. Flagged as a real production
// bug for Track 4 (contracts.ts owner): anchor.sign's placements need a
// real "replace this pair's racks in place" mechanism (or contract.buyout
// needs to clear anchorSlot so a buyout-and-resign path works) before this
// row can ever be un-gated. Per the honesty rule (task-BI2-brief.md): this
// is reported, not fudged — kept `describe.todo`.
import { describe } from 'vitest';

describe.todo(
  'anchor-renewal-reachable-organically, G2+ pair via organic G1->G2 saturation swap (design §5.1 round-8) — ' +
    'gated: no domain mechanism exists to change an already-signed anchor\'s dedicated placements to a new-tier rack ' +
    '(immutable Rack.tier, append-only Placement.rackId, and contract.buyout doesn\'t clear anchorSlot to allow a ' +
    'buyout-and-resign workaround either) — a real Track-4-owned production bug, see manifest.md',
);
