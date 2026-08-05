# Hyperscale Beta — Final Whole-Branch Review

Reviewer: final whole-branch gate (most-capable-model pass, plan step BI3.5).
Branch: `v2-beta` @ `c45b0fb` (main → v2-beta full inventory, ~95 commits).
Scope authority: `docs/superpowers/plans/2026-08-04-hyperscale-beta.md` (Global Constraints, §9.2 scope list), design spec `docs/superpowers/specs/2026-08-03-datacenter-v2-design.md` §9.2, SDD ledger `.superpowers/sdd/2026-08-04-hyperscale-beta/progress.md`, manifest `tests/assertions/manifest.md`, BI2 balance report, BI3 browser-verification findings.

## RE-REVIEW (2026-08-05) — Final Verdict: **SHIP**

A fix wave (commits `408c7c7`, `6a48158`, `b729851`, `5fd1821`, `d89419a`, `edda5ac`, `b9b8f30`, `ce543cd`, `eae30b3` — range `8ee8819..eae30b3`, 9 commits) addressed all 6 findings below (2 Critical, 4 Important). I re-verified every fix independently — reading the actual diffs myself, dispatching fresh sub-agents to re-derive each verdict from code rather than trust the fix-wave's own report, and re-running the entire gate ladder myself on a clean build. All 6 are genuinely, correctly fixed. No new findings.

**What changed, verified with file:line evidence:**

1. **`row.leaseOpen` UI (Critical A1)** — `RoomTable.tsx:307-317` adds an "Open Row — $4,000" button, gated on both `openFloorPositions >= 2` and affordability (independently tested, confirmed not to silently swallow either condition). A fix-now follow-on (`edda5ac`) wired the domain action to a real `BALANCE.rowFitOutCents` ($4,000) capex charge that existed in `balance.ts` but was never actually charged before — `topology.ts`'s `row.leaseOpen` case now emits `economy.spendRequested` on success, verified via both a domain test (event array) and a UI test (actual cash-delta through the full store). This uncaps the core progression loop: a player can now open a 2nd, 3rd... row and keep growing past 5 rack slots.
2. **`row.upgradeBreaker` / `site.upgradeFeed` UI (Critical A2)** — real per-row and per-site buttons in `RoomTable.tsx:420-441` / `SitePanel.tsx:145-161`, correctly enforcing legal progression (g2-from-none, l1-from-g2) and the 2-purchase feed-upgrade max, both affordability-gated and tested.
3. **`cooling.purchase` UI (Important A3)** — `RoomTable.tsx:319-329`, affordability-gated, tested.
4. **AwayReportModal raw-ID leak (Important B-item-1)** — fixed via report-carried display copy: the away-report entry now carries a resolved human label (`rackLabel`/`incidentCopy`, computed from the state `catchUp()` actually resolved against, threaded through `main.tsx` → `App.tsx`) instead of the raw `rackId`/event-`kind` strings that used to be interpolated directly into JSX. A new `noMachineIds.test.tsx` case mounts `AwayReportModal` directly (the exact gap that let the original leak through the `<App/>`-only gate) with a real populated fixture, and asserts both the absence of the raw-ID regex match and the absence of the literal raw strings — confirmed by direct inspection that reverting the render body would fail this test.
5. **B4.3 auto-assign catch-up wake candidate (Important E5)** — `contracts.ts:1387` adds an unconditional-on-tier `now+1` candidate whenever any accepted-but-unplaced non-anchor contract exists, correctly participating in the BI0 `now`-filtering convention (can't go stale/masked), backed by two genuine `catchUp()`-path regression tests (tier-3-backlogged-gets-placed-during-catchup; tier<3-wakes-but-correctly-no-ops).
6. **Board-offer cap (Important C)** — `BALANCE.board.maxLiveNonAnchorOffersPerSite = 8` added; `refreshBoardForSite` skips hashed-offer generation at/above the cap. One real deviation from my originally specified mechanism, and it's the right call: making `guaranteedFillableOffer` unconditional-while-also-counting-toward-the-cap crowded out hashed-offer variety under real bot load (827 AC1 vs 70 G1 offers over 15 days — 3 real regressed assertions). The fix instead makes guaranteed-offer generation conditional on no live offer already matching its own trivially-fillable shape, while keeping the guaranteed-offer push structurally OUTSIDE the cap gate (verified by reading the code: two independent conditionals, not one nested — the cap can never suppress the legality backstop). `rep-vs-capacity.test.ts` (the test backing the §8.4 floor-property guarantee this mechanism exists for) still passes and is genuinely load-bearing against the new logic, not just structurally true.

**Interaction reconciliation, verified honest:** merging the board-offer-cap wave with the row-leasing-capex wave produced 3 test regressions (`no-beat-gap-5-6-days`, `lease-and-abandon-nets-worse`, the `hire-build-return` e2e spec). `task-reconcile-report.md`'s account holds up: the $4,000 row-open capex genuinely shifted `fixed-queue-policy.ts`'s cash trajectory (closing one beat gap from 8→2 days while leaving the original, still-documented day-5→day-13 gap untouched), the `lease-and-abandon` inversion is the same previously-diagnosed capex-timing confound re-surfacing one day later than before (remedied with the same established fix — swapping to the capex-timing-immune `operatingNetCents` metric already used by the test's own sibling assertion, not a threshold tweak), and the e2e failure was genuinely a stale `vite preview` server being reused pre-rebuild, not a code defect. The manifest's saturation-day-bound row was honestly re-measured (plateau moved ~day 30 → ~day 40, the $4,000/row cost is a real additive tax on capital accumulation) and updated under the owner's already-ratified "pacing ships as-measured" decision — not fudged to hit the original day-21 target.

**Verification-blind-spot closed:** the reason A1 went uncaught originally was that `hire-build-return.spec.ts` only ever asserted a built room reaches `status: 'active'`, never that it has usable capacity. The fix wave extended that same spec to drive the full loop through real browser clicks — open a row (asserting the real $4,000 cash deduction), buy an AC1 rack, install it into the new row's slot, confirm a real work order targets it — closing the exact gap that let the original bug ship undetected.

**Gate ladder, re-run myself on a fresh build at `eae30b3`** (not reused from the fix-wave's own report): `npx tsc --noEmit` clean; `npx eslint .` clean; `npx vitest run` — 126 files / 1803 tests passed, 5 expected-fail (documented balance-pacing `test.fails` rows), 1 skipped; `npx vitest run --project=balance-sim` — 18 passed / 3 skipped (documented ⛔-gated rows), 59 tests passed / 5 expected-fail; `npx vitest run tests/integration/catchup-perf.test.ts` — 1/1 passed; `PW_CHANNEL=chrome npx playwright test` — 4/4 passed, run against a genuinely fresh build (confirmed nothing was already listening on :4173 before this run, avoiding the exact stale-server trap the reconciliation report itself hit).

**Ship.** §9.2 is now fully playable end-to-end on the local production preview: every scope bullet has a real UI entry point, the core fleet-growth loop is uncapped, the away-report screen no longer leaks raw IDs, offline catch-up is honest for every Beta automation feature, the board-offer wall is bounded, and the gate ladder is green on a clean build. The remaining honestly-documented balance-pacing gaps (manifest Findings 3/5/6/7/8/9/10, the anchor-renewal structural deferral) are covered by the owner's already-ratified ship decisions and are not blockers.

---

## Original review (2026-08-04) — superseded by the re-review above, kept for the audit trail

## Verdict at time of writing: **FINDINGS — not ready to ship**

Two Critical findings and two Important findings, detailed below. Gate ladder (tsc, eslint, full vitest, balance-sim, catchup-perf, Playwright e2e) is **fully green** — this is not a mechanical-quality problem, it's a scope-coverage problem: a class of bug identical to the one BI3 already caught and fixed (a fully-implemented, fully-tested domain action with **zero UI dispatch surface**) recurs at least three more times, and the worst instance silently caps the entire game's core progression loop.

---

## A. Scope reachability — CRITICAL finding

BI3's browser verification caught `rack.purchase` with zero UI call sites and it was fixed (commit `345feca`). I re-ran that hunt across the **entire** ACTION_OWNER map (`src/core/reducer.ts:80+`, ~30 action kinds) against every `src/ui/**/*.tsx` dispatch site. Three more real actions have no UI dispatch, and one of them is worse than the bug that was already caught and fixed.

### A1 — CRITICAL: `row.leaseOpen` has no UI dispatch surface anywhere

`src/core/domains/topology.ts:208` implements and unit-tests it correctly. Grep across all of `src/ui` for `leaseOpen`, `row.lease`, "Open Row", "Lease Row" — **zero matches**. It is not listed in the plan's "UI-reachability flips" bullet (Global Constraints line 20: `staff.hire, room.purchase/room.build, anchor.sign/anchor.renew, verdigris tier 3, G2/L1 purchase` — `row.leaseOpen` is absent), and it is not mentioned anywhere in the SDD ledger — this is a genuinely new finding, not a previously-triaged item.

**Why this is critical, not cosmetic:** `new-game.ts:174-178` seeds exactly one room and **one row** (`rows: { [NEW_GAME_ROW_ID]: energizedRow }`); `BALANCE.rowSlots = 5` (`balance.ts:142`). `room.lease`/`room.purchase`/`room.build` (`topology.ts:144-203`) each create a room with **zero rows** — rows are a separate entity only created by `row.leaseOpen`. With no way to dispatch that action, **every save in the shipped Beta is permanently capped at 5 rack slots**, full stop:

- The "buy/build rooms" §9.2 bullet is decorative — a player can spend $27k/$16k+timer to acquire a second room and it will have zero floor capacity forever.
- G2/L1 purchase, hardware generations, and the refresh queue are all downstream of fleet growth that cannot occur past 5 racks.
- The anchor mechanic (2 dedicated racks required) taxes 40% of the entire reachable fleet.
- **BI2's whole balance pass describes a game a player cannot reach.** `tests/balance-sim/greedy-roi-policy.ts:346` and `fixed-queue-policy.ts:107,136` dispatch `row.leaseOpen` directly (bot policies act on the reducer, not the UI) — that's how the bot fleet grows to 25+ racks and reaches the day-30 saturation wall, the G1→G2 densification swap, etc. None of that is reachable by a real player through the browser. The manifest's "honesty rule" (un-gate or document, never fudge) was applied faithfully to *balance* gaps, but the balance pass itself was run against a capability surface the UI never exposes.
- BI3's own e2e case (`hire-build-return.spec.ts`) only asserts the built room reaches `status: 'active'` — it never asserts the room has usable slots, which is why this was never caught.

**Fix required before ship:** add a UI control (natural home: `SitePanel.tsx` or `RoomTable.tsx`, next to the existing per-row breaker-reset control) that dispatches `row.leaseOpen` for a room with `openFloorPositions(state, roomId) >= 2`, gated the same affordability/disabled-state pattern as every other purchase control in the app. This is a same-shape fix to the one BI3 already did for `rack.purchase` (`AssetLedger.tsx:328`) — not a design question, an omission.

### A2 — CRITICAL: `row.upgradeBreaker` / `site.upgradeFeed` have no UI dispatch surface

`topology.ts:239` and `:265`, implemented and tested in Task B1.2 explicitly to solve "§3.5.1's capacity ceiling" (row breaker MW cap, site feed MW cap) so G2/L1 racks can actually run at density. No B6 task (checked B6.1–B6.5 in full) ever wires either action to a component. Even after A1 is fixed, a row stays capped at the alpha-era 13MW breaker and the site stays at its base feed — G2/L1 racks will trip breakers with no recovery path a player can trigger themselves (only `breaker.reset`, which re-trips instantly if the row is genuinely over its un-upgraded limit).

**Fix required before ship:** wire both actions into the UI in the same wave as A1 (natural home: same row/site controls as A1, or `MonitoringPanel.tsx` alongside the existing Orchestration-tier purchase pattern it already uses for `verdigris.purchaseTier`).

### A3 — IMPORTANT: `cooling.purchase` has no UI dispatch surface

`assets.ts:128` (`applyCoolingPurchase`, `assets.ts:567-582`), tested, never dispatched from `src/ui`. Lower urgency standalone (the starter room ships with zero cooling units too — `new-game.ts:183` `coolingUnits: {}` — so baseline thermal behavior apparently tolerates it), but it becomes load-bearing the moment A1 ships (new rows opened by A1's fix will have no cooling path either). Fix in the same wave as A1/A2.

### A4 — lower-severity reachability gaps, recommend fixing in the same wave but not independently ship-blocking

- `contract.buyout` (design §3.7's "voluntary exit" mechanic) — no UI.
- `job.assignContractor` manual assign — only the `contractor.setAutoEscalate` toggle is wired (`MonitoringPanel.tsx:156`); the B3.3 manual per-job "convert to contractor" button doesn't exist.
- `room.abandon` — no UI.

None of these block core progression the way A1/A2 do — buyout and abandon are player-optional exits, and contractor fallback is reachable automatically at Orchestration tier 3. Recommend the same UI-wiring pass cover them since the team will already be in `SitePanel`/`RoomTable`/`ContractBoard`/`WorkOrderPanel` for A1–A3, but I would not hold ship on these three alone.

### Confirmed correctly reachable / correctly gated (not findings)

Every other §9.2 bullet checks out: staff hiring (`StaffPanel`), tools (`ToolsPanel`), spare parts (`PartsPanel`), G2/L1 rack purchase (`AssetLedger`, the already-fixed `rack.purchase` surface generically covers all four tiers), training/Research-CPU contracts (`ContractBoard`), Orchestration purchase + automation toggles + anchor signing (`MonitoringPanel`/`ContractBoard`), hardware generations + refresh queue (`AssetLedger`'s saved view), time-of-day pricing + DR (informational surfaces, `StatsBar`/`AlertFeed` — correctly have no player action). Cross-site rack moves are correctly UI-gated per the plan's own explicit 1.0 boundary (line 24), and Blueprints (`blueprint.save`/`.stamp`) are correctly gated per §9.3.

---

## B. Deferred-minors triage (SDD ledger)

Read the actual code behind every "minor, deferred" note in the ledger rather than trusting the one-line summaries.

| Item | Ruling | Evidence |
|---|---|---|
| **B6.0: `AwayReportModal` renders `entry.rackId`/`kind` raw** | **FIX-BEFORE-SHIP** | `AwayReportModal.tsx:119,130` interpolates a raw `RackId` and a raw incident-event-kind string directly into visible JSX text. This is exactly the leak class (`site-pdx-1-room-1-row-1-slot-2`-style ids) that got the original alpha UI rejected — the project's one hard, explicit UI bar. It's outside the `noMachineIds` gate's coverage: the gate renders `<App/>` directly (`noMachineIds.test.tsx`), but `AwayReportModal` is mounted only by the separate `Boot` wrapper (`App.tsx:33,241,269`) the gate never exercises — so the gate is green while a real leak sits in the away-report screen, one of the most-seen screens in an idle game. Fix: route both through `format.ts` (`rackLabel`/`incidentCopy`, already exist) and extend the gate's render sweep to cover the `Boot`-mounted modal so this can't regress silently again. |
| B4.2: offer-survives-eligibility-loss untested | DOCUMENT-AND-SHIP | `contracts.ts:918`'s eligibility guard only re-checks while `offeredAtTick === null`; once posted, an anchor offer behaves like any other board offer (header comment `contracts.ts:813-838` states this is deliberate). Real gap is test coverage only. |
| B4.3: catch-up-bound wording / one-per-tick assertion | DOCUMENT-AND-SHIP | `pickAutoAssignment` is called from exactly one non-looped site in `tick()` — structurally can't double-assign in one tick; a real passing test already covers it. The "wording" note is a stale comment, not a logic gap. (See E5 below for the *separate*, real B4.3 catch-up issue this review found.) |
| B4.1: `TIER_RANK` duplication / `guaranteedFillableOffer` bypass | DOCUMENT-AND-SHIP | `TIER_ORDER` (`contracts.ts:196`) and `TIER_RANK` (`selectors/assets.ts:112`) are byte-identical constants — maintainability risk, zero drift today. `guaranteedFillableOffer` bypassing `archetypeRateMultiplier` is mathematically inert: that function reduces to `tierMultiplier(tier)` for the `'inference'` archetype this path always uses. $0 mispricing. |
| B3.4: parts-order refund-event follow-up | DOCUMENT-AND-SHIP | The real double-charge bug was already fixed (`fd44e75`). Residual gap only triggers offline/catch-up, and `retryMixedPartsOrders` (`workforce.ts:1014-1045`) re-requests the missing half every tick until resolved — money is a delayed, ledger-visible spend, never silently vanished. |
| B6.3: `isTierSuperseded` duplication | DOCUMENT-AND-SHIP | `assets.ts:33-36` and `selectors/assets.ts:69-72` are the identical formula off the identical source field — pure duplication, no drift risk, documented architectural rationale (domain avoids importing its own selector). |
| B6.5/B6.1/B0.2 test-coverage-only gaps (NowPanel vacuous-axis, leveling-boundary copy, zero-entry plHistory) | DOCUMENT-AND-SHIP | Read all three underlying implementations directly; each is correct on inspection (`NowPanel.tsx:64-83`'s absent/present split, `format.ts:474-479`'s boundary formula matching `workforce.ts:310-311` exactly, `economy.ts:630-635`'s plain `.map` migration that's a no-op on empty input and structurally unreachable since `plHistory` is seeded non-empty and never emptied). |
| B2.1: `todSegments` non-coalescing | DOCUMENT-AND-SHIP | `power.ts:150-162` — extra segment count only, each segment still integrates correctly, bounded to O(hours-in-span) which is already the stated perf budget. |

**Net: 1 of 9 triaged items is FIX-BEFORE-SHIP** (the AwayReportModal leak, folded into the same UI fix wave as section A).

---

## C. Board-offer accumulation ("teal wall") — IMPORTANT, recommend fixing in the same wave

Confirmed real and precisely bounded (not runaway): `refreshBoardForSite` (`contracts.ts:937-953`) fires every `BALANCE.board.refreshTicks = 1800` ticks and unconditionally adds 2 hashed offers + 1 `guaranteedFillableOffer` per site, with **no live-offer cap anywhere** (grepped `src/core` and `src/ui` for `maxOffers`/`boardSize` — zero hits). Removal is TTL-only (`contracts.ts:975-982`; hashed TTL 7200–43200 ticks, guaranteed-fillable fixed at 10800). By Little's Law this converges to a genuine steady state of ~28–34 live non-anchor offers/site by hour 15 — matching the observed ~40-card wall, not unbounded growth, but a real, permanent plateau.

No functional/gameplay consequence beyond visual clutter and decision paralysis was found: accepting an offer doesn't reserve capacity (that happens at `contract.assign`), and the anchor single-slot mechanism is fully independent of hashed-offer volume — no card ever becomes unsignable because of the pile-up.

**Recommendation: fix, small and precisely scoped.** Add `BALANCE.board.maxLiveNonAnchorOffersPerSite = 8` (roughly 2.5 refresh-cycles' worth — comfortably above the 3-per-refresh floor so early game and existing tests are unaffected, comfortably below the ~30-offer passive steady state). In `refreshBoardForSite`, count current live non-anchor offers for the site before generating the 2 hashed offers and skip generation once at/above the cap (leave `guaranteedFillableOffer` generation unconditional — it's the legality backstop). TTL expiry keeps running regardless, so the board self-drains below the cap and resumes generating. No existing assertion (`contracts.test.ts:277,303`, `boot.test.tsx:51`, `new-game.test.ts:91`) operates anywhere near a cap of 8; add one new test asserting the cap holds over many simulated refreshes.

I'm rating this Important rather than Critical: it's a genuine UX defect the visual gate correctly flagged, but nothing breaks — a documented-and-shipped path exists if the team wants to defer it. I recommend fixing it now since the team is already doing a fix wave for A/B above and this is cheap.

---

## D. Commit `c45b0fb` ("fix(ui): coherent budget-breach alert copy") — verified, safe as-is

Confirmed via full diff read: fixes the "A budget category budget breach" bug by deleting the concatenation-producing `EVENT_KIND_PHRASE['budget.breach']` entry and special-casing `eventCopy` to return a complete sentence from a new `budgetBreachCopy(refId)` helper (`format.ts:266-269`), which routes through the existing `envelopeCategoryLabel` map rather than hand-rolling new string-splicing, and falls back to a fixed generic sentence (never echoing a raw `refId`) when the category isn't recognized. `AlertFeed.tsx`'s debounce-key logic is untouched — the diff touches only `format.ts`/`format.test.ts`. New tests (`format.test.ts:206-215`, `:236-249`) reproduce the exact original-bug inputs and would fail against the pre-fix code. `noMachineIds` gate unaffected (the category map only ever emits curated labels). Tightly scoped, no other issues found.

---

## E. Cross-cutting sweeps

1. **Save v2 migrations — PASS.** All 5 plan-mandated domains (economy, assets, construction, workforce, contracts) carry correct `migrations[1]` fillers; every other domain's persisted fields predate the Beta branch point and correctly need none. `save-v1-minimal.json` fixture has exactly one commit (`afe5e8e`), never modified. `save.test.ts`: 32/32 pass.
2. **Region ownership checker — PASS.** `scripts/check-owner-regions.mjs` clean against main; zero multi-line owner-map entries.
3. **Determinism — PASS.** Zero `Math.random`/`Date.now` in `src/core` outside comments-documenting-the-prohibition and test files.
4. **Settle-depth doctrine — PASS.** Traced auto-restock and DR payment chains; both terminate at depth 2 (`workforce.ts:1772-1777` has an explicit "SETTLE-DEPTH-3 RULING" deferring what would be a depth-3 chain to the next tick).
5. **Catch-up/offline honesty — one real, undocumented gap (IMPORTANT).** Construction (the flagship offline beat) is genuinely real through `catchUp()`. Auto-escalation (B3.3) had the identical class of bug and was explicitly fixed (`workforce.ts:1815-1829`, self-documenting comment). **B4.3 auto-assign never got the equivalent fix**: `contracts.ts`'s `nextScheduledEventTick` (1345-1369) has no candidate for a backlogged accepted-but-unplaced non-anchor contract, so during an offline span with no other domain event pending, `catchUp()`'s discrete-event-jump loop can skip calling `tick()` entirely and auto-assign silently stalls until an unrelated event forces one. `contracts.test.ts`'s B4.3 block has zero `catchUp()` calls — never exercised through the real offline path, and not listed anywhere in the ledger as an accepted limitation. **Fix required before ship**: add a `nextScheduledEventTick` candidate for the earliest backlogged auto-assignable contract (mirror the B3.3 fix's shape exactly), plus a real `catchUp()` regression test.
6. **Bundle budget — PASS.** 54.68 KB gzip vs. 200 KB budget (`npm run size`), ~27% of budget.
7. **`noMachineIds` gate coverage — FINDING, folds into B's item 1.** The gate covers every panel mounted under `<App/>` but never renders the `Boot`-wrapped `AwayReportModal`, which is why that leak went undetected. Recommend extending the gate's render sweep to include it as part of the same fix.

---

## F. Gate ladder — all green

Run directly against `v2-beta` @ `c45b0fb`:

- `npx tsc --noEmit` — clean, 0 errors.
- `npx eslint .` — clean, 0 errors/warnings.
- `npx vitest run` — 126 files / 1755 tests passed, 5 expected-fail (documented `test.fails` balance-pacing rows), 1 skipped.
- `npx vitest run --project=balance-sim` — 18 files passed, 3 skipped (documented ⛔-gated manifest rows: `anchor-renewal-reachable-organically`, `anchor-rack-offline-containment`, `total-to-fleet-command`), 59 tests passed, 5 expected-fail.
- `npx vitest run tests/integration/catchup-perf.test.ts` — 1/1 passed.
- `PW_CHANNEL=chrome npx playwright test` — 4/4 passed (`boot-assign-revenue`, `save-reload-catchup` ×2, `hire-build-return`). Note: `hire-build-return.spec.ts` only asserts the built room reaches `status: 'active'`, never that it has usable rack slots — which is exactly why A1 went uncaught by e2e.

The gate ladder being fully green does not mean the game is fully playable — it means every *written* assertion passes; A1 is precisely the kind of gap that gate ladder can't see because no test anywhere asserts "a player can grow their fleet past 5 racks through the UI."

---

## Summary — required before ship

**Critical (blocks ship):**
1. Wire `row.leaseOpen` to a UI control (uncaps the entire game's core progression loop; currently every save is capped at 5 rack slots forever).
2. Wire `row.upgradeBreaker` and `site.upgradeFeed` to UI controls (G2/L1 racks can't run at density without them, per B1.2's own stated purpose).

**Important (recommend fixing in the same wave, not independently blocking if consciously deferred with documentation):**
3. Wire `cooling.purchase` to a UI control (becomes load-bearing the moment #1 ships).
4. Fix `AwayReportModal`'s raw `rackId`/`kind` leak and extend the `noMachineIds` gate to cover the `Boot`-mounted modal.
5. Add a `nextScheduledEventTick` candidate for B4.3's auto-assign backlog (catch-up-honesty gap, same fix shape as B3.3's).
6. Add `BALANCE.board.maxLiveNonAnchorOffersPerSite` cap to `refreshBoardForSite` (bounds the "teal wall" from ~30 to 8).

**Lower priority, recommend same wave but not ship-blocking:** wire `contract.buyout`, `job.assignContractor` (manual), and `room.abandon` to UI controls.

Everything else — the manifest's honestly-documented balance-pacing gaps (Findings 3, 5, 6, 7, 8 in `tests/assertions/manifest.md`, all already ratified-provisional per the owner-decision-pending items), the anchor-renewal structural gap, the 8 other triaged minors, commit `c45b0fb`, and the full gate ladder — is clean and ship-ready as documented. Once items 1-2 (and ideally 3-6) land with tests and pass a re-review, this branch is ready to ship.
