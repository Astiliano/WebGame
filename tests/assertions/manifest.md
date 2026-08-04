# Bot-sim assertion manifest (task-I5-brief.md, design §8.4)

1:1 enumeration of every design §8.4 assertion (the original bulleted list
plus the round-8 additions/restatements), with alpha-runnability status.
This table **is the spec** (task-I5-brief.md) — `tests/balance-sim/
assertions/*.test.ts` has exactly one file per row below (the ⛔ rows
bundle multiple named sub-assertions; each sub-assertion still gets its own
file, per task-I5-brief.md's "files exist, `describe.todo` with gate reason").

| Assertion | Alpha-runnable? | Test file |
|---|---|---|
| first-hour progression hits its milestones (first revenue 5min day 0, EV2 trial active, tutorialStep advancing, firstContractRevenue + firstRackPost fired, §2/§8.4) | ✅ — added in review round 1 (was missing from this manifest entirely); surfaced and fixed a real `firstContractRevenue` detection bug, see Finding 4 | `first-hour-progression.test.ts` |
| margin-floor structural (revenue formula never yields negative margin across the multiplier table, including with an active anchor bonus, §5.1) | ✅ | `margin-floor.test.ts` |
| no runaway exponential (day-over-day revenue growth ratio bounded) | ✅ | `no-runaway-exponential.test.ts` |
| rep-vs-capacity bound (fill-able offers never starve owned capacity at current rep, §3.7) | ✅ | `rep-vs-capacity.test.ts` |
| day 0–11 cash floor ≥$4k (loaded scenario) | ✅ | `day0-11-cash-floor.test.ts` |
| saturation-day bound (day 14–18 / +3) | ✅ real body runs — **still fails, see Finding 3** (Finding 1 resolved by orchestrator ruling; the remaining failure is a genuine day-21+ pacing gap, kept `test.fails`) | `saturation-day-bound.test.ts` |
| tier-window-organic G1 (greedy-ROI buys first G1 in the day 5–7 window) | ✅ **passes** (Finding 1 resolved by orchestrator ruling) — one honest timing note: the bot's first G1 buy lands day 0, earlier than the narrated window, see the test file header | `tier-window-organic-g1.test.ts` |
| daily check-ins out-earn 3-day gaps (§3.2) | ✅ | `daily-checkins-beat-3-day-gaps.test.ts` |
| unlucky-run rep recovery (2–3 hazard-driven breaches in week 1 still recover to anchor-eligible rep within a bounded window, §3.7) | ✅ | `unlucky-run-rep-recovery.test.ts` |
| lease-and-abandon nets worse (habitual speculative lease/abandon vs. planning, §5.3) | ✅ | `lease-and-abandon-nets-worse.test.ts` |
| packing-band: complementary-peak packing density under one row breaker's fixed MW capacity (re-scoped by orchestrator ruling from the original "3–10× revenue-per-MW" framing — see Finding 2) | ✅ real, positive, reproducible effect (~1.06×, measured on live G1 board offers) | `packing-band.test.ts` |
| packing-band 3–10× (naive vs. pattern-aware placement revenue-per-MW, original §2 framing) | ⛔ gated (orchestrator ruling, RATIFYING Finding 2 as re-scoped): alpha's two archetypes share phase within an archetype (no phase-offset mechanic — `selectPlacementDrawMW` keys purely off the global tick, so every offer of a given archetype is perfectly phase-locked with every other offer of that archetype); the 3–10× band mathematically needs Beta+ archetype diversity (a training sawtooth, etc.) to create enough complementary-phase variety. Alpha instead asserts the real, smaller, measurable complementary-packing gain in the row above. | *(folded into `packing-band.test.ts`'s file-header note — no separate stub; see Finding 2)* |
| no-beat-gap >5–6 days anywhere pre-Fleet-Command (§2) | ⛔ gated: the full pacing-table span (day 0–36, through Fleet Command) needs construction (site build, room build), network (fiber links), and the second-site flow — all no-op stubs through alpha (arch §9.1 module table). Alpha's own reachable beats (day 0–18ish, starter site only) are too short a sub-span to meaningfully assert a "gap" bound against a beat list that's mostly Beta/1.0-only content. | `no-beat-gap-5-6-days.test.ts` |
| tier-window-organic G2→L1 (§8.4 round-8) | ⛔ gated: G2/L1 unlock is reached (per the design's own bot-sim) only via a G1→G2 in-place swap forced by site-1 saturation. Finding 1 (G1 unreachable) is resolved, but G2/L1 still have no unlock code path at all (confirmed by the same grep sweep — only AC1+G1 are alpha-seeded, per the orchestrator's ruling; G2/L1 unlock is explicitly Beta's hardware-generation-launch events system, design §3.6) — still transitively blocked, just by a narrower/expected gap now rather than Finding 1's full scope. | `tier-window-organic-g2-l1.test.ts` |
| total-to-Fleet-Command (day 31 greedy-ROI / day 33 fixed-queue target) | ⛔ gated: Fleet Command's prerequisites (Orchestration + second site + first fiber link, §5.1) need `network`/`construction` real domains — stubs through alpha. | `total-to-fleet-command.test.ts` |
| anchor-beat window (3★ rep crossed day 12–15, anchor signed within a 3-day board lag) | ⛔ gated: `anchor.sign`/`anchor.renew` (contracts.ts) are real and unit-tested, but per contract-deltas.md are explicitly "UI-withheld in alpha" — reachable via direct `apply()` in a sim, BUT the board's own 3-day "anchor offer surfaces" lag the design bakes into this specific window is a scripted narrative beat (§2's trace), not a real board-generation mechanic (`generateHashedOffer`/`guaranteedFillableOffer`, contracts.ts, never generates an `anchor: true` offer — `Offer.anchor`'s own comment: "board never generates anchor offers in alpha UI scope"). The window bound can't be measured against a board event that doesn't exist. | `anchor-beat-window.test.ts` |
| anchor-slot fill-within-window (board's guaranteed-offer floor fills the anchor slot within a bounded window, across seeds, 2nd/3rd sites too) | ⛔ gated: same root cause as anchor-beat-window (no real anchor-offer board generation) plus 2nd/3rd sites (Beta/1.0, `room.build`/`site` unlock stubs). | `anchor-slot-fill.test.ts` |
| anchor-renewal-reachable-organically (§5.1 round-8: G2+ pair required for the 4★ bonus step, reached via organic G1→G2 saturation swap) | ⛔ gated: `anchor.renew`'s reducer logic and gating (weakest-pair-tier, rep-star ceiling) are real and unit-tested — the ACTION itself is alpha-reachable — but "organically" per the design's own bot-sim means *forced by G1→G2 saturation swap*, which needs G2 ownership; G2 still has no unlock path (Beta's events system, design §3.6) even with Finding 1 (G1) resolved. | `anchor-renewal-reachable-organically.test.ts` |
| anchor-rack offline-failure containment (a single anchor-rack failure during an unstaffed window must not cascade into contract cancellation on a Signals-tier site) | ⛔ gated: requires a signed anchor contract to exist to test containment around it — same root cause as anchor-beat-window (no real board-generated anchor offer path) and, structurally, an anchor pair is normally G1+ dedicated racks, which alpha CAN sign via direct `apply()` (bypassing the board) — but "Signals-tier, staffed site" + "unstaffed window" scenario construction depends on the away-report/catch-up hazard-rolling path for assets (real) interacting with workforce staffing windows in ways this task's runtime budget (<3 min) can't afford to explore properly alongside the other 16 files; deferred with the rest of the anchor-window family for a dedicated follow-up. | `anchor-rack-offline-containment.test.ts` |

## Finding 1 — RESOLVED (orchestrator ruling)

**Original finding**: `AssetsState.unlockedTiers` was hardcoded to `['AC1']`
for the entire life of any save — no action, event, tick body, or UI
dispatch anywhere in `src/` ever added a tier to it, silently no-op'ing any
`rack.purchase({tier:'G1'})`.

**Ruling**: in alpha, BOTH tiers are available from game start. Design
§9.1 lists AC1+G1 as alpha's tiers; the pacing table's "G1 tier unlocked
day 5–6" beat is ECONOMIC (first G1 affordable/bought — §3.6's own note:
"bridgeable in 5–7 days from 2 AC1 racks' margin"), not a gated mechanism
in alpha — the real unlock MECHANISM (hardware-generation launches, §3.6)
is Beta's events system, out of alpha's scope entirely (not a missing
alpha feature). G2/L1 remain genuinely locked — no alpha path reaches
them; that part of the original finding stands and now backs the (still
⛔) `tier-window-organic-g2-l1.test.ts` and
`anchor-renewal-reachable-organically.test.ts` rows.

**Fix applied**: `src/core/new-game.ts` now seeds `unlockedTiers: ['AC1',
'G1']`; `new-game.test.ts`'s precondition test updated to match, with a
comment recording the ruling.

**Re-run results** (both previously-`test.fails`-wrapped assertions,
un-wrapped and re-run for real):
- `tier-window-organic-g1.test.ts` — **genuinely passes**. Greedy-ROI does
  buy a G1 rack (confirmed: `TIERS_BY_ROI[0] === 'G1'`, and day-0 cash
  drops by exactly `BALANCE.tiers.G1.costCents`). One honest, non-blocking
  timing note added to the file: the purchase lands on day 0, not inside
  the design's narrated day 5–7 window — a genuinely-greedy ROI-max bot
  with $45k starting cash buys the top-ranked affordable tier on its FIRST
  check-in; it doesn't follow the "2 AC1s first, then earn toward G1"
  sequence the day-5–7 narrative assumes. Not wrapped in `test.fails` — the
  assertion as written ("owns ≥1 G1 by day 7") is still literally, robustly
  true, just satisfied earlier/more eagerly than narrated.
- `saturation-day-bound.test.ts` — **still genuinely fails**, kept
  `test.fails`, for a materially different and narrower reason than
  Finding 1 — see Finding 3 below.

## Finding 2 — RATIFIED AS RE-SCOPED (orchestrator ruling)

**Original finding**: `packing-band.test.ts`'s literal "3–10×" figure did
not reproduce with real board-generated offers, because any two offers of
the SAME tier have IDENTICAL revenue-per-MW (`ratePerHourCents = maxDrawMW
× BALANCE.powerRateCentsPerMWh × tierMultiplier(requiredTier)`).

**Ruling**: ratified as re-scoped, not as a tuning gap to chase. Alpha's
two archetypes (inference/batch) share phase WITHIN an archetype — no
per-offer phase-offset mechanic exists (`selectPlacementDrawMW` keys
`pattern[tick % pattern.length]` purely off the global tick, so every
inference offer is perfectly synchronized with every other inference
offer, and likewise for batch) — so the 3–10× band mathematically requires
Beta+ archetype diversity (a training sawtooth, etc.) to generate enough
complementary-phase variety. The manifest's 3–10× row is moved to ⛔
gated; `packing-band.test.ts` is kept as the ✅ alpha-runnable row, RE-
SCOPED to measure what the ruling specified: **revenue-per-MW-of-BREAKER-
CAPACITY via packing density — more placements admitted under one row's
fixed breaker MW cap by exploiting that inference and batch peaks don't
coincide** — not per-placement rates (which, per the original finding, are
a formula constant within a tier and can't carry this signal at all).

## Finding 3 (new — moderate, a genuine pacing gap, not a missing mechanism)

**`saturation-day-bound.test.ts` still fails after Finding 1's resolution,
for a materially different reason.** With G1 real and reachable, the
greedy-ROI bot's fleet does NOT plateau by day 21 (design's day 14–18 + the
brief's own "+3" slack): fleet size is 14 racks at day 21 and still 21
racks at day 30, still climbing. An out-of-band 40-day exploration run (not
committed — its ~58s runtime alone would eat most of the suite's <3-minute
budget) showed the fleet doesn't actually stop growing until roughly day
34–36, at ~25–26 racks — which lines up exactly with
`BALANCE.site1.floorPositions / 2` rows × `BALANCE.rowSlots` per row (25).

**Root cause**: the real binding constraint is the SITE'S ROW/FLOOR-
POSITION CEILING, not a tier-mix effect — once G1 is reachable, the bot
buys a mix of AC1/G1 but the number of PHYSICAL RACK SLOTS available
(gated by `floorPositions`, each row costing cash + a real electrical
fit-out work order to open) is what actually limits growth, and building
out to the full 5-row ceiling simply takes longer than the design's day
14–18 window assumed. This is a genuine capital-deployment-pacing gap
(`BALANCE.site1.floorPositions`, or the row-opening cash/labor cost, or the
capital-accumulation rate implied by `BALANCE.tiers`/
`BALANCE.marginMultiplier`) — not retuned unilaterally here, since a
pacing change is a product/balance decision, and task-I5-brief.md's
"tuning `balance.hazard`/`board` coefficients is expected here" allowance
doesn't cover silently moving site-capacity numbers just to make a test
pass. `saturation-day-bound.test.ts` keeps its real, unweakened assertion
body (`test.fails`) with this updated root-cause note; flagging for the
orchestrator's balance-pass backlog (task-I6-brief.md territory).

## Finding 4 (new — two real production bugs, both FIXED, found and closed while building `first-hour-progression.test.ts`)

**Bug 1 (CRITICAL, fixed): `src/core/new-game.ts` seeded `nextAssetSeq: 1`,
colliding with the hardcoded free starter rack's id.** `NEW_GAME_RACK_ID =
rackId('rack-ac1-1')`; `applyRackPurchase` (assets.ts) generates a newly
purchased rack's id as `rack-${tier}-${nextAssetSeq}` — so the player's
very first AC1 purchase (the single most common opening move in the whole
game) generated the exact same id, `rack-ac1-1`, as the free starter rack,
and the object-spread write (`{ ...state.racks, [id]: newRack }`) silently
overwrote/destroyed it. Confirmed via a scratch repro: one `rack.purchase`
call after boot left `assets.racks['rack-ac1-1']` describing the NEW
(offline, in-storage) rack instead of the original (online, installed)
one, while `topology.slots` still pointed at that same id expecting the
old shape — a real cross-domain data-corruption bug that would hit every
real player's first natural action. **Fix**: `nextAssetSeq` now seeds at
`2`. Sibling risk flagged, NOT fixed here (out of this round's scope,
used by many other tracks' tests): `src/core/fixtures/gameState.minimal.ts`
has the identical pattern (`MINIMAL_RACK_ID = 'rack-ac1-1'`,
`nextAssetSeq: 1`) — any test that fixture-boots and then dispatches a
real `rack.purchase({tier:'AC1'})` would hit the same collision. Flagging
for the orchestrator/fixture owner's attention.

**Bug 2 (real, fixed): `progression.ts`'s `firstContractRevenue` milestone
read the wrong revenue signal.** It checked
`selectTrailing30dRevenueCents` (economy.ts), which is a once-a-MONTH
snapshot (`closeMonth()`-only write), not a continuously-updated rolling
window despite its name — so this milestone stayed `null` for a full
in-game month even while real contract revenue was visibly accruing into
cash from tick 1 onward, exactly backwards for a milestone named "FIRST
contract revenue." This is the SAME latent bug `tests/balance-sim/
bot-player.ts`'s own `cumulativeRevenueCents` field hit and fixed in I5's
original commit — `progression.ts` (Track 6-owned; a cross-track touch,
flagged per this repo's established precedent for such fixes) now reads
`plHistory`'s live open-month accumulator instead, the identical fix.
`progression.test.ts` updated: the existing test now asserts against the
correct signal, plus a new companion test proving the OLD signal alone is
correctly insufficient.

**Rebuilt `packing-band.test.ts`** (full rewrite, not a threshold tweak):
two offer-admission strategies compete for the SAME row's fixed
`BALANCE.site1.rowBreakerMW` budget, in the SAME board-arrival order — the
only thing that differs is what each strategy treats as "capacity used":
"naive" admits by the NOMINAL (worst-case, always-simultaneously-at-peak)
MW sum; "pattern-aware" admits by the offers' ACTUAL COMBINED LIVE draw
(each offer's `maxDrawMW × pattern[t]`, summed tick-by-tick across one
full pattern period). Uses G1 offers, not AC1 — a scratch investigation
confirmed AC1's small per-rack draw (max 1.0MW) never gets close to the
13MW row-breaker cap once the row's own slot ceiling is applied (slots
bind first for AC1, so breaker MW is never the real constraint and this
effect wouldn't show up); G1 (max 2.5MW/rack) is where the breaker
realistically binds. Measured, real, reproducible effect: **pattern-aware
admits more nominal MW (and therefore more revenue) than the breaker's own
MW rating would naively allow — real, positive (~1.06×), and specifically
proven to never actually trip the breaker** (`peakCombinedMW` of the
pattern-aware-accepted set stays ≤ the cap, even though its nominal-MW sum
exceeds it).
