# Hyperscale Beta — parked follow-ups (post-ship)

Final whole-branch review verdict: SHIP (2026-08-05, `reviews/beta-final-review.md`, all six
findings fixed and independently re-verified). Everything below was triaged DOCUMENT-AND-SHIP
by that review or ratified by the owner — none blocks the Beta.

## Owner-ratified ship decisions (recorded in the plan's BI3 section)
- **Pacing ships as-measured.** Saturation plateau ~day 40 (with the row-open capex wired) vs
  the design table's day 14-18; G2 swap, anchor beats, and one 8-day beat gap similarly outside
  their windows. Every constant matches the design table's own numbers — the gap is the table's
  internal model. Live `test.fails` detectors in `tests/balance-sim/` keep every window
  measured. Fix = design-table revision, scheduled into 1.0's balance work.
- **Anchor renewal reachability → 1.0.** Renewal at a higher tier needs a signed anchor's
  placements re-pointed onto new racks (rack-migration mechanics that multi-site brings).
  Signing, serving, and buyout all work. `anchor-renewal-reachable-organically` stays ⛔ with
  the structural root cause in `tests/assertions/manifest.md`.

## Engineering debts for 1.0
- Economy-owned refund/reversal event for a permanently-abandoned half-authorized parts order
  (cash spent, order never materializes if auto-restock is disabled right after a mixed
  rejection — bounded, documented in workforce.ts).
- economy.ts's `nextScheduledEventTick` still has no day-boundary candidate (pre-existing
  T4.3-era gap, now trivially expressible under the BI0 `now` param).
- Design pacing-table revision (see ratified decision above).

## Test-coverage minors (all verified correct on inspection; coverage only)
- Zero-entry `plHistory` migration case (economy `migrations[1]`) untested.
- B4.2 anchor offer surviving eligibility-loss to natural TTL: intentional, untested.
- StaffPanel leveling-boundary copy (exactly 12/24 jobs) untested at the boundary.
- NowPanel parts absence tests don't pin the non-blocked-repair / empty-pending axes.
- AssetLedger refresh-view × type-filter empty-composition untested.

## Cosmetics / small refactors
- `isTierSuperseded` logic duplicated between assets.ts (state-local) and selectors/assets.ts
  (same array reference, zero drift risk — hoist to one exported pure fn when convenient).
- `TIER_RANK` (selectors/assets.ts) duplicates contracts.ts's module-local `TIER_ORDER`.
- MonitoringPanel + BudgetPanel each hand-write the 6-value EnvelopeCategory list.
- AwayReportModal uses two primary buttons (accepted one-off exception to the ≤1-CTA rule).
- B4.3's report wording says catch-up backlog drains "daily"; the real bound is ≤1800 ticks.
- `.gitattributes` for the CRLF phantom-dirty snapshot file.
- ScreenRouter's Scene/Table choice resets when the center stage unmounts (noted, not a bug).

## Process lessons (for 1.0's build)
- The Beta's recurring bug class was **domain-real-but-UI-unreachable actions** (rack.purchase,
  row.leaseOpen, breaker/feed upgrades, cooling.purchase — all caught by browser verification or
  the final review's ACTION_OWNER reachability sweep, never by unit gates). 1.0's plan must
  include a UI-reachability column for every player-facing action, and the e2e growth-loop spec
  (`hire-build-return.spec.ts`) is the regression guard.
- `git stash` is repo-wide across worktrees — parallel worktree agents must never use it (two
  agents clobbered each other; both recovered via `git fsck` dangling commits).
- `nextScheduledEventTick(state, now)` (BI0) exists because three domains independently hit
  stale-candidate masking under the old zero-arg contract; keep the per-domain `> now` filter
  discipline for every new candidate type.
