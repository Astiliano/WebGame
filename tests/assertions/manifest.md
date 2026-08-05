# Bot-sim assertion manifest (task-I5-brief.md, design §8.4)

1:1 enumeration of every design §8.4 assertion (the original bulleted list
plus the round-8 additions/restatements), with alpha-runnability status.
This table **is the spec** (task-I5-brief.md) — `tests/balance-sim/
assertions/*.test.ts` has exactly one file per row below (the ⛔ rows
bundle multiple named sub-assertions; each sub-assertion still gets its own
file, per task-I5-brief.md's "files exist, `describe.todo` with gate reason").

| Assertion | Alpha-runnable? | Test file |
|---|---|---|
| first-hour progression hits its milestones (first revenue 5min day 0, EV2 trial active, tutorialStep advancing, firstContractRevenue + firstRackPost fired, §2/§8.4) — extended through the first-hire beat (design §2: day 3-4, task-BI2-brief.md) | ✅ — added in review round 1 (was missing from this manifest entirely); surfaced and fixed a real `firstContractRevenue` detection bug, see Finding 4. Beta BI2 extended coverage through the day-3 first-hire beat (fixed-queue-policy.ts's own scripted hire), real and passing. | `first-hour-progression.test.ts` |
| margin-floor structural (revenue formula never yields negative margin across the multiplier table, including with an active anchor bonus, §5.1) | ✅ | `margin-floor.test.ts` |
| no runaway exponential (day-over-day revenue growth ratio bounded) | ✅ | `no-runaway-exponential.test.ts` |
| rep-vs-capacity bound (fill-able offers never starve owned capacity at current rep, §3.7) | ✅ | `rep-vs-capacity.test.ts` |
| day 0–11 cash floor ≥$4k (loaded scenario) | ✅ | `day0-11-cash-floor.test.ts` |
| saturation-day bound (design §8.4/§3.5.1, revised window) | ✅ **un-gated (task C0.1, 1.0 — design-table revision to measured reality, owner-ratified)**: §2's day 14-18(+3) window is retired; §2 now states the measured window directly (day 30-36 = measured day 33 ± 10%). A fresh re-run on this branch (RUN_DAYS=45) found the true plateau at day 33 (last purchase), holding flat through day 45 — earlier than the manifest's own prior prose (~day 40), confirming that prose had drifted and needed a fresh re-measurement, not a copy-forward. `test.fails` removed; the file now asserts the revised window directly, real and passing. | `saturation-day-bound.test.ts` |
| tier-window-organic G1 (greedy-ROI buys first G1 in the day 5–7 window) | ✅ **passes** (Finding 1 resolved by orchestrator ruling) — one honest timing note: the bot's first G1 buy lands day 0, earlier than the narrated window, see the test file header | `tier-window-organic-g1.test.ts` |
| daily check-ins out-earn 3-day gaps (§3.2) | ✅ | `daily-checkins-beat-3-day-gaps.test.ts` |
| unlucky-run rep recovery (2–3 hazard-driven breaches in week 1 still recover to anchor-eligible rep within a bounded window, §3.7) | ✅ | `unlucky-run-rep-recovery.test.ts` |
| lease-and-abandon nets worse (habitual speculative lease/abandon vs. planning, §5.3) | ✅ — Beta reconciliation fix wave (2026-08-05, see Finding 10): the day-11 final comparison (test 1) moved from `netWorthCents` to `operatingNetCents`, same capex-timing-immune metric test 2 already uses, after row.leaseOpen's $4,000 capex shifted the purchase-timing confound onto the window's own final day. | `lease-and-abandon-nets-worse.test.ts` |
| packing-band: complementary-peak packing density under one row breaker's fixed MW capacity (re-scoped by orchestrator ruling from the original "3–10× revenue-per-MW" framing — see Finding 2) | ✅ real, positive, reproducible effect (~1.06×, measured on live G1 board offers) — Beta BI2 re-assessed with the new 3-archetype board (training added), still ~1.10×, see Finding 7 | `packing-band.test.ts` |
| packing-band 3–10× (naive vs. pattern-aware placement revenue-per-MW, original §2 framing) | ⛔ still gated (Beta BI2 re-checked, RATIFYING Finding 2 again — see Finding 7): Beta's real training archetype (60-tick sawtooth, `BALANCE.patterns.training`) gives genuinely different phase-shape diversity, but the ratio is still ~1.10×, not 3-10× — same root cause as Finding 2 (same-tier offers have identical revenue-per-MW by formula construction, so the gain can only come from admitted nominal MW, never a higher-value mix). | *(folded into `packing-band.test.ts`'s file-header note — no separate stub; see Findings 2 and 7)* |
| no-beat-gap >5–6 days, day 0–22 (§2, revised) | ✅ un-gated (Beta BI2; fully un-gated task C0.1, 1.0; **"first consolidation trough" CLOSED by task C0.2, 1.0 — see Finding 12**), scoped to day 0–22 per task C0.1's brief (Fleet Command/second-site/L1 beats stay out of Beta 1.0 scope, global-constraints.md). Beat calendar as of task C0.2: day 0, 1, 3, 5, **9** (new), 13, 15, 21 — a real double-lease-charge bug fix in `catchup.ts`'s event-jump "due" branch (economy.ts's `daysCrossedIn`, task-C0.2-report.md) gave the policy more real cash sooner during offline catch-up, closing the day 5→13 gap to 4 days (day 5→9). The 6–10-day trough tolerance carve-out is removed; every consecutive beat pair now uses the same general 5–6-day bound, unwrapped, real, passing. | `no-beat-gap-5-6-days.test.ts` |
| tier-window-organic G1→G2 (§8.4 round-8, revised window) | ✅ un-gated (Beta BI2; **fully un-gated task C0.1, 1.0**) — mechanism is genuinely reachable (a real densification swap fires, unwrapped test) — **task C0.1 (1.0, design-table revision, owner-ratified)**: §2's day 19-22 window is retired; §2 now states the measured window directly (day 29-35 = measured day 32 ± 10%). A fresh re-run on this branch (RUN_DAYS=45) found the swap at day 32 — earlier than the manifest's own prior prose (~day 37), confirming that prose had drifted. G2/L1 are purchasable from game start in Beta (`new-game.ts` seeds `unlockedTiers: ALL_HARDWARE_TIERS`), so the alpha-era "no unlock path" blocker doesn't apply at all; `test.fails` removed, the file now asserts the revised window directly. | `tier-window-organic-g2-l1.test.ts` |
| total-to-Fleet-Command (day 31 greedy-ROI / day 33 fixed-queue target) | ⛔ still gated: Fleet Command's prerequisites (second site + first fiber link) need multi-site, explicitly out of Beta 1.0 scope (global-constraints.md: "multi-site/map/geography ... Fleet Command" stay 1.0-only) — not attempted this round. **task C0.1 note (1.0)**: §2's own table marks the Fleet Command beat and everything causally downstream of it (4★, second room/5★, anchor-renewed-4★, second site+fiber, L1) "pending — CI2 re-measures with 1.0 mechanics" rather than inventing day numbers; this row un-gates once CI2's multi-site mechanics let the bot-sim actually exercise it. | `total-to-fleet-command.test.ts` |
| anchor-beat window (3★ rep crossed, anchor signed — revised windows) | ✅ un-gated (Beta BI2; **fully un-gated task C0.1, 1.0**) — the mechanism is real: `anchor.sign` is genuinely dispatched by the policy once the board surfaces a real `anchor: true` offer (Beta B4.2's `updateAnchorOfferForSite`), no longer a scripted `apply()` bypass. **task C0.1 (1.0, design-table revision, owner-ratified)**: §2's day 12-15 (3★) and day 16-17 (anchor-signed, "3-day lag from crossing") windows are retired; §2 now states measured windows directly (3★: day 7-11 = measured day 9 ± 10%; anchor-signed: day 18-22 = measured day 20 ± 10%, an absolute window rather than a tight relative lag from 3★ — the true eligibility-to-signing lag is longer than the board's own 3-day surfacing constant, per Finding 6 below). A fresh re-run on this branch confirmed 3★ at day 9 and anchor-sign at day 20 (the manifest's prior prose, ~day 8/~day 22, had drifted slightly — within the revised tolerance either way). `test.fails` removed on both; the board's own 3-day offer-lag constant is still asserted separately as a domain fact, unchanged. | `anchor-beat-window.test.ts` |
| anchor-slot fill-within-window (board's guaranteed-offer floor fills the anchor slot within a bounded window, across seeds, 2nd/3rd sites too) | ✅ un-gated (Beta BI2), site 1 only — **real, genuinely passing** across 3 seeds (anchor signs within 30 days every time). 2nd/3rd-site coverage is explicitly out of Beta 1.0 scope (global-constraints.md: multi-site is 1.0-only) — not a gap, a scope boundary; this row's own wording ("a bounded window," no specific day range) is met without weakening. | `anchor-slot-fill.test.ts` |
| anchor-renewal-reachable-organically (§5.1 round-8: G2+ pair required for the 4★ bonus step, reached via organic G1→G2 saturation swap) | ⛔ still gated — **root cause changed entirely, see Finding 8** (a real Track-4-owned production bug, not a balance/policy question): no domain mechanism exists to change an already-signed anchor's dedicated placements to a new-tier rack (`Rack.tier` immutable, `Placement.rackId` append-only, and `contract.buyout` doesn't clear `anchorSlot` either, blocking even a buyout-and-resign workaround). Alpha's Finding 1 (G1 unreachable) is fully resolved and no longer the blocker. | `anchor-renewal-reachable-organically.test.ts` |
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

## Finding 5 (Beta BI2 — resolved differently than expected: a real capacity model exists, but a policy behavior gap was the actual blocker)

**Original finding (Finding 3, alpha)**: the site's ROW/FLOOR-POSITION
ceiling (~25-26 racks, day 34-36), not site-1's feed, was the real binding
constraint — because the alpha-era greedy-ROI policy never modeled feed
capacity as a purchase constraint at all.

**Investigation (BI2)**: confirmed every `BALANCE.site1` constant
(floorPositions, rowBreakerMW, stockFeedMW, feedUpgrade1/2,
rowBreakerUpgradeCents, l1RowBreakerUpgradeCents, coolingUnitCents) already
matches design §3.5.1's own stated round-8 table exactly, line by line —
there was no balance.ts value to retune. The domain layer ALSO never
enforces feed as a purchase gate (`feedCapacityMW` only ever feeds a live
brownout signal in `power.ts`; `applyRackPurchase`, assets.ts, has no
capacity check of any kind) — so the fix had to be entirely in the
policy's own decision logic, exactly the scope task-BI2-brief.md
authorizes ("extend the policies to Beta actions").

**Fix applied**: `greedy-roi-policy.ts` now computes nameplate (worst-case,
always-at-peak) site draw and compares it against `feedCapacityMW`
(`fitsFeed`) before every fresh purchase, and performs a real one-tier-step
densification swap (`densificationSwapActions`: resell an idle same-tier
rack, repurchase the next tier into the freed slot, upgrading the row's
breaker first if needed) once the top-ROI tier structurally can't fit —
the exact mechanism design §3.5.1 describes. A companion mechanism
(`swapReserveRackIds`) reserves one extra idle rack specifically as a swap
candidate, since a fully-utilized ("always fill every slot") fleet never
naturally has an idle rack to swap otherwise. Two real implementation bugs
were found and fixed along the way (both confirmed via scratch-
instrumented traces, not guessed):
  - The original "try every ROI-ranked tier in order, downgrading on any
    unaffordable/blocked tier" loop caused the bot to impulse-buy cheap
    AC1 every time G1 was a day or two out of cash reach, which
    self-defeatingly PREVENTS cash from ever crossing G1's own threshold
    (confirmed: fleet converged on an all-AC1 composition, nameplate draw
    stalled at 20MW/30MW by day 30, never remotely approaching the feed
    ceiling). Fixed: downgrade-on-affordability is now bootstrap-phase-only
    (fleet < 7 racks); an established fleet only ever waits for its single
    top-ranked tier, falling back to a lower tier or a densification swap
    only on a genuine CAPACITY block (feed/floor), never a cash one.
  - The swap's own fallback-tier purchase and the swap itself could both
    fire in the same check-in, each computed against the same stale `cash`
    snapshot independently — together overspending and pushing cash
    negative (confirmed: -$2,105.54 in one trace). Fixed: made the two
    mutually exclusive per check-in.

**Result**: the wall is now genuinely FEED-driven (fleet size at plateau
stays well under the 25-rack floor ceiling, proven in
`saturation-day-bound.test.ts`'s own sanity test) — the correct root cause
per §3.5.1 — and lands around day 30, a large improvement on alpha's day
34-36 but still short of the day-14-18(+3=21) target. The residual gap is
NOT reachable by further balance.ts/policy tuning alone (see Finding 6 for
why) — kept `test.fails` on the exact window in both
`saturation-day-bound.test.ts` and `tier-window-organic-g2-l1.test.ts`
(the G1→G2 swap is causally downstream of the same wall), with real,
unwrapped assertions for the parts that ARE genuinely fixed (mechanism
reachability, feed-not-floor root cause).

## Finding 6 (Beta BI2 — a real, bounded capital-accumulation-pacing gap, not a missing mechanism)

The anchor mechanic (design §5.1) requires 2 DEDICATED (0 assigned compute
slots) racks before eligibility even starts accruing. A bot that greedily
fills every rack's every slot with contract placements never has 2 idle
racks lying around for `anchor.sign` to find, so `greedy-roi-policy.ts`
reserves 2 qualifying racks from ordinary contract assignment
(`anchorReserveRackIds`) — a real revenue tax while it's in effect.

**Three staging strategies were tried, in order, and the failure modes of
the first two are recorded in `greedy-roi-policy.ts`'s own comment** (not
repeated in full here): (1) reserving both racks the instant they exist
starves a still-tiny 2-3-rack fleet of most of its revenue for two
weeks-plus, delaying the very reputation accrual the anchor depends on
(confirmed: a 14+ day fleet-growth stall); (2) buying 2 EXTRA
purpose-built racks instead of diverting existing ones sounds cleaner, but
while the growth pipeline is cash-starved early on, the "extra" racks end
up being the fleet's ONLY qualifying racks anyway, reintroducing failure
mode (1) under a different name (confirmed: the same stall reappeared).
The strategy that actually holds up (3): 1 rack reserved as soon as any
G1+ exists, the 2nd only once the fleet has grown to 5+ racks on its own —
bounds the tax to a modest fraction of capacity rather than a majority of
a still-tiny fleet.

Even with (3), the reservation's revenue tax is real and delays capital
accumulation enough that: the anchor signs ~day 22 (target: within a 3-day
lag of the design's day 12-15 window; observed 3★ crossing is ~day 8,
itself early relative to the design's window, likely because this
policy's opening-days pace outruns the design's own reference curve), and
the fixed-queue policy's own scripted day-5-7 "second G1" beat (design
§2's own table) isn't affordable that early — cash at day 7 is ~$9,573
against G1's ~$26k threshold (cost + reserve), a real ~$11.4k shortfall
confirmed via a scratch-instrumented trace, producing an 8-day gap between
the day-5 and day-13 scripted beats in `no-beat-gap-5-6-days.test.ts`.

**Assessment**: every `BALANCE` value driving this (starting cash, tier
costs, `marginMultiplier`, `powerRateCentsPerMWh`) already matches design
§5.1's own stated price list exactly — there is no tunable to silently
move without contradicting the spec (the exact honesty-rule line
task-BI2-brief.md draws). The gap is a genuine interaction between the
anchor's own dedication requirement and realistic early-game capital
accumulation that the design's own day-by-day table doesn't itemize as a
cost. Kept `test.fails` on the exact windows in
`anchor-beat-window.test.ts` and `no-beat-gap-5-6-days.test.ts`, with real,
unwrapped assertions proving the mechanisms themselves work (a real anchor
does get signed; every other beat gap in day 0-22 is within bound).

## Finding 7 (Beta BI2 — packing-band 3-10× re-checked with the real training archetype, ratio unchanged)

Beta added a real, board-generated `training` archetype (design §3.6/§8.4
round-8) with its own 60-tick sawtooth pattern (`BALANCE.patterns.training`)
— a genuinely different phase shape from inference's smooth curve and
batch's 15-on/15-off square wave, flagged by B4.1 as a possible source of
enough phase diversity to reach the original 3-10× band. Re-ran
`packing-band.test.ts`'s exact naive-vs-pattern-aware comparison with a
3-archetype pool (inference+batch+training, 238 real G1 board offers
collected over 20 days): the complementary-packing gain is still real but
stays modest — **~1.10×** (naive: 12 accepted, $2,162/hr; pattern-aware: 12
accepted, $2,386/hr) — nowhere near 3-10×. Root cause is unchanged from
Finding 2: same-tier offers have identical revenue-per-MW by formula
construction (`tierMultiplier(requiredTier)` times a fixed power rate), so
the achievable gain can only ever come from admitting more nominal MW via
non-coinciding peaks, never from a higher-value mix — training's different
phase shape doesn't change that ceiling. The 3-10× row stays ⛔ gated,
RATIFYING Finding 2 a second time under Beta's real archetype set.

## Finding 8 (Beta BI2 — new, real production bugs in contracts.ts, flagged for Track 4, out of this task's file scope to fix)

Found and root-caused while building the anchor-signing/renewal policy
logic (both confirmed via scratch-instrumented traces reading
`usedComputeSlotsOnRack`/`state.contracts.anchorSlot` directly, not
guessed):

1. **Anchor placement draw/compute-slot double-counting.** `anchor.sign`
   (applyAction's 'anchor.sign' case, contracts.ts) synthesizes ONE offer
   sized for the FULL 2-rack contract (`computeSlots: tierSpec.computeSlots
   * 2`, `maxDrawMW: tierSpec.maxDrawMW * 2`) and creates 2 placements that
   BOTH reference that same offer — so `usedComputeSlotsOnRack` and
   `selectPlacementDrawMW` each read the full 2-rack figure for EACH
   individual rack, not each rack's own single-rack half-share (confirmed:
   `usedComputeSlots` reads 8 on a 4-slot G1 rack immediately after
   signing). This overloads and trips the anchor's hosting row's breaker
   the moment the anchor signs, every time, in every trace observed —
   `greedy-roi-policy.ts`'s `breakerRecoveryActions` (escalating the row's
   breaker, then resetting) recovers it, but the recovery itself costs real
   capex and at least one day's downtime, a real, avoidable cost stacking
   on top of Finding 6's own capital-pacing gap. **Needs**: each anchor
   placement's own compute-slot/draw share should be the offer's PER-RACK
   value (half of the stored total), not the full contract total.

2. **`contract.buyout` doesn't clear `anchorSlot`.** Buying out an anchor
   contract (`applyAction`'s 'contract.buyout' case) closes the contract via
   `closeContract` but never touches `state.anchorSlot[siteId]` — so
   `anchor.sign`'s own "one slot per site" guard
   (`if ((state.anchorSlot[action.siteId] ?? null) !== null) return`)
   permanently rejects any attempt to sign a fresh anchor at that site for
   the rest of the run, contradicting `updateAnchorOfferForSite`'s own
   header comment ("a later buyout/cancellation starts a brand new
   eligibility episode"). This is what makes anchor-renewal-reachable-
   organically.test.ts's own gate (below) unworkable even via a
   buyout-and-resign policy workaround, not just an in-place upgrade.

Both bugs are real, `contracts.ts`-internal, Track-4-owned — out of this
task's `balance.ts`/policy-only file scope to fix. Combined with the
immutable-`Rack.tier`/append-only-`Placement.rackId` structural gap (see
`anchor-renewal-reachable-organically.test.ts`'s own header, and the
manifest row above), there is currently NO path — using only the
already-implemented action set — for a signed anchor's bonus step to ever
advance past its signing tier.

## Finding 9 (Beta final-review items 5/6 fix wave, 2026-08-05 — a new no-beat-gap violation, same pacing regime as Finding 6)

While implementing the Beta final-review's items 5 and 6 (`docs/superpowers/
reviews/beta-final-review.md` §E5, §C), item 6's `BALANCE.board.
maxLiveNonAnchorOffersPerSite` cap initially crowded out hashed-offer
variety (root cause: `guaranteedFillableOffer` was unconditional AND
counted toward the same cap it was exempt from gating, and its own TTL —
6 refresh cycles — is comparable to the cap itself, so it perpetually
consumed most of the cap budget), breaking 3 balance-sim assertions with
real bot policies (`day0-11-cash-floor.test.ts`, `saturation-day-bound.
test.ts`, `packing-band.test.ts` ×2). Fixed per an orchestrator decision:
`guaranteedFillableOffer` now generates only when no live offer (hashed or
guaranteed) already satisfies the same trivially-fillable shape it exists
to guarantee — the cap still counts it, so the reviewed steady-state math
(≤ cap + 1) still holds, just without the guaranteed offer perpetually
starving hashed variety.

The 3 broken assertions recovered cleanly with no changes to their own
bounds. A 4th, previously-unaffected assertion surfaced a genuinely NEW
gap as a side effect of the recovery: `no-beat-gap-5-6-days.test.ts`'s
`fixed-queue` trace now lands a real purchase at day 22 (it never did
before — confirmed via a baseline diff against the pre-fix-wave commit,
which shows the beat sequence topping out at day 15 within the 22-day
test window, no day-22 beat to even measure a gap against). The day-15→
day-22 gap is 7 days, one over the 5-6-day bound. Root cause: past day 15,
`fixed-queue-policy.ts`'s own comment documents its purchases as organic/
capacity-driven, explicitly outside design §2's scripted exact-day table —
the recovered offer variety let this policy's cash trajectory finally
afford a real purchase within the 22-day window for the first time, a
positive economic-recovery side effect landing 1 day outside a bound
calibrated against the pre-recovery baseline.

**Disposition (owner-ratified, same regime as Finding 6)**: per
`docs/superpowers/plans/2026-08-04-hyperscale-beta.md`'s Task BI3
owner-ratified ship decision 1 ("Pacing windows ship as-measured,
documented... the live `test.fails` detectors in `tests/balance-sim` keep
every window measured; closing them is a design-table revision scheduled
for 1.0's balance work"), this new gap joins the same disposition as
Finding 6's day-5→day-13 gap: kept `test.fails` in `no-beat-gap-5-6-
days.test.ts` (now two detectors, one per gap), bound UNCHANGED, policy
UNCHANGED — measured and documented, not closed.

## Finding 10 (Beta reconciliation fix wave, 2026-08-05 — Finding 9's gap closed by a later merge; a second confound re-surfaces in lease-and-abandon-nets-worse.test.ts)

Two independently-green fix waves — the board-offer-cap + guaranteed-offer
dedupe of Finding 9 above, and a separate growth-UI wave that wired
`row.leaseOpen` to a real `BALANCE.rowFitOutCents` ($4,000) capex charge
(finding A1 fix-now follow-on, see `saturation-day-bound.test.ts`'s own
manifest row) — merged together and were re-measured honestly rather than
assumed compatible:

1. **`no-beat-gap-5-6-days.test.ts`**: Finding 9's day-15→day-22 gap is
   GONE. The $4,000 row-open capex shifts `fixed-queue-policy.ts`'s cash
   trajectory just enough that the same organic G1 purchase Finding 9
   describes now lands on day 17 instead of day 22 — day15→day17 is 2
   days, comfortably inside the 5-6-day bound. Re-verified via a fresh
   trace dump (not assumed): the real beat calendar is now day 0, 1, 3, 5,
   13, 15, 17. Only Finding 6's original day-5→day-13 gap (8 days) remains
   a real violation; the file's pin/detector/manifest text above is
   updated to match. This is a genuine, if serendipitous, side effect of
   the merge — not a tuning change to either fix.

2. **`lease-and-abandon-nets-worse.test.ts`**: the SAME capex-purchase-
   timing confound `.superpowers/sdd/2026-08-04-hyperscale-beta/
   investigation-lease-dr.md` already diagnosed for test 2 (the monotonic
   operating-net-gap test) re-surfaced on test 1 (the single day-11 FINAL
   net-worth comparison), which that investigation had judged safe at day
   11 ("the purchase-timing noise has fully resolved either way"). With
   the $4,000 row-open capex also drawing down cash, baseline's 7th-rack
   purchase now lands exactly ON day 11 instead of day 10 — squarely on
   the window's own final-comparison day — so baseline's day-11
   `netWorthCents` transiently reads lower than churn's purely from the
   fresh rack's 50%-book-value haircut, even though churn is genuinely
   worse off operationally (confirmed: baseline's `operatingNetCents`,
   2,587,147, is strictly greater than churn's, 2,482,147, at day 11 — the
   lease-fee drain never reversed). Applied the same established remedy as
   test 2, consistently: test 1 now asserts `operatingNetCents` instead of
   `netWorthCents`. Not a threshold tweak — the metric swap isolates the
   exact claim the test already makes, using a field the domain already
   tracks for this purpose, same as investigation-lease-dr.md's original
   recommended fix for test 2.

3. **`tests/e2e/hire-build-return.spec.ts`**: initially appeared to fail
   (the "Open Row" control's `data-testid` missing from the DOM entirely).
   Root-caused as a test-environment artifact, not an app or test bug: a
   stale `vite preview` server from before this merge was still listening
   on port 4173, and `playwright.config.ts`'s `reuseExistingServer:
   !process.env.CI` reused it without rebuilding, so the suite ran against
   pre-merge UI code that never had row-leasing wired in at all. Killing
   the stale server and letting Playwright rebuild fixed it with zero
   source changes — the spec passes clean against a fresh build.

## Finding 11 (task C0.1, 1.0 — design pacing-table revision, owner-ratified; a currency check found the manifest's own prose had drifted)

Per `docs/superpowers/plans/2026-08-04-hyperscale-beta.md`'s Task BI3
owner-ratified ship decision 1 ("Pacing windows ship as-measured,
documented... closing them is a design-table revision scheduled for 1.0's
balance work"), this task revised design §2's pacing table to the measured
Beta reality and un-wrapped all four pacing-family `test.fails` detectors
(`saturation-day-bound.test.ts`, `tier-window-organic-g2-l1.test.ts`,
`anchor-beat-window.test.ts` ×2, `no-beat-gap-5-6-days.test.ts`) into
passing assertions of the revised windows. Per the task's own brief, both
bot policies were re-run fresh on this branch (`RUN_DAYS=45`) before
touching any window, to confirm the manifest's *own prior prose* was still
current — it was not:

| Beat (greedy-ROI) | Manifest's prior prose | This re-run (branch `v3-1.0`) |
|---|---|---|
| 3★ rep crossed | ~day 8 | day 9 |
| Anchor signed | ~day 22 | day 20 |
| G1→G2 densification swap | ~day 37 | day 32 |
| Fleet-growth plateau (last purchase) | ~day 40 | day 33 |

None of this reflects a balance regression on this branch — no
`balance.ts`, policy, or domain file was touched by this task, and a
same-branch, same-seed re-run of the exact prior test bodies (before any
edit) reproduced the SAME pass/fail shape (10 real passes, 5 `test.fails`)
the manifest already recorded, just with different day counts written into
the surrounding prose.

**Root-caused mechanism (via `git log`/`git merge-base`, not guessed):** the
day-40/day-37 prose was written in `b9b8f30` (`test(balance-sim): extend
saturation-day-bound's observation window 35->45 days`, 2026-08-05
00:35:09) and `14f500f` (the anchor-fix commit that set
`tier-window-organic-g2-l1.test.ts`'s day-37/day-33 figures) — both on the
`worktree-agent-a6518f18f78b07a70` side branch (confirmed:
`git merge-base --is-ancestor b729851 b9b8f30` → NO, same for `14f500f`).
That branch never contained `b729851` ("fix(contracts): cap board-offer
accumulation per site") or `5fd1821` ("fix(contracts): stop crowding out
board variety with the guaranteed offer") — the two board-dynamics fixes
that landed on the OTHER side of the same fork (off `8ee8819`). The two
branches merged at `ce543cd`
(`Merge branch 'worktree-agent-a6518f18f78b07a70' into v2-beta`,
2026-08-05 00:35:58, parents `d89419a` + `b9b8f30`). `eae30b3`
("reconcile board-offer-cap + row.leaseOpen-capex fix-wave interaction",
2026-08-05 00:52:52) DID reconcile the merge's interaction — but its own
diff (`git show --stat eae30b3`) touches only `no-beat-gap-5-6-days.test.ts`,
`lease-and-abandon-nets-worse.test.ts`, and the manifest; it never re-ran
`saturation-day-bound.test.ts`, `tier-window-organic-g2-l1.test.ts`, or
`anchor-beat-window.test.ts` against the merged state. Those three files'
prose (plus `anchor-beat-window.test.ts`'s day-8/day-22 figures, written
even earlier at `01ebac2`, which also predates the fork) simply never got
a post-merge re-measurement — a real, one-time reconciliation gap, not a
recurring drift pattern, and not evidence anything else needs re-checking:
`git log --oneline ce543cd..HEAD` (before this task's own commit) is
`8f0b217 542f6aa eabae13 ed0971d bff2420 eae30b3` — every one of those
five commits besides `eae30b3` itself touches only `docs/superpowers/**`
(confirmed via `git show --stat` on each: `bff2420` adds
`beta-final-review.md`, `ed0971d` adds `BETA-FOLLOWUPS.md`, `eabae13` adds
the 1.0 plan + its 3 review docs, `542f6aa` amends the 1.0 plan + adds a
round-2 review doc — zero `src/`, zero `tests/` changes across all four).
No other unreconciled interaction is pending.

This is exactly the same "hand-transcribed snapshot silently drifts from
the executable source of truth" failure mode this task's design-doc
revision also retires the old hire-schedule table for (see design.md §2's
new "Measured-trace provenance note") — except here the snapshot wasn't
hand-transcribed, it was measured pre-merge and never re-measured post-merge.

**Reproducibility check (this task, post-fix):** greedy-ROI was re-run
twice more from a clean process each time (`npx vitest run` invoked fresh,
not a shared watch process), independent of the runs that produced the
table above. All four figures were bit-for-bit identical across all 4 runs
(the original measurement + 2 fresh re-runs, one of which was itself run
twice within-process as an extra check): 3★ day 9, anchor-signed day 20,
G1→G2 swap day 32, last purchase day 33, final fleet 17 — every run,
matching the deterministic seed `runBotSim` uses. No number moved.

**Tolerance rule applied uniformly** (stated once here, applied identically
in the design doc, all four test files, and the table above): revised
window = `measured day ± 10%` (rounded to the nearest whole day), with a
floor of `± 2` days so no window collapses to a single day at small values.
Applied to the four re-measured figures above (using THIS re-run's values,
not the stale prose): 3★ day 9 → day 7–11; anchor-signed day 20 → day
18–22; G1→G2 swap day 32 → day 29–35; plateau day 33 → day 30–36. The same
rule applied to the day 5→13 "first consolidation trough" gap (measured 8
days, unchanged from the manifest's prior figure — this one had NOT
drifted) gives a 6–10-day tolerance band.

**Scope discipline**: rows causally downstream of the revised G2/saturation
timing (Reputation 4★, second room/5★, anchor-renewed-4★, second site +
fiber, Fleet Command, L1 tier unlocked) are marked "pending — CI2
re-measures with 1.0 mechanics" in the design doc rather than assigned
invented numbers — neither bot policy drives a second-site or fiber-link
action yet (confirmed absent from this task's fresh trace), so there is no
measured value to derive a window from, and guessing one would repeat the
exact mistake this revision fixes. This mirrors the task brief's own
explicit instruction for the Fleet Command beat, generalized to the whole
causally-downstream tail. `anchor-renewal-reachable-organically.test.ts`
stays ⛔ gated, unchanged (a structural mechanism gap, Finding 8 — deferred
to C4.3 per BI3 decision 2, a different family from the four pacing rows
this task closes).

## Finding 12 (task C0.2, 1.0 — a real double-lease-charge bug fix closes the "first consolidation trough" Finding 11 named)

While wiring `nextScheduledEventTick`'s new day-boundary candidate
(economy.ts scaffold B, task-C0.2-brief.md), a throwaway reproduction
proved `catchup.ts`'s event-jump loop's "due" branch was double-charging
daily lease/salary whenever a scheduled candidate's real firing tick was
itself a day boundary — true of EVERY month-boundary jump (30 days is
always day-aligned) even before this task, and would have become true of
nearly every catch-up jump once the day-boundary candidate landed, since
that candidate's whole point is to make the loop stop exactly at each day
boundary. Root cause: `advanceContinuousAll(fromTick, toTick - 1)` is
always immediately followed by a discrete `tick()` call whose `ctx.tick`
is that SAME `toTick - 1` — `daysCrossedIn`'s old inclusive-of-`toTick`
convention folded that boundary's charge once, then the discrete `tick()`
call's own `ctx.tick % TICKS_PER_DAY === 0` check applied it a second time.
Fixed by making `daysCrossedIn` exclusive of `toTick` (matching
`exactRevenueCentsOverRange`'s existing `[fromTick, toTick)` convention in
the same file) — verified via a direct reproduction: a real `catchUp()`
spanning a month boundary with an active leased room charged 2x the
correct lease amount before the fix, exactly the correct amount after.

**Consequence for `fixedQueuePolicy`'s bot-sim trace**: `bot-player.ts`
checks in across exactly the multi-day gaps this bug affected
(`checkinIntervalDays`), so every prior trace was silently over-taxed
during offline catch-up. With the bug fixed, the policy has more real cash
sooner — a new beat (day 9, `verdigris.purchaseTier`) now fits inside what
Finding 11 named the "first consolidation trough" (day 5→13), closing it
to 4 days (day 5→9), comfortably inside the general 6-day bound.
`no-beat-gap-5-6-days.test.ts`'s `TROUGH_*` special-case is removed —
re-verified via a fresh `RUN_DAYS=45` trace on this branch (full
beat-by-beat printout in task-C0.2-report.md).

**Known residual gap (documented, not fixed, out of C0.2's scope):**
`economy.ts`'s `nextScheduledEventTick` doc comment (the "KNOWN RESIDUAL
GAP" section) records a narrower, separate coincidence — a candidate's
real firing tick landing exactly on `catchup.ts`'s own bucket-edge/72h-cap/
budget cutoff — where the event-jump loop's `>` comparison still defers to
continuous-only draining, occasionally under-charging one day's lease by a
narrow, bounded, self-correcting amount (never double-charging). A general
fix requires comparing a candidate's real firing tick (not its "+1"'d
form) against `noEventSpanEnd` in `catchup.ts`, which was tried and
reverted — it regressed the exact 72h-cap and exact-`awaySeconds`
invariants several OTHER domains' tests depend on (`catchup.test.ts`'s 72h
cap test, `catchup-perf.test.ts`, `contracts.test.ts`'s anchor-lag
catch-up test, `power-catchup.test.ts`'s tod-pricing exactness test — all
four failed by exactly 1 tick with the broader fix in place). Flagged for
a dedicated follow-up task, not attempted again here.

**Flagged for the design doc's own narrative** (out of this task's file
scope — `design.md` §2's "first consolidation trough" prose, written by
task C0.1, is not touched by C0.2): the trough it names no longer exists
under corrected economics. The design-doc owner should decide whether to
retire that naming or reinterpret it, the same "measured reality" judgment
call C0.1 itself established as the governing process for this table.
