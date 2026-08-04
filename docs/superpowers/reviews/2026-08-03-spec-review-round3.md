# Spec Review Round 3 — Findings & Binding Resolutions

Five parallel reviews of Revision 3: fun (verdict no, 4 MAJOR), systems (no; 2 BLOCKER, 4 MAJOR, 3 MINOR), UX (no; 5 MAJOR, 2 MINOR), pacing (no; 2 BLOCKER, 3 MAJOR — new lens), resolution audit (ZERO REGRESSIONS — all 68 prior resolutions intact). All prior resolutions remain binding. Resolutions below are binding on Revision 4.

## Pacing (new lens) → resolutions

1. **[BLOCKER] No economy numbers; starter tier can be negative-margin** → Adopt **revenue-as-function-of-draw**: `revenue/hr = drawShare_MW × $80/MWh × marginMultiplier(archetype, tier)`. Multipliers: Research/Batch@AC1 1.8×; Batch/Inference@G1 2.0×; @G2 2.2×; @L1 2.4×; Training +10–15% over Inference at same tier. balance.ts holds the multiplier table; negative margin becomes impossible by construction. Fill remaining missing numbers in balance table: starting cash **$25k**; EV2 **$6k/site**, Signals **$18k/site**, Orchestration **$45k/site** (pacing-table-consistent); row fit-out **$4k**, row breaker **12 MW**; room lease **$150/day** starter class; hire cost **$2k** + salary **$400/day** tech baseline; site build **$150k**; fiber link **$25k** + fit-out work order. (All tunable; these seed the pacing curve.)
2. **[MAJOR] AC1→G1 cliff** → G1 repriced **$30k → $21k** (~2.6× jump, bridgeable in 5–7 days from 2 AC1 racks' margin).
3. **[BLOCKER] Founder solo-offline execution undefined** → The founder IS staff-of-one in the §4.7 offline dispatch queue: auto-executes queued work orders while away at **reduced effectiveness** (same skill/tools/travel-derived scaling as other staff, with a founder-fatigue modifier), so the first idle gaps progress work. Stated in §4.1 and §4.7.
4. **[MAJOR] Capacity-outpaces-reputation dead zone** → Bot-sim tracks reputation-vs-capacity-utilization as its own curve; board generation guarantees fill-able (if smaller) offers exist for owned capacity at current rep — anchor tenants stay rep-gated, baseline demand does not starve.
5. **[MAJOR] Idle-vs-active lever** → Stated design target: pattern-complementary hand-packing yields 3–10× revenue-per-MW-of-breaker-capacity vs naive/auto packing; bot-sim asserts the band via naive-bot vs optimal-bot comparison. Manual-reset trip risk remains but is no longer the only differential.
6. **Adopt the target pacing table** (first-revenue@5min … Fleet Command@~15 active hr / day 21–25) into the spec as §2 content, and add pacing assertions 1–4 + 6 (tier windows across seeds; no >5–6-day gap between beats pre-Orchestration; margin-floor structural check; rep-vs-capacity bound; packing band) to the bot-sim contract in §8.4.

## Fun round 3 → resolutions

7. **[MAJOR] Auto-router re-automates late game** → Fleet Command auto-router only auto-places offers below a size/value threshold AND within envelopes; significant contracts always require manual Fleet Command placement (router provides ranked suggestions with reasons). Threshold in balance.ts.
8. **[MAJOR] Envelopes set-and-forget** → Envelopes are **shares of trailing 30-day revenue** (player allocates percentages, recomputed monthly with a re-allocation prompt), not absolute numbers. Fleet growth naturally forces periodic re-allocation; raising a share is a real tradeoff against other categories summing to 100%.
9. **[MAJOR] Refresh queue busywork** → Refresh queue IS a saved filtered view inside the asset registry, inheriting bulk-select/bulk-action tooling. Stated explicitly.
10. **[MAJOR] Uncapped SLA-breach rep loss** → Per-event reputation-loss cap unified with the abandonment cap; bot-sim asserts an unlucky-but-well-run site (2–3 hazard breaches week 1) recovers to anchor-eligible rep within a bounded number of in-game days.

## Systems round 3 → resolutions

11. **[BLOCKER] Tutorial contract illegal on AC1** → AC1's restriction redefined realistically: **CPU workloads only — CPU-inference, CPU-batch, research**. Alpha's two archetypes (Inference, Batch) each have CPU-class variants legal on AC1; GPU-class contracts require G1+. Tutorial starter contract = small CPU-inference offer. (Real-world accurate: plenty of inference runs on CPU.)
12. **[BLOCKER] Alpha cites Orchestration-only auto-maintenance** → §9.1 corrected: alpha's offline spend = **founder-executed reactive repairs, envelope-capped** (consistent with resolution #3). No auto-maintenance until Orchestration (Beta).
13. **[MAJOR] Facility feed overdraw undefined** → Two rules: (a) commissioning a cooling unit that would exceed facility feed capacity is hard-blocked at install time; (b) if runtime facility draw exceeds capacity anyway (degradation edge cases), cooling units throttle proportionally (reduced heat rejection → rooms heat up) with an alert — never silent, never a breaker trip on the IT side.
14. **[MAJOR] Ladder vs alpha move scope** → Alpha rack moves = **within-site** (in-room AND cross-room); only cross-SITE moves are Beta. Ladder and phasing now agree.
15. **[MAJOR] Parts freight source** → Central regional supplier; parts orders are freight shipments reusing the §3.3 freight cost/time model; optional auto-restock rule (Beta, off by default) is envelope-capped like all automated spend.
16. **[MAJOR] Event system unspecced** → Mechanical spec added: events are interval-based scheduled effects using hashed randomness, fully catch-up-compatible (same discipline as DR windows). Three archetypes: heat wave (site ambient-temp modifier → higher cooling load/heat stress for 6–24h), GPU glut (used-market resale prices −30–50% for days; refresh-queue opportunity), contract flood (board gains bonus offers for 24h). Frequency low (order of one event/site/week), all effects bounded, all visible in away report.
17. **[MINOR] §4.7 vs §5.4 wording** → Clarified: claiming/assignment logic identical online/offline; spend *authorization* differs (alerts online, hard ceilings offline).
18. **[MINOR] Dangling §9.5 reference** → Removed.
19. **[MINOR] Trial EV2 unparameterized** → Trial meter expires after **30 minutes of play** (or immediately on purchasing real EV2).

## UX round 3 → resolutions

20. **[MAJOR ×5] Missing UI homes** → §6/§8.2 gain named modules + shell placements: **StaffPanel** (left rail, appears at first-hire unlock), **FleetCommandPanel** (left rail entry at 1.0 unlock; also a center-stage state), **WorkOrderPanel** (site-wide queue view, right-rail tab; work orders are also a Table-view entity type), **refresh queue** = saved view within AssetLedger (per #9), **MapView** (center-stage state at multi-site unlock; fleet nav stays a tree, map is for geography/travel/links). Left rail names **BudgetPanel** and **AssetLedger** as distinct destinations (not "finances").
21. **Check-in surface** (root cause of the five) → New **Now Panel**: top of right rail, always visible, aggregating decisions-pending: blocked/idle work orders, envelope re-allocation prompts, refresh candidates count, expiring board offers, unacknowledged incidents. The 2-minute check-in reads Now Panel + alert strip and acts from there. This is the glanceable core-loop surface for pillar #1.
22. **[MINOR] Top bar disclosure exemption** → Stated: top-bar chrome (cash/power/PUE/rep/clock) is exempt from progressive disclosure; PUE chip appears with cooling system (alpha) as specced.

## Round-4 gate

Revision 4 = Revision 3 + these 22 resolutions applied inline. Round 4 re-reviews: fun, systems, UX, pacing (all must reach "satisfied: yes") + regression audit (must stay ZERO REGRESSIONS across all 90 accumulated resolutions).
