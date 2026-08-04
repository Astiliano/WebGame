# Data Center Operations v2 — "Hyperscale" — Design Spec

Date: 2026-08-03
Status: Draft for adversarial review
Supersedes: v1 (single-file `index.html`, 5-minute timed demo)

## 1. Vision

A persistent, browser-based **GPU-hyperscaler management game** for verdigris.co. The player grows from two racks in a leased colo row to a multi-site AI infrastructure operator. It plays like a hybrid of a management sim and an idle game: active sessions are about placement, power balancing, and expansion decisions; between sessions the facility keeps running, and the player returns to a "While you were away" report. Verdigris products (metering → Signals → Orchestration) are the in-game progression that makes unattended operation safe — the brand message *is* the mechanic.

Design pillars:

1. **Leave it running, come back, manage** (Factorio-ish cadence, no end timer).
2. **Physical logistics matter**: racks are movable assets; space and power are real constraints.
3. **Visibility is power**: without monitoring you see almost nothing; every Verdigris tier converts uncertainty into decisions.
4. **Precision aesthetic**: Verdigris brand — restrained neutrals, teal accent, monospace metrics.

Non-goals for v2.0 (recorded as future work, not built now): prestige/reset meta, multiplayer/leaderboards, procedural site maps, weather/grid events, mobile-first layout (must be *usable* on tablet, optimized for desktop), sound design beyond a small SFX set.

## 2. Player Experience Summary

- **First 10 minutes** (tutorial-by-doing): accept a starter inference contract, drag it onto a rack, watch live power, trip a breaker once (cheap lesson), buy EV2 metering, place second contract safely.
- **First hour**: fill the starter row, lease a second row, buy first GPU racks, take a fixed-term AI training contract, first component failure (with or without warning depending on Signals), first rack move to rebalance a row.
- **Day 2+**: multiple rooms, cooling limits create stranded capacity to engineer around, Orchestration automates placement/restarts, lease-vs-buy decisions on a second site, fleet-level optimization across sites.
- **Away time**: revenue accrues, contracts complete, hazards roll. Ungated risk without upgrades; safe autonomy with them. Return report summarizes earnings, incidents, expirations, and offers one-click catch-up actions.

## 3. Simulation Model

### 3.1 Time

- **Tick = 1 game second = 1 real second** while the tab is open. Fixed-timestep accumulator decoupled from rAF rendering.
- All sim state transitions happen in a **pure reducer** `tick(state) -> state` plus **action reducer** `apply(state, action) -> state`. No `Date.now()`/`Math.random()` inside; a seeded PRNG (`xoshiro128**` or `mulberry32`) lives in state; the only wall-clock read is at the app boundary (computing elapsed offline time).
- **Offline catch-up**: on load, elapsed real seconds are simulated deterministically. First 3600 elapsed seconds at 1s ticks; beyond that, coarse ticks of 60s (economics accrue linearly within a coarse tick; hazard rolls use the 60s-equivalent probability; power patterns use their per-minute mean). Offline accrual is capped at **72 hours**; beyond the cap, time simply doesn't accrue (report says "operations idled"). Catch-up runs synchronously with a progress splash; worst case is 3,600 + (72·60) ≈ 7,920 ticks — trivial for a pure reducer.
- Coarse ticks are part of the reducer contract and unit-tested: `coarseTick(state, 60)` must equal the *economic* result of 60 fine ticks within a tolerance defined by test fixtures for hazard-free scenarios, exact for economics.

### 3.2 Topology

`Site → Room → Row → RackSlot → Rack → Placement (contract ↔ rack assignment)`

- **Site**: has a utility feed capacity (MW) and a location name (fictional: e.g. `PDX-1`, `DFW-2`, `RIC-1`). New sites are acquired by **building** them (large capex + the game's longest construction timer). v2.0 ships with up to **3 sites**.
- **Room**: belongs to a site. Has **cooling capacity (MW of heat rejection, same unit as draw)** and a number of row positions. Rooms are acquired three ways: **leased** (instant, recurring $/day), **purchased** (instant, large one-time cost, no rent), or **built** (cheapest per row position and best base cooling, but a real-time construction timer — hours of game time — before it comes online; the flagship "come back later" mechanic). Leased rooms can be abandoned; owned/built rooms can't (v2.0). New sites are always *built* (longest timer in the game).
- **Row**: a power feed with a breaker limit (MW) and N rack slots (default 5). Buying a row = electrical fit-out cost. Row breaker limit is upgradeable.
- **RackSlot**: empty position; a rack can be installed here.
- **Rack**: purchased equipment with a **hardware tier** (see 3.3), condition (0–100%), age, and up to `slots` placements. Racks are **movable**: within a room (fast), across rooms in a site (slower), across sites (slow + freight cost). While moving, the rack is offline and its placements are suspended (SLA clock keeps running — moving a loaded rack is a real decision).
- **Placement**: a contract assigned to a specific rack, consuming rack compute slots and drawing power per the contract's profile.

### 3.3 Hardware tiers (fictional, GPU-era-flavored)

| Tier | Name | Cost | Compute slots | Idle draw | Max draw | Heat | Notes |
|---|---|---|---|---|---|---|---|
| 1 | AC1 "Air CPU" | $8k | 4 | 0.2 MW | 1.0 MW | ~1:1 draw | starter; CPU contracts only |
| 2 | G1 "GPU Gen1" | $30k | 4 | 0.4 MW | 2.5 MW | 1:1 | unlocks GPU contracts |
| 3 | G2 "GPU Gen2" | $90k | 6 | 0.5 MW | 4.0 MW | 1:1 | better $/slot; needs row ≥ 20MW total sensibly |
| 4 | L1 "Liquid GPU" | $220k | 8 | 0.6 MW | 6.0 MW | 0.6:1 | liquid-cooled: 40% less room-cooling load |

Rack **condition** decays with load-hours and heat stress; low condition raises failure hazard (3.6). **Maintenance action** ($, rack offline 60s) restores condition.

### 3.4 Power

- Each placement has a deterministic **power pattern**: a repeating 60-step (1 step/tick) normalized curve per contract archetype (training = sawtooth bursts to 100%, inference = diurnal-ish wave, batch = square waves), scaled to the contract's max draw on its assigned rack tier, plus small seeded per-contract jitter. Patterns are visible (post-metering) and are the raw material for the placement puzzle — complementary patterns share a row safely.
- **Startup surge**: a placement draws 115% of its max for its first 5 ticks after start/restart (breaker-reset discipline from v1, kept because it makes recovery a puzzle).
- **Row breaker**: if row instantaneous draw > row limit → trip; all placements in the row suspend (draw 0, revenue 0, SLA clock runs). Manual reset requires projected surge sum ≤ limit. With Orchestration: auto staggered restart.
- **Site feed**: sum of row draws can't exceed site utility capacity; exceeding it browns out the *whole site* for 60s (harsh, rare, telegraphed in UI) — the incentive to buy feed upgrades before overbuilding rows.
- **Power cost**: $ per MWh, billed continuously per tick from actual draw. (Numbers in balance file; starting point $80/MWh.)

### 3.5 Cooling & stranded capacity (real this time)

- Each room: `heatLoad = Σ rack heat output` (draw × heat ratio). If heatLoad > cooling capacity, room temperature rises; every rack in a hot room takes accelerated condition decay and a failure-hazard multiplier (visible as an over-temp room state). Cooling upgrades are purchasable per room.
- **Stranded capacity** = row/breaker headroom you can't use because the room's cooling is the binding constraint (or vice versa). The UI surfaces it *only* at Signals tier+ ("Stranded capacity finder" — the v1 feature, now grounded in an actual constraint system instead of a random flag).

### 3.6 Failures

- Per rack per tick hazard `h = base · f(load%) · g(condition) · roomTempMult`, rolled from state PRNG. Failure ⇒ rack offline, placements suspended, repair cost scales with tier.
- **Without Signals**: failures are silent-until-they-happen (rack just goes dark).
- **With Signals**: warning raised `warnLeadTicks` (300–900, seeded) before scheduled failure; player (or Orchestration) can run maintenance in the window to cancel it. This is v1's predictive maintenance with the timing bug fixed and made central.
- **Offline**: hazards roll during catch-up. Without Orchestration, a failed rack stays down (SLA bleeding) until the player returns — the strongest motivator for the upgrade path.

### 3.7 Contracts (the demand side)

- A **contract board** refreshes periodically with offers; player accepts and assigns (or Orchestration auto-assigns). Contract fields: archetype (Training / Inference / Batch / Research-CPU), required tier(s), compute slots, max draw, revenue rate ($/hr), duration (fixed-term for training/batch; open-ended for inference), **SLA**: uptime % over trailing window; breach ⇒ revenue penalty, repeat breach ⇒ contract cancelled + reputation hit.
- **Reputation** (0–5 stars): completing contracts and honoring SLAs raises it; cancellations lower it. Higher reputation gates larger/richer offers (this is the main progression valve; big anchor tenants only appear at high rep).

### 3.8 Verdigris progression (in-game product tiers)

| Tier | In-game name | Effect |
|---|---|---|
| 0 | No monitoring | Only breaker trips and failures are visible after the fact; power shown as `???`; no patterns, no warnings |
| 1 | **EV2 Metering** (per-site purchase) | Live rack/row draw, pattern graphs, history charts |
| 2 | **Signals** (per-site) | Failure warnings, anomaly alerts, stranded-capacity finder, over-temp diagnostics |
| 3 | **Orchestration** (per-site) | Auto-placement suggestions & auto-assign, staggered breaker recovery, auto-maintenance scheduling, safe offline autonomy |

Purchases are per-site (new sites re-create the darkness → visibility arc without a reset mechanic).

## 4. Economy (capex / opex)

- **Cash** is the single currency. Income: contract revenue. 
- **Capex**: racks, rows (fit-out), cooling upgrades, feed upgrades, room purchase, site unlock, Verdigris tiers.
- **Opex**: power ($/MWh), room lease ($/day, billed per tick), repairs, maintenance, freight for cross-site moves.
- **Lease vs buy vs build**: leasing = low upfront, perpetual drag; buying = ~180 leased-days of cost upfront, instant; building = ~60% of purchase cost for a better room, but a construction timer (e.g. starter room ≈ 4h game time, whole site ≈ 24h) during which capital is committed. Construction progresses during offline catch-up — starting a build before logging off is the intended rhythm. Tradeoffs surfaced in UI as payback estimates.
- No loans/debt in v2.0 (future). Bankruptcy is impossible by construction: opex for an idle facility (no placements) is bounded by leases; if cash < 0, leased rooms auto-abandon (with warning) rather than a game-over screen. This keeps the idle contract friendly — you can always claw back.
- All tuning constants live in one `balance.ts` module (single source for review/tuning; nothing hardcoded in reducers).

## 5. Architecture

```
src/
  core/          # pure TS, zero DOM imports — the whole game
    types.ts     # State, entities, actions (discriminated unions)
    balance.ts   # every tuning constant
    prng.ts      # seeded PRNG (serializable state)
    reducer.ts   # apply(state, action), tick(state), coarseTick(state, n)
    catchup.ts   # offline elapsed → simulated state + AwayReport
    save.ts      # versioned schema, migrate(saveVN) chain, export/import
    selectors.ts # derived data (row draw, heat, stranded MW, payback calcs)
    log.ts       # structured ring-buffer logger (level-gated), no console noise
  ui/            # Preact; subscribes to state, dispatches actions
    App, ScreenRouter, SitePanel, RoomView, RowCard, RackCard,
    ContractBoard, AwayReportModal, StatsBar, AlertFeed, SettingsPanel,
    dnd/pointer-drag.ts   # pointer-events drag layer (contracts→racks, racks→slots)
  charts/        # uPlot wrappers (row power history, pattern previews)
  audio/         # tiny WebAudio SFX manager (mutable, off by default until first gesture)
  main.tsx       # boot: load save → catchup → mount UI → start loop
```

- **State flow**: single `GameStore` holds `State`; UI dispatches `Action`s; the fixed-timestep loop dispatches `tick`. Preact subscribes via a tiny store hook (no Redux dependency).
- **Rendering**: DOM/CSS for everything except charts (uPlot canvas). Grid of rooms/rows/racks is DOM — accessibility and text quality matter more than raster perf at this entity count (≤ 3 sites × ~4 rooms × ~4 rows × 5 racks = ~240 racks worst case; DOM is fine with keyed lists and per-second updates).
- **Persistence**: autosave to localStorage every 30s and on `visibilitychange`/`pagehide`; save = `{version, seedState, state}` JSON; export/import as file. Migrations are pure `saveV(n) → saveV(n+1)` functions with tests.
- **Logging**: `log.ts` ring buffer (last 2k entries), levels DEBUG/INFO/WARN/ERROR, tagged by entity id; surfaced in a dev panel (`?debug=1`) and downloadable — satisfies observability requirements without console spam.
- **Determinism tests**: replay test (same seed + action script twice ⇒ deep-equal states), coarse-vs-fine equivalence test, save/load round-trip mid-run ⇒ identical continuation.

## 6. UI / Visual design

- **Brand tokens** (from design.verdigris.co): teal `#0fc8c3` accent (CTAs, active, "live" indicators), zinc/neutral surfaces (dark theme primary — data-center-operations aesthetic), Lato 700 headings, Inter body, **JetBrains Mono for all numeric readouts**, 0.625rem radius, 4px grid. Accent coverage ≤ 30%; alerts use the brand's purple-magenta "Energy" region; financials use orange-yellow "Results" region.
- **Layout**: left rail = fleet nav (sites/rooms) + finances; center = active room view (rows of rack cards); right rail = contract board / alerts / away report access. Top bar: cash (mono, live), power draw, reputation stars, sim clock.
- **Drag interactions** (pointer events, 8px threshold, ghost element, valid-target highlighting, ESC/right-click cancel): contract card → rack (assign); placement chip → another rack (migrate); rack card → empty slot in any row/room/site view (move, with cost/downtime confirmation for cross-room/site).
- **Charts**: per-row live draw vs limit (60-point window), pattern preview on contract hover (post-metering), site-level sparkline.
- **Away report**: modal on return — duration, net cash Δ, contracts completed/expired, incidents (failures, trips, SLA breaches) with timestamps, one-click "repair all / reset all" (costed) actions.
- **Keyboard/a11y**: all drag actions have click-alternatives (select source → select destination); focus-visible states; charts have text equivalents (current/peak numbers).

## 7. Testing & quality gates

- TDD per project rules: reducer/balance/catchup/save tests written first (Vitest). Coverage target: core ≥ 90% lines; UI components smoke-tested via @testing-library/preact for critical flows (assign, trip, reset, away report).
- TypeScript strict; no `any`, no non-null assertions; ESLint + typecheck + tests in CI (GitHub Actions) gating deploy.
- Playwright end-to-end smoke on the built artifact: boot → accept contract → assign → observe revenue; save → reload → catchup path.
- Bundle budget: ≤ 200KB gzipped JS total (Preact ~4KB + uPlot ~15KB leaves ample room; enforced by CI check).
- Deploy: GitHub Actions builds Vite → publishes to Pages. v1 preserved at `/v1.html` (renamed copy) for reference; v2 becomes `index.html`.

## 8. v2.0 shipping scope vs later

**Ships in v2.0**: 1→3 sites, lease/buy/build rooms (construction timers), site construction, 4 rack tiers, 4 contract archetypes, SLA + reputation, cooling/stranded capacity, failures + Signals warnings, all 3 Verdigris tiers, rack moves (all scopes), offline catch-up + away report, saves/migrations/export, full brand skin, SFX (6–8 cues).

**Explicitly later**: prestige meta, debt/financing, spot-market power pricing, grid events, procedural contracts beyond archetype templates, leaderboards, PWA/offline-app packaging, mobile layout.

## 9. Addendum — final vision (post-review, post-ideation; supersedes conflicting text above)

**Identity**: the game is a realistic sim of **"How to start your own GPU data center and scale."** Working title: *Hyperscale*. Realism drives mechanics; Verdigris products appear as themselves.

### 9.1 Personnel, tools & work orders (new core system)
- Every physical action is a **work order**: rack/stack a server, install/move a rack, repair, maintenance, electrical fit-out, fiber pulls, cooling install, room/site construction.
- Duration = base labor-hours ÷ (crew effective rate × tool multipliers). Jobs queue per site; progress continues during offline catch-up.
- **Staff roles**: Technician (rack/stack, repair, maintenance), Electrician (rows, breakers, feeds), Network tech (fiber, links — may fold into Technician for alpha), Project Manager (adds concurrent job slots + speed bonus). Staff have skill levels 1–3 that grow with completed jobs (named staff, light personality). Salaries are opex.
- **Tools/equipment purchasable** (per site inventory): server lift, pallet jack, diagnostic kit, electrical toolset, etc. — speed multipliers or job-type unlocks.
- **Contractor fallback**: any job can be done by external contractors (expensive, slower, always available) so the player is never deadlocked; hiring in-house is the optimization.
- **The founder IS a worker** (special staff unit, always available, decent generalist): early game the player does their own rack-and-stack and troubleshooting. Hands-on tasks are decision-shaped (what to check/swap, in what order), not twitch minigames. Troubleshooting depth scales with monitoring tier: tier-0 = trial-and-error part swaps; EV2 = power signature narrows subsystem; Signals = fault pinpointed. Delegation ladder = the game arc: do it yourself → first hire → coverage teams → Orchestration.

### 9.2 Geography & staffing coverage (new)
- Sites (and nearby leased buildings) sit on a simple map with **travel times**. Staff have a home base and a coverage range; a job/incident at a site incurs the responder's travel time before work starts.
- Strategy: one tech can cover several close sites until workload density forces dedicated staff. Interplay with Signals: a 5–15 min failure warning is only actionable if someone can arrive in time — remote visibility vs. truck rolls, Verdigris's actual real-world pitch.

### 9.3 Inter-site networking (new, late-game)
- Fiber links between buildings/sites: buildable (work orders), with bandwidth capacity — the third capacity dimension after power and cooling. Distributed contracts (multi-site training, geo-redundant inference) require adequate links. Link cuts are an incident type Signals can catch.

### 9.4 Active cooling management (deepened from §3.5)
- Cooling is **equipment, not a room stat**: CRAC/CRAH units and chillers are purchased, installed (work orders), consume power (cooling overhead makes **PUE** a real, improvable metric), have setpoints, degrade, fail, and need maintenance. Liquid cooling is an infrastructure investment enabling high-density tiers. Room cooling capacity = sum of installed working units.

### 9.5 Accepted systems from ideation
- **Time-of-day power pricing + demand-response events** (utility pays curtailment).
- **Hardware generations & obsolescence**: new GPU gens on slow cadence; contracts demand newer tiers; resale/refurb/demote-to-batch paths (kills the need for prestige resets).
- **PUE as a headline score** alongside cash.
- **Blueprints** (Orchestration unlock): stamp saved row/rack layouts as one big work order.
- **Milestones/achievements** ("First Megawatt", "Five Nines", "Three Sites").
- **Light event system** (heat waves, GPU gluts, contract floods) — build last, keep sparse.
- Deferred: staff night-shift scheduling; multiplayer; prestige; procedural maps.

### 9.6 Visualization & animation (new)
- The room view is a **2D animated scene**, not just cards: staff avatars physically walk to job sites (simple waypoint pathing), work animations play at the rack/unit, and **progress bars** float over active work orders (and over racks under construction/repair). Trucks/freight for deliveries and cross-site moves may appear at the loading dock (stretch).
- Requirement: the scene is a *view* of sim state, never a source of truth — job completion is sim-time-driven; animations are cosmetic interpolation. Offline catch-up needs no animation replay.
- **Open question for review round 2**: renderer for the scene layer (PixiJS v8 embedded canvas vs hand-rolled canvas2d) and art direction (clean vector/schematic style consistent with Verdigris "precision instrument" brand vs pixel-art warmth). The v1 "no engine" decision predates this requirement and may be revisited for the scene layer only; dashboard/panels stay DOM.

### 9.7 Asset management & budget (new)
- **Asset registry**: every physical thing (rack, GPU sled, cooling unit, tool, spare part, fiber segment) is a tracked asset with id, tier/model, purchase date/price, location, condition, warranty, book value (depreciation schedule), and history. Asset ledger UI with filters; resale/salvage flows read book value; obsolescence (hardware generations) operates on the registry.
- **Budget system**: monthly P&L (revenue, power, leases, salaries, maintenance, depreciation), capex/opex breakdown, cash-flow forecast based on current contracts/costs, and player-set budget envelopes per category with alerts when forecast exceeds envelope (decision-support, not hard caps). This is the CFO layer that makes scaling legible.

### 9.8 Modular construction mandate (binding on implementation planning)
The game must be built as **independent modules with typed contracts**, connected late — not one monolith. Rationale: parallel development by multiple agents/teams, isolated troubleshooting, feature addition without cross-system breakage. Candidate seams (to be formalized by the phase-2 decomposition round): sim domains (power, thermal/cooling, contracts/SLA, workforce/jobs, economy/budget, assets, construction, network) as separate reducers composed by an orchestrating tick; presentation modules (dashboard UI, scene renderer, charts, away report) consuming read-only selectors and emitting actions; infrastructure (save/migrate, catch-up, logging, RNG) as leaf libraries. Each module: own test suite, own fixtures, explicit interface file, no reaching into another module's internals.

### 9.9 Review round 1
Both adversarial reviews (game design + architecture) returned findings; all resolutions are recorded in `docs/superpowers/reviews/2026-08-03-spec-review-round1.md` and are binding on implementation. Highlights: hashed per-decision randomness (no sequential PRNG stream), exact per-cycle pattern aggregates for wear/heat (no coarse-tick exploit), interval-based discrete transitions (SLA, lease abandonment), visibilitychange routed through catch-up, phased **alpha slice** before full scope, Signals+staff = offline protection.

### 9.10 Delivery phasing
- **Alpha (first playable, ship to a preview URL)**: 1 site, founder does all labor, lease-only rooms, 2 rack tiers (AC1, G1), 2 contract archetypes (Inference, Batch), EV2 + Signals, in-room rack moves, basic cooling units, saves + offline catch-up + away report, brand skin. Playtest gate here.
- **Beta**: staff hiring + tools + contractor fallback, buy/build rooms + construction, G2/L1 tiers, training/research contracts, Orchestration, full moves, hardware generations, power pricing.
- **1.0 (verdigris.co)**: multi-site + map + geography staffing, networking, blueprints, events, milestones polish, SFX.

## 10. Open risks (tracked, not blocking)

1. **Balance is unproven** — mitigated by `balance.ts` centralization + a headless "bot player" sim test that plays N hours of strategy scripts and asserts economy sanity bounds (no runaway exponential, first hour progression hits milestones).
2. **Idle-cadence fun is hard to verify pre-launch** — mitigate with away-report quality and generous catch-up actions; playtest after v2.0.
3. **Coarse-tick fidelity** — bounded by equivalence tests; hazard math uses per-window probability conversion `1-(1-p)^n`.
