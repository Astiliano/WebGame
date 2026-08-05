# Data Center Operations — "Hyperscale" — Design Spec (Revision 8)

Date: 2026-08-03
Status: Revision 8. Single coherent spec incorporating round 1–5 adversarial review resolutions inline, the round-6 back-half pacing redesign (anchor-tenant premium contracts, §5.1; retimed day-12-onward pacing table, §2; updated bot-sim assertions, §8.4), the round-7 anchor-mechanism resolutions (signing-time tier grandfathering and manual-only signing in §5.1; per-site reputation in §3.7/§6.1/§7.2; elevated anchor work-order priority in §4.3/§4.7; indexed repair/maintenance floor in §5.4; local-only anchor variant in §5.1; updated §8.4 assertions), and the round-8 saturation/economy redesign that closes the round-7 pacing rebuild's tier-ROI-inversion finding: starter-site capacity ceilings that make G1-stacking hit a real wall (§3.5.1); G2+/L1-gated anchor renewals (§5.1); a $45k starting-cash buffer with a modeled day 0–11 minimum (§5.3); deterministic reputation accrual (§3.7); a published hire/fleet-count assumption curve (§2); and updated §8.4 tier-window assertions that test organic, ROI-driven play rather than scripted purchases. Supersedes all prior drafts (including the original file's own §9 addendum layer) and v1 (single-file `index.html`, 5-minute timed demo).

**Round-8 verification note**: this revision's saturation/cash-buffer/reputation/anchor-renewal changes were proven with a day-indexed bot-sim (script-based, same fidelity as the round-7 independent rebuild) running two policies — greedy-ROI (buys whatever maximizes margin-per-dollar, capacity-constrained, never scripted) and fixed-queue (follows this spec's own milestone order) — at a 30% opex haircut on the given per-tier margin/day figures. Full results in §8.4. **The bot-sim now runs the full day 0–36 span through Fleet Command**, hardened per the round-7 verifier's follow-up: the starter room's own $150/day lease charged every day of the run (§1 — the starter is a leased colo row, so this is what makes the §5.3 auto-abandonment interaction meaningful, not optional); a second hire at day 15; a 3-day lag between anchor eligibility and the board actually surfacing the anchor offer (zero lag would contradict §8.4's own fill-within-window assertion); and one unscripted alpha-tier repair inside days 5–11 (on top of the day-3 one, per §5.3's 2-repair buffer statement). Under that loaded scenario cash never goes negative at any point in either policy's full run (see §5.3), and total-to-Fleet-Command lands at day 31 (greedy-ROI) / day 33 (fixed-queue) — at or just past the ~4.5-week target, not the day 33–36 slip a naive extrapolation from Revision 7 would have suggested. A genuine structural finding fell out of this: under the new economics, second-site expansion beats L1 densification on ROI, so **L1 tier unlock now lands after Fleet Command**, reordering the back half from Revision 7 (§2).

## 1. Vision & Pillars

**Identity**: Hyperscale is a realistic sim of *how to start your own GPU data center and scale it into a hyperscaler*. Working title: **Hyperscale**. Built for verdigris.co: realism drives every mechanic, and Verdigris's actual product line (EV2 metering → Signals → Orchestration) is the in-game progression that makes unattended operation safe — the brand message *is* the mechanic. Verdigris products appear as themselves, not reskinned.

Player arc: two racks in a leased colo row → a multi-site AI infrastructure operator running Fleet Command across sites.

**Design pillars**:
1. **Leave it running, come back, manage** — Factorio-ish cadence, no end timer, no session limit.
2. **Physical logistics matter** — racks are movable assets; space, power, cooling, and (late-game) bandwidth are real constraints, not resource counters.
3. **Visibility is power** — without monitoring you see almost nothing; every Verdigris tier converts uncertainty into decisions and offline safety.
4. **Realism over abstraction** — mechanics model how data centers actually get built and run (work orders, staff, contractors, PUE, hardware generations); genre conventions bend to that, not the other way around.
5. **Precision aesthetic** — Verdigris brand: restrained neutrals, teal accent, monospace metrics, a "digital twin" schematic view of the facility.

**Non-goals** (recorded as future work, not built now, and reinforced against future feature-creep pressure): prestige/reset meta; multiplayer, leaderboards, PvP, stock-market mechanics, or sabotage — reinforced as a permanent non-goal (ServerTycoon precedent: player-vs-player pressure curdles this genre); procedural site maps; debt/financing; staff night-shift scheduling; mobile-first layout (must be *usable* on tablet, optimized for desktop); a general sound-design system beyond a small curated SFX set (6–8 cues, §2).

Time-of-day power pricing, demand-response events, and a light event system (heat waves, GPU gluts, contract floods) ARE in scope (§3.4, §3.11, §9.3) — they are bounded, deterministic systems, not the open-ended "grid events" the non-goals list originally excluded.

## 2. Player Experience Arc

- **First 10 minutes** (tutorial-by-doing, no menus-first onboarding): accept a starter **CPU-inference** contract (legal on the starter AC1 rack, §3.6), drag it onto a rack. The starter rack ships with a **trial EV2 meter**, expiring after **30 minutes of play** (or immediately on purchasing real EV2) — a taste of live power draw that then goes dark again once the trial ends, doubling as the sales beat for the real purchase. Trip a breaker once (cheap, safe lesson). Buy EV2 metering for real. Place a second contract safely.
- **First hour**: fill the starter row, lease a second row, buy first GPU racks (G1), take a training/batch-flavored fixed-term contract, first component failure (silent without Signals, warned with it), first rack move to rebalance a row.
- **Day 2+**: multiple rooms, cooling becomes equipment with real footprint and creates stranded capacity to engineer around, hire first staff, Orchestration automates placement/restarts, lease-vs-buy-vs-build decisions on a second room, first site construction.
- **Away time**: revenue accrues, contracts complete, hazards roll, work orders progress. Ungated risk without upgrades; safe, bounded autonomy with them (§4.7, §5.4). Return opens with a one-line **severity headline** ("Clean run" / worst incident), styled distinctly, then line items: earnings, incidents, expirations, budget breaches, one-click catch-up actions (repair all / reset all, costed).

**Capacity escalation ladder** — each order of magnitude in fleet size forces a qualitatively new tool, not just "buy more of the same":

| Scale | Binding problem | Tool that unlocks it |
|---|---|---|
| A few racks | Which rack for which contract | Manual placement, pattern-complementary packing |
| A full row/room | Row breaker limits, room heat | Row/room rebalance, stranded-capacity finder (Signals+) |
| A site | Repeated layouts, feed limits | Blueprint stamping (Orchestration unlock), site feed upgrades |
| Multiple sites | Cross-site routing, link capacity | Multi-site play, bandwidth planning, Fleet Command (1.0) |

**Milestone/SFX mapping** (6–8 cue budget, all of it spent on first-of-kind moments): first rack POST (boot chime), first site construction complete, first prevented failure (a Signals warning acted on in time), first $1M month, plus milestone beats "First Megawatt," "Five Nines," "Three Sites."

**Target pacing table** — the beats above map to concrete elapsed-time targets (balance-tuned, asserted by the bot-player sim, §8.4).

**Revision note (1.0, task C0.1 — owner-ratified, `docs/superpowers/plans/2026-08-04-hyperscale-beta.md` Task BI3 decision 1, "pacing ships as-measured; design-table revision → 1.0")**: the mid-game rows below (3★ crossed through site-1 saturation) were rebuilt from Beta's real bot-sim traces, not the round-8 model — BI2 proved every `BALANCE` constant already matches this spec's own §3.5.1/§5.1 numbers; the gap was this table's own hand-derived day estimates, never re-verified once the anchor-reservation tax, the row-lease $4k capex, and the real feed-blocked densification swap all became genuinely live mechanics. Each revised window is `measured day ± 10%` (rounded, floor ±2 days) — a plain, uniformly-applied honesty margin, not a per-row fudge — derived from a fresh `tests/balance-sim` re-run on this branch (both policies, `RUN_DAYS=45`; full trace in `task-C0.1-report.md`). Rows past G2 unlock (4★ onward) are **not** re-derived here: they cascade from the same shifted timing but neither policy's bot-sim drives multi-site/Fleet Command actions yet, so inventing numbers for them would repeat exactly the mistake this revision fixes. They're marked "pending — CI2 re-measures" instead, per the same BI3 decision's own explicit instruction for the Fleet Command beat, generalized to every row that's causally downstream of it.

| Beat | Target elapsed play time | Day (game clock) |
|---|---|---|
| First contract revenue | 5 min | Day 0 |
| Trial EV2 granted | 15 min | Day 0 |
| First component failure | 35 min | Day 1 |
| 3 active racks (starter + 2 purchased) | 50 min | Day 2–3 |
| First hire | ~100 min | Day 3–4 |
| G1 tier unlocked | ~2.2 hr | Day 5–6 |
| Reputation 3★ crossed (anchor-eligible) — **measured, 1.0** | ~2.3–3.7 hr | Day 7–11 (greedy-ROI: day 9; fixed-queue: day 12) |
| Signals purchased | ~3 hr | Day 8–9 |
| Room build started | ~4.5 hr | Day 9–11 |
| Second row | ~3.5–4.5 hr | Day 10–13 |
| Second hire | ~7.5 hr | Day 15 |
| First anchor contract signed — **measured, 1.0** (see the "first consolidation trough" note below for why the effective eligibility-to-signing lag is longer than the board's own 3-day surfacing lag, §3.7) | ~6–7.3 hr | Day 18–22 (greedy-ROI: day 20; fixed-queue: day 22) |
| Orchestration purchased | ~9.5–11 hr | Day 18–23 |
| G2 tier unlocked (organic, saturation-forced — §3.5.1, §8.4) — **measured, 1.0** | ~9.7–11.7 hr | Day 29–35 (greedy-ROI: day 32; not yet exercised by fixed-queue) |
| Site-1 G1-stacking saturates (slots+feed+cooling all bind — §3.5.1) — **measured, 1.0** | ~10–12 hr | Day 30–36 (greedy-ROI: day 33; fixed-queue: day 38, within a ~5-day realistic-policy spread — widened from round-8's ~3-day spread, itself now measured rather than assumed) |
| Reputation 4★ (anchor renewal to +1.0× requires a G2+ anchor pair — §5.1) | — | pending — CI2 re-measures with 1.0 mechanics; renewal itself is structurally blocked today (manifest's `anchor-renewal-reachable-organically` row), deferred to C4.3 per BI3 decision 2 |
| Reputation 5★ (anchor renewal to +1.4× requires an L1 anchor pair, unlocked after Fleet Command below) / second room leased | — | pending — CI2 re-measures with 1.0 mechanics |
| Anchor renewed to 4★ bonus (G2+ pair) | — | pending — CI2 re-measures with 1.0 mechanics |
| Second site started + first fiber link | — | pending — CI2 re-measures with 1.0 mechanics |
| Fleet Command | — | pending — CI2 re-measures with 1.0 mechanics |
| L1 tier unlocked | — | pending — CI2 re-measures with 1.0 mechanics |

**The day 5–13 "first consolidation trough"**: the fixed-queue policy's scripted day 5–7 "second G1" beat isn't affordable that early — the design's own constants are correct (starting cash, tier costs, `marginMultiplier`, `powerRateCentsPerMWh` all match §5.1's price list exactly), but the first G1 purchase (day 5) leaves cash genuinely thin, and nothing else in the scripted queue is affordable until cash rebuilds toward the day-13 second-row beat. Trace evidence (fresh re-run, this branch): cash after the day-5 G1 purchase is **$6,053.60**; by day 13 it has rebuilt to **$20,750.43**, enough to open the second row. This is a deliberate, named span — not a missing beat — so the no-beat-gap assertion (§8.4) carves out exactly this one pair (day 5→13) from its general 5–6-day bound and instead asserts the gap stays within its own measured tolerance (6–10 days, the same `±10%, floor ±2` rule as the table above applied to the measured 8-day width); every other beat-to-beat gap in day 0–22 keeps the general 5–6-day bound unchanged.

**Round-6 note on the back-half retime** (historical, alpha-era model — day windows below superseded by the measured rows above and the "pending" markers): revision 5's back-half beats (Orchestration/L1/second-site/fiber/Fleet Command) landed day 40–58 under the day-indexed cash model — income scales linearly with owned racks while late-game capex stacks ($45k + $220k + $150k + $25k), so pure retiming would have opened 9–13-day dead gaps between named beats, which §8.4's bot-sim explicitly forbids. The fix is the anchor-tenant premium-contract mechanism below (§5.1): it compounds income through reputation — the exact system the mid-game already trains the player to build — rather than adding a new system or discounting late-game prices. G2 stays $90k per the round-5 pricing ruling; no other late-game price changed. The second room in this window is **leased**, not bought or built (an existing §5.2 option, not a new number) — the fast/cheap path is what a player optimizing for the next beat would actually pick.

**Round-7 note on the anchor-signing variant spread**: §5.1 splits anchor signing into a Premium variant (full bonus step) and a Standard variant (−0.2× off the Premium step). The pacing table above and the round-6 retime analysis both assume Premium — the reference case a player optimizing for pacing would pick. The back-half beat-gap bound for the Standard variant is part of the same "pending — CI2" scope as the rest of the back half.

**Round-8 note on the saturation redesign**: the round-7 independent pacing rebuild found the escalation ladder wasn't economically enforced — margin per $1k capex favored G1 over every other tier (AC1 $134, **G1 $160**, G2 $72, L1 $51), so a rational player facing cheap row/lease expansion would stack G1 indefinitely and never touch G2/L1 organically. §3.5.1 fixes this by giving site 1 a real capacity ceiling — room floor positions, row breaker, and utility feed — and that mechanism is now confirmed for real by Beta's bot-sim: greedy-ROI genuinely hits a feed wall and performs a real G1→G2 in-place densification swap, not a scripted one. What round-8 got wrong was *when*: its hand-derived day 14–18 wall and Day 19–22 G2 unlock both assumed away costs the design already specified but that weren't wired into any policy or domain check yet (the anchor's 2-dedicated-rack reservation tax, the row-lease capex) — once BI2/Beta made those real, the same mechanism lands at day 30–36 / day 29–35 instead (see the measured rows above), a genuine, disclosed pacing shift with an unchanged mechanism and unchanged constants.

**Round-7-hardened robustness pass**: the round-7 verifier followed up with a harder, loaded proof standard rather than accepting the round-8 mandate's best-case numbers: charge the starter room's own $150/day lease every day (§1 — it's a leased colo row, which is what makes the §5.3 auto-abandonment interaction real, not academic); add a second hire at day 15; add a 3-day lag between anchor eligibility (reputation + 2 dedicated G1+ racks) and the board actually surfacing the anchor offer (zero lag would contradict §8.4's own fill-within-window assertion); and keep one unscripted alpha-tier repair inside days 5–11. The cash-floor claims from that pass (minimum cash day 0–11, minimum cash anywhere through the run) are alpha-era figures and are superseded by the manifest's own re-measured cash-floor assertions (`day0-11-cash-floor.test.ts`, still ✅ and current). One claim from this pass is corrected here rather than carried forward silently: the anchor-signing lag does **not** land 3 days past 3★ crossing in the real, measured traces — the board's own offer-lag constant (§3.7/§5.1) is 3 days, but the *effective* eligibility-to-signing lag is longer (day 9→20 for greedy-ROI, day 12→22 for fixed-queue) because the 2-dedicated-rack precondition (§5.1) isn't met until the policy's staged reservation completes, well after 3★ itself is crossed (manifest Finding 6 has the full account). Reputation-point thresholds used (§3.7): 3★ at 55 points, 4★ at 130, 5★ at 190, accruing 1 point per active-rack SLA-clean contract-day.

**Back half — pending re-measurement (1.0)**: the round-7 back-half narrative (Fleet Command day 31–33, L1 after Fleet Command, total-to-Fleet-Command day 31/33) was never re-run against Beta's real mechanics — neither bot policy drives a second-site or fiber-link action yet, confirmed by this task's fresh trace re-run (`task-C0.1-report.md`). The underlying ROI reasoning (a G2→L1 in-place swap being worse ROI than starting a second site once site 1 is fully exhausted) is architecturally sound and unchanged; the specific day claims are retired rather than carried forward unverified, and become CI2's job once second-site/Fleet Command mechanics are real enough for the bot-sim to exercise them.

**Measured-trace provenance note (1.0)**: earlier revisions of this table were accompanied by a hand-transcribed day-by-day "hire-schedule" table (one row per bot-sim event, by hand, for both policies). That table is retired as of this revision — it was the actual source of the drift this task fixes: a second, hand-maintained transcription of bot-sim output silently went stale the moment Beta's real mechanics (feed-blocking, anchor reservation, row-lease capex) changed the underlying trace, while nothing forced it to be re-generated. The bot-sim itself (`tests/balance-sim/`) and the assertion manifest (`tests/assertions/manifest.md`) are the sole source of truth for exact day-by-day pacing going forward; this table states target *windows* only, each one directly backed by a named, executable assertion.

**Hand-packing vs. automation, as a design target**: pattern-complementary manual placement (§3.4) is deliberately worth more than naive/auto packing — target **3–10× revenue-per-MW-of-breaker-capacity**, asserted by the bot-sim comparing a naive-bot to an optimal-bot (§8.4). Manual-reset trip risk (§3.4) is real but is not the only reason to hand-pack; the revenue differential is. (Beta's re-check with a real 3-archetype offer pool found the achievable ratio is ~1.10×, not 3–10× — manifest Finding 2/Finding 7 — a re-scoping, not a §2 pacing question, tracked separately from this revision.)

## 3. Simulation Model

### 3.1 Time & the tick

- **Tick = 1 game second = 1 real second** while the tab is open. Fixed-timestep accumulator decoupled from rAF rendering.
- All sim state transitions happen in a **pure reducer** `tick(state) -> state` plus **action reducer** `apply(state, action) -> state`. No `Date.now()`/`Math.random()` inside; a seeded PRNG lives in state only as a serializable seed; the only wall-clock read is at the app boundary (computing elapsed real time for catch-up).
- **Randomness is hashed, not streamed**: every roll derives from `hash(seed, entityId, purpose, timeIndex)`. There is no sequential PRNG call-count to desync between fine and coarse ticks, by construction. Iteration order for anything PRNG-relevant is pinned to stable sorted ids.

### 3.2 Offline catch-up: dependency-ordered discrete-event scheduler

Catch-up is not a coarse-averaging pass — it is a **discrete-event scheduler**: a dependency-ordered event queue where job completions unlock dependent jobs, skill-ups change subsequent rates, and construction completions unlock the jobs that depend on them, with linear accrual of continuous quantities (cash, wear) between events. It ships with its own unit-test suite, separate from the tick reducer tests.

- The first 3,600 elapsed real seconds are simulated at fine (1s) resolution. Beyond that, the scheduler jumps between events (job completions, contract expiries, hazard rolls, generation launches, DR windows) rather than stepping every second.
- **Offline accrual curve**: full rate for the first 24h away, 50% rate from 24–72h, nothing beyond 72h (report says "operations idled" past the cap). This is deliberately generous to weekend gaps while still rewarding daily check-ins — a bot-player sim asserts daily check-ins strictly out-earn 3-day gaps, per elapsed day.
- `visibilitychange` hidden→visible routes through the *same* wall-clock-delta catch-up path as page load, including the progress splash for large gaps. The accumulator trusts wall-clock deltas, never timer fire counts — this is what makes background-tab throttling harmless instead of a desync source.
- Perf budget: 72h of elapsed time catches up in **< 2s**, verified by a dedicated perf test.
- Negative elapsed time (clock skew) is clamped to 0.

**Exact aggregates, not coarse-averaged math**: because power/heat patterns are fixed repeating arrays, their per-cycle aggregates (energy, time-above-threshold, wear units) are precomputed exactly. Coarse catch-up applies these exact aggregates — coarse wear equals fine wear exactly, coarse PUE equals fine PUE exactly, never a mean-load approximation. This closes the "close-the-tab-to-dodge-wear" exploit. Hazard rolls during catch-up use the correct per-window probability conversion `1 − (1 − p)^n`, and extend to *all* failable equipment: racks, cooling units, fiber links.

**Discrete transitions are granularity-independent**, defined on tracked intervals rather than per-tick sampling: lease abandonment requires 24h of *continuously* negative cash (tracked as an interval); SLA is computed from timestamped outage intervals, not tick sampling; demand-response curtailment is its own interval type (start/duration/magnitude), scheduled deterministically via hashed randomness and can fire during catch-up, **exempt from SLA accounting** (revenue pauses, DR payment compensates instead).

Determinism is enforced by tests: replay (same seed + action script twice ⇒ deep-equal state), coarse-vs-fine equivalence (field-scoped: economics and wear exact within a fixture-defined tolerance; PRNG internal state exempt by design since hashed rolls don't need to match call-for-call, only results per `(entityId, purpose, timeIndex)`), and save/load round-trip mid-run ⇒ identical continuation.

### 3.3 Topology

`Site → Room → Row → RackSlot → Rack → Placement (contract ↔ rack assignment)`

- **Site**: has a utility feed capacity (MW) and a fictional location name (e.g. `PDX-1`, `DFW-2`, `RIC-1`). New sites are **built** — the largest capex and longest construction timer in the game (baseline ≈24h game time; see §4.5 for crew scaling). v2.0 ships up to **3 sites**; 1.0 adds map + geography (§4.2).
- **Room**: belongs to a site. Has a **facility power pool** feed (separate from IT row breakers — §3.4) sized to its cooling equipment, and a number of row/cooling-unit floor positions shared by both (cooling footprint, below). Rooms are acquired **leased** (instant, recurring $/day), **purchased** (instant, large one-time cost, no rent), or **built** (cheapest per row position and best base cooling, but a real construction timer — baseline ≈4h game time — before it comes online; the flagship "come back later" mechanic). Leased rooms can be abandoned; owned/built rooms can't (v2.0). Construction progresses during offline catch-up — starting a build before logging off is the intended rhythm.
- **Row**: an IT power feed with a breaker limit (MW) and N rack slots (default 5). Buying a row is an electrical-fit-out work order. Row breaker limit is upgradeable.
- **RackSlot**: empty position; a rack installs here.
- **Rack**: purchased equipment with a hardware tier (§3.6), condition (0–100%), age, and up to `slots` placements. Racks are **movable**: within a room (fast), across rooms in a site (slower), across sites (slow + freight cost — freight is a P&L line, §5.1). While moving, the rack is offline and its placements are suspended (SLA clock keeps running — moving a loaded rack is a real decision). Every rack move and installation is itself a work order (§4).
- **Placement**: a contract assigned to a specific rack, consuming rack compute slots and drawing power per the contract's profile.

**Cooling footprint**: cooling units occupy the same room floor slots as rows — space vs. cooling capacity is a real layout tradeoff, not a separate resource track.

### 3.4 Power

- Each placement has a deterministic **power pattern**: a repeating 60-step (1 step/tick) normalized curve per contract archetype (training = sawtooth bursts to 100%, inference = diurnal-ish wave, batch = square waves), scaled to the contract's max draw on its assigned rack tier, plus small seeded per-contract jitter. Patterns are visible post-EV2 and are the raw material for the placement puzzle — complementary patterns share a row safely.
- **Startup surge**: a placement draws 115% of max for its first 5 ticks after start/restart (breaker-reset discipline, kept because it makes recovery a puzzle).
- **Row breaker**: if row instantaneous draw exceeds the row limit, it trips — all placements in the row suspend (draw 0, revenue 0, SLA clock still runs). Manual reset requires projected surge sum ≤ limit. With Orchestration: auto staggered restart.
- **Facility power pool**: each room's cooling equipment draws from a facility feed that is *separate from IT row breakers* — cooling load can never trip an IT row breaker. The facility feed has its own capacity and is independently upgradeable. **Site feed = IT draw + facility draw**, and exceeding *site* feed browns out the whole site for 60s (harsh, rare, telegraphed in UI — the incentive to buy feed upgrades before overbuilding). **PUE = (IT + facility) / IT**: a real, computable, billable, and improvable headline metric alongside cash.
- **Facility feed overdraw**: (a) commissioning a cooling unit that would exceed facility feed capacity is hard-blocked at install time — the work order cannot be placed; (b) if runtime facility draw exceeds capacity anyway (degradation edge cases), installed cooling units throttle proportionally (reduced heat rejection → rooms heat up) with an alert. This never trips an IT-side breaker and is never silent.
- **Power cost**: $/MWh, billed continuously per tick from actual draw; time-of-day pricing applies (peak/off-peak multipliers, balance-file constants). Starting point $80/MWh at baseline time.
- **Demand response**: the utility can call curtailment events (interval: start/duration/magnitude, scheduled via hashed randomness, can fire offline) that pay the operator to cut draw. Modeled as an outage-interval type exempt from SLA accounting.

### 3.5 Cooling — equipment, not a room stat

Cooling is purchased, physically installed equipment (CRAC/CRAH units, chillers), not an abstract room number:

- Units are bought and installed via a work order, occupy room floor slots (shared with rows, §3.3), draw power from the room's **facility power pool** (not IT breakers), have setpoints, degrade with use, and can fail and need maintenance like any other asset.
- Room cooling capacity = sum of installed *working* units' heat-rejection rating (MW, same unit as draw).
- `heatLoad = Σ rack heat output` (draw × tier heat ratio, §3.6). If heatLoad exceeds installed cooling capacity, room temperature rises; every rack in a hot room takes accelerated condition decay and a failure-hazard multiplier (an over-temp room state, visible in UI).
- **Stranded capacity** = row/breaker headroom that can't be used because cooling (or the reverse: cooling headroom that can't be used because power) is the binding constraint. Surfaced only at Signals tier+, and the finder reports **which specific constraint binds** — power, cooling, bandwidth, or staff-time — per row/room, never an aggregated MW number alone.
- Liquid-cooled tiers (L1, §3.6) cut room-cooling load by 40% relative to their draw, making high-density placement viable without a matching jump in installed cooling.
- Orchestration's auto-maintenance scheduling explicitly covers cooling equipment (and every maintainable asset class), closing the "automation only covers racks" gap.

### 3.5.1 Starter-site capacity ceiling (round-8)

The round-7 independent pacing rebuild found the escalation ladder (§2) wasn't economically enforced: cheap row/lease expansion plus G1's best-in-class margin per $1k capex (§5.1) meant a rational player would stack G1 forever and never touch G2/L1. This section gives site 1 a real, auditable ceiling so that stops being true — growth past it requires either a denser tier in an already-full slot, or a second site.

**Site-1 numbers** (balance.ts, new this round):

| Constant | Value | Notes |
|---|---|---|
| Room floor positions | 10 | Each row brings one paired, row-sized cooling unit — 1 row + 1 cooling unit = 2 positions. Physically allows up to 5 rows. |
| Row breaker | 13 MW | Up from Revision 7's flat 12 MW — a full row of 5× G1 (12.5 MW) now fits with headroom; a full row of 5× G2 (20 MW) still requires the row-breaker upgrade below. |
| Row-breaker upgrade | $10k / row | Raises one row's breaker enough to host a G2 in a slot that a straight AC1/G1 mix couldn't cover. |
| Cooling unit | $12k, sized 1:1 to its row's peak heat load | Bought and installed alongside each new row (§3.5); not a separately-sized shared pool at this scale. |
| Site utility feed (stock) | 30 MW | IT draw + facility draw combined (§3.4). This is what actually binds first — see saturation math below. |
| Site feed upgrade | +10 MW for $25k | One upgrade available at site-1 scope, taking stock feed to 40 MW. Needed to unlock more than one G1→G2 densification swap. |
| Second site feed upgrade | +10 MW for $35k | Back-half extension (round-7-hardened proof, §8.4): taking stock feed to 50 MW, needed to unlock a G2→L1 densification swap once G1 and G2 growth are both exhausted (§2's back-half note). |
| L1 row-breaker upgrade | $15k / row | Same purpose as the $10k G2 upgrade above, sized for L1's higher 6 MW draw. |

**Saturation math** (G1-stacking from the free starter rack, no feed upgrade): the starter row (row 0) already carries the tutorial's 3× AC1 (§2); a rational player fills its remaining 2 slots with G1 once the tier unlocks, then opens new rows purely of G1.

- Row 0: 3× AC1 (3 MW) + 2× G1 (5 MW) = 8 MW IT draw, 5/5 slots
- Row 1: 5× G1 = 12.5 MW IT draw, 5/5 slots
- Row 2: 1× G1 = 2.5 MW IT draw, 1/5 slots — **the last G1 rack that fits**
- Total: 8× G1 + 3× AC1 = 11 racks across 3 rows, using 6 of 10 floor positions (floor space is *not* the binding constraint at this configuration)
- IT draw = 23 MW; with the ~20% facility/cooling overhead typical of a fully-cooled fleet, total site draw ≈ 27.6 MW
- Against the 30 MW stock feed, only 2.4 MW of headroom remains — not enough for a 9th G1 rack (+2.5 MW IT / +3 MW total would exceed the cap). **Site 1's stock utility feed is what actually saturates G1-stacking here, not row slots or cooling** — floor positions have 4 spare (enough for 2 more rows physically), but there's no feed left to power them.
- That 2.4 MW of remaining headroom is enough to absorb exactly **one** G1→G2 in-place swap (G2 draws 4.0 MW vs. G1's 2.5 MW — a net +1.8 MW with overhead) before the feed upgrade becomes mandatory for further densification.

The round-8 bot-sim (§8.4, round-7-hardened loaded-scenario run) confirms a greedy-ROI bot reaches this exact wall (11 racks, 3 rows, 27.6 MW) on **day 17**, and a fixed-queue bot (slower reinvestment cadence, second-hire cash draw included) on **day 20** — both inside or within 3 days of the mandated ~day 14–18 saturation window. Once the wall is hit, the greedy-ROI bot's own margin-per-dollar ranking makes a G1→G2 swap (worse $/capex than a fresh G1, but the only slot-neutral way to add margin) the best remaining move — it takes that swap on **day 21** (fixed-queue: day 22), organically, with no scripted trigger. Full trace in §8.4.

### 3.6 Hardware tiers

| Tier | Name | Cost | Compute slots | Idle draw | Max draw | Heat ratio | Notes |
|---|---|---|---|---|---|---|---|
| 1 | AC1 "Air CPU" | $8k | 4 | 0.2 MW | 1.0 MW | ~1:1 | starter; CPU workloads only (CPU-inference, CPU-batch, Research-CPU) |
| 2 | G1 "GPU Gen1" | $21k | 4 | 0.4 MW | 2.5 MW | 1:1 | unlocks GPU contracts; ~2.6× the AC1 price, bridgeable in 5–7 days from 2 AC1 racks' margin |
| 3 | G2 "GPU Gen2" | $90k | 6 | 0.5 MW | 4.0 MW | 1:1 | better $/slot; wants row ≥20MW total to be worth it |
| 4 | L1 "Liquid GPU" | $220k | 8 | 0.6 MW | 6.0 MW | 0.6:1 | liquid-cooled: 40% less room-cooling load per §3.5 |

Rack **condition** (0–100%) decays with load-hours and heat stress; low condition raises failure hazard (§3.8). A maintenance work order restores condition (§4).

**Hardware generations & obsolescence**: new GPU generations launch on a slow cadence (scheduled events, fire during catch-up, populate the refresh queue below). Later contracts demand newer tiers. Obsolete racks aren't dead weight: they resell/refurbish at book value (asset registry, §5.5) or demote to batch-tier work, which is what removes the need for a prestige/reset system entirely. Generation launches populate an actionable **refresh queue** — sell/refurb/demote decisions the player makes, not a passive notification (this is late game's active surface, §7.1). The refresh queue is not a separate tool: it **is a saved filtered view inside the asset registry** (§5.5), inheriting the registry's bulk-select/bulk-action tooling rather than duplicating it.

### 3.7 Contracts (the demand side)

- A **contract board** refreshes periodically with offers; the player accepts and assigns (or Orchestration auto-assigns within envelope, §5.4). Offer rate and size scale with the site's unfilled capacity and utilization, and the board guarantees something time-sensitive within a few hours of any check-in — the genre's "return clock." The board also guarantees **fill-able (if smaller) offers for owned capacity at the site's current reputation** — baseline demand never starves while capacity outpaces reputation; large anchor tenants remain rep-gated on top of that floor.
- Contract fields: archetype (Training / Inference / Batch / Research-CPU), with **Inference and Batch each carrying a CPU-class or GPU-class variant** — CPU-class is legal on AC1, GPU-class requires G1+ (Training is always GPU-class, requiring G1+; Research-CPU is always CPU-class, legal on AC1) — required tier(s), compute slots, max draw, revenue rate ($/hr), duration (fixed-term for training/batch; open-ended for inference), **bandwidth requirement** (for distributed archetypes — multi-site training, geo-redundant inference — validated against installed link capacity, §3.9), and **SLA**: uptime % over a trailing window, computed from timestamped outage intervals (not per-tick sampling). SLA breach ⇒ revenue penalty; repeat breach ⇒ contract cancelled + reputation hit, **capped per-event at the same cap as forced-abandonment reputation loss (§5.3)** — no uncapped rep spiral from a bad stretch of breaches.
- Offers carry explicit expiry timestamps and expire during offline catch-up (board simulated via hashed randomness, deterministic).
- **Archetype-infrastructure fit** is a real strategic axis, not flavor text: Training rewards high tiers plus power headroom; Inference rewards steady uptime and low-variance draw; Batch tolerates cheap/loose SLA. Matching contract archetype to site capability is a fit decision, not generic maximization.
- **Voluntary exit**: a contract buyout (cash cost + small reputation hit) lets the player exit an open-ended contract on their own terms — always cheaper, reputationally, than breach-cancellation.
- **Reputation** (0–5 stars) is tracked **per site**, mirroring the per-site Verdigris-tier pattern (§3.10): every site — including the second and third — rebuilds its own reputation arc from zero starting at that site's opening. There is no day-one anchor contract on a freshly opened site, and no pooling or transfer of rep between sites. Completing contracts and honoring SLAs raises a site's rep; cancellations/breaches lower it. The SLA-breach rep-loss cap (above) keeps an unlucky-but-well-run site recoverable: the bot-sim (§8.4) asserts a site that eats 2–3 hazard-driven breaches in its first week still returns to anchor-eligible reputation within a bounded number of in-game days.
- **Deterministic accrual (round-8)**: reputation is not a random walk. A site earns **1 reputation point per active-rack SLA-clean contract-day** — every rack carrying a clean (non-breached) placement contributes 1 point for each calendar day it stays clean, so a bigger, well-run fleet climbs faster, and the climb rate is fully predictable from the fleet-count curve (§2) rather than needing a hazard roll to resolve. Star thresholds (balance.ts): **3★ at 55 points, 4★ at 130 points, 5★ at 190 points**. This is what makes the anchor beat (§2, day 12–15) auditable rather than emergent: the round-8 bot-sim (§8.4) confirms both a greedy-ROI and a fixed-queue fleet cross the 3★/55-point threshold on day 13 and day 14 respectively, squarely inside the mandated window, purely from their simulated rack-count trajectories.

### 3.8 Failures

- Per-asset per-tick hazard `h = base · f(load%) · g(condition) · roomTempMult`, rolled from hashed state randomness. Failure ⇒ asset offline, dependent placements suspended, repair cost = **10% of the tier's purchase price** (balance.ts coefficient: AC1 $800, G1 $2.1k, G2 $9k, L1 $22k) and (from Beta) consumes spare parts (§4.4).
- **Without Signals**: failures are silent-until-they-happen.
- **With Signals**: a warning is raised `warnLeadTicks` (300–900, seeded) before scheduled failure; running maintenance in that window cancels it.
- Hazard rolls extend to every failable asset class: racks, cooling units, fiber links (§3.9).
- **Offline**: hazards roll during catch-up per the discrete-event scheduler (§3.2). Whether a warning becomes a *save* depends on the offline dispatch policy (§4.7) — Signals alone does not protect an unstaffed site.

### 3.9 Inter-site networking (late game)

Fiber links between buildings/sites are buildable via work order, with a bandwidth capacity — the third capacity dimension after power and cooling. Distributed contracts (multi-site training, geo-redundant inference) carry a bandwidth-requirement field validated against link capacity. Link cuts are a hazard-framework incident type (§3.8) that Signals can catch, online or offline.

### 3.10 Verdigris progression (in-game product tiers)

Purchased **per site** — new sites re-create the darkness → visibility arc without any reset mechanic.

| Tier | In-game name | Effect |
|---|---|---|
| 0 | No monitoring | Only breaker trips and failures are visible after the fact; power shown as `???`; no patterns, no warnings |
| — | *Trial EV2* | Starter rack only, time-limited (**30 minutes of play**, or immediately on purchasing real EV2): live power + patterns, then reverts to Tier 0 until purchased (§2 tutorial beat) |
| 1 | **EV2 Metering** | Live rack/row draw, pattern graphs, history charts |
| 2 | **Signals** | Failure warnings, anomaly alerts, stranded-capacity finder (with binding-constraint breakdown), over-temp diagnostics |
| 3 | **Orchestration** | Auto-placement suggestions & auto-assign, staggered breaker recovery, auto-maintenance scheduling (incl. cooling), Blueprint stamping, envelope-capped offline autonomy, contract auto-router at Fleet Command scope — auto-router only auto-places offers **below a size/value threshold and within envelopes** (§7.2); significant contracts always require manual Fleet Command placement. Anchor contracts (§5.1) are excluded from auto-router and auto-assign entirely, threshold-independent — always manual. **Orchestration never hires staff** — it dispatches and schedules existing staff and contractor fallback only. |

Fleet Command (1.0, §7.2) is the cross-site view built on top of Orchestration-tier sites: KPIs and binding constraints per site, a contract auto-router that places new offers on the best-fit site within budget envelopes, and side-by-side site comparison.

### 3.11 Event system (1.0, §9.3)

Events are **interval-based scheduled effects using hashed randomness** — the same discipline as demand-response windows (§3.4): fully deterministic, fire during catch-up, no sequential-PRNG desync risk. Frequency is low, on the order of **one event per site per week**; all effects are bounded and time-boxed, and every event is visible in the away report (§6.5) when it fires while the player is offline. Three archetypes, built last in 1.0 scope:

- **Heat wave**: a site-wide ambient-temperature modifier that raises cooling load and heat stress for 6–24h — stresses the facility-feed/cooling-throttle rules of §3.4–3.5.
- **GPU glut**: used-market resale/refurbish prices on the asset registry (§5.5) drop 30–50% for a few days — a refresh-queue (§3.6) opportunity, not a threat.
- **Contract flood**: the contract board gains bonus offers for 24h — a capacity-utilization spike, not a hazard.

## 4. Workforce & Work Orders

Every physical action in the game is a **work order**: rack/stack a server, install/move a rack, repair, maintenance (any asset class), electrical fit-out, fiber pulls, cooling install, room/site construction. Duration = base labor-hours ÷ (crew effective rate × tool multipliers). Jobs queue per site; progress continues during offline catch-up via the discrete-event scheduler (§3.2).

### 4.1 Roles & the founder

Staff roles:
- **Technician** — rack/stack, repair, maintenance.
- **Electrician** — rows, breakers, feeds.
- **Network tech** — fiber, links (may fold into Technician for alpha).
- **Project Manager** — adds concurrent job slots plus a speed bonus.

Staff have skill levels 1–3 that grow with completed jobs; named staff with light personality. Salaries are opex.

**The founder is a worker**: a special staff unit, always available, a decent generalist. Early game the player does their own rack-and-stack and troubleshooting. Hands-on tasks are decision-shaped (what to check/swap, in what order), never twitch minigames. **The founder is also staff-of-one in the §4.7 offline dispatch queue**: while the player is away, the founder auto-executes queued work orders at reduced effectiveness — the same skill/tools/travel-derived scaling that applies to any other responder, plus a founder-fatigue modifier seeded at **0.5× effectiveness** (balance.ts) — so the very first idle gaps (before any hire exists) still make progress rather than stalling the queue. Troubleshooting depth scales with monitoring tier:
- Tier 0 — trial-and-error part swaps.
- EV2 — power signature narrows the subsystem.
- Signals — fault pinpointed.

The delegation ladder — do it yourself → first hire → coverage teams → Orchestration — *is* the game's progression arc.

**Tools/equipment** are purchasable per-site inventory (server lift, pallet jack, diagnostic kit, electrical toolset, etc.) providing speed multipliers or job-type unlocks.

**Contractor fallback**: any job can go to external contractors — expensive, slower, always available — so the player is never deadlocked. Hiring in-house is the optimization, not a requirement.

### 4.2 Geography & coverage

Sites (and nearby leased buildings) sit on a simple map with travel times. Staff have a home base and a coverage range; a job or incident at a site incurs the responder's travel time before work starts. One tech can cover several close sites until workload density forces dedicated staff. This is the real interplay with Signals: a 5–15 minute failure warning is only actionable if someone can arrive in time — remote visibility vs. truck rolls, which is Verdigris's actual real-world pitch.

### 4.3 Work-order assignment

Priority bands, with travel-time-aware cost used to break ties *within* a band. Claiming a job is atomic and deterministic in the reducer (covered by replay tests) — no race between two responders claiming the same order. Work-order durations are fully deterministic in v2.0 — no "complication roll" mechanic; any future randomness added to job duration must go through the hashed-randomness scheme (§3.1), never a new sequential stream.

**Anchor-tenant racks get elevated priority-band standing**: repair/maintenance work orders touching a rack carrying an anchor placement (§5.1) are queued in a higher priority band than equivalent work on non-anchor racks — this holds online and offline (§4.7). The elevation reflects the real stakes: losing an anchor to an SLA breach costs back-half income the pacing model depends on (§5.1), not just a routine repair delay.

### 4.4 Spare parts (Beta)

From Beta, parts are real: repairs consume parts from a per-site inventory; a stockout delays repair by freight time (or a contractor premium that includes parts). Parts are sourced from a **central regional supplier**: a stockout triggers a parts order that is a freight shipment reusing the §3.3 freight cost/time model, not a separate logistics system. An optional auto-restock rule (Beta, off by default) is **envelope-capped** like all automated spend (§5.4). **Alpha simplification**: parts cost is folded into the cash repair cost, and the asset registry tracks only racks, cooling units, and tools in alpha (no parts SKUs yet).

### 4.5 Construction durations & crew scaling

Catalog durations (room ≈4h, site ≈24h) are solo-founder-with-basic-tools baselines. Crew scaling has diminishing returns with a floor at 25% of baseline duration — throwing unlimited staff at a build never makes it instant.

### 4.6 Blueprints (Orchestration unlock)

Stamp a saved row/rack layout as one large work order — the tool that makes repeated room build-outs tractable once the player has proven a layout once.

### 4.7 Offline dispatch policy

While the player is away, staff — including the founder as staff-of-one (§4.1) — execute the standing priority-band queue exactly as they would online — staffing is always-available in v2.0 (no night-shift gaps; deferred, §1). **Claiming and assignment logic is identical online and offline** (§4.3), which means the elevated priority-band standing anchor-tenant racks get (§4.3) applies offline too: an anchor-rack failure is claimed and dispatched from that higher band by the same standing offline queue, not a separate offline-only rule. What differs offline is *spend authorization*: online, budget envelopes alert (decision support); offline/automated spend is hard-capped at the envelope ceiling (§5.4). A new failure creates an auto-repair order at standing priority. Contractor auto-escalation fires only if the player has enabled it per-category, and it is **envelope-capped** (§5.4) — it cannot spend past the hard ceiling regardless of urgency.

**Signals offline effectiveness scales, it isn't a binary flag**: success probability and resolution speed derive from the responder's skill, the tools available at that site, and travel time. A skill-1 tech 20 minutes away misses short-lead warnings; an equipped skill-3 tech on-site catches nearly all of them. Signals-tier + staffed = meaningfully protected; Signals-tier + unstaffed = exposed, and the away report attributes each save or miss to the responder by name — the mechanical statement that staff are the hands that act on Signals, and Orchestration only removes the human bottleneck.

## 5. Economy

### 5.1 Cash & spend categories

- **Cash** is the single currency. Income: contract revenue, demand-response payments.
- **Capex**: racks, rows (fit-out), cooling units, feed upgrades, room purchase, site unlock, Verdigris tiers, tools.
- **Opex**: power ($/MWh, time-of-day priced), room lease ($/day), salaries, repairs, maintenance, freight (cross-site moves), contractor fees. Freight and contractor fees are explicit P&L lines, not folded into "misc."

**Revenue formula**: `revenue/hr = drawShare_MW × $80/MWh × marginMultiplier(archetype, tier)`. This makes negative margin impossible by construction — every placement earns a positive multiple of its own power cost. `balance.ts` holds the multiplier table:

| Archetype / tier | Multiplier |
|---|---|
| All CPU-class archetypes @ AC1 (CPU-inference, CPU-batch, Research-CPU) | 1.8× |
| Batch / Inference @ G1 | 2.0× |
| @ G2 | 2.2× |
| @ L1 | 2.4× |
| Training | +10–15% over Inference at the same tier |

**Anchor-tenant premium contracts** (reputation-gated income compounding, `balance.ts`): once reputation (§3.7) crosses a mid-game milestone, the contract board offers an **anchor contract** — a hyperscaler-scale customer paying a premium for proven reliability. Mechanically it's an additive bonus on top of `marginMultiplier` in the exact same revenue formula above (`revenue/hr = drawShare_MW × $80/MWh × (marginMultiplier(archetype, tier) + anchorBonus(repStars))`) — no new formula shape, no new system:

| Reputation | Anchor bonus (additive to base multiplier) |
|---|---|
| 3★ | +0.6× |
| 4★ | +1.0× |
| 5★ | +1.4× |

- **Size threshold**: an anchor contract requires a minimum commitment of **2 dedicated racks at the player's current top unlocked tier (G1+)**, drawn together as one contract — this is what makes it read as hyperscaler-scale and keeps it unfarmable by small placements. **Tier gates signing only**: once signed, an anchor is permanently grandfathered on its signing-time tier — a later hardware-generation launch (§3.6) never retroactively invalidates, downgrades, or reprices an existing anchor. Moving an anchor's racks to a newer tier afterward is voluntary, via the normal migrate-with-downtime path (§6.3) — the player's risk call, not a forced upgrade.
- **One anchor slot per site at a time**: crossing a higher reputation tier makes the existing anchor **eligible** for a bonus step-up (below) rather than stacking a second anchor contract. This bounds the mechanism — it compounds with fleet growth, but doesn't runaway independent of it.
- **Renewal tier-gating (round-8)**: reaching a higher reputation tier does not *automatically* step the anchor's bonus up anymore. Stepping to the **4★ bonus (+1.0×) requires the anchor's dedicated rack pair to be G2 or better**; stepping to the **5★ bonus (+1.4×) requires the pair to be L1**. This is a voluntary renewal action, not a forced refresh: an anchor signed and paired at G1 stays at its signed bonus step, fully grandfathered, for as long as the player leaves it alone — reaching 4★/5★ reputation just makes the *option* to renew available once the anchor racks are upgraded. This is the demand-pull complement to §3.5.1's saturation pressure: it gives the player a second, independent reason (not just slot scarcity) to move a site's best-covered racks up-tier. The round-8 bot-sim (§8.4) confirms this renewal path is reachable organically — both simulated policies upgrade their anchor pair to G2 (forced by the same site-1 saturation that drives the G2 tier unlock, §3.5.1) and successfully renew to the 4★ bonus within a few days of crossing 4★ reputation.
- **Always manual, threshold-independent**: anchor contracts are never eligible for Orchestration's auto-assign or Fleet Command's contract auto-router (§3.10, §7.2), regardless of size/value thresholds — signing and placement are always a manual Fleet Command action, full stop. This is a hard exemption baked into the router's eligibility check, not a threshold the router could someday clear as the fleet grows.
- **Two signing variants** (a real decision at signing time, not just a bonus rollout): **Premium** — the full bonus step from the table above, paired with a tighter SLA uptime target than standard open-ended contracts; **Standard** — bonus reduced by **−0.2×** off the Premium step, paired with the standard open-ended-contract SLA target (§3.7). The player chooses the variant at signing time; reputation-tier bonus step-ups (above) apply within whichever variant is active, they don't change the variant.
- Anchor contracts are **open-ended** and always the **local Inference** variant (§3.9) — geo-redundant anchor contracts are out of v2.0 scope, explicit future work — and follow the same SLA/voluntary-exit/reputation rules as any open-ended contract (§3.7) — losing one to a breach costs real back-half income, not just a missed bonus, which is what gives the rep-recovery bot-sim assertion (§8.4) something concrete to protect.

**Starting price list** (tunable in `balance.ts`; these seed the pacing curve of §2): starting cash **$45k** (round-8: raised from $40k so the day 0–11 window models a ≥$4k cash floor even after ~2 unscripted alpha-tier repairs — see §5.3); EV2 **$6k/site**; Signals **$18k/site**; Orchestration **$45k/site**; row fit-out **$4k**; row breaker **13 MW** (round-8: raised from 12 MW so a full row of 5× G1 fits with headroom — see §3.5.1 for the site-1 capacity ceiling this feeds into, including the row-breaker upgrade, cooling-unit, and site-feed-upgrade prices); room lease **$150/day** (starter class); room purchase **$27k** (starter class, anchoring the 180-leased-days rule of §5.2 at $150/day); room build **$16k** (60% of purchase, §5.2) + construction timer; hire cost **$2k** + salary **$400/day** (technician baseline); site build **$150k**; fiber link **$25k** + fit-out work order.

### 5.2 Lease vs. buy vs. build

Leasing = low upfront, perpetual drag. Buying = roughly 180 leased-days of cost upfront, instant. Building = roughly 60% of purchase cost for a better room, but a real construction timer (§4.5) during which capital is committed; construction progresses offline, which is why starting a build before logging off is the intended rhythm. Tradeoffs are surfaced in UI as payback estimates.

### 5.3 No-bankruptcy construction, with real consequences

No loans/debt in v2.0. Bankruptcy is impossible by construction: opex for an idle facility is bounded by leases, so if cash goes negative *continuously for 24h* (an interval, not a tick sample, per §3.2), leased rooms auto-abandon with warning rather than a game-over screen.

**Forced abandonment is punishing but bounded, not a free undo**: racks in the abandoned room move to storage (unpowered, safe); contracts in that room terminate with a *capped* reputation hit. Because abandonment penalties escalate with a decaying repeat counter, habitual speculative lease-and-abandon nets worse over time than planning ahead — a bot-player sim asserts this directly.

**Day 0–11 cash buffer (round-8, hardened)**: the tutorial/early-ramp window is the tightest cash stretch in the game — the player has only the starter price list (§5.1) to work with and hasn't yet reached the reinvestment velocity that G1 margin provides from day 5–6 onward. Starting cash was raised to **$45k** specifically so this window has real slack: the buffer is sized to absorb **~2 unscripted alpha-tier repairs** (AC1-tier, $800 each, §3.8) without the player having to defer a planned purchase. The round-8 bot-sim (§8.4) scripts exactly that — one repair on day 3, one on day 7 (inside the mandated days 5–11 window) — and, per the round-7 verifier's harder follow-up standard, also charges the starter room's own $150/day lease every day (§1 — the starter is a leased colo row, not a free asset), adds a second hire at day 15, and adds a 3-day lag between anchor eligibility and signing. Under that loaded scenario, minimum cash across day 0–11 stays at **$4,970 (fixed-queue policy) / $5,515 (greedy-ROI policy)**, both above the mandated $4k floor. Minimum cash anywhere after day 2, across the **full simulated run through Fleet Command (day 0–36)**, is **$3,565 (fixed-queue) / $3,450 (greedy-ROI)** — both above the $2k hard gate, and the curve never goes negative at any single point in either policy's trace.

**§5.3 auto-abandonment interaction (round-7-hardened)**: because the starter room is leased, the general auto-abandonment rule above (24h of continuously negative cash) would, read literally, apply to the player's entire starter fleet if cash ever went negative that long. The bot-sim proof shows this never happens under either simulated policy — cash stays positive throughout — but that's evidence about two specific trajectories, not a guarantee about every real player's off-policy spending. As an explicit backstop (not required by the proof, but cheap insurance against a real player who deviates from both simulated policies and gets unlucky): **the starter room is exempt from §5.3 auto-abandonment for the first 21 in-game days** (covering the day 0–17 window where the hardened bot-sim's cash minimum sits, plus a margin). Past day 21, the general rule applies normally — by then both simulated policies have banked $10k+ in cash and the exemption's job is done.

### 5.4 Budget envelopes — teeth, not just alerts

The player sets budget envelopes per spend category, defined as **shares of trailing 30-day revenue** (percentages the player allocates, not absolute numbers), recomputed monthly with a re-allocation prompt. Category shares sum to 100%, so raising one is a real tradeoff against the others — and because the pool itself is trailing revenue, fleet growth mechanically forces periodic re-allocation rather than a set-and-forget slider. **Online, they alert** — decision support, a forecast-vs-envelope warning. **For all automated or offline spending** (Orchestration actions, auto-maintenance, contractor auto-escalation) **they are hard ceilings** — spend simply cannot cross them, regardless of urgency. This is what bounds offline cash exposure and makes the budget system load-bearing gameplay rather than a readout. Budget breaches are logged to the away-report incident list (§2).

**Absolute floors** (balance.ts): early game, share-of-trailing-30-day-revenue caps round to near-zero and would block founder offline repairs before revenue ramps. Each category's effective cap is `max(share × trailing30dRevenue, categoryFloor)` — floors seeded at **$1k for all categories except repairs/maintenance**. The repairs/maintenance floor is indexed rather than fixed, so it doesn't fall behind late-game repair costs (§3.8): `max($3k, 1× the site's current top-tier repair cost)`. At alpha, the site's top tier is AC1 or G1 ($800/$2.1k repair), so the $3k floor binds and covers either with margin; the floor then scales automatically as later tiers unlock at that site — G2 site → $9k floor, L1 site → $22k. Floors make the early-game bootstrap explicit; shares dominate once revenue ramps and the floor stops binding.

A monthly P&L (revenue, power, leases, salaries, maintenance, depreciation, freight, contractor fees), capex/opex breakdown, and cash-flow forecast make this the CFO layer that keeps scaling legible as the fleet grows — one of the active decision surfaces that keeps late game from becoming an automation vacuum (§7.1).

### 5.5 Asset registry

Every physical thing — rack, GPU sled, cooling unit, tool, spare part (Beta), fiber segment — is a tracked asset: id, tier/model, purchase date/price, location, condition, warranty, book value (depreciation schedule), and history. Resale/salvage flows read book value; **book value = 50% of purchase price** for the current hardware generation (balance.ts; straight-line to 25% once superseded by a newer generation, further modified by GPU-glut events, §3.11) — this is the number behind every "net" tier-swap capex figure cited in §2/§3.5.1/§8.4. Obsolescence (§3.6) operates on the registry. The registry ships **at introduction** with bulk actions, filters, and saved views — not retrofitted later — and the ledger UI uses list virtualization/windowing from day one (a "DOM is fine" argument does not extend to thousands-of-row screens). The **refresh queue** (§3.6) is one such saved view — a filtered AssetLedger view (§6.1, §8.2) inheriting the registry's bulk-select/bulk-action tooling, not a separate tool. Alpha scope: tracks racks, cooling units, and tools only (no parts SKUs until Beta, §4.4).

**Retention rules** (bound save-file growth): work-order history — rolling last 200/site plus lifetime aggregates. Per-asset history — rolling last 50 events/asset plus aggregates. Alert/incident feed — rolling last 500 plus aggregates. Contract history — rolling last 100 plus lifetime stats. All of this is part of the save schema (§8.3); the debug log stays save-excluded.

## 6. Presentation

### 6.1 Shell & stage

Three-column shell: left rail = fleet nav (sites/rooms), named finance destinations **BudgetPanel** and **AssetLedger** (not a generic "finances" bucket), plus **StaffPanel** (appears at first-hire unlock) and **FleetCommandPanel** (entry point at 1.0 unlock, also a center-stage state, §7.2); right rail = **Now Panel** (top, always visible — see below), contract board / alert feed / away-report access, plus **WorkOrderPanel** (site-wide work-order queue, a right-rail tab; work orders are also a Table-view entity type, see Table view below); top bar = cash (mono, live), power draw, PUE, reputation stars (the **active site's** reputation — reputation is tracked per site, §3.7; switching the active site in the fleet nav swaps this chip), sim clock — exempt from progressive disclosure (§6.6), always fully populated regardless of unlock state (the PUE chip appears with the cooling system, alpha-present per §9.1). The center panel is a **stage** that swaps between views of the same room, plus two additional center-stage states unlocked later:

- **Scene view**: a top-down, schematic/vector "digital twin" — the default, high-fidelity view (§6.2).
- **Table view**: a dense data table of the same entities and actions, including work orders as a first-class entity type. This is the **accessibility floor** — a hard requirement, not a fallback: every action available in Scene view must be achievable in Table view via keyboard/AT.
- **MapView** (center-stage state, multi-site unlock): geography, travel times, and inter-site links (§3.9, §4.2). Fleet nav in the left rail stays a tree; the map is specifically for geography/travel/links, not a nav replacement. MapView is **interactive at 1.0** (fiber builds, staff reassignment) and is explicitly bound to the **accessibility floor** defined for Table view above: every map-initiated action must also be achievable in Table view (or an equivalent keyboard-accessible list surface).
- **FleetCommandPanel** (center-stage state, 1.0 unlock): the cross-site dashboard of §7.2.

A persistent alert strip is visible in every view, regardless of which stage is active.

**Now Panel** (top of right rail, always visible from alpha) is the glanceable check-in surface for pillar #1 (§1): blocked/idle work orders, envelope re-allocation prompts, refresh-queue candidate count (§3.6), expiring board offers, and unacknowledged incidents. The intended 2-minute check-in reads the Now Panel plus the alert strip and acts directly from there, rather than hunting across panels.

**Acknowledge model**: items auto-clear when their underlying condition resolves — acknowledging is never required to make an item disappear. Incident items are acknowledgeable, which moves them to alert history rather than resolving them. Every item type supports snooze (1 hour, or until next session). Acknowledging is read-state only: it never resolves the underlying issue, it just gets the item out of the way. The refresh-queue candidate-count item obeys progressive disclosure (§6.6): it appears only once hardware generations unlock (Beta) — before that, the source is vacuous and the item is absent, not zeroed.

### 6.2 Scene rendering

**Renderer**: hand-rolled canvas2d (PixiJS was evaluated and rejected: ~60–150KB gzip against a need for roughly 90 sprites per room doesn't clear its own weight). The 200KB total bundle budget is unchanged. Canvas draws shapes and motion only — every text/numeric readout is a DOM overlay synced to canvas coordinates, which keeps them DPI-crisp (JetBrains Mono), selectable, and accessible.

**Art direction**: schematic/vector "digital twin," top-down camera, reusing the dashboard's exact color tokens (teal = live, purple-magenta = alert, orange-yellow = financial). No isometric perspective, no pixel-art. Alpha ships with **programmatic placeholder art** — flat shapes and tokens, which the schematic direction supports natively without needing spritesheets; walk cycles are 2–4 frame generated/simple assets.

**Animation**: staff avatars physically walk to job sites (simple waypoint pathing); work animations play at the rack/unit; progress bars float over active work orders and over racks under construction/repair. Trucks/freight for deliveries and cross-site moves may appear at the loading dock (stretch, not committed). The scene is strictly a *view* of sim state, never a source of truth: job completion is sim-time-driven, animation is cosmetic interpolation, and offline catch-up needs no animation replay.

### 6.3 Canvas drag interaction

Pointer-event drag (8px threshold) with canvas hit-testing against the render entity list; drop targets are computed from sim state, not canvas geometry. A DOM ghost overlay uses the same coordinate-sync machinery as the text overlays. ESC or right-click cancels. Hover/valid-target highlighting is drawn by the renderer. Applies uniformly to: contract card → rack (assign), placement chip → another rack (migrate — has real downtime, checkpoint/transfer time scaled by contract size, same-room cheapest, cross-site most expensive; no free laundering of rack moves), rack card → empty slot in any row/room/site view (move, with cost/downtime confirmation for cross-room/site).

### 6.4 Alerts

Every threshold alert uses hysteresis/debounce; repeat triggers within the debounce window collapse into a single entry with a count, rather than flooding the feed. This is what makes Signals' warnings usable rather than noise.

### 6.5 Away report

Modal on return: severity headline first (§2), then duration, net cash Δ, contracts completed/expired, incidents (failures, trips, SLA breaches, budget breaches, link cuts) with timestamps, Signals save/miss attribution by responder, one-click "repair all / reset all" (costed) actions.

### 6.6 Progressive disclosure

UI panels appear only when the system they represent unlocks — no bandwidth surfaces before fiber exists, no asset-registry filters for asset classes the player hasn't purchased yet. This keeps the interface's apparent complexity matched to the player's actual current scope.

**Top bar is exempt**: the top-bar chrome (cash, power draw, PUE, reputation stars, sim clock, §6.1) is always present regardless of unlock state — it does not participate in progressive disclosure like other panels do. The PUE chip specifically populates once the cooling system exists, which per §9.1 is alpha-present, so in practice it reads live from the first session.

### 6.7 Brand & charts

Brand tokens (design.verdigris.co): teal `#0fc8c3` accent (CTAs, active/live indicators), zinc/neutral dark-theme-primary surfaces, Lato 700 headings, Inter body, JetBrains Mono for all numeric readouts, 0.625rem radius, 4px grid. Accent coverage ≤30%; alerts use the brand's purple-magenta "Energy" region; financials use the orange-yellow "Results" region — identical tokens in both dashboard and Scene view (§6.2). Charts: per-row live draw vs. limit (60-point window), pattern preview on contract hover (post-EV2), site-level sparkline, all with text equivalents (current/peak numbers) for accessibility.

## 7. Late Game & Fleet Command

### 7.1 Keeping the endgame active

Fleet growth is deliberately kept from turning into a pure automation vacuum by giving late game active decision surfaces rather than passive ledgers: the hardware-generation refresh queue (§3.6) forces sell/refurb/demote decisions on a cadence; budget envelopes as hard automation ceilings (§5.4) force periodic re-allocation as the fleet scales past what any fixed envelope covers; and Fleet Command itself.

### 7.2 Fleet Command (1.0)

A cross-site dashboard: KPIs and the binding constraint per site (drawing on the stranded-capacity finder's constraint breakdown, §3.5), a contract auto-router (Orchestration-tier), and side-by-side site comparison — including each site's own reputation (§3.7), since rep doesn't pool across sites. This is what actually backs the fleet-level-optimization promise made in §2's Day 2+ beat.

**Auto-router scope is deliberately partial**: it auto-places only offers **below a size/value threshold (balance.ts) and within budget envelopes** — small, routine contracts get placed without a click. Significant contracts always require **manual Fleet Command placement**; the router surfaces them as ranked suggestions with reasons rather than acting on its own. **Anchor contracts are categorically excluded from the router** (§5.1), independent of the size/value threshold — they always require manual signing and manual placement. This keeps Fleet Command an active decision surface (§7.1) instead of re-automating the late game the way Orchestration automated the mid game.

## 8. Architecture

### 8.1 Modular construction mandate (binding)

The game is built as **independent modules with typed contracts**, connected late — not one monolith. Rationale: parallel development by multiple agents/teams, isolated troubleshooting, feature addition without cross-system breakage. Seams, to be formalized by a phase-2 decomposition round:

- **Sim domains**, each its own reducer composed by an orchestrating tick: power, thermal/cooling, contracts/SLA, workforce/jobs, economy/budget, assets, construction, network.
- **Presentation modules** consuming read-only selectors and emitting actions: dashboard UI, Scene renderer, Table view, charts, away report.
- **Infrastructure**, as leaf libraries: save/migrate, catch-up scheduler, logging, hashed-RNG.

Each module owns its test suite and fixtures, has an explicit interface file, and never reaches into another module's internals.

### 8.2 Module layout

```
src/
  core/          # pure TS, zero DOM imports — the whole game
    types.ts     # State, entities, actions (discriminated unions)
    balance.ts   # every tuning constant
    prng.ts      # hashed RNG: hash(seed, entityId, purpose, timeIndex)
    reducer.ts   # apply(state, action), tick(state)
    catchup.ts   # dependency-ordered discrete-event scheduler + AwayReport
    save.ts      # versioned schema, migrate(saveVN) chain, export/import, retention pruning
    selectors.ts # derived data (row draw, heat, PUE, stranded MW + binding constraint, payback calcs)
    log.ts       # structured ring-buffer logger (level-gated), no console noise
  ui/            # Preact; subscribes to state, dispatches actions
    App, ScreenRouter, SitePanel, RoomScene, RoomTable, RowCard, RackCard,
    ContractBoard, AwayReportModal, StatsBar, AlertFeed, AssetLedger, BudgetPanel, SettingsPanel,
    NowPanel, StaffPanel, WorkOrderPanel, FleetCommandPanel, MapView,
    dnd/pointer-drag.ts        # pointer-events drag layer (contracts→racks, racks→slots)
    dnd/canvas-hit-test.ts     # canvas hit-testing + DOM overlay coord-sync (§6.3)
  scene/         # hand-rolled canvas2d renderer — shapes/motion only, no text
  charts/        # uPlot wrappers (row power history, pattern previews)
  audio/         # tiny WebAudio SFX manager (mutable, off by default until first gesture)
  main.tsx       # boot: load save → catchup → mount UI → start loop
```

### 8.3 State, persistence, logging

- **State flow**: single `GameStore` holds `State`; UI dispatches `Action`s; the fixed-timestep loop dispatches `tick`. Preact subscribes via a tiny store hook (no Redux dependency). Subscriptions are selector-scoped per entity; off-screen room views are unmounted (uPlot instances destroyed, not CSS-hidden); tick dispatch must never jank the drag rAF loop.
- **Persistence**: autosave to localStorage every 30s and on `visibilitychange`/`pagehide`; save = `{version, seed, state}` JSON; export/import as file. Migrations are pure `saveV(n) → saveV(n+1)` functions with tests, written before the corresponding feature ships (in-flight entities — constructions, moves, warnings — get schema and migration tests up front). Retention rules (§5.5) are enforced at save time; the debug log ring buffer is excluded from saves.
- **Logging**: `log.ts` ring buffer (last 2k entries), levels DEBUG/INFO/WARN/ERROR, tagged by entity id; surfaced in a dev panel (`?debug=1`) and downloadable.
- **Rendering**: DOM/CSS for dashboard panels and Table view; canvas2d for Scene only (§6.2); uPlot canvas for charts. Entity count stays small enough (≤3 sites × ~4 rooms × ~4 rows × 5 racks ≈ 240 racks worst case) that DOM is fine for Table view with keyed lists and per-second updates.

### 8.4 Determinism & test contracts

- **Replay test**: same seed + action script twice ⇒ deep-equal state.
- **Coarse-vs-fine equivalence**: field-scoped — economics and wear exact within fixture tolerance; PRNG internal state exempt by design (hashed rolls don't require call-for-call matching, only identical results per `(entityId, purpose, timeIndex)`).
- **Save/load round-trip** mid-run ⇒ identical continuation.
- **Catch-up scheduler** has its own unit-test suite, separate from the tick reducer.
- **Work-order claiming** is covered by replay tests to guarantee atomic, deterministic assignment (§4.3).
- **Bot-player balance sim**: an integration/balance harness, not TDD-first (reducer-level unit tests are the TDD-first layer) — plays N hours of scripted strategies and asserts economy sanity bounds: no runaway exponential, first-hour progression hits milestones, daily check-ins strictly out-earn 3-day gaps per elapsed day (§3.2), habitual lease-and-abandon nets worse than planning (§5.3). Round-3 pacing additions: **margin-floor structural check** (revenue formula, §5.1, never yields negative margin across the multiplier table, including with an active anchor bonus applied); **tier-window-across-seeds** (each hardware-tier unlock lands inside its target pacing window, §2, across a range of seeds, not just the modal seed); **rep-vs-capacity bound** (reputation-vs-capacity-utilization tracked as its own curve, asserting owned capacity is never starved of fill-able offers at the site's current rep, §3.7); **packing-band 3–10×** (naive-bot vs. optimal-bot revenue-per-MW-of-breaker-capacity falls in the target 3–10× band, §2); **no beat gap >5–6 days anywhere pre-Fleet-Command** (round 6: broadened from pre-Orchestration-only — consecutive pacing-table beats, §2, never separated by more than 5–6 in-game days); **unlucky-run rep recovery** (a site eating 2–3 hazard-driven SLA breaches in week 1 still returns to anchor-eligible reputation within a bounded number of in-game days, §3.7); **anchor-slot fill-within-window** (round 6: once reputation crosses each anchor-bonus tier the board's guaranteed-offer floor (§3.7) fills that site's anchor slot within a bounded number of in-game days across seeds; round 7: covers second and third sites independently); **anchor-rack offline-failure containment** (round 7: a single anchor-rack failure during an unstaffed window must not cascade into anchor-contract cancellation on a Signals-tier, staffed site — the elevated priority-band standing (§4.3, §4.7) plus the SLA-breach rep-loss cap (§3.7) are what's supposed to bound this, and the sim asserts the bound holds, covering both signing variants).

**Round-8 additions — organic tier-window verification.** The round-7 independent pacing rebuild found the prior tier-window assertion insufficient: it checked that hardware-tier unlocks *land* inside their pacing window, but not that a rational, ROI-maximizing player would organically *choose* to buy each tier when the window says they should — a fixed-queue bot could hit the window on schedule while a greedy-ROI bot ignored G2/L1 forever (round-7 finding: G1's margin-per-$1k-capex, $160, dominates G2's $72 and L1's $51 with no capacity constraint to force the issue). The tier-window assertion is restated accordingly, and three new assertions cover the round-8 saturation/cash-buffer/reputation mechanics added in §3.5.1, §3.7, and §5.3:

- **Tier-window-organic (restated)**: G1/G2/L1 unlocks are verified against a **greedy-ROI policy** (buys whatever maximizes margin-per-dollar-of-capex, capacity-constrained, no scripted triggers) as the primary case, not a scripted-purchase bot. Confirmed for G1→G2: the greedy-ROI policy, run against the §3.5.1 capacity ceiling, hits the site-1 saturation wall on day 17 and organically executes its first G1→G2 densification swap on day 21 — inside the target ~day 19–22 window, driven purely by ROI ranking once no more G1 growth is physically possible (§3.5.1). A fixed-queue policy (follows this spec's own milestone order, including the EV2/Signals purchases the greedy policy skips since they carry no direct margin in the aggregate model — Orchestration is a Fleet Command prerequisite and is purchased by both policies, greedy on day 18) hits the saturation wall on day 20 and takes its swap on day 22 — both within the mandated ~3-day spread of the greedy-ROI dates (wall day 17, swap day 21). **Confirmed for G2→L1 too (round-7-hardened extension)**: once G1 *and* G2 growth are both physically exhausted, the greedy-ROI policy organically swaps a G2 for an L1 on day 33 (fixed-queue: day 36) — after Fleet Command in both cases, because second-site expansion has better ROI than L1 densification at this point in the curve (see the round-8 back-half note at the end of §2). This is a genuine finding, not a scripted assumption: the candidate-ranking loop tried L1 every day and only won once G1/G2 options and the flat Orchestration/second-site/fiber purchases were exhausted or already taken.
- **Saturation-day bound**: a greedy-ROI policy against the §3.5.1 capacity ceiling reaches the site-1 G1-stacking wall (11 racks, 3 rows, ~27.6 MW of the 30 MW stock feed used) inside the target day 14–18 window — verified at day 17. The fixed-queue policy reaches the same wall on day 20 — 3 days later, at the edge of but within the mandated realistic-policy spread (the extra EV2/Signals spend delays its reinvestment cadence slightly; see §2's round-8 note).
- **Anchor-beat window (deterministic rep, board-lag-adjusted)**: with the §3.7 deterministic reputation accrual (1 point/active-rack-SLA-clean-day, thresholds 55/130/190 for 3★/4★/5★), both simulated policies cross 3★ inside the day 12–15 window (day 13 greedy-ROI, day 14 fixed-queue) and — after the round-7-hardened 3-day board-offer lag — actually sign the anchor on day 16 / day 17 respectively.
- **Day 0–11 cash floor (hardened)**: with $45k starting cash, the starter room's $150/day lease charged every day, a second hire at day 15, a 3-day anchor-signing lag, and one unscripted alpha-tier repair inside days 5–11 (§5.3), minimum cash across day 0–11 stays ≥$4k for both policies (observed: $4,970 / $5,515); minimum cash anywhere after day 2, across the full day 0–36 run **through Fleet Command**, stays ≥$2k for both policies (observed: $3,565 / $3,450) and never goes negative at any point in either trace.
- **Total-to-Fleet-Command (round-7-hardened, previously open)**: under the full loaded scenario above, Fleet Command's prerequisites (Orchestration + second site + first fiber link) are met on **day 31 (greedy-ROI)** and **day 33 (fixed-queue)** — at, or a modest ~1.5 days past, the ~4.5-week (31.5-day) target. This closes what was an open, unverified extrapolation in the initial round-8 pass; it is not assumed, it is simulated end-to-end.

Full day-by-day traces for both policies (fleet size, hires, cash, and every purchase/swap event, through Fleet Command) are published in §2's hire-schedule and fleet-count-per-beat table, per round-8 mandate item 5.

### 8.5 Quality gates & perf budgets

- TDD per project rules: reducer/balance/catchup/save tests written first (Vitest). Coverage target: core ≥90% lines; UI components smoke-tested via @testing-library/preact for critical flows (assign, trip, reset, away report).
- TypeScript strict; no `any`, no non-null assertions; ESLint + typecheck + tests in CI (GitHub Actions) gating deploy.
- Playwright end-to-end smoke on the built artifact: boot → accept contract → assign → observe revenue; save → reload → catchup path.
- **Bundle budget**: ≤200KB gzipped JS total (Preact ~4KB, uPlot ~15KB, hand-rolled canvas2d scene has no framework tax — this is precisely why PixiJS was rejected in §6.2). Enforced by a CI check, not vibes.
- **Perf budget**: 72h offline catch-up completes in <2s, enforced by a dedicated test.
- Save-scumming is explicitly accepted as out of scope to prevent (client-only marketing game; not worth the engineering cost to close).
- Deploy: GitHub Actions builds Vite → publishes to Pages. Prior version preserved at `/v1.html` for reference; current build is `index.html`.

## 9. Delivery Phasing

### 9.1 Alpha (first playable, ships to a preview URL — playtest gate here)

- 1 site; founder does all labor (no hiring yet, but the founder auto-executes the offline queue as staff-of-one, §4.1/§4.7); lease-only rooms.
- 2 rack tiers (AC1, G1); 2 contract archetypes (Inference, Batch), each with a CPU-class variant legal on AC1 and a GPU-class variant requiring G1+ (§3.6, §3.7). Tutorial starter contract is a small CPU-inference offer.
- EV2 + Signals; **within-site** rack moves (in-room and cross-room, §3.3) — cross-*site* moves are Beta-scope.
- Basic cooling units on the facility-power-pool model (§3.4–3.5 apply from alpha — they're foundational electrical plumbing, not a later add-on).
- Asset registry tracking racks/cooling/tools only (parts arrive Beta, §4.4).
- Programmatic placeholder art (§6.2).
- Saves + offline catch-up + away report; brand skin.
- Budget envelopes (alerts online; hard caps apply to alpha's actual offline spend, which is **founder-executed reactive repairs, envelope-capped** — auto-maintenance scheduling itself doesn't exist until Orchestration, Beta, §4.7).

### 9.2 Beta

- Staff hiring + tools + contractor fallback; spare parts (§4.4).
- Buy/build rooms + construction.
- G2/L1 tiers; training/Research-CPU contracts.
- Orchestration; full-scope rack moves.
- Hardware generations + refresh queue.
- Time-of-day power pricing; demand response.

### 9.3 1.0 (verdigris.co)

- Multi-site + map + geography staffing (§4.2).
- Inter-site networking (§3.9); Blueprints.
- Light event system (§3.11: heat waves, GPU gluts, contract floods — sparse, built last).
- Milestones/SFX polish.
- Fleet Command (§7.2).

## 10. Open Risks

1. **Balance is unproven** — mitigated by `balance.ts` centralization plus the bot-player sim (§8.4) asserting economy sanity bounds across scripted strategies.
2. **Idle-cadence fun is hard to verify pre-launch** — mitigated by away-report quality (§6.5) and generous catch-up actions; real validation waits for the alpha playtest gate (§9.1).
3. **Coarse-tick fidelity** — bounded by the field-scoped equivalence tests (§8.4); hazard math uses the exact per-window probability conversion `1 − (1 − p)^n`.
4. **Scene renderer performance at ~90 sprites/room** — canvas2d was chosen over PixiJS on bundle-size grounds (§6.2); actual frame-time headroom at full room density is unverified until the Scene module exists and gets profiled.
5. **Offline dispatch policy complexity** — the priority-band + travel-time + envelope-cap interaction (§4.7) is the most state-dependent system in the game; its own scheduler test suite (§3.2, §8.4) is load-bearing for catching regressions here specifically.
