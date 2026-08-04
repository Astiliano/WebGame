# Bot-sim assertion manifest (task-I5-brief.md, design §8.4)

1:1 enumeration of every design §8.4 assertion (the original bulleted list
plus the round-8 additions/restatements), with alpha-runnability status.
This table **is the spec** (task-I5-brief.md) — `tests/balance-sim/
assertions/*.test.ts` has exactly one file per row below (the two ⛔ rows
bundle multiple named sub-assertions; each sub-assertion still gets its own
file, per task-I5-brief.md's "files exist, `describe.todo` with gate reason").

| Assertion | Alpha-runnable? | Test file |
|---|---|---|
| margin-floor structural (revenue formula never yields negative margin across the multiplier table, including with an active anchor bonus, §5.1) | ✅ | `margin-floor.test.ts` |
| no runaway exponential (day-over-day revenue growth ratio bounded) | ✅ | `no-runaway-exponential.test.ts` |
| rep-vs-capacity bound (fill-able offers never starve owned capacity at current rep, §3.7) | ✅ | `rep-vs-capacity.test.ts` |
| day 0–11 cash floor ≥$4k (loaded scenario) | ✅ | `day0-11-cash-floor.test.ts` |
| saturation-day bound (day 14–18 / +3) | ✅ (AC1/G1 + capacity ceiling all real) — **see Finding 1: fails in practice, G1 unreachable** | `saturation-day-bound.test.ts` |
| tier-window-organic G1 (greedy-ROI buys first G1 in the day 5–7 window) | ✅ — **see Finding 1: fails in practice, G1 unreachable** | `tier-window-organic-g1.test.ts` |
| daily check-ins out-earn 3-day gaps (§3.2) | ✅ | `daily-checkins-beat-3-day-gaps.test.ts` |
| unlucky-run rep recovery (2–3 hazard-driven breaches in week 1 still recover to anchor-eligible rep within a bounded window, §3.7) | ✅ | `unlucky-run-rep-recovery.test.ts` |
| lease-and-abandon nets worse (habitual speculative lease/abandon vs. planning, §5.3) | ✅ | `lease-and-abandon-nets-worse.test.ts` |
| packing-band 3–10× (naive vs. pattern-aware placement revenue-per-MW, §2) | ✅ — mechanism real, effect real and reproducible (~1.2–1.7×), but **see Finding 2: the literal 3–10× figure does not reproduce with real board-generated offers** | `packing-band.test.ts` |
| no-beat-gap >5–6 days anywhere pre-Fleet-Command (§2) | ⛔ gated: the full pacing-table span (day 0–36, through Fleet Command) needs construction (site build, room build), network (fiber links), and the second-site flow — all no-op stubs through alpha (arch §9.1 module table). Alpha's own reachable beats (day 0–18ish, starter site only) are too short a sub-span to meaningfully assert a "gap" bound against a beat list that's mostly Beta/1.0-only content. | `no-beat-gap-5-6-days.test.ts` |
| tier-window-organic G2→L1 (§8.4 round-8) | ⛔ gated: G2/L1 unlock is reached (per the design's own bot-sim) only via a G1→G2 in-place swap forced by site-1 saturation, which itself requires G1 ownership — blocked transitively by the same G1-unreachable gap (Finding 1), and G2/L1 tier gating has the identical "no unlock code path" problem G1 has (confirmed by the same grep sweep). | `tier-window-organic-g2-l1.test.ts` |
| total-to-Fleet-Command (day 31 greedy-ROI / day 33 fixed-queue target) | ⛔ gated: Fleet Command's prerequisites (Orchestration + second site + first fiber link, §5.1) need `network`/`construction` real domains — stubs through alpha. | `total-to-fleet-command.test.ts` |
| anchor-beat window (3★ rep crossed day 12–15, anchor signed within a 3-day board lag) | ⛔ gated: `anchor.sign`/`anchor.renew` (contracts.ts) are real and unit-tested, but per contract-deltas.md are explicitly "UI-withheld in alpha" — reachable via direct `apply()` in a sim, BUT the board's own 3-day "anchor offer surfaces" lag the design bakes into this specific window is a scripted narrative beat (§2's trace), not a real board-generation mechanic (`generateHashedOffer`/`guaranteedFillableOffer`, contracts.ts, never generates an `anchor: true` offer — `Offer.anchor`'s own comment: "board never generates anchor offers in alpha UI scope"). The window bound can't be measured against a board event that doesn't exist. | `anchor-beat-window.test.ts` |
| anchor-slot fill-within-window (board's guaranteed-offer floor fills the anchor slot within a bounded window, across seeds, 2nd/3rd sites too) | ⛔ gated: same root cause as anchor-beat-window (no real anchor-offer board generation) plus 2nd/3rd sites (Beta/1.0, `room.build`/`site` unlock stubs). | `anchor-slot-fill.test.ts` |
| anchor-renewal-reachable-organically (§5.1 round-8: G2+ pair required for the 4★ bonus step, reached via organic G1→G2 saturation swap) | ⛔ gated: `anchor.renew`'s reducer logic and gating (weakest-pair-tier, rep-star ceiling) are real and unit-tested — the ACTION itself is alpha-reachable — but "organically" per the design's own bot-sim means *forced by G1→G2 saturation swap*, which is blocked by Finding 1 (no G1 unlock path), so there is no G2+ anchor pair to ever reach in an alpha-only run. | `anchor-renewal-reachable-organically.test.ts` |
| anchor-rack offline-failure containment (a single anchor-rack failure during an unstaffed window must not cascade into contract cancellation on a Signals-tier site) | ⛔ gated: requires a signed anchor contract to exist to test containment around it — same root cause as anchor-beat-window (no real board-generated anchor offer path) and, structurally, an anchor pair is normally G1+ dedicated racks, which alpha CAN sign via direct `apply()` (bypassing the board) — but "Signals-tier, staffed site" + "unstaffed window" scenario construction depends on the away-report/catch-up hazard-rolling path for assets (real) interacting with workforce staffing windows in ways this task's runtime budget (<3 min) can't afford to explore properly alongside the other 16 files; deferred with the rest of the anchor-window family for a dedicated follow-up. | `anchor-rack-offline-containment.test.ts` |

## Finding 1 (CRITICAL — blocks 2 ✅ rows outright, and transitively blocks a 3rd ⛔ row)

**`AssetsState.unlockedTiers` is hardcoded to `['AC1']` for the entire life
of any save — no action, event, tick body, or UI dispatch anywhere in
`src/` ever adds a tier to it.** Confirmed via a full-repo grep sweep and
direct reading of `assets.ts`, `contracts.ts`, `progression.ts`, `verdigris.ts`,
and every `src/ui/*.tsx` file: `unlockedTiers` is written in exactly one
place at runtime — `initialAssetsState()`'s literal `['AC1']` — and read in
exactly one other place, `applyRackPurchase`'s gate check
(`if (!state.unlockedTiers.includes(action.tier)) return { state, events: [] };`),
which silently no-ops any `rack.purchase` action for `tier !== 'AC1'`.

This is not a tuning gap (`balance.ts` coefficients) — it's a missing
*mechanism*. The design doc (§3.6) lists G1/G2/L1 in a tier table but never
specifies what unlocks them (no cash threshold, milestone, or Verdigris-tier
linkage is stated anywhere in §3.6, §3.10, or §5.1); `task-T1.3-brief.md`'s
own comment on the field (`// ['AC1'] at start; G1 unlock is a purchase-gate
flag`) and `task-T1.4-brief.md`'s Produces list both stop at "rejected — a
no-op — when tier isn't in unlockedTiers" with no companion write path
specified. This reads as a genuine scope gap in Track 1's interface/reducer
tasks (T1.3/T1.4), not a deliberate, documented deferral — flagging for the
orchestrator to route to a design decision (what SHOULD unlock a tier?) and
a follow-up implementation task, not something this task invents a
mechanism for on its own authority.

**Per this task's own instruction ("BE HONEST... don't loosen an assertion
to pass without flagging")**: `tier-window-organic-g1.test.ts` and
`saturation-day-bound.test.ts` assert the REAL, unweakened behavior a
rational greedy-ROI policy would produce (attempt the ROI-optimal G1
purchase; hit the real capacity/feed ceiling) and are wrapped in
`test.fails(...)` — vitest's "this is expected to keep failing" primitive —
so the suite stays green (per this task's own "gates green... must pass
now" requirement) while the assertion body itself is never watered down.
Un-skip / convert to a plain `test(...)` the moment a G1-unlock mechanism
lands. `tier-window-organic-g2-l1.test.ts` (⛔, transitively blocked) notes
the same root cause.

## Finding 2 (moderate — a design-target miss, not a missing mechanism)

**`packing-band.test.ts`'s literal "3-10x" figure does not reproduce with
real board-generated offers.** The packing MECHANISM itself is real and the
effect is real and positive (measured ~1.2-1.7x, reproducibly, with the
live `generateHashedOffer` generator and a deliberately scarce offer pool)
— but the root cause of the gap is structural, not a missing feature:
`ratePerHourCents = maxDrawMW × BALANCE.powerRateCentsPerMWh ×
tierMultiplier(requiredTier)` (contracts.ts) means any two offers of the
SAME tier have IDENTICAL revenue-per-MW — only `maxDrawMW` varies the
total, never the density. The only per-offer value-density variance left
for a packing strategy to exploit is `computeSlots` (1-3, independently
hashed) against `maxDrawMW` (a continuous 20%-80%-of-tier-max hash roll),
which tops out well short of a 3-10x spread once averaged over a realistic
offer mix. A genuine 3-10x band would need either much wider per-offer
value variance within a tier (a `balance.ts`/generator tuning change — a
legitimate one-file PR per this task's own "tuning `balance.hazard`/`board`
coefficients is expected here" allowance, task-I5-brief.md — but a product
decision about the generator's variance, not something this task invents
unilaterally) or cross-tier mixing (blocked by Finding 1). Per this task's
"BE HONEST" instruction, the literal 3-10x claim is wrapped in
`test.fails(...)`; the real, smaller, reproducible effect is asserted
plainly (not loosened, not hidden) in the same file.
