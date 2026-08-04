# Spec Review Round 4 — Findings & Binding Resolutions

Five verifiers on Revision 4. Regression audit: ZERO REGRESSIONS (all 90 prior resolutions intact). All round-3 resolutions verified present with teeth. New findings are emergent interactions between round-3 changes. Resolutions below are binding on Revision 5.

1. **[BLOCKER — systems+fun, independently] Inference@AC1 margin multiplier undefined** (the tutorial's own first contract) → The AC1 multiplier row applies tier-wide: **all CPU-class archetypes @ AC1 (CPU-inference, CPU-batch, Research-CPU) → 1.8×**. Stated as an explicit table row.
2. **[BLOCKER — pacing] Day-1-2 beats cash-infeasible** ($56k capex due vs $25k start; early revenue ceiling ~$3k/2 days; buying racks ahead of contracts is cash-negative) → Three-part fix: **starting cash $25k → $40k**; **Signals beat retimed day 2 → day 3-4**; **"starter row filled" redefined as 3 active racks (starter + 2 purchased) day 2-3**. Early capex becomes EV2 $6k + 2×AC1 $16k + Signals $18k = $40k against $40k start + 2-3 days of ramp revenue — feasible with buffer. Later beats unchanged pending re-verification.
3. **[MAJOR — fun] Envelope %-of-trailing-revenue near-zero at game start, blocking founder offline repairs** → Envelope caps get absolute floors: `cap = max(share × trailing30dRevenue, categoryFloor)`. Floors seeded in balance.ts: repairs/maintenance **$2k**, all other categories **$1k**. Floors make the early-game bootstrap explicit; shares dominate once revenue ramps.
4. **[MAJOR — pacing] G2 $90k @ day 12-14 still ~$13-18k short after front-load fix** → Not repriced blind: round-5 pacing verifier re-runs the full curve with resolutions #2/#3 applied and either confirms the beat or names the number (fallback pre-authorized: G2 → $75k, or beat → day 14-16, whichever the math prefers). Spec carries the beat as "day 12-15 (pending bot-sim confirmation)".
5. **[MINOR — pacing] Room purchase/build constants missing** → Added: starter-class room purchase **$27k** (anchors §5.2's 180-leased-days rule at $150/day); room build **$16k** (60% of purchase) + construction timer.
6. **[MINOR — fun] Founder-fatigue modifier unparameterized** → Seeded: founder executes offline work orders at **0.5× effectiveness** (balance.ts).
7. **[MINOR — ux] Now Panel acknowledge model undefined** → Items auto-clear when the underlying condition resolves; incident items are acknowledgeable (moves them to alert history); every item type supports snooze (1 hour or until next session). Acknowledging never resolves the underlying issue — it's read-state only.
8. **[MINOR — ux] Now Panel refresh-count source vacuous in alpha** → Now Panel item sources obey progressive disclosure: the refresh-queue count item appears only when hardware generations unlock (Beta).
9. **[MINOR — ux] MapView accessibility unbound** → MapView is interactive at 1.0 (fiber builds, staff reassignment); it is explicitly bound to the accessibility floor: every map-initiated action must also be achievable from a keyboard-accessible list/table surface.
10. **[EDITORIAL — systems] "research" vs "Research-CPU" naming** → Unified as "Research-CPU" everywhere.

## Round-5 gate

Revision 5 = Revision 4 + these 10 resolutions. Round 5: pacing re-runs the full feasibility curve (with authority to settle G2 per #4); fun/systems/ux verify their items; auditor re-checks all ~100 resolutions. All lenses must report satisfied.
