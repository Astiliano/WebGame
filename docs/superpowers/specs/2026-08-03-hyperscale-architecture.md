# Hyperscale — Modular Build Architecture (Revision 3, final)

Date: 2026-08-03. Companion document to `2026-08-03-datacenter-v2-design.md` (Revision 8, review-locked). This document does not alter any game mechanic, number, or phasing decision from that spec — it decomposes the §8 architecture (pure-reducer sim, hashed randomness, discrete-event catch-up, Preact UI, canvas2d scene, uPlot charts, save/migrate, selector-scoped store) and §9 phasing into independently buildable modules with typed contracts, so the system can be built by multiple agents/teams in parallel with low, well-scoped conflict surface, and so failures localize to one module instead of the whole sim.

**Revision 2** applies all 18 binding resolutions from `2026-08-03-arch-review-round1.md` (three-lens review: spec-coverage, parallel-buildability, contract-completeness). Headline changes: three coverage-orphaned systems promoted to first-class domains (`verdigris`, `incidents`, `progression`); a `ui/DebugPanel` module named explicitly; the "zero-conflict" claim corrected to describe `domain-events.ts`/`ACTION_OWNER`/`EVENT_OWNER` honestly as an append-only shared touchpoint rather than a fully partitioned file; selector-body ownership reassigned to match domain ownership; concrete `WorkforceState`/`EconomyState` sketches added; budget envelopes corrected to fleet-wide scope; and several parallel-buildability mechanics (day-1 real state types, the catch-up tick-boundary invariant, settle-depth cascade classification) tightened. Supersedes Revision 1 in full; resolution numbers below (R1–R18) refer to the review document's binding list.

**Revision 2 coverage-fix (post-hoc)**: a follow-up coverage re-verify found one surviving orphan — Blueprint stamping (design spec §4.6) had zero mentions anywhere in Revision 2. Fixed by single-owner ruling: `workforce.ts` owns both the blueprint template state and the `blueprint.save`/`blueprint.stamp` actions (§2.9), stamping expands into existing work-order payload kinds rather than a new one, and the feature's phasing was verified against the design spec directly — it's 1.0-scope (§9.3), not Beta (§9.2), despite Orchestration itself (its prerequisite tier) being Beta-available. No module count change — this reuses `workforce.ts`, it doesn't add a file.

**Revision 3** applies the full round-2 re-verify (three lenses again: coverage, parallel-buildability, contracts), on top of the Blueprint coverage-fix above. Coverage: nothing further (Blueprint was the last orphan). Parallel-buildability: a real bug fixed in §2.6's `catchUp()` reference code (a stale-read decrement bug that silently fast-forwarded sim time past real away-time); a firm Track-5 rebalance (`verdigris`→Track 1, `incidents`→Track 4, `progression`→Track 6 — Track 5 gates both integration checkpoints and was carrying 3 extra domains it didn't need to); a non-null-assertion removed from `EconomyState`'s example (envelopes keyed as a `Record`, matching the doc's own no-`!` CI gate); and an explicit invariant added to the settle-depth cascade table (incident-worthy events must be depth-1 tick-emissions, never depth-2 settle-emissions). Contracts: four new `verdigris` consumer relationships declared (assets/thermal/workforce/contracts each read verdigris's tier-gating selectors, alpha-day-one paths for Signals-gated warnings); the incidents auto-clear mechanism specified (paired resolution events vs. selector-polling, per incident kind); the "first prevented failure" milestone's `assets`→`progression` dependency made concrete (`preventedFailureCount`); `contracts`↔`topology` added to the Level-1 pairwise list; and the job-completion fan-out event-naming convention enumerated per `WorkOrderPayload` kind.

**Revision 3 (final) — depth/ownership contradiction fix**: the contracts lens's final confirm caught a self-inflicted bug in Revision 3's own new §2.10 content: the job-completion fan-out table labeled every event "owned by `workforce`" while its own consumer column named a *different* domain's `applyEvent` as the handler — impossible under `EVENT_OWNER`'s single-owner-per-kind model (§2.4/§2.5) — and phrased several rows as chains ("X triggers Y's `applyEvent`, which emits Z"), which put the auto-clear table's `incident.resolved` companions at depth 3, one past the depth-1-only invariant §2.5 states for incident-worthy events. Fixed, §2.10 only: every fan-out event is now named for and routed to its actual consuming domain (e.g. `assets.rackRepaired`, `topology.slotOccupancyChanged`, `contracts.placementResumed`), and completions with more than one consequence emit their full sibling set together in `workforce.tick()`'s single depth-1 return — never chained through an intermediate domain's `applyEvent`. All three review lenses report zero further findings after this fix.

Owner directive this document satisfies: build in pieces, connect later — easier troubleshooting, easier feature addition, parallel development instead of one massive system.

**Headline numbers**: 50 modules across 5 buckets (7 foundation/leaf libraries, 13 sim-domain reducers, 4 engine/infrastructure modules, 25 presentation modules, 1 boot module), organized into 6 parallel build tracks after the sequential foundation layer.

---

## 1. Module inventory

### 1.1 Foundation (sequential, lands first — blocks everyone else)

These are contract files, not logic-heavy modules. They should ship in hours, not days, because every other module's types depend on them compiling.

| Module | Purpose | Buildable in isolation | Test fixture strategy |
|---|---|---|---|
| `core/ids.ts` | Branded id types (`SiteId`, `RoomId`, `RowId`, `SlotId`, `RackId`, `ContractId`, `PlacementId`, `StaffId`, `JobId`, `LinkId`, …) so entity ids can't cross-assign by accident. | Yes, zero deps. | Type-level tests only (`expectTypeOf` — a `RackId` must not be assignable where a `SiteId` is expected). |
| `core/types.ts` | `GameState` composition (§2 below), the top-level `Action` discriminated union (imports each domain's action variants), `TickContext` shape. | Yes, but is the contract every other module builds against — ships with placeholder/empty domain state shapes on day 1, refined as domains land (each domain PR adds its own slice + action variants, additive only). | Schema shape tests: every domain key present, every `Action.kind` maps to exactly one domain in `ACTION_OWNER` (exhaustiveness — see §2). |
| `core/domain-events.ts` | The cross-domain event vocabulary (`DomainEvent` discriminated union) — the *only* channel domains use to affect each other. | Yes, zero deps beyond `ids.ts`. Ships with the **known** event set from this document (§2.5, §4); it is *not* a one-time freeze — see the append-only-by-region protocol below (R12/R18). | Exhaustiveness test: every `DomainEvent.kind` has exactly one owning domain in `EVENT_OWNER`. |
| `core/balance.ts` | Every tuning constant from the design spec (hardware tiers §3.6, revenue multipliers §5.1, site-1 capacity ceiling §3.5.1, reputation thresholds §3.7, budget floors §5.4, starting price list §5.1, etc.) — data only, no logic. | Yes. | Snapshot test transcribing every numbered table in the design spec (§3.5.1, §3.6, §5.1, §5.3, §5.4) into asserted constant values — this is the module that keeps balance changes to one file and one PR. |
| `core/prng.ts` | Hashed RNG: `hash(seed, entityId, purpose, timeIndex) -> [0,1)`. No sequential call-count state. | Yes, zero deps. | Golden-vector table (fixed inputs → fixed outputs, catches accidental hash-function changes), distribution/uniformity test, and a same-inputs-same-output determinism test. |
| `core/sim-time.ts` | Tick ⇄ seconds ⇄ game-day conversions; `TickContext` factory; the 60-step power-pattern step index helper (§3.4). | Yes, zero deps. | Pure conversion unit tests (tick 3600 == 1 hour, day boundaries, etc.). |
| `core/log.ts` | Structured ring-buffer logger (2k entries, DEBUG/INFO/WARN/ERROR, tagged by entity id), save-excluded. | Yes, zero deps. | Level-gating tests, ring-buffer eviction test, tag-filter query test. |

**Interface-freeze deliverable — types are real from day 1, only behavior is stubbed (R15)**: alongside the real foundation files, this phase ships one **stub implementation per sim domain** (`core/domains/<domain>.stub.ts`), each satisfying the real `DomainModule<S>` interface with a no-op/trivial *body*. There is no stub→real *type* swap, ever: each domain's complete state interface (e.g. `TopologyState`) is written and exported from that domain's real file (`core/domains/topology.ts`) as its literal first deliverable (R14, §4), and `core/types.ts` type-only-imports it from that real path from hour one (`import type { TopologyState } from './domains/topology'`). Only the *reducer body* — `tick`/`applyAction`/`applyEvent` logic — has a separate `.stub.ts` implementation that gets swapped for the real one in `DOMAIN_ORDER`'s module registry as each track lands its logic (§4). This is what lets every downstream track start building *immediately* against a compiling, composable system with real, final types instead of waiting on real domain logic — see §4.

### 1.2 Sim-domain reducers (13 modules, parallel after foundation)

Each domain is a pure `DomainModule<S>` (§2). None imports another domain's reducer file. Cross-domain reads go through `core/selectors/*`; cross-domain effects go through `DomainEvent`.

| Module | Purpose | Buildable in isolation | Test fixture strategy |
|---|---|---|---|
| `core/domains/topology.ts` | Site/Room/Row/RackSlot structure; room floor positions, row breaker limit, site utility feed (§3.3); room lease/purchase/build lifecycle *state machine* (transition validity, abandonment); slot occupancy pointers. | Yes — needs only foundation types + a fixture `TopologyState`. | Scripted lease→abandon, slot fill/vacate sequences; property test: slot occupancy never references a non-existent rack id. |
| `core/domains/assets.ts` | Rack/CoolingUnit/Tool entities: tier, condition, age, book value/depreciation, asset registry + retention pruning (§5.5); hardware-generation unlock flags feeding the refresh queue (§3.6). **Also owns `preventedFailureCount` (round-2 fix)**: incremented when a scheduled-failure warning (§3.8) is cancelled by a condition-restoring repair before its due tick — `assets` is the sole owner of both facts (the scheduled hazard and the repair that cancels it), so it's the only domain that can compute this without a cross-domain race. Exposed via `core/selectors/assets.ts` for `progression`'s "first prevented failure" milestone (§1.2 `progression.ts` row) to poll. | Yes — fixture assets + scripted install/condition-decay/repair/resell sequences; reads `verdigris`'s Signals-tier gate via `core/selectors/verdigris.ts` to decide whether a scheduled-failure warning is exposed at all (§3.8, round-2 fix — new Level-1 pair, §4). | Condition-decay curve tests, book-value depreciation tests (50%→25% on supersession), retention-pruning boundary tests (rolling-50-events/asset), prevented-failure-count-increments-only-on-cancel-before-due-tick test. |
| `core/domains/power.ts` | Per-placement power patterns (§3.4), startup surge, row breaker trip/reset, facility power pool, site feed browns-out, DR curtailment intervals, $/MWh billing events. | Yes — fixture rows/racks + scripted draw sequences; consumes `contracts` archetype/tier data only via a frozen read-only type (no import of `contracts.ts`). | Breaker-trip threshold tests, surge-window tests, exact-aggregate energy tests (feeds §3.2's coarse-vs-fine exactness). |
| `core/domains/thermal.ts` | Room heat load vs. installed cooling capacity, over-temp state, condition-decay/hazard-multiplier signal to `assets`, cooling-unit throttle on facility-feed overdraw (§3.5). | Yes — fixture heat loads; reads `power`'s draw via `core/selectors/power.ts`, and `verdigris`'s Signals-tier gate via `core/selectors/verdigris.ts` to decide whether over-temp diagnostics are exposed vs. silent (§3.10, round-2 fix — new Level-1 pair, §4). | Over-temp threshold tests, L1 40%-cooling-load-reduction test, stranded-capacity binding-constraint classification tests. |
| `core/domains/workforce.ts` | Staff entities (incl. founder as staff-of-one, §4.1), skill growth, work-order priority-band queue with a typed per-job-kind payload union (§2.9), atomic/deterministic claiming (§4.3), travel-time/coverage (§4.2), offline dispatch policy (§4.7), envelope-capped auto-repair/contractor-escalation spend requests, work-order history retention (**rolling 200/site + lifetime aggregates**, §5.5). **Also owns Blueprint stamping (§4.6, coverage fix)**: blueprint template storage (`blueprints: BlueprintTemplate[]`, §2.9) and the `blueprint.save`/`blueprint.stamp` actions — single-owner by design (team-lead ruling) rather than splitting template storage from the stamping action across two domains. `stamp` doesn't introduce a new work-order payload kind; it expands a template into a batch of ordinary `install`/`coolingInstall`/`electricalFitOut` work orders workforce already knows how to enqueue (§2.9) — so `topology`/`assets`/`construction` see nothing new downstream, keeping the "single owner, simple contract" property real rather than just declared. `blueprint.stamp` reads `core/selectors/verdigris.ts`'s Orchestration-tier gate before accepting the action (declared dependency, new Level-1 pair below). | Yes — fixture staff + scripted job-queue sequences; issues `DomainEvent`s to request spend, never spends directly (economy owns cash); reads `verdigris`'s tier gate via `core/selectors/verdigris.ts` for troubleshooting depth (§4.1: tier-0 trial-and-error, EV2 narrows subsystem, Signals pinpoints fault) in addition to the Orchestration gate `blueprint.stamp` already declares above (§3.8/§4.1, round-2 fix — new Level-1 pair, §4). | Claiming-atomicity replay test (two responders can't claim one job), priority-band ordering test, anchor-rack elevated-priority test (§4.3), founder-fatigue 0.5× effectiveness test, retention-pruning boundary test (200/site), blueprint-stamp-expands-to-correct-batch test, blueprint-stamp-rejected-below-Orchestration-tier test. |
| `core/domains/construction.ts` | Room/site build progress state machine, crew-scaling diminishing returns with 25% floor (§4.5); emits `construction.completed` consumed by `topology`. | Yes — fixture build jobs; **ships as a no-op stub through alpha** (§6). | Duration/crew-scaling curve tests, floor-clamp test. |
| `core/domains/contracts.ts` | Contract board offers/expiry, archetype/tier legality (§3.6/§3.7), Placement (contract↔rack link), SLA outage-interval tracking and breach handling, per-site deterministic reputation accrual (§3.7), anchor-contract signing/renewal/variant state (§5.1), contract history retention (**rolling 100 + lifetime stats**, §5.5). Reads `core/selectors/power.ts` for DR-curtailment intervals and breaker-trip state — required to distinguish SLA-exempt DR outage intervals from SLA-counting breaker trips when computing outage-interval SLA math (R8). | Yes — fixture board + scripted accept/assign/breach sequences; reads rack tier/slot data via `core/selectors/assets.ts`/`core/selectors/topology.ts`, row/DR state via `core/selectors/power.ts`, and `verdigris`'s Orchestration-tier gate via `core/selectors/verdigris.ts` for auto-router eligibility (§3.10, round-2 fix — new Level-1 pair, §4). | SLA-breach rep-loss cap test, reputation-threshold (55/130/190) tests, anchor size-threshold and grandfathering tests, anchor-exclusion-from-auto-router test, DR-vs-breach SLA classification test, retention-pruning boundary test (100). |
| `core/domains/economy.ts` | **Fleet-wide** cash ledger (R11 — budget envelopes are one CFO budget across all owned sites, not per-site), revenue formula (§5.1) as a pure function of `power` draw + `contracts` multiplier/anchor-bonus (read via selectors, never imported directly), budget envelopes (share-of-**fleet-wide** trailing-30-day revenue + absolute/indexed floors, §5.4 — repairs floor = `max($3k, highest top-tier repair cost across all owned sites)`, read via `core/selectors/assets.ts`), online-alert vs. offline-hard-cap spend authorization computed against the fleet-wide category cap, P&L aggregation, freight/contractor fee lines, forced-abandonment trigger (§5.3, incl. the starter room's 21-day auto-abandonment exemption). | Yes — fixture ledger + scripted revenue/spend sequences. | Margin-floor structural test (never negative across the multiplier table incl. anchor bonus), fleet-wide envelope hard-ceiling test (offline spend request above the *fleet* ceiling is rejected regardless of which site requested it), indexed-repair-floor test across a multi-site, mixed-tier fixture, 24h-continuous-negative-cash abandonment trigger test, **named 21-day starter-room bootstrap-exemption test (§5.3, coverage fix)**: the starter room does not auto-abandon on a continuous-negative-cash streak inside game-day 0–21 even if the streak exceeds 24h, and the general rule applies normally from day 22 onward — a dedicated test, not folded into the generic abandonment-trigger test above, since it's a time-boxed exception to that rule rather than an instance of it. |
| `core/domains/network.ts` *(Beta stub / 1.0 real)* | Fiber links, bandwidth capacity, link-cut hazard, distributed-contract bandwidth validation (§3.9). | Yes — fixture links; **ships as a no-op stub through alpha and Beta** (§6). | Bandwidth-validation test, link-cut hazard-roll test (once real). |
| `core/domains/events.ts` *(1.0 stub-until-then)* | Scheduled event instances (heat wave, GPU glut, contract flood, §3.11) as interval-based hashed-random effects; emits `DomainEvent`s consumed by `thermal`/`economy`/`contracts` — owns no other domain's state. | Yes — fixture event calendar; **ships as a no-op stub through alpha and Beta** (§6). | Frequency-bound test (~1/site/week), effect-boundedness/time-box test per archetype. |
| `core/domains/verdigris.ts` **(new, R1)** | Per-site Verdigris tier state (None/Trial-EV2/EV2/Signals/Orchestration, §3.10), trial-meter grant/expiry (30 min of play or immediate on real purchase), tier-purchase actions, and the **gating selectors every other surface reads**: visibility (is draw/pattern data even legible — `power`/UI), warning eligibility (`thermal`/`assets` failure-warning lead time), automation eligibility (`workforce` auto-maintenance/auto-assign, `contracts` auto-router threshold), and progressive-disclosure flags (`ui/*`, §6.6). Never mutates another domain's state — it only publishes gating flags via `core/selectors/verdigris.ts` that other domains/UI choose to branch on. | Yes — fixture per-site tier state + scripted purchase/trial-expiry sequences. | Trial-expiry-at-30-min test, tier-purchase-is-per-site test (buying EV2 at site A never flips site B), gating-selector correctness test against a matrix of (tier, feature) pairs from §3.10. |
| `core/domains/incidents.ts` **(new, R2)** | Persisted, save-schema cross-domain alert/incident history (**rolling 500 + aggregates**, §5.5) and the acknowledge/snooze state machine (§6.1: auto-clear on resolve, acknowledge moves to history without resolving, snooze 1h/next-session). Distinct from `core/log.ts`'s save-excluded debug ring buffer — this is player-facing, persisted history. A pure *observer*: it never owns primary business state, only a denormalized copy for the feed/away-report. Populated via a companion `incident.recorded` event (owned by `incidents`) that any domain emits alongside its primary event when something incident-worthy happens (breaker trip, SLA breach, budget breach, link cut, rack failure) — see §2.5. | Yes — fixture incident list + scripted ack/snooze/auto-clear sequences. | Auto-clear-on-resolve test, snooze-duration test (1h vs. next-session), retention-pruning boundary test (500), companion-event-never-missing test (every event kind flagged incident-worthy in `domain-events.ts` has a paired `incident.recorded` emission, checked by a lint-adjacent static test). |
| `core/domains/progression.ts` **(new, R3)** | Milestone detection (first rack POST, first site construction complete, first prevented failure, first $1M month, "First Megawatt"/"Five Nines"/"Three Sites", §2) and tutorial-step state (§2 first-10-minutes sequencing). Emits `milestone.reached` events that `audio/sfx.ts` and UI consume; never itself plays audio or renders. Reads other domains' state only via their selectors (e.g. `core/selectors/economy.ts` for the $1M-month check). **"First prevented failure" declared explicitly (round-2 fix, was implied not stated)**: `progression`→`assets` — `progression.tick()` polls `core/selectors/assets.ts`'s `selectPreventedFailureCount(siteId)` and fires `milestone.reached` the first tick it goes from 0 to 1; next-tick selector poll, same pattern as §2.5's cascade table (not a settle-pass event, since a milestone firing "one tick late" relative to the underlying repair is imperceptible). | Yes — fixture progression state + scripted milestone-trigger sequences. | One test per named milestone trigger condition, tutorial-step-advance test, no-double-fire test (a milestone event fires exactly once per save), prevented-failure-milestone-fires-on-0-to-1-transition test. |

### 1.3 Orchestration & engine infrastructure (4 modules, parallel after foundation)

| Module | Purpose | Buildable in isolation | Test fixture strategy |
|---|---|---|---|
| `core/reducer.ts` | The orchestrator: `tick(state) -> state`, `apply(state, action) -> state`; owns `DOMAIN_ORDER` and the settle-pass event loop (§2). | Yes, against the day-1 domain **stubs** (§1.1) — never blocks on real domain implementations; swaps stubs for real modules incrementally as they land. | `tick-pipeline.test.ts`: scripted multi-tick, multi-action sequences against the stub set, then re-run against each real domain as it lands. |
| `core/catchup.ts` | Dependency-ordered discrete-event scheduler (§3.2): fine-resolution for the first 3,600s, then event-jumping; exact-aggregate continuous accrual; offline accrual curve (100%/50%/0% @ 24h/72h); negative-elapsed-time clamp. | Yes, against domain stubs + their `nextScheduledEventTick`/`advanceContinuous` hooks. | Own unit-test suite, separate from tick-reducer tests, per §8.4 mandate: coarse-vs-fine field-scoped equivalence, 72h perf test (<2s), hazard-window `1-(1-p)^n` conversion test. |
| `core/save.ts` | Versioned save schema, `migrate(saveVn) -> saveVn+1` chain, export/import, retention pruning orchestration (delegates per-domain retention rules, §5.5). | Yes, against domain stub state shapes; each domain's own migration tests are written by that domain's owner, before the corresponding feature ships (§8.3 mandate). | Round-trip test (serialize→deserialize == identity), migration-chain test per version bump, mid-run save/continue equivalence test (§8.4). |
| `core/selectors/index.ts` (barrel + `SelectorBag`) | Composes the `SelectorBag` passed via `TickContext` from each domain's own selector file; owns nothing beyond the composition itself. **Ownership correction (R13)**: Track 5 owns only this barrel — it does *not* write selector bodies for domains it doesn't own. | Yes, against the per-domain selector modules' *type signatures* (agreed at Foundation time) even before their bodies are real. | `SelectorBag` composition test (every domain key present), barrel-import-only test (barrel never reaches into a domain's reducer file). |
| `core/selectors/<domain>.ts` *(one per domain, 13 files)* | Derived, read-only data for that domain: e.g. `selectors/power.ts` → row draw/PUE, `selectors/economy.ts` → payback calcs/revenue-per-MW, `selectors/thermal.ts` → stranded-MW + binding constraint. **Owned by the same track that owns the domain (R13)** — Track 2 owns `domains/power.ts` *and* `selectors/power.ts`, not Track 5 — because a selector is just the domain's read-only public API and nobody understands a domain's state shape better than its own track. This is the **only** legal cross-domain read path (§2.2/§2.3). | Yes, against fixture `GameState` snapshots — no live sim needed; ships alongside the domain's state interface as part of its first deliverable (R14, §4). | Pure-function unit tests per selector against hand-built fixture states; a "selector never mutates" property test. |

### 1.4 Presentation (25 modules, parallel after foundation — needs only fixture `GameState` + frozen selector signatures, not a working sim)

| Module | Purpose | Buildable in isolation | Test fixture strategy |
|---|---|---|---|
| `ui/App.tsx`, `ui/ScreenRouter.tsx` | Shell composition, three-column layout, view routing (§6.1). | Yes, against a fixture store. | Smoke test: mounts with a fixture `GameState`, no crash. |
| `ui/SitePanel.tsx` | Left-rail fleet nav (sites/rooms tree). | Yes. | `@testing-library/preact` render against fixture topology. |
| `ui/RoomScene.tsx` | Center-stage Scene-view host wiring the `scene/` canvas renderer into the DOM overlay coordinate system (§6.2). | Needs `scene/renderer.ts`'s public API (frozen early) but not the real sim. | Fixture room state → renderer smoke test, no crash on 90-sprite fixture. |
| `ui/RoomTable.tsx` | Table-view (accessibility floor, §6.1) — every Scene action must be reachable here. | Yes, against fixture entities. | Parity test: enumerate Scene-view action list, assert each has a Table-view keyboard path. |
| `ui/RowCard.tsx`, `ui/RackCard.tsx` | Row/rack detail cards (both Scene-adjacent and Table-adjacent). | Yes. | Render tests against fixture rack/row states across condition/hazard ranges. |
| `ui/ContractBoard.tsx` | Contract offers, accept/assign UI, anchor-signing variant choice (§5.1). | Yes, against fixture offers. | Render + interaction tests (accept dispatches correct `Action`). |
| `ui/AwayReportModal.tsx` | Severity headline, line items, one-click costed catch-up actions (§6.5). | Yes, against a fixture `AwayReport`. | Snapshot tests across a clean-run fixture and a worst-incident fixture. |
| `ui/StatsBar.tsx` | Top-bar chrome, progressive-disclosure-exempt (§6.6). | Yes. | Renders fully populated even against a minimal fixture (PUE/cash/rep/clock all present from alpha). |
| `ui/AlertFeed.tsx` | Persistent alert strip, hysteresis/debounce collapse (§6.4). | Yes. | Debounce-window collapse test against a scripted repeat-trigger fixture. |
| `ui/AssetLedger.tsx` | Virtualized/windowed asset registry table, bulk actions, refresh-queue saved view (§5.5, §3.6). | Yes, against a large fixture (thousands of rows) to validate virtualization. | Scroll/windowing perf smoke test; bulk-select/bulk-action interaction test. |
| `ui/BudgetPanel.tsx` | Envelope shares/floors, forecast-vs-envelope warnings, monthly re-allocation prompt (§5.4). | Yes. | Renders against fixture P&L; re-allocation-prompt trigger test. |
| `ui/SettingsPanel.tsx` | App settings (debug flag, export/import save, etc.). | Yes. | Render smoke test. |
| `ui/DebugPanel.tsx` **(new, named module — R4)** | `?debug=1`-gated dev panel: live `core/log.ts` ring-buffer viewer, live `GameState` JSON dump, "download replay bundle" (seed + action log) button. The replay bundle is an accepted extension beyond the design spec's text, recorded here explicitly rather than left implicit (§5 troubleshooting seams). | Yes, against a fixture log buffer + fixture `GameState`. | Query-param-gating test (`?debug=1` mounts it, its absence doesn't), replay-bundle-download-produces-replayable-fixture test. |
| `ui/NowPanel.tsx` | Glanceable check-in surface: blocked jobs, envelope prompts, refresh-queue count, expiring offers, unacknowledged incidents; snooze/acknowledge model (§6.1). | Yes. | Auto-clear-on-resolve test, snooze-duration test, progressive-disclosure-of-refresh-queue-item test. |
| `ui/StaffPanel.tsx` | Staff roster; appears at first-hire unlock (absent all of alpha, §6.1/§9.1). | Yes. | Progressive-disclosure gating test: absent when no staff hired, present after. |
| `ui/WorkOrderPanel.tsx` | Site-wide work-order queue (right-rail tab + Table-view entity type). | Yes. | Render against fixture job queue across priority bands. |
| `ui/FleetCommandPanel.tsx` *(1.0)* | Cross-site KPIs, binding constraints, contract auto-router, side-by-side comparison (§7.2). | Yes, against a multi-site fixture — not gated on real multi-site sim. | Render + auto-router-threshold test against fixture offers. |
| `ui/MapView.tsx` *(1.0)* | Geography, travel times, inter-site links; interactive at 1.0; bound to the same accessibility floor as Table view (§6.1). | Yes, against fixture geography data. | Accessibility-floor parity test, same pattern as RoomTable. |
| `ui/dnd/pointer-drag.ts` | Pointer-events drag layer (8px threshold), applies to contract→rack, placement→rack, rack→slot (§6.3). | Yes, framework-agnostic. | Synthetic pointer-event sequence tests (threshold, ESC/right-click cancel). |
| `ui/dnd/canvas-hit-test.ts` | Canvas hit-testing against the render entity list + DOM overlay coordinate sync. | Yes, given a fixture render entity list. | Hit-test accuracy tests against known entity bounding boxes. |
| `scene/renderer.ts` (+ sprite modules) | Hand-rolled canvas2d renderer — shapes/motion only, no text (§6.2); a pure *view* of sim state, never a source of truth. | Yes — the module's public API is "render(sceneState)"; needs no live sim, only fixture scene snapshots. | Visual-regression-lite (canvas pixel/shape assertions) against fixture room layouts up to 90-sprite density; frame-time profiling harness (Open Risk #4). |
| `charts/*.tsx` | uPlot wrappers: row draw-vs-limit (60-pt window), pattern preview on hover, site sparkline. | Yes, against fixture time-series arrays. | Mount/unmount-destroys-instance test (§8.3 — off-screen views must destroy uPlot instances, not CSS-hide). |
| `audio/sfx.ts` | Tiny WebAudio SFX manager, 6–8 cues, off by default until first user gesture. | Yes. | Cue-trigger-on-milestone-event test (mocked AudioContext), gesture-gating test. |

### 1.5 App boot (1 module, last integration point)

| Module | Purpose | Buildable in isolation | Test fixture strategy |
|---|---|---|---|
| `main.tsx` | Boot sequence: load save → catch-up → mount UI → start fixed-timestep loop. | No — this is the one module that requires every other module to be real (or at minimum, wired stubs) to be meaningful. | Playwright e2e: boot → accept contract → assign → observe revenue; save → reload → catch-up path (§8.5). |

---

## 2. Typed contracts

### 2.1 `GameState` composition

```ts
// core/types.ts
import type { TopologyState } from './domains/topology';
import type { AssetsState } from './domains/assets';
import type { PowerState } from './domains/power';
import type { ThermalState } from './domains/thermal';
import type { WorkforceState } from './domains/workforce';
import type { ConstructionState } from './domains/construction';
import type { ContractsState } from './domains/contracts';
import type { EconomyState } from './domains/economy';
import type { NetworkState } from './domains/network';
import type { EventsState } from './domains/events';
import type { VerdigrisState } from './domains/verdigris';       // new, R1
import type { IncidentsState } from './domains/incidents';       // new, R2
import type { ProgressionState } from './domains/progression';   // new, R3

export interface GameState {
  meta: MetaState;              // seed, save schema version, simTime (tick count)
  topology: TopologyState;
  assets: AssetsState;
  power: PowerState;
  thermal: ThermalState;
  workforce: WorkforceState;
  construction: ConstructionState;
  contracts: ContractsState;
  economy: EconomyState;
  network: NetworkState;        // real from 1.0; stub state through Beta
  events: EventsState;          // real from 1.0; stub state through Beta
  verdigris: VerdigrisState;
  incidents: IncidentsState;
  progression: ProgressionState;
}

export interface MetaState {
  seed: string;
  saveVersion: number;
  tick: number;                 // authoritative sim clock — 1 tick = 1 sim second
}
```

`GameState` = `meta` + **13 domain slices** (R1–R3 add `verdigris`/`incidents`/`progression` to the original 10 — these three were coverage orphans in Revision 1: the whole EV2/Signals/Orchestration tier system, the persisted alert/incident history, and milestone/tutorial state had no owning domain). Each domain's state type (`TopologyState`, `PowerState`, …) is defined **in that domain's own file, as its complete and real type from day one** (R15 — no placeholder/stub type is ever swapped for a "real" one; only reducer *bodies* are stubbed, per §1.1) and type-only-imported into `types.ts`, which composes and does not define domain internals. This is what lets 13 domain owners work without touching a shared file after the type-only imports above are appended (each addition is a one-line, non-conflicting append, not an edit to existing lines).

### 2.2 The `DomainModule<S>` contract — every sim domain implements this

```ts
// core/domain-module.ts
export interface TickContext {
  readonly tick: number;
  readonly simTimeSeconds: number;
  readonly rng: (purpose: string, entityId: string) => number; // hash(seed, entityId, purpose, tick)
  readonly balance: Balance;                 // core/balance.ts, read-only
  readonly prevState: Readonly<GameState>;   // full state as of end of PREVIOUS tick's settle pass
  readonly selectors: SelectorBag;           // core/selectors/*, the only legal cross-domain read path
  readonly offlineRateMultiplier: number;    // 1.0 online; 1.0/0.5/0 per §3.2 offline accrual curve during catch-up
}

export interface DomainModule<S> {
  initial(): S;

  tick(state: S, ctx: TickContext): { state: S; events: DomainEvent[] };

  // Returns null if this action does not belong to this domain — but in practice
  // apply() never asks; ACTION_OWNER routes statically (see §2.4).
  applyAction(state: S, action: Action, ctx: TickContext): { state: S; events: DomainEvent[] };

  applyEvent(state: S, event: DomainEvent, ctx: TickContext): { state: S; events: DomainEvent[] };

  // Catch-up scheduler hooks (§3.2) — enables event-jumping instead of per-tick stepping.
  nextScheduledEventTick(state: S): number | null;
  advanceContinuous(state: S, fromTick: number, toTick: number, ctx: TickContext): S; // exact aggregates, not averaged

  // Optional — only domains with save-schema history need these.
  migrations?: Record<number, (prev: unknown) => unknown>;
  retentionPolicy?: (state: S) => S; // §5.5 rolling-window pruning
}
```

**Forbidden imports (enforced by an ESLint `no-restricted-imports` rule scoped to `core/domains/**`, checked in CI)**: a file under `core/domains/<x>.ts` may import `core/ids.ts`, `core/domain-events.ts`, `core/balance.ts`, `core/prng.ts`, `core/sim-time.ts`, its own state/action types, and `core/selectors/*` — and nothing else under `core/domains/`. It may never import another domain's reducer file, and it may never destructure `ctx.prevState.<otherDomain>` directly — only via a named selector call (`ctx.selectors.power.selectRowITDraw(ctx.prevState, rowId)`). This is what makes "never reaches into another module's internals" a compile-time/lint-time guarantee, not a code-review convention.

### 2.3 Cross-domain reads: why "previous-tick snapshot + selectors only" is the mechanism

Reads never depend on `DOMAIN_ORDER` — every domain's `tick`/`applyEvent` this frame reads the **same frozen `prevState`** (the fully-settled state from the end of last tick), never a sibling domain's in-progress state from *this* tick. This means changing `DOMAIN_ORDER` can never silently change what a domain observes — only write/event ordering is order-sensitive (§2.5). This closes an entire bug class (order-dependent reads) by construction rather than by test coverage.

### 2.4 Action routing — compile-time-exhaustive ownership, honestly scoped (R12)

`ACTION_OWNER` (and `EVENT_OWNER`, §2.5) is **the one shared file every track's PRs touch** — Revision 1 described the six build tracks as "zero-conflict," which undersold this file's role. It's not literally conflict-free; it's **append-only, per-domain-region, fast-reviewed**, which is a materially different and honest guarantee:

```ts
// core/reducer.ts
type ActionOwner = {
  [K in Action['kind']]: DomainKey; // DomainKey = keyof GameState (minus 'meta')
};

const ACTION_OWNER: ActionOwner = {
  // === topology region — owned by Track 1, append-only within this block ===
  'rack.install': 'topology',
  'row.leaseOpen': 'topology',

  // === assets region — owned by Track 1 ===
  'rack.purchase': 'assets',
  'rack.move': 'assets',

  // === contracts region — owned by Track 4 ===
  'contract.accept': 'contracts',
  'contract.assign': 'contracts',
  'anchor.sign': 'contracts',

  // === economy region — owned by Track 4 ===
  'budget.setEnvelope': 'economy',

  // === workforce region — owned by Track 3 ===
  'staff.hire': 'workforce',
  'job.claim': 'workforce',

  // === verdigris region — owned by Track 1 (round-2 rebalance) ===
  'verdigris.purchaseTier': 'verdigris',

  // ... every Action variant must appear here, in its owning domain's labeled region —
  // TS errors on a missing key because ActionOwner is a mapped type over Action['kind'],
  // not a partial map. A PR may only append lines inside its own region; touching another
  // region's lines is a review-blocking diff, not a merge conflict resolution.
};
```

**Protocol (R12, applies identically to `EVENT_OWNER`, §2.5, and to `domain-events.ts`'s `DomainEvent` union, R18)**: each domain owns one labeled region in each of these three files. A track's PR appends new entries only inside its own region. Cross-region edits are disallowed by convention *and* caught by a CI check that diffs which regions a PR touched against which domain(s) its other changed files belong to. All three files route through a **Track-5 fast-review lane** — a same-day, mechanical-only review (does the new key belong to the claimed region, is the mapped type still exhaustive) rather than a design review, since Track 5 already owns the composition these files feed. This keeps concurrent additions from silently overwriting each other (the actual risk a flat shared file has) without pretending the file has no shared-edit surface at all.

Adding a new `Action` variant to any domain's action union without adding it to `ACTION_OWNER` is a **compiler error**, not a runtime surprise — this is the actual mechanism behind "explicit selector imports only... cross-domain effects via the event/action bus," applied to the action side of the pipeline.

### 2.5 The tick pipeline — fixed domain ordering and the settle pass

```ts
// core/reducer.ts
export const DOMAIN_ORDER = [
  'topology', 'verdigris', 'assets', 'power', 'thermal',
  'workforce', 'construction', 'contracts', 'economy',
  'network', 'events', 'progression', 'incidents',
] as const;

// Same append-only, per-domain-region protocol as ACTION_OWNER (§2.4, R12) —
// each domain's block is appended to by that domain's own track only.
const EVENT_OWNER: Record<DomainEvent['kind'], DomainKey> = { /* exhaustive, regioned, same pattern as ACTION_OWNER */ };

const MAX_SETTLE_DEPTH = 2; // 1 event pass + 1 cascade pass; exceeding this is a dev-time assertion failure

export function tick(state: GameState, opts: { offlineRateMultiplier?: number } = {}): GameState {
  let next = { ...state, meta: { ...state.meta, tick: state.meta.tick + 1 } };
  const ctx0 = makeTickContext(state, opts.offlineRateMultiplier ?? 1.0 /* prevState = pre-tick snapshot */);
  let eventQueue: DomainEvent[] = [];

  for (const domain of DOMAIN_ORDER) {
    const { state: s, events } = modules[domain].tick(next[domain], ctx0);
    next = { ...next, [domain]: s };
    eventQueue.push(...events);
  }

  return settle(next, eventQueue, ctx0, /* depth */ 1);
}

function settle(state: GameState, queue: DomainEvent[], ctx: TickContext, depth: number): GameState {
  if (queue.length === 0) return state;
  if (depth > MAX_SETTLE_DEPTH) throw new Error('settle cascade exceeded MAX_SETTLE_DEPTH — determinism bug');

  let next = state;
  let cascade: DomainEvent[] = [];
  for (const event of queue) { // emission order: DOMAIN_ORDER, then push order within a domain — stable, never Set/Map iteration
    const owner = EVENT_OWNER[event.kind];
    const { state: s, events } = modules[owner].applyEvent(next[owner], event, ctx);
    next = { ...next, [owner]: s };
    cascade.push(...events);
  }
  return settle(next, cascade, ctx, depth + 1);
}
```

`tick()`'s second parameter (R16) is what lets the catch-up scheduler (§2.6) drive both fine-resolution *and* event-jumped ticks through the exact same function — online play always calls `tick(state)` (multiplier defaults to 1.0); catch-up calls `tick(state, { offlineRateMultiplier })` with whichever of 1.0/0.5/0 the elapsed-offline-hours bucket (§3.2) selects.

`apply(state, action)` follows the identical pattern: route via `ACTION_OWNER`, call the owning domain's `applyAction`, then run the same `settle()` on the returned events. **Determinism guarantee**: `DOMAIN_ORDER` is a hardcoded, reviewed-on-change `const` — identical on every platform, every run, forever. Event and action ownership are compiler-checked exhaustive maps. Reads are snapshot-isolated (§2.3). The replay test (§8.4 of the design spec) exercises exactly this pipeline: same seed + action script twice must deep-equal, and because `GameState` is domain-sliced, a `diffGameState(a, b)` dev utility pinpoints which domain's *write* diverged (troubleshooting seam, §5 below).

**Settle-depth cascade classification (R17)** — `MAX_SETTLE_DEPTH` stays 2 (one tick-emitted pass, one settle-emitted cascade pass). Not every real-feeling "chain reaction" needs depth 2, and none needs depth 3; the table below classifies the known chains so a track doesn't reach for a 3rd cascade level when a next-tick selector poll is the correct, decoupled answer:

| Chain | Depth-1 (tick-emitted) | Depth-2 (settle-emitted) | Depth-3 needed? |
|---|---|---|---|
| Rack over-temp → elevated hazard | `thermal.tick` emits `thermal.overTempEntered` | `assets.applyEvent` applies condition-decay; if condition crosses a hazard threshold it updates its own state only (no 3rd event) | **No — next-tick selector poll.** `workforce.tick` discovers elevated-hazard racks itself next tick via `ctx.selectors.assets.selectHazardousRacks(ctx.prevState)`. Same-tick settle would be a 3rd cascade level for no gameplay-visible benefit (a 1-tick/1-second delay is imperceptible) and would risk `MAX_SETTLE_DEPTH` churn as more domains want in on the chain. |
| Rack fails | `assets.tick` rolls hazard and emits the sibling set `workforce.repairJobRequested` (owned by `workforce`) + `power.rackDrawZeroed` (owned by `power`) + `incident.recorded` companion — three distinctly-owned depth-1 emissions per §2.10's convention, never one dual-consumed event | `workforce.applyEvent(workforce.repairJobRequested)` enqueues the repair work order; `power.applyEvent(power.rackDrawZeroed)` zeroes the rack's draw — independent depth-2 consumers of their own singly-owned events | **No — same-tick settle, depth 2, done.** Neither consumer needs to see the other's write this tick. |
| Anchor-rack repair completes | `workforce.tick` detects the repair `WorkOrder` finishing and emits the sibling set `assets.rackRepaired` + `contracts.placementResumed` together (§2.10's fan-out table has the full per-kind convention and corrected ownership) | `assets.applyEvent(assets.rackRepaired)` restores condition; `contracts.applyEvent(contracts.placementResumed)` un-suspends the SLA-suspended placement — two independent depth-1 consumers of the same emission, not a chain | **No — same-tick settle, depth 2, done.** |
| Incident-worthy event of any kind | The owning domain's `tick`/`applyEvent` returns *two* events: its primary domain event **and** a companion `incident.recorded` (owned by `incidents`) | `incidents.applyEvent(incident.recorded)` appends to the persisted feed | **No — depth 2, and note `incident.recorded` is never itself a depth-1 tick-emission; it only ever rides alongside a primary event, so it can't independently start a new cascade.** |

The pattern: depth 2 is enough because domains that need to *react* to a state change subscribe via a same-tick settle event, while domains that merely need to *notice* a state change (workforce noticing a hazard, rather than a domain whose contract requires it to instantaneously suspend something) use a next-tick selector poll instead of extending the cascade. If a future feature seems to need depth 3, that's a signal that the correct fix is a next-tick poll, not a `MAX_SETTLE_DEPTH` increase.

**Invariant for future event additions (round-2 fix)**: the table's bottom row demonstrates this for the current 5 incident-worthy kinds, but it's a general rule, not just an observation about today's set — **incident-worthy events must be depth-1 (tick-emitted) emissions; a settle-emitted (depth-2) event may never itself be flagged incident-worthy.** `incidents.ts`'s companion-event mechanism (§2.10) only works because the primary event and its `incident.recorded` companion are pushed together into the *same* tick-emission array (§2.5's `tick()` loop), landing in the same settle-pass batch. A depth-2 event trying to carry its own `incident.recorded` companion would need a 3rd cascade level to deliver it — exactly the `MAX_SETTLE_DEPTH` pressure the paragraph above warns against. Any future incident-worthy condition must therefore be surfaced as a depth-1 tick-emission (add a `nextScheduledEventTick`/direct-detection path in the owning domain's `tick()`, not a reaction inside another domain's `applyEvent`) — this is a constraint on where new incident sources may be *detected*, stated up front so a future track doesn't discover it the hard way at depth 3.

### 2.6 Catch-up scheduler contract

```ts
// core/catchup.ts
export function catchUp(state: GameState, elapsedRealSeconds: number): { state: GameState; report: AwayReport } {
  elapsedRealSeconds = Math.max(0, elapsedRealSeconds); // clock-skew clamp, §3.2
  let s = state;
  let remaining = elapsedRealSeconds;

  // 1. First min(3600, elapsedRealSeconds): fine-resolution — calls tick(s) once per simulated
  //    second, offlineRateMultiplier per the 0-24h bucket (always 1.0 inside the first hour).
  while (remaining > 0 && s.meta.tick < state.meta.tick + 3600) {
    s = tick(s, { offlineRateMultiplier: offlineRateFor(s.meta.tick, state.meta.tick) });
    remaining -= 1;
  }

  // 2. Beyond that: event-jump loop.
  while (remaining > 0) {
    const nextEventTick = Math.min(
      ...DOMAIN_ORDER.map(d => modules[d].nextScheduledEventTick(s[d]) ?? Infinity)
    );
    if (nextEventTick === Infinity) break; // nothing left to jump to; drain remaining as continuous accrual only

    const toTick = Math.min(nextEventTick, s.meta.tick + remaining);
    const fromTick = s.meta.tick; // BUGFIX (round-2 review, parallel-lens finding #3): must capture
                                    // BEFORE the advance call. `s` is reassigned below, so reading
                                    // `s.meta.tick` afterward (the original draft's bug) always yields
                                    // toTick − 1 by the invariant itself — decrementing `remaining` by
                                    // (toTick − 1) − (toTick − 1) = 0 every iteration, regardless of jump
                                    // size, so the loop silently fast-forwards past the real elapsed
                                    // offline time on any gap requiring more than one event jump.
    // INVARIANT (R16): advanceContinuousAll brings every domain's continuous quantities
    // (cash, wear, energy) up to toTick − 1 EXACTLY — it never fires the discrete event itself.
    // meta.tick after this call is toTick − 1, by construction, so the single tick() call below
    // is what performs both the final +1 increment AND fires the due event's discrete transition
    // through the normal DOMAIN_ORDER + settle pipeline — catch-up never has a separate
    // "apply the event" code path from live play.
    s = advanceContinuousAll(s, fromTick, toTick - 1);                 // exact aggregates, §3.2
    remaining -= (toTick - 1 - fromTick);
    s = tick(s, { offlineRateMultiplier: offlineRateFor(toTick, state.meta.tick) }); // meta.tick: toTick-1 → toTick, event fires here
    remaining -= 1;
  }

  return { state: s, report: buildAwayReport(state, s) };
}
```

Because `advanceContinuous` is the **same function** called with a large or small tick span — not a separate "coarse math" code path — coarse-vs-fine equivalence for continuous quantities (cash, wear, energy) holds **by construction**, not merely by test coverage. The coarse-vs-fine equivalence test (§8.4) still exists, but as a regression guard, not the sole source of the guarantee.

### 2.7 Save/migrate contract

```ts
// core/save.ts
export interface SaveFile<V extends number = number> { version: V; seed: string; state: unknown; }
export function serialize(state: GameState): SaveFile;
export function migrate(save: SaveFile): SaveFile<typeof CURRENT_VERSION>; // chains per-domain migrations in DOMAIN_ORDER
export function deserialize(save: SaveFile<typeof CURRENT_VERSION>): GameState;
```

Per-domain `migrations` (§2.2) are written and tested by that domain's owner *before* the feature they support ships (§8.3 of the design spec — in-flight entities like constructions/moves/warnings get schema + migration tests up front). `save.ts` itself only orchestrates: run each domain's applicable migration functions in `DOMAIN_ORDER`, then its `retentionPolicy`.

### 2.8 Worked example: `power` and `thermal`, the tightest-coupled pair

```ts
// core/domains/power.ts
export interface PowerState {
  rowDraw: Record<RowId, { instantaneousMW: number; breakerTripped: boolean }>;
  facilityDraw: Record<RoomId, number>;
  drCurtailment: Interval[]; // §3.4 — exempt from SLA accounting
}
export const powerModule: DomainModule<PowerState> = { /* ... */ };

// core/selectors/power.ts — the ONLY way another domain reads power state
export const selectRowITDraw = (s: Readonly<GameState>, rowId: RowId): number => s.power.rowDraw[rowId]?.instantaneousMW ?? 0;
export const selectFacilityDraw = (s: Readonly<GameState>, roomId: RoomId): number => s.power.facilityDraw[roomId] ?? 0;

// core/domains/thermal.ts
export interface ThermalState {
  roomTempC: Record<RoomId, number>;
  overTemp: Record<RoomId, boolean>;
}
export const thermalModule: DomainModule<ThermalState> = {
  tick(state, ctx) {
    // ALLOWED: read power via the selector against the frozen snapshot.
    // FORBIDDEN (lint error): `ctx.prevState.power.rowDraw[...]` or `import { powerModule } from './power'`.
    const heatLoad = computeHeatLoad(state, ctx.prevState, ctx.selectors.power);
    // ... emits `thermal.overTempEntered` DomainEvent, owned by 'thermal', consumed by `assets` in its applyEvent
    // to apply the condition-decay/hazard multiplier described in design spec §3.5.
  },
  // ...
};
```

`assets.applyEvent` handles `thermal.overTempEntered` by applying the condition-decay multiplier — this is the concrete instance of "cross-domain effects via the event bus": `thermal` never touches `assets`' state directly, it emits an event that `assets` (the owner of rack condition) chooses how to interpret.

### 2.9 Concrete sketches: `WorkforceState` and `EconomyState` (R10)

These two were flagged as under-specified in Revision 1 — completion routing (a work order finishing needs to type-check its effect on `topology`/`contracts`/`assets`/`construction`) and fleet-wide budget scoping (R11) both need real shape, not prose, to be buildable.

```ts
// core/domains/workforce.ts
export type WorkOrderPayload =
  | { kind: 'repair'; targetAssetId: RackId | CoolingUnitId; costCents: number }
  | { kind: 'maintenance'; targetAssetId: RackId | CoolingUnitId }
  | { kind: 'install'; rackId: RackId; slotId: SlotId }
  | { kind: 'move'; rackId: RackId; fromSlotId: SlotId; toSlotId: SlotId; scope: 'inRoom' | 'crossRoom' | 'crossSite' }
  | { kind: 'electricalFitOut'; rowId: RowId }
  | { kind: 'fiberPull'; linkId: LinkId }
  | { kind: 'coolingInstall'; coolingUnitId: CoolingUnitId; roomId: RoomId }
  | { kind: 'construction'; targetKind: 'room' | 'site'; targetId: RoomId | SiteId };
  // ^ each payload kind fans out to its own named, consumer-owned completion event(s) on
  //   finish, emitted together at depth 1 when a completion has more than one consequence —
  //   never a generic event a consumer would have to switch on `payload.kind` to narrow, and
  //   never a chain through another domain's applyEvent to reach a second consumer. Full
  //   per-kind event-name/ownership enumeration lives in §2.10 (round-3 fix) so no downstream
  //   domain has to reverse-engineer the convention from this union alone.

export interface WorkOrder {
  id: JobId;
  siteId: SiteId;
  payload: WorkOrderPayload;
  priorityBand: 0 | 1 | 2 | 3;      // anchor-rack work orders get band 0 (§4.3)
  claimedBy: StaffId | null;         // atomic claim, replay-tested (§4.3)
  progressTicks: number;
  requiredTicks: number;             // base labor-hours ÷ (crew rate × tool multipliers), §4
}

export interface WorkforceState {
  staff: Record<StaffId, StaffMember>;   // includes the founder as a permanent StaffId, §4.1
  queue: WorkOrder[];                     // per-site, priority-band-ordered
  history: Record<SiteId, WorkOrderHistoryEntry[]>; // rolling 200/site + lifetime aggregates, §5.5
  blueprints: BlueprintTemplate[];        // §4.6, coverage fix — see below
}

// Blueprint stamping (§4.6) — single-owner ruling: workforce.ts owns both the template
// and the stamping action, rather than splitting storage from behavior across domains.
export interface BlueprintTemplate {
  id: string;
  name: string;
  // Pure data referencing topology ENTITY KINDS, never live ids — a template is a recipe,
  // not a pointer into a specific room. "one row of 5x G1 + its paired cooling unit," not
  // "row R_abc123."
  rowSpec: { rackTier: HardwareTier; coolingUnitSpec: CoolingUnitSpec };
}

// blueprint.stamp does NOT add a new WorkOrderPayload variant (kept out of the union above
// on purpose). It expands a template into a BATCH of the existing 'install'/'coolingInstall'/
// 'electricalFitOut' payload kinds workforce already enqueues one-at-a-time elsewhere — so
// topology/assets/construction's per-kind completion-event handlers (§2.10) need zero new
// cases to support Blueprints; they just see more ordinary work orders arrive at once. This is what keeps
// "single owner, simple contract" true rather than aspirational: the contract the other
// three domains implement never grows because Blueprints exist.
export function stampBlueprint(template: BlueprintTemplate, targetRoomId: RoomId, ctx: TickContext): WorkOrder[] {
  // gated on Orchestration tier — reads core/selectors/verdigris.ts, never verdigris.ts directly
  if (!ctx.selectors.verdigris.selectTierAtLeast(ctx.prevState, targetRoomId, 'orchestration')) {
    throw new Error('blueprint.stamp requires Orchestration tier'); // caught by applyAction, not a crash path
  }
  return [/* one electricalFitOut + one install per rack slot + one coolingInstall, per the template */];
}
```

**Blueprint phasing — verified against the design spec, not the tentatively-assumed answer (coverage fix)**: §3.10 describes Blueprint stamping as part of the Orchestration tier's effects, and Orchestration itself ships in Beta (§9.2 lists "Orchestration; full-scope rack moves"). It would be reasonable to assume Blueprints therefore ship in Beta too — but §9.2's bullet list does *not* mention Blueprints, and §9.3 (1.0) explicitly does: "Inter-site networking (§3.9); Blueprints." Read literally, the design spec holds Blueprint stamping back to 1.0 even though its prerequisite tier (Orchestration) is Beta-available — which reads as deliberate, not an oversight: stamping a proven layout is most valuable once a player is repeating room build-outs *across sites*, exactly what 1.0's multi-site tooling unlocks, and §9.3 bundles the two together. Architecturally this means `blueprint.stamp`'s gate is two conditions, not one: `verdigris` tier ≥ Orchestration (true from Beta) **and** the feature being reachable from the UI at all (only from 1.0) — the same "real domain, UI-gated reachability" pattern already used elsewhere in this document (e.g. `verdigris` tier 3 itself, §6) rather than a second stub domain.

```ts
// core/domains/economy.ts
export type EnvelopeCategory = 'repairs' | 'maintenance' | 'freight' | 'contractors' | 'capex' | 'salaries';

export interface BudgetEnvelope {
  shareOfFleetTrailing30dRevenue: number; // 0..1, all categories sum to 1.0 — fleet-wide, not per-site (R11)
  floorCents: number;                      // max(share × fleetTrailing30dRevenue, floorCents) is the effective cap
}

export interface EconomyState {
  cashCents: number;                       // single fleet-wide ledger — no per-site cash split
  envelopes: Record<EnvelopeCategory, BudgetEnvelope>; // keyed record, not an array — see selector below (round-2 fix)
  trailing30dRevenueCents: number;         // fleet-wide sum, recomputed monthly (§5.4)
  plHistory: MonthlyPL[];
}

// core/selectors/economy.ts
// Effective cap uses the fleet-wide pool; the repairs floor is indexed to the highest
// top-tier repair cost across ALL owned sites (R11), read via assets' selector — economy
// never reaches into assets.ts directly, only through this selector call.
//
// ROUND-2 FIX: envelopes were originally an array requiring `.find(...)!` — a non-null
// assertion that directly contradicted this doc's own CI gate 1 (§7: "no `any`, no
// non-null assertions"). Keying `envelopes` as a `Record<EnvelopeCategory, BudgetEnvelope>`
// (above) makes the lookup a total, type-safe index — no assertion needed, and it's the
// same fix TypeScript's exhaustiveness checking already relies on everywhere else in this
// document (ACTION_OWNER/EVENT_OWNER are Records for exactly this reason, §2.4/§2.5).
export const selectEffectiveEnvelopeCap = (s: Readonly<GameState>, category: EnvelopeCategory): number => {
  const envelope = s.economy.envelopes[category];
  const floor = category === 'repairs' || category === 'maintenance'
    ? Math.max(3_00000, selectHighestTopTierRepairCostCents(s)) // core/selectors/assets.ts — max across sites
    : 1_00000;
  return Math.max(envelope.shareOfFleetTrailing30dRevenue * s.economy.trailing30dRevenueCents, floor);
};
```

### 2.10 The incident companion-event mechanism (R2, ties into §2.5's cascade table)

`incidents.ts` never owns primary business state, so it can't be `EVENT_OWNER` for `rack.failed`, `contract.slaBreached`, `budget.breach`, `breaker.tripped`, or `link.cut` — those events' primary effects belong to `assets`, `contracts`, `economy`, `power`, and `network` respectively. Instead, any domain that raises one of these emits a **second, companion event** in the same `tick`/`applyEvent` return value:

```ts
// core/domains/contracts.ts, inside applyEvent or tick when a breach is detected
return {
  state: nextContractsState,
  events: [
    { kind: 'contract.slaBreached', contractId, siteId },              // owned by 'contracts' — primary effect
    { kind: 'incident.recorded', siteId, severity: 'breach', refId: contractId, atTick: ctx.tick }, // owned by 'incidents'
  ],
};
```

Both land in the same settle-pass queue (§2.5) and are dispatched to their respective owners in the same pass — `incidents` never lags a tick behind the event it's logging. `domain-events.ts`'s exhaustiveness check (§2.2) is what guarantees no incident-worthy `DomainEvent` kind ships without its companion: the static test enumerated in §1.2's `incidents.ts` row walks the known incident-worthy kinds and asserts each one's emission sites include a paired `incident.recorded`.

**Job-completion fan-out — corrected ownership and depth (round-3 fix)**: Revision 3's first pass at this table got the ownership model backwards, which is exactly what produced the depth-3 contradiction the round-2 contracts-lens final confirm caught. The error: every completion event was labeled "owned by `workforce`" while the table's own "Consumer(s)" column said a *different* domain's `applyEvent` handles it — but `EVENT_OWNER` (§2.4/§2.5) maps each event `kind` to exactly **one** domain, so an event can't be "owned by workforce" and "handled by assets" at once. Chasing that contradiction is also what produced rows phrased as chains ("`workforce.repairCompleted` triggers `assets.applyEvent`, which emits `incident.resolved`") — that reads as a depth-2 emission producing a depth-3 event, one level past the §2.5 invariant that incident-worthy events must be depth-1.

**The fix, stated once, correctly**: `workforce.tick()` is the sole *detector* of job completion (a `WorkOrder`'s `progressTicks` reaching `requiredTicks`) and the sole *emitter* of every event below — but it is never their `EVENT_OWNER`. Each event is named for, and routed to, its **consuming** domain, exactly like every other event in this document (`thermal.overTempEntered` is owned by `thermal`, `contract.slaBreached` is owned by `contracts` — never by whoever detected the trigger). When one completion has more than one consequence, `workforce.tick()` pushes **all** of that completion's sibling events into the **same depth-1 array** in one `tick()` return — never chaining through an intermediate domain's `applyEvent` to reach a second consumer. This is the identical pattern §2.10's opening example already uses correctly (`contracts` emitting `contract.slaBreached` + `incident.recorded` together, both depth-1, both singly-owned) — generalized here from 2 siblings to however many a given completion needs, and never more than that: no row below requires a depth beyond 1.

| `WorkOrderPayload.kind` | Sibling events `workforce.tick()` emits together, depth 1 (each `EVENT_OWNER`-routed to the domain named) |
|---|---|
| `repair` | `assets.rackRepaired` (**owned by `assets`** — restores condition); `contracts.placementResumed` (**owned by `contracts`** — conditional, only if the repaired rack carried an SLA-suspended placement); `incident.resolved` (**owned by `incidents`** — conditional, only if this repair resolves a tracked `rack.failed` incident, auto-clear table below) |
| `maintenance` | `assets.maintenanceCompleted` (**owned by `assets`** — resets wear/decay schedule) |
| `install` | `topology.slotOccupancyChanged` (**owned by `topology`** — occupies the slot); `assets.rackInstalled` (**owned by `assets`** — marks the rack installed/online) |
| `move` | `topology.slotOccupancyChanged` (**owned by `topology`** — same event kind as `install`'s topology-side effect, fields carry vacate-`fromSlot`/occupy-`toSlot`); `contracts.placementResumed` (**owned by `contracts`** — conditional, un-suspends the placement that was suspended for the move's duration, §3.3) |
| `electricalFitOut` | `topology.rowEnergized` (**owned by `topology`** — row's breaker/feed becomes usable) |
| `fiberPull` | `network.fiberLinkActivated` (**owned by `network`** — link becomes installed/active; 1.0-scope) |
| `coolingInstall` | `thermal.coolingCapacityAdded` (**owned by `thermal`** — capacity becomes available); `assets.coolingUnitRegistered` (**owned by `assets`** — registers the cooling unit) |
| `construction` | `construction.laborContributed` (**owned by `construction`, sole consumer** — deliberately not a direct `topology` fan-out: the labor is necessary but not sufficient for the build to be "complete," since `construction.ts` owns the crew-scaling-adjusted duration model, §4.5, on top of raw labor-hours. `construction.ts`'s own `tick`/`applyEvent` logic is what decides the build itself is finished and is what emits `construction.completed` to `topology` (§1.2) — a deliberate two-hop chain, since that decision genuinely depends on `construction.ts`'s own state, not just on `workforce`'s labor bookkeeping; `workforce` never talks to `topology` about builds directly.) |

**Auto-clear mechanism — the symmetric resolution side (round-2 fix, corrected round-3)**: §6.1 of the design spec states items auto-clear when their underlying condition resolves, without requiring acknowledgment. That resolution reaches `incidents.ts` through one of two mechanisms, chosen per incident kind by whether a natural "this got fixed" event already exists elsewhere in the pipeline:

| Incident kind | Owning domain | Resolution mechanism | Why |
|---|---|---|---|
| `rack.failed` | `assets` | **Paired resolution sibling event, depth 1 (corrected round-3)** — when `workforce.tick()` detects the repair completing, it pushes `assets.rackRepaired` **and** `incident.resolved` into the *same* depth-1 array (fan-out table above) — not a chain where `assets.applyEvent` emits the companion after the fact. `assets.applyEvent(assets.rackRepaired)` and `incidents.applyEvent(incident.resolved)` each fire once, independently, off that one depth-1 batch. | A discrete "repair done" moment already exists (it's a work-order completion `workforce.tick()` itself detects) — no domain needs to react to another domain's reaction to get the companion out; `workforce` just includes it in the same emission. |
| `breaker.tripped` | `power` | **Paired resolution sibling event, depth 1** — `power`'s own reset logic (manual reset or Orchestration's staggered auto-restart, §3.4) is a discrete transition `power` itself detects; its `tick`/`applyAction` pushes `power.breakerReset` and `incident.resolved` together, one array, depth 1. | Same reasoning — breaker reset is a discrete event `power` already owns, not a continuously-computed condition, and not something workforce is involved in. |
| `link.cut` | `network` | **Paired resolution sibling event, depth 1** — a fiber-repair `WorkOrder`'s completion (1.0-scope) is detected by `workforce.tick()` the same way repair is; it pushes `network.fiberLinkActivated` and `incident.resolved` together. | Same pattern as `rack.failed`, just for the `network` domain once it's real. |
| `contract.slaBreached` | `contracts` | **Selector-poll** — `incidents.tick()` polls `ctx.selectors.contracts.selectIsSLAHealthy(ctx.prevState, contractId)` each tick and self-clears when it flips true. | SLA health is a **continuously computed** trailing-window metric (§3.7 of the design spec — timestamped outage intervals, not a discrete pass/fail transition), so there's no natural single moment to hang a resolution event on; "healthy again" is a level, not an edge. |
| `budget.breach` | `economy` | **Selector-poll** — `incidents.tick()` polls `ctx.selectors.economy.selectEffectiveEnvelopeCap` vs. actual spend and self-clears when spend drops back under cap. | Same reasoning as SLA health — a budget breach is "currently over cap," a level condition that can flicker, not a one-time transition. |

The dividing line is general, not ad hoc: **if the owning domain already has (or naturally would have) a discrete "this specific thing got fixed" moment it detects itself, the companion `incident.resolved` rides along as a depth-1 sibling of that detection's own emission — never as a reaction chained off another domain's `applyEvent`; if the condition is continuously computed (a level, not an edge), `incidents.tick()` polls the owning domain's own health selector instead.** This keeps every incident-worthy resolution at depth 1, satisfying §2.5's invariant by construction rather than by convention.

---

## 3. Dependency graph & parallel build tracks

```mermaid
graph TD
  F["Foundation (sequential, ~1 agent, hours not days)<br/>ids.ts · types.ts · domain-events.ts<br/>balance.ts · prng.ts · sim-time.ts · log.ts<br/>+ one no-op DomainModule stub per domain<br/>+ ACTION_OWNER/EVENT_OWNER regioned skeleton"]

  F --> T1["Track 1 — Facilities<br/>domains+selectors: topology.ts, assets.ts, verdigris.ts (round-2 rebalance)"]
  F --> T2["Track 2 — Environment<br/>domains+selectors: power.ts, thermal.ts<br/>(+ network.ts, real from 1.0)"]
  F --> T3["Track 3 — Labor<br/>domains+selectors: workforce.ts, construction.ts"]
  F --> T4["Track 4 — Demand & Money<br/>domains+selectors: contracts.ts, economy.ts, incidents.ts (round-2 rebalance)<br/>(+ events.ts, real from 1.0)"]
  F --> T5["Track 5 — Engine Infrastructure ONLY (round-2 rebalance)<br/>reducer.ts · catchup.ts · save.ts · selectors/index.ts (barrel)<br/>no domains of its own — see below<br/>(composes against Foundation's stubs from hour 1)"]
  F --> T6["Track 6 — Presentation<br/>ui/* (incl. DebugPanel) · scene/* · charts/* · audio/* · dnd/*<br/>domains+selectors: progression.ts (round-2 rebalance)<br/>(builds against fixture GameState + frozen selector signatures)"]

  T1 --> CP1{{"Checkpoint 1 — Domain Wiring<br/>swap stub BODIES → real bodies in DOMAIN_ORDER, one at a time<br/>(types were real from day 1, R15)"}}
  T2 --> CP1
  T3 --> CP1
  T4 --> CP1
  T5 -.stub-composed until here.-> CP1
  CP1 --> T5

  T5 --> CP2{{"Checkpoint 2 — Store Live<br/>selectors return real derived data"}}
  T6 -.fixture-driven until here.-> CP2
  CP2 --> T6

  T5 --> BOOT["main.tsx boot"]
  T6 --> BOOT
  BOOT --> E2E["Playwright e2e + balance/bot-sim suite<br/>(gates alpha playtest, §9.1)"]
```

**Why 6 tracks have a low, well-scoped conflict surface (corrected from Revision 1's "zero-conflict" claim, R12)**: each track owns a disjoint set of *domain and selector* files from hour one, and that part of the claim holds without qualification — no track edits another track's `domains/*.ts` or `selectors/*.ts`. The one genuine shared-edit surface is `ACTION_OWNER`/`EVENT_OWNER`/`domain-events.ts` (§2.4), and it's shared by design, not by oversight: every track needs to register its own actions/events somewhere globally routable. What makes it low-conflict rather than a bottleneck is the append-only, per-domain-region protocol (§2.4) plus the Track-5 fast-review lane — concurrent PRs from different tracks touch different labeled regions of the same file and never produce a semantic conflict, only (rarely) a textual one Git resolves trivially. No track's compile depends on another track's domain-logic *implementation* — only on the Foundation layer's *types* and the day-1 domain **stubs**. Track 5 (engine) composes `DOMAIN_ORDER` against stub bodies immediately and swaps in real bodies as Tracks 1–4 land — one import line changes per domain, not a rewrite; types never change at this swap (R15). Track 6 (UI) builds against fixture `GameState` snapshots and the frozen per-domain `core/selectors/<domain>.ts` function *signatures* (agreed during the Foundation phase, bodies filled in by each domain's own owning track — R13, not by Track 5) and swaps its fixture provider for the live store at Checkpoint 2, panel by panel — `StatsBar` can go live the moment `power`+`economy` selectors are real, independent of whether `ContractBoard`'s `contracts` selectors are ready.

**Sequential prerequisites**: only Foundation → everything. Within Track 5, `reducer.ts` needs `DOMAIN_ORDER`'s stub entries to exist (Foundation deliverable) before it can compose at all — this is why the stub set ships as part of Foundation, not as each domain track's own first task.

**Beta/1.0-scoped domains** (`network`, `events`) are folded into Tracks 2 and 4 respectively rather than given their own tracks — they're physically/thematically closest to those tracks' existing domains (network is "the third capacity dimension after power and cooling," §3.9; two of three event archetypes hit economy/contracts directly) and their alpha/Beta no-op stubs mean Tracks 2/4 are never blocked waiting on them.

**Cross-cutting domains, rebalanced off Track 5 (R1–R3, superseded by round-2 rebalance)**: `verdigris`, `incidents`, and `progression` still don't belong thematically to any single physical-simulation track — Revision 2 folded all three into Track 5 on that basis, since Track 5 sits at the composition layer and was, on paper, the least-bad single home for domains whose entire job is cross-cutting observation/gating. The round-2 parallel-buildability re-verify overrode that on a different axis: **Track 5 gates *both* integration checkpoints** (§4 — Checkpoint 1 needs `reducer.ts` real, Checkpoint 2 needs the selector barrel real), making it the literal critical path every other track's swap-in depends on. Loading 3 extra domains onto the track already gating the schedule is a bottleneck risk with zero cost to avoid pre-kickoff, so the round-2 ruling reassigns them to their heaviest-consuming track instead of their most-thematically-fitting one:

- **`verdigris` → Track 1** (joins `topology`, `assets`): `assets` is the domain that most directly needs verdigris's Signals-tier gate (failure-warning exposure, §3.8), and Track 1 was already the lightest track by domain count (2, now 3).
- **`incidents` → Track 4** (joins `contracts`, `economy`): the two highest-volume incident-worthy event sources in the alpha-real set — `contract.slaBreached` and `budget.breach` — are both Track 4's own domains, and both use the selector-poll resolution mechanism (§2.10), which Track 4 is best positioned to keep correct end-to-end.
- **`progression` → Track 6** (joins the UI/presentation modules): `progression`'s entire output (`milestone.reached` events) is consumed by `audio/sfx.ts` and UI, both already Track 6's — this is the one reassignment that's *also* a better thematic fit, not just a load-balancing move.

Track 5 is now engine-infrastructure-only (`reducer.ts`, `catchup.ts`, `save.ts`, `selectors/index.ts`'s barrel composition) with zero domains of its own, which is what makes it fastest through both checkpoints. This still keeps the parallel-track count at 6 instead of 9 without leaving any of the three coverage orphans unowned.

---

## 4. Integration strategy

**Contract-first stubs, types real from hour one (R15)**: the Foundation phase ships not just supporting types but one trivial `DomainModule<S>` implementation per domain — real interface, real state *type*, fake reducer *body* (e.g. `topology.stub.ts` returns its initial state unchanged forever, emits no events, but `TopologyState` itself is the actual final shape, exported from `topology.ts`). `reducer.ts`, `catchup.ts`, `save.ts`, `selectors/index.ts`, and every UI panel are built and tested against this fully-wired-but-inert system from day one. This is what removes the sequential dependency that would otherwise force Tracks 5 and 6 to wait for Tracks 1–4 — and because types never change at the stub→real swap, Track 5/6 code that compiled against a domain's type on day 1 keeps compiling all the way through that domain going real, with zero type-level churn.

**Each domain track's first deliverable is its state interface + one fixture, not its reducer logic (R14)**: before writing any `tick`/`applyAction`/`applyEvent` behavior, a domain track's very first PR is (a) the complete, real `<Domain>State` TypeScript interface and (b) one realistic, hand-authored fixture instance of it (e.g. `core/domains/__fixtures__/topology.realistic.ts`). This PR is small and fast-reviewed (hours, not days) precisely because it's a type + a data literal, not logic — and it's what unblocks everyone else: `types.ts` type-imports the interface (§2.1), Track 5 can compose `SelectorBag` signatures against it, and Track 6 can build real-shaped (if inert) UI without waiting for simulation behavior. `core/fixtures/gameState.midgame.ts` (§7) is assembled by *importing and merging* each domain's own published fixture rather than being hand-authored from scratch — so it stays in sync with each domain's real type by construction, and no single owner needs to understand all 13 domains to keep it current. Because of this sequencing, **Track 6's day-1 work is deliberately shell/smoke scope** (mount-without-crash, layout, routing) — the full-fidelity panels that need realistic data shapes (`AssetLedger`, `ContractBoard`, `RoomScene`) are sequenced to start once the relevant domains' fixtures land, typically hours (not tracks' worth of days) after kickoff.

**Integration checkpoints** (both are swap-in-place events, not rewrites):
1. **Checkpoint 1 — Domain Wiring**: as each of Tracks 1–4's real domain modules passes its own unit-test suite, its stub *body* is swapped for the real implementation in `DOMAIN_ORDER`'s module registry (one import line; the *type* was already real, R15). Order of swap-in doesn't matter functionally (§2.3's snapshot-read guarantee means a mix of real and stub domains is always internally consistent — a stub domain just contributes inert/zero values to any selector that reads it) but the natural order follows alpha scope: `topology`, `verdigris`, `assets`, `power`, `thermal`, `workforce`, `contracts`, `economy` land before alpha; `construction`, `network`, `events` stay stubbed through alpha (and, for `network`/`events`, through Beta — §6); `incidents`/`progression` land alongside the alpha domains they observe, since they have nothing to log/detect until their sources are real.
2. **Checkpoint 2 — Store Live**: once a given `core/selectors/<domain>.ts` file returns real derived data (because its backing domain is real), any UI panel depending on it swaps its fixture data provider for the live `GameStore` subscription. This happens panel-by-panel, not as a big-bang UI cutover.

**Integration-test suite (progressive wiring, matches the checkpoints above)**:

| Level | Scope | Lives in | Gates |
|---|---|---|---|
| 0 — Unit | Each domain against fixture state + stubbed neighbor data. | `core/domains/*.test.ts` | Merge of that domain's PR. |
| 1 — Pairwise integration | Real event/read exchange between two adjacent domains. **Expanded pair list (R8, R9, round-2 fixes below)**: `topology`↔`assets` (install/move touches both slot occupancy and asset location), `assets`↔`power` (rack install/fail/move), `power`→`thermal` (draw/heat), `thermal`↔`assets` (**both directions**: cooling-capacity read feeding over-temp calc, and over-temp→condition-decay write back), `power`↔`contracts` (**both directions**: DR-curtailment/breaker-trip read for SLA-exempt-interval classification, §1.2 R8), `contracts`→`economy` (revenue), `contracts`→`assets` (placement/slot use), `contracts`→`topology` (**new, round-2 fix**: rack→row mapping read, already declared in §1.2's `contracts.ts` row but missing here), `workforce`↔`assets` (tool multipliers feeding job duration; job completion mutating condition), `workforce`↔`contracts` (anchor-rack elevated priority band; move-completion un-suspending an SLA-suspended placement), `workforce`→`topology` (install/move completion mutates slot occupancy), `construction`→`topology` (build completion brings a room/row online), `economy`→`workforce` (envelope-capped offline spend authorization), `workforce`→`verdigris` (blueprint's Orchestration-tier gate read, plus the broader troubleshooting-depth read, §4.1 — no reverse direction, `verdigris` never reads `workforce`), `assets`→`verdigris` (**new, round-2 fix**: Signals-tier gate for failure-warning exposure, §3.8), `thermal`→`verdigris` (**new, round-2 fix**: Signals-tier gate for over-temp diagnostic exposure, §3.10), `contracts`→`verdigris` (**new, round-2 fix**: Orchestration-tier gate for auto-router eligibility, §3.10) — the four `verdigris` consumer relationships are alpha-day-one paths (Signals-gated warnings are alpha-real, §6), same template as `power`↔`contracts`, `progression`→`assets` (**new, round-2 fix**: `preventedFailureCount` poll for the "first prevented failure" milestone, §1.2). | `tests/integration/pairwise/*.test.ts` | Merge of the *second* domain in a pair to go real. |
| 2 — Full orchestrator | `tick-pipeline.test.ts`, `replay.test.ts`, `save-roundtrip.test.ts`, `catchup-perf.test.ts` — the §8.4 determinism contracts run against the fully-real system. | `tests/integration/*.test.ts` | Merge to `main`. |
| 3 — System/e2e | Playwright: boot → accept contract → assign → observe revenue; save → reload → catch-up. | `tests/e2e/*.spec.ts` | Pre-deploy. |
| 4 — Balance/bot-sim | Greedy-ROI and fixed-queue policy harnesses (§8.4 of the design spec) — runs only against the full real system, last to go green. Every assertion named in the design spec's §8.4 is enumerated 1:1 in `tests/assertions/manifest.md` (R7) — margin-floor, tier-window-organic, saturation-day bound, anchor-beat window, day-0–11 cash floor, total-to-Fleet-Command, packing-band 3–10×, no-beat-gap->5–6-days, unlucky-run rep recovery, anchor-slot fill-within-window, anchor-rack offline-failure containment — each with its own test file, not folded into an "etc." bucket. | `tests/balance-sim/*.test.ts`, manifest at `tests/assertions/manifest.md` | Alpha/Beta playtest gate (§9.1), not every PR (see CI gates, §7). |

---

## 5. Troubleshooting / observability seams

- **Domain-sliced diffing**: because `GameState` is a flat composition of independently-owned slices, a bug reproduced via the replay harness (same seed + action script) can be localized with a `diffGameState(a, b) -> { domain, path, before, after }[]` dev utility — the diff immediately names which domain's *write* diverged, without needing to understand the other twelve domains.
- **Per-module test suites as the first line of defense**: because every domain is pure and tested against fixture state + stubbed neighbors (Level 0, §4), a regression in `thermal` fails `thermal.test.ts` first — it should never surface *only* as an obscure Level-2/3 integration failure. If it does, that itself is a signal the pairwise integration test (Level 1) for that domain pair is missing coverage.
- **Catch-up scheduler isolation**: `catchup.ts` has its own test suite, separate from the tick reducer (§8.4 mandate) — "works live, breaks after being away" bugs are provably scoped to the scheduler, not the domains, because `advanceContinuous`/`nextScheduledEventTick` are the only extra surface catch-up adds.
- **Structured, entity-tagged logging vs. persisted incident history — two distinct seams, not one**: `core/log.ts` is the save-excluded, dev-facing ring buffer (every domain logs through it, tagged with entity id and domain name, e.g. `log.warn('power', { rackId }, 'breaker tripped')`), for "answer how would I debug this in production without adding code." `domains/incidents.ts` (R2) is the separate, save-included, *player*-facing history — populated only by the deliberate companion-event mechanism (§2.10), not a firehose of every log line. Conflating the two was a Revision 1 gap: without `incidents.ts`, the away report and alert feed had no persisted backing store to read from across a save/reload.
- **Debug panel (`ui/DebugPanel.tsx`, `?debug=1`, now a named module — R4)**: live `core/log.ts` ring-buffer view (already spec'd, §8.3) plus (a) a live `GameState` JSON dump and (b) a "download replay bundle" button (seed + action log) — turns any in-the-wild bug report into a locally replayable fixture without needing the reporter's save file.
- **Determinism as a bug-class eliminator, not just a test**: the snapshot-isolated-read rule (§2.3) and compile-time-exhaustive action/event ownership (§2.4) remove order-dependent-read bugs and unowned-action/event bugs at compile time rather than relying on runtime tests to catch them after the fact.

---

## 6. Alpha mapping (§9.1)

| Module | Alpha status | Rationale |
|---|---|---|
| `topology` | **Real**, lease-only room lifecycle (purchase/build paths compile and are unit-tested but unreachable from alpha's UI — no feature flag needed, the UI simply never dispatches those actions). | §9.1: "lease-only rooms." |
| `assets` | **Real**, scope-limited to AC1/G1 tiers by UI (the domain itself and `balance.ts` already carry all 4 tiers — nothing to branch); no `Part` entity yet (§4.4 alpha simplification: repair cost folds parts into cash). | §9.1: "2 rack tiers (AC1, G1)"; "Asset registry tracking racks/cooling/tools only." |
| `power` | **Real**, with explicit alpha carve-outs (R6): time-of-day pricing and demand response are Beta features (§9.2) — alpha runs a stubbed **flat $80/MWh rate** and never schedules a DR interval. This is a sub-feature flag inside the real `power` domain, not a reason to stub the whole domain — draw patterns, startup surge, and breaker trip/reset are alpha-required and fully real. | §9.1 explicit: foundational from alpha. §9.2: "Time-of-day power pricing; demand response" listed as Beta. |
| `thermal` | **Real**, full (facility-power-pool model, §3.4–3.5). | §9.1 explicit: "not a later add-on." |
| `workforce` | **Real**, founder-only (no hiring UI/mechanic); offline dispatch queue and priority bands are alpha-required since away-report/catch-up depends on them. **Blueprint stamping (§4.6, coverage fix) is unreachable through alpha *and* Beta** — verified against §9.3, not §9.2 (see §2.9's phasing note): its state/action live in the always-real `workforce.ts` type from day one, but the UI never exposes `blueprint.save`/`blueprint.stamp` until 1.0, and the `verdigris` Orchestration-tier gate alone (Beta-available) is necessary but not sufficient. | §9.1: "founder does all labor... founder auto-executes the offline queue as staff-of-one." §9.3 (not §9.2): "Inter-site networking (§3.9); Blueprints." |
| `construction` | **Stub** (no-op) — alpha's only room-acquisition path is instant lease, so no construction timer ever fires. | Interpretation call: §9.1 lists "lease-only rooms" with no construction beat, and §9.2 is the first phase to add "Buy/build rooms + construction" — read together, construction has nothing to do until Beta. |
| `contracts` | **Real** for Inference/Batch (CPU-class + GPU-class variants), board, SLA, reputation *accrual*. Anchor-contract **signing** withheld from alpha UI. | §9.1 lists Inference/Batch only, no G2/L1/Training/Research-CPU. Anchor signing requires reaching a saturation-driven mid-game state (day 13–17, design spec §2) that's beyond a first-playable slice, and 4★ anchor renewal explicitly requires a G2+ pair (§5.1) — a Beta-only tier. Reputation accrual itself is cheap/deterministic and safe to compute from alpha so the domain's state shape doesn't change shape at the alpha→Beta boundary. |
| `economy` | **Real**, full — fleet-wide cash, revenue formula, budget envelopes (online alerts + offline hard caps on founder-executed repairs; fleet-wide scoping applies from alpha even though alpha has only one site, R11 — this is a scope correction, not new alpha work, since one site is trivially the whole fleet). | §9.1 explicit. |
| `network` | **Stub** (no-op) through alpha *and* Beta. | §9.3 lists inter-site networking as 1.0 scope. |
| `events` | **Stub** (no-op) through alpha *and* Beta. | §9.3: "built last." |
| `verdigris` **(new, R1)** | **Real for alpha, tiers 0–2** (None, Trial-EV2/EV2, Signals) — Orchestration (tier 3) is real in the domain's type from day one (§2.1) but unreachable from alpha's UI, matching the alpha-carve-out pattern used elsewhere in this table (real domain, UI-gated reachability) rather than another stub. | §9.1 explicit: "EV2 + Signals"; Orchestration is §9.2 Beta. |
| `incidents` **(new, R2)** | **Real for alpha, full.** Away report (§6.5) and the alert strip (§6.4) are both alpha-required and both need a persisted backing store to survive a save/reload — there's no meaningful "stub" version of incident history once those UI surfaces exist. | §9.1: "Saves + offline catch-up + away report." |
| `progression` **(new, R3)** | **Real for alpha, full.** The tutorial-step sequencing (§2 "first 10 minutes") and the alpha-scoped milestone set (first rack POST, first site construction complete — n/a in alpha's single-site/lease-only scope, so this milestone simply never fires — first prevented failure) are alpha's actual onboarding mechanism, not a later polish pass. | §2: "First 10 minutes (tutorial-by-doing...)." |

**No-alpha-module-depends-on-Beta-only-module, confirmed**: alpha's real domains (`topology`, `verdigris`, `assets`, `power`, `thermal`, `workforce`, `contracts`, `economy`, `incidents`, `progression`) never emit an action or read a selector that only a stubbed domain (`construction`, `network`, `events`) could meaningfully answer — the UI simply doesn't expose those flows in alpha, so no alpha code path calls into stub territory expecting a real answer. The stubs coexist inertly in the same `DOMAIN_ORDER` array; removing them from the array (rather than stubbing) would be the version that risked a hidden dependency, which is exactly why they're shipped as real (if trivial) `DomainModule` citizens instead of being absent.

**Presentation, alpha-relevant**: `SitePanel`, `RoomScene`, `RoomTable`, `RowCard`, `RackCard`, `ContractBoard`, `AwayReportModal`, `StatsBar`, `AlertFeed`, `AssetLedger` (racks/cooling/tools scope), `BudgetPanel`, `NowPanel`, `SettingsPanel`, `WorkOrderPanel`, `DebugPanel` (R4 — dev-only, but alpha-relevant since it's a troubleshooting seam from day one, not a later addition), `scene/renderer.ts`, `charts/*`, `audio/sfx.ts`, `dnd/*`. **Built but inert in alpha** (progressive disclosure, §6.6): `StaffPanel` (no hiring exists yet, so it never mounts — not merely empty). **Not alpha**: `FleetCommandPanel`, `MapView` (both explicitly multi-site/1.0).

---

## 7. Repo layout & CI gates

Single package, path-aliased modules (`@core/*`, `@ui/*`, `@scene/*`, `@charts/*`) — no monorepo/workspace tooling. Justification: the modular boundary this document establishes is enforced by TypeScript module boundaries + an ESLint import-restriction rule (§2.2), which gives the same "can't reach into another module's internals" guarantee a workspace package boundary would, without npm-workspace/turborepo overhead that a single small team (or a handful of parallel agents) doesn't need yet. Revisit only if the project needs independently-versioned/published packages, which nothing in the design spec calls for.

```
src/
  core/
    ids.ts
    types.ts
    domain-events.ts
    domain-module.ts        # DomainModule<S>, TickContext
    balance.ts
    balance.test.ts
    prng.ts
    prng.test.ts
    sim-time.ts
    sim-time.test.ts
    log.ts
    log.test.ts
    reducer.ts               # DOMAIN_ORDER, ACTION_OWNER (regioned), EVENT_OWNER (regioned), tick(), apply(), settle()
    reducer.test.ts
    catchup.ts
    catchup.test.ts
    save.ts
    save.test.ts
    save/migrations/         # per-version migration functions, colocated with the domain that owns each change
    domains/
      topology.ts / .stub.ts / .test.ts / __fixtures__/topology.realistic.ts     # state interface + fixture = first deliverable, R14
      assets.ts    / .stub.ts / .test.ts / __fixtures__/assets.realistic.ts
      power.ts     / .stub.ts / .test.ts / __fixtures__/power.realistic.ts
      thermal.ts   / .stub.ts / .test.ts / __fixtures__/thermal.realistic.ts
      workforce.ts / .stub.ts / .test.ts / __fixtures__/workforce.realistic.ts
      construction.ts / .stub.ts / .test.ts / __fixtures__/construction.realistic.ts   # real body ships Beta
      contracts.ts / .stub.ts / .test.ts / __fixtures__/contracts.realistic.ts
      economy.ts   / .stub.ts / .test.ts / __fixtures__/economy.realistic.ts
      network.ts   / .stub.ts / .test.ts / __fixtures__/network.realistic.ts       # real body ships 1.0
      events.ts    / .stub.ts / .test.ts / __fixtures__/events.realistic.ts        # real body ships 1.0
      verdigris.ts    / .stub.ts / .test.ts / __fixtures__/verdigris.realistic.ts     # new, R1 — owned by Track 1 (round-2 rebalance)
      incidents.ts    / .stub.ts / .test.ts / __fixtures__/incidents.realistic.ts     # new, R2 — owned by Track 4 (round-2 rebalance)
      progression.ts  / .stub.ts / .test.ts / __fixtures__/progression.realistic.ts   # new, R3 — owned by Track 6 (round-2 rebalance)
    selectors/
      power.ts, thermal.ts, assets.ts, topology.ts, workforce.ts,          # each owned by the same track as its domain (R13)
      contracts.ts, economy.ts, network.ts, events.ts,
      verdigris.ts (Track 1), incidents.ts (Track 4), progression.ts (Track 6)  # round-2 rebalance — each alongside its domain, R13
      index.ts               # SelectorBag barrel — Track 5 owns ONLY this file's composition, R13
      *.test.ts
    fixtures/
      gameState.minimal.ts   # smallest valid alpha-shaped state
      gameState.midgame.ts   # ASSEMBLED by importing+merging each domain's own __fixtures__/*.realistic.ts (R14) —
                              # not hand-authored from scratch; post-saturation, anchor-signed, per §3.5.1/§5.1
      gameState.stubOnly.ts  # all-domains-stub, for Track 5/6 early development
  ui/
    App.tsx, ScreenRouter.tsx, SitePanel.tsx, RoomScene.tsx, RoomTable.tsx,
    RowCard.tsx, RackCard.tsx, ContractBoard.tsx, AwayReportModal.tsx, StatsBar.tsx,
    AlertFeed.tsx, AssetLedger.tsx, BudgetPanel.tsx, SettingsPanel.tsx,
    NowPanel.tsx, StaffPanel.tsx, WorkOrderPanel.tsx, FleetCommandPanel.tsx, MapView.tsx,
    DebugPanel.tsx            # new, named module — R4
    store/GameStore.ts        # Preact store hook, selector-scoped subscriptions
    dnd/pointer-drag.ts, dnd/canvas-hit-test.ts
    __fixtures__/
  scene/
    renderer.ts, sprites/
  charts/
    RowDrawChart.tsx, PatternPreview.tsx, SiteSparkline.tsx
  audio/
    sfx.ts
  main.tsx
tests/
  integration/
    pairwise/*.test.ts        # expanded pair list, §4 R8/R9
    tick-pipeline.test.ts, replay.test.ts, save-roundtrip.test.ts, catchup-perf.test.ts
  balance-sim/
    bot-player.ts, greedy-roi-policy.ts, fixed-queue-policy.ts
    assertions/*.test.ts      # one file per manifest entry below (R7) — no "etc." bucket
  assertions/
    manifest.md                # 1:1 enumeration of every §8.4 bot-sim assertion in the design spec (R7)
  e2e/
    boot-assign-revenue.spec.ts, save-reload-catchup.spec.ts
```

**CI gates** (GitHub Actions → Pages deploy, per §8.5 of the design spec):

1. **Typecheck** (`tsc --noEmit`, strict, no `any`/non-null assertions) — blocks every PR.
2. **Lint** (ESLint, incl. the `core/domains/**` import-restriction rule from §2.2, plus the region-diff check from §2.4/R12: a PR may only add lines inside the `ACTION_OWNER`/`EVENT_OWNER`/`domain-events.ts` region matching the domain(s) its other changed files belong to) — blocks every PR.
3. **Per-module unit tests** (Vitest) — path-filtered: a PR touching only `core/domains/thermal.ts` runs at minimum that domain's suite fast; full suite still runs pre-merge. Core coverage gate ≥90% lines.
4. **Integration tests** (Levels 1–2, §4) — blocks merge to `main`.
5. **Bundle budget** (`size-limit` or equivalent, ≤200KB gzipped total) — blocks, not advisory.
6. **Catch-up perf test** (<2s for 72h simulated) — blocks, dedicated job separate from correctness tests so a perf regression is never buried in a green/red integration run.
7. **Playwright e2e smoke** (Level 3) — runs against the built artifact, blocks pre-deploy.
8. **Balance/bot-sim suite** (Level 4) — runs on any PR touching `core/domains/**` or `core/balance.ts`, plus nightly on `main`; gates the alpha/Beta playtest milestones (§9.1/§9.2) specifically, not routine merges unrelated to balance.
9. **Deploy** — Vite build → GitHub Pages, gated behind 1–7 passing on `main` (8 gates playtest readiness, not every deploy, since a bundle-budget-passing, tick-pipeline-correct build is still deployable to a preview URL even mid-balance-tuning).

---

## Open questions carried into implementation (not blocking track kickoff)

- Whether `network`/`events` domains should physically live under `core/domains/` from day one (as stubs, per this document) or be added as new files only when their tracks actually start real work — this document assumes the former (stub-from-day-one) because it keeps `DOMAIN_ORDER` and the CI gate list stable across the alpha→Beta→1.0 boundary instead of requiring a reducer-composition change at each phase gate.
- The exact `SelectorBag` construction cost per tick (rebuilding a bag of closures every tick vs. a stable singleton bag of pure functions parameterized by `prevState` at call time) is an implementation micro-decision for Track 5, not an architectural one — pure functions parameterized at call time is the obvious choice and avoids any per-tick allocation, noted here only so Track 5 doesn't relitigate it.
- **R2/R3 merge option, not taken**: the review explicitly allowed merging `incidents`/`progression` into one domain with written justification. This document keeps them separate — their save-schema/retention concerns (`incidents`: rolling-500 alert history, ack/snooze state machine) and their detection/sequencing concerns (`progression`: milestone triggers, tutorial-step state) don't share a natural state shape or a natural set of readers (the alert feed and away report read `incidents`; SFX and onboarding UI read `progression`), and merging them would make one file responsible for two independent save-schema evolution paths. Revisit only if their combined size stays trivially small in practice and the split adds more file-hop overhead than it buys clarity.
- **Track-5 load — RESOLVED in round-2 (was flagged not-blocking in Revision 2)**: the concern raised here — folding `verdigris`/`incidents`/`progression` into Track 5 gave it 3 more domains than any other track, on top of its engine-infrastructure scope — was acted on by the round-2 parallel-buildability re-verify, on a sharper rationale than the load-count observation below: Track 5 isn't just "the track with the most files," it's the track that **gates both integration checkpoints** (§4), so anything slowing it down slows every other track's swap-in. The exact fallback this bullet proposed was taken as the fix (§3): `verdigris`→Track 1, `incidents`→Track 4, `progression`→Track 6. Left here for the historical record rather than deleted, since the original reasoning (thematic fit favored Track 5) is still worth knowing even though load-balancing on the critical path won out.
