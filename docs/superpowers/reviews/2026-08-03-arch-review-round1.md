# Architecture Review Round 1 — Findings & Binding Resolutions

Three lenses on `2026-08-03-hyperscale-architecture.md` (46 modules, 6 tracks): spec-coverage (discrepancies), parallel-buildability (8 findings), contract-completeness (7 findings). Core mechanism (DomainModule, DOMAIN_ORDER + settle, snapshot reads, stub-first) endorsed by all three — keep as-is. Resolutions binding on architecture rev 2:

## New/changed ownership (coverage orphans + contracts F1/F2)
1. **New domain `verdigris.ts`**: per-site tier state (none/EV2/Signals/Orchestration), trial-meter state/expiry, purchase actions, and the gating selectors every other surface reads (visibility, warnings, automation, progressive disclosure). Alpha-mapping row added (Real for alpha: tiers 0-2).
2. **New domain `incidents.ts`**: persisted cross-domain alert/incident history (save-schema, rolling 500 + aggregates), acknowledge/snooze state (§6.1 model). AlertFeed/NowPanel/AwayReport bind here. Distinct from save-excluded debug log.
3. **New domain `progression.ts`**: milestone detection/unlocked-set (emits milestone events that SFX/UI consume) + tutorial-step state (§2 first-10-minutes sequencing).
   → `GameState` = meta + 13 slices. Designer may merge #2/#3 with written justification; may NOT leave any of these unowned.
4. **ui/DebugPanel** added as a named module (?debug=1, log viewer, replay-bundle download — the replay bundle is an accepted extension beyond spec text, recorded here).
5. Retention rules named per owner: workforce history 200/site (workforce.ts), contract history 100 (contracts.ts) — alongside assets' 50/asset and incidents' 500.
6. Power's alpha row gets explicit carve-outs: time-of-day pricing and demand-response are Beta (§9.2), stubbed flat-rate in alpha.
7. §8.4 bot-sim assertions enumerated 1:1 in a manifest (tests/assertions/manifest.md), not an "etc." bucket.

## Contract fixes (contracts F3-F6)
8. `contracts` declares a `selectors/power.ts` read (DR curtailment intervals + breaker-trip state) — required to distinguish SLA-exempt DR intervals from SLA-counting trips. ESLint allow-list updated; `power↔contracts` added to Level-1 pairs (both directions).
9. Level-1 pairwise list additions: thermal↔assets (both directions: cooling-capacity read AND over-temp decay), workforce↔assets (tool multipliers), workforce↔contracts (anchor elevated priority; move-completion un-suspend), workforce→topology (install/move completion mutates slot occupancy), construction→topology, topology↔assets (install/move touches both).
10. `WorkforceState` + work-order entity sketched concretely (per-job-kind typed payload union — move carries fromSlot/toSlot, etc.) so completion routing to topology/contracts/assets/construction is type-checked. Same for `EconomyState`.
11. **Design clarification (recorded, echoes into design spec when next edited)**: budget envelopes are FLEET-WIDE (one CFO budget; shares sum to 100% across the fleet); automated spend checks the fleet-wide category cap; repairs floor = max($3k, highest top-tier repair cost across owned sites). Economy declares the assets selector read this needs.

## Parallel-buildability fixes (parallel 1-8, contracts F7)
12. `ACTION_OWNER`/`EVENT_OWNER`/`domain-events.ts` reclassified as THE ongoing append-only shared touchpoint (not one-time freeze): per-domain grouped blocks (one region per domain, appends only within your region), Track-5 fast-review lane, no cross-region edits. "Zero-conflict" claim restated accurately.
13. Selector-body ownership follows domain ownership (Track 2 owns domains/power.ts AND selectors/power.ts); Track 5 owns only the barrel + SelectorBag composition.
14. Each domain track's FIRST deliverable (hours, fast-reviewed): complete state TS interface + one realistic hand-authored fixture. UI track's full-fidelity work (AssetLedger, ContractBoard, RoomScene) is sequenced after these land; day-1 UI work is shell/smoke scope. gameState.midgame.ts fixture is assembled from the domain-published fixtures.
15. Domain state interfaces are exported from the real domain file from day 1 (type-only initially); types.ts imports from real paths — no stub→real type swap ever.
16. `tick()` signature extended to carry TickContext (offlineRateMultiplier, target semantics); invariant stated: advanceContinuousAll leaves meta.tick == toTick−1 so the final increment lands on the due event. Catch-up §2.6 pseudocode updated to compose with the real signature.
17. Settle-depth doc: per-chain pattern table (which known cascades are same-tick settle vs next-tick selector polls). MAX_SETTLE_DEPTH stays 2; the thermal→assets→workforce chain is explicitly next-tick.
18. domain-events.ts churn expectation stated honestly (foundation ships the known set; additions follow resolution #12's protocol).
