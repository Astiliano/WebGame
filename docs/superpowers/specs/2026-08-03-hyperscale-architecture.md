# Hyperscale — Modular Build Architecture

Date: 2026-08-03. Companion document to `2026-08-03-datacenter-v2-design.md` (Revision 8, review-locked). This document does not alter any game mechanic, number, or phasing decision from that spec — it decomposes the §8 architecture (pure-reducer sim, hashed randomness, discrete-event catch-up, Preact UI, canvas2d scene, uPlot charts, save/migrate, selector-scoped store) and §9 phasing into independently buildable modules with typed contracts, so the system can be built by multiple agents/teams in parallel with zero merge conflicts, and so failures localize to one module instead of the whole sim.

Owner directive this document satisfies: build in pieces, connect later — easier troubleshooting, easier feature addition, parallel development instead of one massive system.

**Headline numbers**: 46 modules across 5 buckets (7 foundation/leaf libraries, 10 sim-domain reducers, 4 engine/infrastructure modules, 24 presentation modules, 1 boot module), organized into 6 parallel build tracks after the sequential foundation layer.

---

## 1. Module inventory

### 1.1 Foundation (sequential, lands first — blocks everyone else)

These are contract files, not logic-heavy modules. They should ship in hours, not days, because every other module's types depend on them compiling.

| Module | Purpose | Buildable in isolation | Test fixture strategy |
|---|---|---|---|
| `core/ids.ts` | Branded id types (`SiteId`, `RoomId`, `RowId`, `SlotId`, `RackId`, `ContractId`, `PlacementId`, `StaffId`, `JobId`, `LinkId`, …) so entity ids can't cross-assign by accident. | Yes, zero deps. | Type-level tests only (`expectTypeOf` — a `RackId` must not be assignable where a `SiteId` is expected). |
| `core/types.ts` | `GameState` composition (§2 below), the top-level `Action` discriminated union (imports each domain's action variants), `TickContext` shape. | Yes, but is the contract every other module builds against — ships with placeholder/empty domain state shapes on day 1, refined as domains land (each domain PR adds its own slice + action variants, additive only). | Schema shape tests: every domain key present, every `Action.kind` maps to exactly one domain in `ACTION_OWNER` (exhaustiveness — see §2). |
| `core/domain-events.ts` | The cross-domain event vocabulary (`DomainEvent` discriminated union) — the *only* channel domains use to affect each other. | Yes, zero deps beyond `ids.ts`. | Exhaustiveness test: every `DomainEvent.kind` has exactly one owning domain in `EVENT_OWNER`. |
| `core/balance.ts` | Every tuning constant from the design spec (hardware tiers §3.6, revenue multipliers §5.1, site-1 capacity ceiling §3.5.1, reputation thresholds §3.7, budget floors §5.4, starting price list §5.1, etc.) — data only, no logic. | Yes. | Snapshot test transcribing every numbered table in the design spec (§3.5.1, §3.6, §5.1, §5.3, §5.4) into asserted constant values — this is the module that keeps balance changes to one file and one PR. |
| `core/prng.ts` | Hashed RNG: `hash(seed, entityId, purpose, timeIndex) -> [0,1)`. No sequential call-count state. | Yes, zero deps. | Golden-vector table (fixed inputs → fixed outputs, catches accidental hash-function changes), distribution/uniformity test, and a same-inputs-same-output determinism test. |
| `core/sim-time.ts` | Tick ⇄ seconds ⇄ game-day conversions; `TickContext` factory; the 60-step power-pattern step index helper (§3.4). | Yes, zero deps. | Pure conversion unit tests (tick 3600 == 1 hour, day boundaries, etc.). |
| `core/log.ts` | Structured ring-buffer logger (2k entries, DEBUG/INFO/WARN/ERROR, tagged by entity id), save-excluded. | Yes, zero deps. | Level-gating tests, ring-buffer eviction test, tag-filter query test. |

**Interface-freeze deliverable**: alongside the real foundation files, this phase also ships one **stub implementation per sim domain** (`core/domains/<domain>.stub.ts`), each satisfying the real `DomainModule<S>` interface with a no-op/trivial body. This is what lets every downstream track start building *immediately* against a compiling, composable system instead of waiting on real domain logic — see §4.

### 1.2 Sim-domain reducers (10 modules, parallel after foundation)

Each domain is a pure `DomainModule<S>` (§2). None imports another domain's reducer file. Cross-domain reads go through `core/selectors/*`; cross-domain effects go through `DomainEvent`.

| Module | Purpose | Buildable in isolation | Test fixture strategy |
|---|---|---|---|
| `core/domains/topology.ts` | Site/Room/Row/RackSlot structure; room floor positions, row breaker limit, site utility feed (§3.3); room lease/purchase/build lifecycle *state machine* (transition validity, abandonment); slot occupancy pointers. | Yes — needs only foundation types + a fixture `TopologyState`. | Scripted lease→abandon, slot fill/vacate sequences; property test: slot occupancy never references a non-existent rack id. |
| `core/domains/assets.ts` | Rack/CoolingUnit/Tool entities: tier, condition, age, book value/depreciation, asset registry + retention pruning (§5.5); hardware-generation unlock flags feeding the refresh queue (§3.6). | Yes — fixture assets + scripted install/condition-decay/repair/resell sequences. | Condition-decay curve tests, book-value depreciation tests (50%→25% on supersession), retention-pruning boundary tests (rolling-50-events/asset). |
| `core/domains/power.ts` | Per-placement power patterns (§3.4), startup surge, row breaker trip/reset, facility power pool, site feed browns-out, DR curtailment intervals, $/MWh billing events. | Yes — fixture rows/racks + scripted draw sequences; consumes `contracts` archetype/tier data only via a frozen read-only type (no import of `contracts.ts`). | Breaker-trip threshold tests, surge-window tests, exact-aggregate energy tests (feeds §3.2's coarse-vs-fine exactness). |
| `core/domains/thermal.ts` | Room heat load vs. installed cooling capacity, over-temp state, condition-decay/hazard-multiplier signal to `assets`, cooling-unit throttle on facility-feed overdraw (§3.5). | Yes — fixture heat loads; reads `power`'s draw only via `core/selectors/power.ts`. | Over-temp threshold tests, L1 40%-cooling-load-reduction test, stranded-capacity binding-constraint classification tests. |
| `core/domains/workforce.ts` | Staff entities (incl. founder as staff-of-one, §4.1), skill growth, work-order priority-band queue, atomic/deterministic claiming (§4.3), travel-time/coverage (§4.2), offline dispatch policy (§4.7), envelope-capped auto-repair/contractor-escalation spend requests. | Yes — fixture staff + scripted job-queue sequences; issues `DomainEvent`s to request spend, never spends directly (economy owns cash). | Claiming-atomicity replay test (two responders can't claim one job), priority-band ordering test, anchor-rack elevated-priority test (§4.3), founder-fatigue 0.5× effectiveness test. |
| `core/domains/construction.ts` | Room/site build progress state machine, crew-scaling diminishing returns with 25% floor (§4.5); emits `construction.completed` consumed by `topology`. | Yes — fixture build jobs; **ships as a no-op stub through alpha** (§6). | Duration/crew-scaling curve tests, floor-clamp test. |
| `core/domains/contracts.ts` | Contract board offers/expiry, archetype/tier legality (§3.6/§3.7), Placement (contract↔rack link), SLA outage-interval tracking and breach handling, per-site deterministic reputation accrual (§3.7), anchor-contract signing/renewal/variant state (§5.1). | Yes — fixture board + scripted accept/assign/breach sequences; reads rack tier/slot data via `core/selectors/assets.ts` and `core/selectors/topology.ts` only. | SLA-breach rep-loss cap test, reputation-threshold (55/130/190) tests, anchor size-threshold and grandfathering tests, anchor-exclusion-from-auto-router test. |
| `core/domains/economy.ts` | Cash ledger, revenue formula (§5.1) as a pure function of `power` draw + `contracts` multiplier/anchor-bonus (read via selectors, never imported directly), budget envelopes (share-of-trailing-30-day-revenue + absolute/indexed floors, §5.4), online-alert vs. offline-hard-cap spend authorization, P&L aggregation, freight/contractor fee lines, forced-abandonment trigger (§5.3). | Yes — fixture ledger + scripted revenue/spend sequences. | Margin-floor structural test (never negative across the multiplier table incl. anchor bonus), envelope hard-ceiling test (offline spend request above ceiling is rejected, not clamped-and-logged-only), 24h-continuous-negative-cash abandonment trigger test. |
| `core/domains/network.ts` *(Beta stub / 1.0 real)* | Fiber links, bandwidth capacity, link-cut hazard, distributed-contract bandwidth validation (§3.9). | Yes — fixture links; **ships as a no-op stub through alpha and Beta** (§6). | Bandwidth-validation test, link-cut hazard-roll test (once real). |
| `core/domains/events.ts` *(1.0 stub-until-then)* | Scheduled event instances (heat wave, GPU glut, contract flood, §3.11) as interval-based hashed-random effects; emits `DomainEvent`s consumed by `thermal`/`economy`/`contracts` — owns no other domain's state. | Yes — fixture event calendar; **ships as a no-op stub through alpha and Beta** (§6). | Frequency-bound test (~1/site/week), effect-boundedness/time-box test per archetype. |

### 1.3 Orchestration & engine infrastructure (4 modules, parallel after foundation)

| Module | Purpose | Buildable in isolation | Test fixture strategy |
|---|---|---|---|
| `core/reducer.ts` | The orchestrator: `tick(state) -> state`, `apply(state, action) -> state`; owns `DOMAIN_ORDER` and the settle-pass event loop (§2). | Yes, against the day-1 domain **stubs** (§1.1) — never blocks on real domain implementations; swaps stubs for real modules incrementally as they land. | `tick-pipeline.test.ts`: scripted multi-tick, multi-action sequences against the stub set, then re-run against each real domain as it lands. |
| `core/catchup.ts` | Dependency-ordered discrete-event scheduler (§3.2): fine-resolution for the first 3,600s, then event-jumping; exact-aggregate continuous accrual; offline accrual curve (100%/50%/0% @ 24h/72h); negative-elapsed-time clamp. | Yes, against domain stubs + their `nextScheduledEventTick`/`advanceContinuous` hooks. | Own unit-test suite, separate from tick-reducer tests, per §8.4 mandate: coarse-vs-fine field-scoped equivalence, 72h perf test (<2s), hazard-window `1-(1-p)^n` conversion test. |
| `core/save.ts` | Versioned save schema, `migrate(saveVn) -> saveVn+1` chain, export/import, retention pruning orchestration (delegates per-domain retention rules, §5.5). | Yes, against domain stub state shapes; each domain's own migration tests are written by that domain's owner, before the corresponding feature ships (§8.3 mandate). | Round-trip test (serialize→deserialize == identity), migration-chain test per version bump, mid-run save/continue equivalence test (§8.4). |
| `core/selectors/*.ts` | Derived, read-only data: row draw, heat, PUE, stranded-MW + binding constraint, payback calcs, revenue-per-MW, etc. One file per domain (`selectors/power.ts`, `selectors/economy.ts`, …) barrel-exported from `selectors.ts`. This is the **only** legal cross-domain read path (§2). | Yes, against fixture `GameState` snapshots — no live sim needed. | Pure-function unit tests per selector against hand-built fixture states; a "selector never mutates" property test. |

### 1.4 Presentation (24 modules, parallel after foundation — needs only fixture `GameState` + frozen selector signatures, not a working sim)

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
}

export interface MetaState {
  seed: string;
  saveVersion: number;
  tick: number;                 // authoritative sim clock — 1 tick = 1 sim second
}
```

Each domain's state type (`TopologyState`, `PowerState`, …) is defined **in that domain's own file** and re-exported through `types.ts` — `types.ts` composes, it does not define domain internals. This is what lets 10 domain owners work without touching a shared file after the initial composition is frozen.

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

### 2.4 Action routing — compile-time-exhaustive ownership

```ts
// core/reducer.ts
type ActionOwner = {
  [K in Action['kind']]: DomainKey; // DomainKey = keyof GameState (minus 'meta')
};

const ACTION_OWNER: ActionOwner = {
  'rack.purchase': 'assets',
  'rack.install': 'topology',
  'rack.move': 'assets',
  'row.leaseOpen': 'topology',
  'contract.accept': 'contracts',
  'contract.assign': 'contracts',
  'anchor.sign': 'contracts',
  'budget.setEnvelope': 'economy',
  'staff.hire': 'workforce',
  'job.claim': 'workforce',
  // ... every Action variant must appear here — TS errors on a missing key
  // because ActionOwner is a mapped type over Action['kind'], not a partial map.
};
```

Adding a new `Action` variant to any domain's action union without adding it to `ACTION_OWNER` is a **compiler error**, not a runtime surprise — this is the actual mechanism behind "explicit selector imports only... cross-domain effects via the event/action bus," applied to the action side of the pipeline.

### 2.5 The tick pipeline — fixed domain ordering and the settle pass

```ts
// core/reducer.ts
export const DOMAIN_ORDER = [
  'topology', 'assets', 'power', 'thermal',
  'workforce', 'construction', 'contracts', 'economy',
  'network', 'events',
] as const;

const EVENT_OWNER: Record<DomainEvent['kind'], DomainKey> = { /* exhaustive, same pattern as ACTION_OWNER */ };

const MAX_SETTLE_DEPTH = 2; // 1 event pass + 1 cascade pass; exceeding this is a dev-time assertion failure

export function tick(state: GameState): GameState {
  let next = { ...state, meta: { ...state.meta, tick: state.meta.tick + 1 } };
  const ctx0 = makeTickContext(state /* prevState = pre-tick snapshot */);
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

`apply(state, action)` follows the identical pattern: route via `ACTION_OWNER`, call the owning domain's `applyAction`, then run the same `settle()` on the returned events. **Determinism guarantee**: `DOMAIN_ORDER` is a hardcoded, reviewed-on-change `const` — identical on every platform, every run, forever. Event and action ownership are compiler-checked exhaustive maps. Reads are snapshot-isolated (§2.3). The replay test (§8.4 of the design spec) exercises exactly this pipeline: same seed + action script twice must deep-equal, and because `GameState` is domain-sliced, a `diffGameState(a, b)` dev utility pinpoints which domain's *write* diverged (troubleshooting seam, §5 below).

### 2.6 Catch-up scheduler contract

```ts
// core/catchup.ts
export function catchUp(state: GameState, elapsedRealSeconds: number): { state: GameState; report: AwayReport } {
  elapsedRealSeconds = Math.max(0, elapsedRealSeconds); // clock-skew clamp, §3.2
  // 1. First 3600s: fine-resolution, calls tick() every simulated second.
  // 2. Beyond that: loop —
  //      nextTick = min over DOMAIN_ORDER of modules[d].nextScheduledEventTick(state[d]) ?? +Infinity
  //      state = advanceContinuousAll(state, currentTick, nextTick)   // exact aggregates, §3.2
  //      state = tick(state) at nextTick                              // fires the due event via the normal pipeline
  //    until elapsed budget consumed, applying the 100%/50%/0% offline-rate curve as ctx.offlineRateMultiplier.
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

---

## 3. Dependency graph & parallel build tracks

```mermaid
graph TD
  F["Foundation (sequential, ~1 agent, hours not days)<br/>ids.ts · types.ts · domain-events.ts<br/>balance.ts · prng.ts · sim-time.ts · log.ts<br/>+ one no-op DomainModule stub per domain"]

  F --> T1["Track 1 — Facilities<br/>domains/topology.ts, domains/assets.ts"]
  F --> T2["Track 2 — Environment<br/>domains/power.ts, domains/thermal.ts<br/>(+ domains/network.ts, real from 1.0)"]
  F --> T3["Track 3 — Labor<br/>domains/workforce.ts, domains/construction.ts"]
  F --> T4["Track 4 — Demand & Money<br/>domains/contracts.ts, domains/economy.ts<br/>(+ domains/events.ts, real from 1.0)"]
  F --> T5["Track 5 — Engine Infrastructure<br/>reducer.ts · catchup.ts · save.ts · selectors/*.ts<br/>(composes against Foundation's stubs from hour 1)"]
  F --> T6["Track 6 — Presentation<br/>ui/* · scene/* · charts/* · audio/* · dnd/*<br/>(builds against fixture GameState + frozen selector signatures)"]

  T1 --> CP1{{"Checkpoint 1 — Domain Wiring<br/>swap stubs → real modules in DOMAIN_ORDER, one at a time"}}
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

**Why 6 tracks are genuinely zero-conflict**: each track owns a disjoint set of files from hour one. No track's compile depends on another track's *implementation* — only on the Foundation layer's *types* and the day-1 domain **stubs**. Track 5 (engine) composes `DOMAIN_ORDER` against stubs immediately and swaps in real domains as Tracks 1–4 land — one import line changes per domain, not a rewrite. Track 6 (UI) builds against fixture `GameState` snapshots and the frozen `core/selectors/*` function *signatures* (agreed during the Foundation phase, bodies filled in by Track 5) and swaps its fixture provider for the live store at Checkpoint 2, panel by panel — `StatsBar` can go live the moment `power`+`economy` selectors are real, independent of whether `ContractBoard`'s `contracts` selectors are ready.

**Sequential prerequisites**: only Foundation → everything. Within Track 5, `reducer.ts` needs `DOMAIN_ORDER`'s stub entries to exist (Foundation deliverable) before it can compose at all — this is why the stub set ships as part of Foundation, not as each domain track's own first task.

**Beta/1.0-scoped domains** (`network`, `events`) are folded into Tracks 2 and 4 respectively rather than given their own tracks — they're physically/thematically closest to those tracks' existing domains (network is "the third capacity dimension after power and cooling," §3.9; two of three event archetypes hit economy/contracts directly) and their alpha/Beta no-op stubs mean Tracks 2/4 are never blocked waiting on them. This keeps the parallel-track count at 6 instead of 8 without losing any module's independence — each is still its own file, its own test suite, buildable in isolation whenever its owning track's agent picks it up.

---

## 4. Integration strategy

**Contract-first stubs (the load-bearing idea)**: the Foundation phase ships not just types but one trivial `DomainModule<S>` implementation per domain — real interface, fake body (e.g. `topology.stub.ts` returns its initial state unchanged forever, emits no events). `reducer.ts`, `catchup.ts`, `save.ts`, `selectors/*`, and every UI panel are built and tested against this fully-wired-but-inert system from day one. This is what removes the sequential dependency that would otherwise force Tracks 5 and 6 to wait for Tracks 1–4.

**Integration checkpoints** (both are swap-in-place events, not rewrites):
1. **Checkpoint 1 — Domain Wiring**: as each of Tracks 1–4's real domain modules passes its own unit-test suite, its stub is swapped for the real implementation in `DOMAIN_ORDER`'s module registry (one import line). Order of swap-in doesn't matter functionally (§2.3's snapshot-read guarantee means a mix of real and stub domains is always internally consistent — a stub domain just contributes inert/zero values to any selector that reads it) but the natural order follows alpha scope: `topology`, `assets`, `power`, `thermal`, `workforce`, `contracts`, `economy` land before alpha; `construction`, `network`, `events` stay stubbed through alpha (and, for `network`/`events`, through Beta — §6).
2. **Checkpoint 2 — Store Live**: once a given `core/selectors/<domain>.ts` file returns real derived data (because its backing domain is real), any UI panel depending on it swaps its fixture data provider for the live `GameStore` subscription. This happens panel-by-panel, not as a big-bang UI cutover.

**Integration-test suite (progressive wiring, matches the checkpoints above)**:

| Level | Scope | Lives in | Gates |
|---|---|---|---|
| 0 — Unit | Each domain against fixture state + stubbed neighbor data. | `core/domains/*.test.ts` | Merge of that domain's PR. |
| 1 — Pairwise integration | Real event exchange between two adjacent domains that actually trade `DomainEvent`s (`assets`↔`power` on rack install/fail/move, `power`→`thermal` on draw/heat, `thermal`→`assets` on over-temp condition decay, `contracts`→`economy` on revenue, `contracts`→`assets` on placement/slot use, `workforce`→`construction`/`assets` on job completion, `economy`→`workforce` on envelope-capped offline spend). | `tests/integration/pairwise/*.test.ts` | Merge of the *second* domain in a pair to go real. |
| 2 — Full orchestrator | `tick-pipeline.test.ts`, `replay.test.ts`, `save-roundtrip.test.ts`, `catchup-perf.test.ts` — the §8.4 determinism contracts run against the fully-real system. | `tests/integration/*.test.ts` | Merge to `main`. |
| 3 — System/e2e | Playwright: boot → accept contract → assign → observe revenue; save → reload → catch-up. | `tests/e2e/*.spec.ts` | Pre-deploy. |
| 4 — Balance/bot-sim | Greedy-ROI and fixed-queue policy harnesses (§8.4 of the design spec) — runs only against the full real system, last to go green. | `tests/balance-sim/*.test.ts` | Alpha/Beta playtest gate (§9.1), not every PR (see CI gates, §7). |

---

## 5. Troubleshooting / observability seams

- **Domain-sliced diffing**: because `GameState` is a flat composition of independently-owned slices, a bug reproduced via the replay harness (same seed + action script) can be localized with a `diffGameState(a, b) -> { domain, path, before, after }[]` dev utility — the diff immediately names which domain's *write* diverged, without needing to understand the other nine domains.
- **Per-module test suites as the first line of defense**: because every domain is pure and tested against fixture state + stubbed neighbors (Level 0, §4), a regression in `thermal` fails `thermal.test.ts` first — it should never surface *only* as an obscure Level-2/3 integration failure. If it does, that itself is a signal the pairwise integration test (Level 1) for that domain pair is missing coverage.
- **Catch-up scheduler isolation**: `catchup.ts` has its own test suite, separate from the tick reducer (§8.4 mandate) — "works live, breaks after being away" bugs are provably scoped to the scheduler, not the domains, because `advanceContinuous`/`nextScheduledEventTick` are the only extra surface catch-up adds.
- **Structured, entity-tagged logging**: every domain logs through `core/log.ts`, tagged with entity id and domain name (e.g. `log.warn('power', { rackId }, 'breaker tripped')`), so one rack's/contract's/site's whole story is queryable from the ring buffer — directly satisfies the "answer how would I debug this in production without adding code" bar.
- **Debug panel (`?debug=1`)**: live ring-buffer view (already spec'd, §8.3) extended with (a) a live `GameState` JSON dump and (b) a "download replay bundle" button (seed + action log) — turns any in-the-wild bug report into a locally replayable fixture without needing the reporter's save file.
- **Determinism as a bug-class eliminator, not just a test**: the snapshot-isolated-read rule (§2.3) and compile-time-exhaustive action/event ownership (§2.4) remove order-dependent-read bugs and unowned-action/event bugs at compile time rather than relying on runtime tests to catch them after the fact.

---

## 6. Alpha mapping (§9.1)

| Module | Alpha status | Rationale |
|---|---|---|
| `topology` | **Real**, lease-only room lifecycle (purchase/build paths compile and are unit-tested but unreachable from alpha's UI — no feature flag needed, the UI simply never dispatches those actions). | §9.1: "lease-only rooms." |
| `assets` | **Real**, scope-limited to AC1/G1 tiers by UI (the domain itself and `balance.ts` already carry all 4 tiers — nothing to branch); no `Part` entity yet (§4.4 alpha simplification: repair cost folds parts into cash). | §9.1: "2 rack tiers (AC1, G1)"; "Asset registry tracking racks/cooling/tools only." |
| `power` | **Real**, full. | §9.1 explicit: foundational from alpha. |
| `thermal` | **Real**, full (facility-power-pool model, §3.4–3.5). | §9.1 explicit: "not a later add-on." |
| `workforce` | **Real**, founder-only (no hiring UI/mechanic); offline dispatch queue and priority bands are alpha-required since away-report/catch-up depends on them. | §9.1: "founder does all labor... founder auto-executes the offline queue as staff-of-one." |
| `construction` | **Stub** (no-op) — alpha's only room-acquisition path is instant lease, so no construction timer ever fires. | Interpretation call — see §8 ambiguity note below. |
| `contracts` | **Real** for Inference/Batch (CPU-class + GPU-class variants), board, SLA, reputation *accrual*. Anchor-contract **signing** withheld from alpha UI. | §9.1 lists Inference/Batch only, no G2/L1/Training/Research-CPU. Anchor signing requires reaching a saturation-driven mid-game state (day 13–17, design spec §2) that's beyond a first-playable slice, and 4★ anchor renewal explicitly requires a G2+ pair (§5.1) — a Beta-only tier. Reputation accrual itself is cheap/deterministic and safe to compute from alpha so the domain's state shape doesn't change shape at the alpha→Beta boundary. |
| `economy` | **Real**, full — cash, revenue formula, budget envelopes (online alerts + offline hard caps on founder-executed repairs). | §9.1 explicit. |
| `network` | **Stub** (no-op) through alpha *and* Beta. | §9.3 lists inter-site networking as 1.0 scope. |
| `events` | **Stub** (no-op) through alpha *and* Beta. | §9.3: "built last." |

**No-alpha-module-depends-on-Beta-only-module, confirmed**: alpha's real domains (`topology`, `assets`, `power`, `thermal`, `workforce`, `contracts`, `economy`) never emit an action or read a selector that only a stubbed domain (`construction`, `network`, `events`) could meaningfully answer — the UI simply doesn't expose those flows in alpha, so no alpha code path calls into stub territory expecting a real answer. The stubs coexist inertly in the same `DOMAIN_ORDER` array; removing them from the array (rather than stubbing) would be the version that risked a hidden dependency, which is exactly why they're shipped as real (if trivial) `DomainModule` citizens instead of being absent.

**Presentation, alpha-relevant**: `SitePanel`, `RoomScene`, `RoomTable`, `RowCard`, `RackCard`, `ContractBoard`, `AwayReportModal`, `StatsBar`, `AlertFeed`, `AssetLedger` (racks/cooling/tools scope), `BudgetPanel`, `NowPanel`, `SettingsPanel`, `WorkOrderPanel`, `scene/renderer.ts`, `charts/*`, `audio/sfx.ts`, `dnd/*`. **Built but inert in alpha** (progressive disclosure, §6.6): `StaffPanel` (no hiring exists yet, so it never mounts — not merely empty). **Not alpha**: `FleetCommandPanel`, `MapView` (both explicitly multi-site/1.0).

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
    reducer.ts               # DOMAIN_ORDER, ACTION_OWNER, EVENT_OWNER, tick(), apply(), settle()
    reducer.test.ts
    catchup.ts
    catchup.test.ts
    save.ts
    save.test.ts
    save/migrations/         # per-version migration functions, colocated with the domain that owns each change
    domains/
      topology.ts / .stub.ts / .test.ts
      assets.ts    / .stub.ts / .test.ts
      power.ts     / .stub.ts / .test.ts
      thermal.ts   / .stub.ts / .test.ts
      workforce.ts / .stub.ts / .test.ts
      construction.ts / .stub.ts / .test.ts   # real body ships Beta
      contracts.ts / .stub.ts / .test.ts
      economy.ts   / .stub.ts / .test.ts
      network.ts   / .stub.ts / .test.ts       # real body ships 1.0
      events.ts    / .stub.ts / .test.ts       # real body ships 1.0
    selectors/
      power.ts, thermal.ts, assets.ts, topology.ts, workforce.ts,
      contracts.ts, economy.ts, network.ts, events.ts
      index.ts               # SelectorBag barrel
      *.test.ts
    fixtures/
      gameState.minimal.ts   # smallest valid alpha-shaped state
      gameState.midgame.ts   # post-saturation, anchor-signed, per §3.5.1/§5.1
      gameState.stubOnly.ts  # all-domains-stub, for Track 5/6 early development
  ui/
    App.tsx, ScreenRouter.tsx, SitePanel.tsx, RoomScene.tsx, RoomTable.tsx,
    RowCard.tsx, RackCard.tsx, ContractBoard.tsx, AwayReportModal.tsx, StatsBar.tsx,
    AlertFeed.tsx, AssetLedger.tsx, BudgetPanel.tsx, SettingsPanel.tsx,
    NowPanel.tsx, StaffPanel.tsx, WorkOrderPanel.tsx, FleetCommandPanel.tsx, MapView.tsx,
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
    pairwise/*.test.ts
    tick-pipeline.test.ts, replay.test.ts, save-roundtrip.test.ts, catchup-perf.test.ts
  balance-sim/
    bot-player.ts, greedy-roi-policy.ts, fixed-queue-policy.ts
    assertions/*.test.ts     # tier-window, saturation-day, anchor-beat, cash-floor, fleet-command-total, etc. (§8.4)
  e2e/
    boot-assign-revenue.spec.ts, save-reload-catchup.spec.ts
```

**CI gates** (GitHub Actions → Pages deploy, per §8.5 of the design spec):

1. **Typecheck** (`tsc --noEmit`, strict, no `any`/non-null assertions) — blocks every PR.
2. **Lint** (ESLint, incl. the `core/domains/**` import-restriction rule from §2.2) — blocks every PR.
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
