# Round 7 — Independent Pacing Rebuild: Findings & Round-8 Mandate

Independent day-indexed rebuild (two bot policies, script-based) of Revision 6/7 pacing. Anchor lens satisfied (see -round7-anchor.md); pacing NOT satisfied. Findings and binding round-8 mandate:

## Findings
1. **[BLOCKER] Tier ROI inversion (root cause)**: margin/day per $1k capex — AC1 $134, G1 $160, G2 $72, L1 $51. G1 is the game's best deal; with cheap expansion (row $4k, lease $150/day), a rational player stacks G1 indefinitely. Fixed-queue bot misses beats by 9-18 days; greedy-ROI bot hits near-term beats but NEVER buys G2/L1. The escalation ladder is not economically enforced.
2. **[BLOCKER] Day 0-11 razor-thin**: honest reconstruction bottoms at $205 on day 9 (room build); any second unscripted repair in days 5-11 goes negative.
3. **[MAJOR] Anchor beat convergence**: day 12-13 bundles rep-crossing + offer-fill-lag + 2-free-G1-racks; any one late cascades.
4. **[MINOR] Model unauditable**: hire-schedule/fleet-count assumptions not published in spec.

## Round-8 mandate (binding; designer has number authority within these shapes)
1. **Saturation forces densification**: starter site gets hard capacity ceilings — utility feed max (after all upgrades), room-position count, floor slots per room — sized so a G1-stacking player saturates site 1 ~day 14-18. Beyond that, growth within the site REQUIRES denser tiers (G2/L1 = more revenue per slot/MW under binding space+feed constraints); the alternative is the second site ($150k + build timer). This is the real hyperscaler dynamic and the Factorio bottleneck→redesign loop; it makes the escalation ladder economically real rather than aspirational. G2/L1 multipliers unchanged (no ROI paper-over).
2. **Demand-pull complement**: 4★/5★ anchor RENEWALS (voluntary, larger bonus steps) require G2+/L1 anchor racks respectively — grandfathering intact (no forced refresh; renewal is the player's call).
3. **Day 0-11 buffer**: starting cash $40k → **$45k**; spec states the buffer absorbs ~2 unscripted alpha-tier repairs; min-cash across day 0-11 must model ≥ $4k.
4. **Deterministic reputation accrual**: rep = points per clean contract-day served (SLA-clean), thresholds per star tier — predictable 3★ timing; anchor beat widened to day 12-15.
5. **Publish model assumptions**: hire schedule and fleet-count-per-beat curve inline (§2 or §8.4) so third parties can audit the pacing claims.
6. **Verification standard (hard gate)**: the round-8 designer must prove the amended curve with BOTH bot policies — fixed-queue AND greedy-ROI. Greedy-ROI must ORGANICALLY buy G2 by ~day 19-21 (saturation-driven, not scripted), all named beats land in-window under the 30% haircut case, and min cash stays ≥ $2k after day 2. §8.4's tier-window assertion is restated to test ORGANIC (ROI-driven) play, not scripted purchases.
