# Hyperscale Alpha Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the Hyperscale alpha (design spec §9.1) — a playable, deterministic, persistent GPU-datacenter sim — to GitHub Pages with all CI gates green, browser-verified including the leave-and-return catch-up flow.

**Architecture:** Pure-reducer sim of 13 domain slices composed by a fixed `DOMAIN_ORDER` tick pipeline with a depth-≤2 settle pass; cross-domain reads only via selectors against the previous tick's frozen snapshot; cross-domain effects only via singly-owned `DomainEvent`s. Discrete-event offline catch-up reuses the same `tick()`. Preact UI + hand-rolled canvas2d scene builds against fixtures first and goes live panel-by-panel at Checkpoint 2.

**Tech Stack (locked):** Vite, TypeScript strict, Preact, uPlot, hand-rolled canvas2d, pointer-events drag, Web Audio, Vitest, @testing-library/preact, Playwright, GitHub Actions → GitHub Pages.

**Binding references (read before implementing any task; resolutions in `docs/superpowers/reviews/` are authoritative on ambiguity):**
- `docs/superpowers/specs/2026-08-03-datacenter-v2-design.md` (Rev 8) — "design §N" below
- `docs/superpowers/specs/2026-08-03-hyperscale-architecture.md` (Rev 3 final) — "arch §N" below

## Global Constraints

- TypeScript strict; **no `any`, no non-null assertions (`!`)** — CI-gated (arch §7 gate 1).
- ESLint `no-restricted-imports` scoped to `src/core/domains/**`: a domain file may import only `@core/ids`, `@core/domain-types`, `@core/domain-events`, `@core/domain-module`, `@core/balance`, `@core/prng`, `@core/sim-time`, `@core/log`, its own types/fixtures, and `@core/selectors/*` — never another domain's reducer file, never `ctx.prevState.<otherDomain>` destructuring (arch §2.2).
- Selector signature convention (arch §2.8): every selector takes `(s: Readonly<GameState>, ...ownParams)` — never an extra "deps"/other-slice parameter. Selector files live outside `core/domains/**` and may read any slice of `s` directly; cross-domain composition = calling the other domain's selector against the same `s`.
- `ACTION_OWNER` / `EVENT_OWNER` / `domain-events.ts` are **append-only, per-domain-region** shared files (arch §2.4/R12); a PR appends only inside its own region; CI region-diff check enforces.
- Core coverage ≥90% lines; bundle ≤200KB gzip total; 72h catch-up <2s (arch §7 gates 3/5/6).
- Determinism: no `Date.now()`/`Math.random()` anywhere under `src/core/`; all randomness via `hash(seed, entityId, purpose, timeIndex)`; iteration order for PRNG-relevant loops pinned to stable sorted ids (design §3.1).
- `MAX_SETTLE_DEPTH = 2`; incident-worthy events are always depth-1 tick-emissions (arch §2.5).
- Fan-out events are named for and owned by their **consuming** domain; a completion with multiple consequences emits its full sibling set in one depth-1 array (arch §2.10).
- Alpha scope: design §9.1 exactly, arch §6 module table exactly. 1 site, lease-only rooms, founder-only labor, AC1+G1 tiers, Inference/Batch (CPU-class + GPU-class variants), EV2+Signals (Orchestration real in domain, unreachable in UI), flat $80/MWh (no time-of-day, no DR), `construction`/`network`/`events` are no-op stub bodies.
- Brand (design §6.7): teal `#0fc8c3` accent ≤30% coverage; zinc/neutral dark surfaces; Lato 700 headings; Inter body; JetBrains Mono for ALL numeric readouts; 0.625rem radius; 4px grid; alerts = purple-magenta; financials = orange-yellow.
- All money is integer **cents** in state (`cashCents`, `costCents`, …); all power is MW as `number`.
- TDD mandatory: every task's steps are red → green → refactor; run the touched test file after every step and the full suite before every commit.
- Path aliases: `@core/*` → `src/core/*`, `@ui/*` → `src/ui/*`, `@scene/*` → `src/scene/*`, `@charts/*` → `src/charts/*`, `@audio/*` → `src/audio/*` (vite + vitest + tsconfig all three).
- Commits: conventional (`feat:`/`test:`/`chore:`/`fix:`), one per task step-group as written in each task.

## File Structure

The complete target tree is arch §7's layout verbatim (single package, no workspaces). Alpha builds every file listed there except: `ui/FleetCommandPanel.tsx`, `ui/MapView.tsx` (1.0-only — not created), `charts/SiteSparkline.tsx` (created, minimal), and the balance-sim files marked gated in Task I6. `construction.ts`/`network.ts`/`events.ts` exist with real state interfaces + `.stub.ts` bodies only.

## Track ownership (file-level, arch §3 round-2 rebalance)

| Track | Owns (domains + their selectors + their fixtures + their tests) |
|---|---|
| Foundation | `core/ids.ts`, `core/types.ts`, `core/domain-events.ts`, `core/domain-module.ts`, `core/balance.ts`, `core/prng.ts`, `core/sim-time.ts`, `core/log.ts`, all `core/domains/*.stub.ts`, initial minimal `core/domains/*.ts` interface files, `core/reducer.ts` skeleton (DOMAIN_ORDER + regioned ACTION_OWNER/EVENT_OWNER + stub registry), `core/fixtures/gameState.stubOnly.ts` |
| Track 1 — Facilities | `topology.ts`, `assets.ts`, `verdigris.ts` |
| Track 2 — Environment | `power.ts`, `thermal.ts` (+ `network.ts` interface only) |
| Track 3 — Labor | `workforce.ts`, `construction.ts` (interface only in alpha) |
| Track 4 — Demand & Money | `contracts.ts`, `economy.ts`, `incidents.ts` (+ `events.ts` interface only) |
| Track 5 — Engine | `reducer.ts` bodies (`tick`/`apply`/`settle`), `catchup.ts`, `save.ts`, `selectors/index.ts` barrel, `core/fixtures/gameState.minimal.ts` + `gameState.midgame.ts` assembly |
| Track 6 — Presentation | everything under `ui/`, `scene/`, `charts/`, `audio/`, plus `progression.ts` domain; `main.tsx` at boot |

Each domain task below is split per arch R14: **first deliverable = complete state interface + realistic fixture + selector signatures; second = reducer logic.** `core/types.ts` domain-slice imports and the three regioned files take one-line appends per domain — those appends belong to the owning track's PR.

---

# Phase 0 — Repo scaffold

### Task S1: Vite + strict TS + Preact + Vitest + ESLint + CI skeleton

**Files:**
- Create: `package.json`, `vite.config.ts`, `vitest.config.ts`, `tsconfig.json`, `eslint.config.js`, `.github/workflows/ci.yml`, `.size-limit.json`, `index.html` (new app shell), `public/v1.html` (moved legacy), `src/main.tsx` (placeholder mount), `src/ui/App.tsx` (placeholder), `playwright.config.ts`, `.gitignore`
- Preserve: current repo-root `index.html` → `public/v1.html` **verbatim** (kickoff requirement: v1 preserved at `/v1.html`)

**Interfaces:**
- Produces: working `npm run dev / build / test / typecheck / lint`; CI workflow running typecheck+lint+test+build+size-limit on push/PR; path aliases resolving in vite, vitest, and tsc.

- [ ] **Step 1:** `git mv index.html public/v1.html` (create `public/` first). Commit `chore: preserve v1 at /v1.html`.
- [ ] **Step 2:** Scaffold: `npm create vite@latest . -- --template preact-ts` (merge into existing repo; keep `docs/`). Pin deps: `preact`, `uplot`; dev: `typescript`, `vite`, `@preact/preset-vite`, `vitest`, `@testing-library/preact`, `jsdom`, `eslint` + `typescript-eslint`, `size-limit` + `@size-limit/file`, `@playwright/test`, `@vitest/coverage-v8`.
- [ ] **Step 3:** `tsconfig.json`: `"strict": true`, `"noUncheckedIndexedAccess": true`, `"exactOptionalPropertyTypes": true`, paths for the 5 aliases. `vite.config.ts`/`vitest.config.ts`: same aliases; vitest `environment: 'jsdom'` for `src/ui/**` via `environmentMatchGlobs`, `node` elsewhere; coverage provider v8 with `thresholds: { 'src/core/**': { lines: 90 } }`.
- [ ] **Step 4:** `eslint.config.js`: typescript-eslint strict; `@typescript-eslint/no-explicit-any: error`, `@typescript-eslint/no-non-null-assertion: error`; placeholder `no-restricted-imports` block scoped to `src/core/domains/**` (allowed list per Global Constraints — fill patterns now, they're known).
- [ ] **Step 5:** Write failing smoke test `src/ui/App.test.tsx`: renders `<App/>`, asserts text `Hyperscale`. Run: `npx vitest run src/ui/App.test.tsx` — FAIL (no App). Implement minimal `App.tsx` returning `<h1>Hyperscale</h1>`, `main.tsx` mounting it. Test passes.
- [ ] **Step 6:** `.github/workflows/ci.yml` — jobs: `typecheck` (`tsc --noEmit`), `lint`, `test` (`vitest run --coverage`), `build` + `size-limit` (`.size-limit.json`: `dist/assets/*.js`, limit `200 KB`, gzip). Playwright/perf/deploy jobs are added in I5/I2/I7 — leave TODO-free; just don't define them yet.
- [ ] **Step 7:** `npm run build && npx vite preview` sanity check locally; full suite green; commit `chore: scaffold vite+preact+ts-strict+vitest+eslint+ci`.

---

# Phase 1 — Foundation (sequential, one agent, blocks all tracks)

### Task F1: `core/ids.ts` — branded id types

**Files:** Create `src/core/ids.ts`, `src/core/ids.test-d.ts` (type tests), `src/core/ids.test.ts`

**Interfaces — Produces (consumed by literally every other module):**
```ts
declare const brand: unique symbol;
export type Brand<T, B extends string> = T & { readonly [brand]: B };
export type SiteId = Brand<string, 'SiteId'>;
export type RoomId = Brand<string, 'RoomId'>;
export type RowId = Brand<string, 'RowId'>;
export type SlotId = Brand<string, 'SlotId'>;
export type RackId = Brand<string, 'RackId'>;
export type CoolingUnitId = Brand<string, 'CoolingUnitId'>;
export type ToolId = Brand<string, 'ToolId'>;
export type ContractId = Brand<string, 'ContractId'>;
export type OfferId = Brand<string, 'OfferId'>;
export type PlacementId = Brand<string, 'PlacementId'>;
export type StaffId = Brand<string, 'StaffId'>;
export type JobId = Brand<string, 'JobId'>;
export type LinkId = Brand<string, 'LinkId'>;
export type IncidentId = Brand<string, 'IncidentId'>;
export type BuildId = Brand<string, 'BuildId'>;
// constructor helpers, one per id type:
export const siteId = (s: string): SiteId => s as SiteId; // etc. for each
```

- [ ] **Step 1:** Write `ids.test-d.ts` with `expectTypeOf` failing assertions: `expectTypeOf<RackId>().not.toMatchTypeOf<SiteId>()`; a function taking `SiteId` rejects a raw `string` and rejects a `RackId`. Run `vitest --typecheck` — FAIL.
- [ ] **Step 2:** Implement `ids.ts` per the interface block above (all 15 id types + helpers). Type tests pass.
- [ ] **Step 3:** `ids.test.ts`: helper round-trip (`siteId('PDX-1') === 'PDX-1'` at runtime). Pass. Commit `feat(core): branded id types`.

### Task F2: `core/prng.ts` — hashed randomness

**Files:** Create `src/core/prng.ts`, `src/core/prng.test.ts`

**Interfaces — Produces:**
```ts
/** Deterministic hash → [0,1). No internal state, no call-count. cyrb53-based. */
export function hashRoll(seed: string, entityId: string, purpose: string, timeIndex: number): number;
/** Convenience: bound ctx.rng factory uses this. */
export function makeRng(seed: string, tick: number): (purpose: string, entityId: string) => number;
```
Implementation: cyrb53 string hash of `` `${seed} ${entityId} ${purpose} ${timeIndex}` `` → 53-bit int → `/ 2**53`.

- [ ] **Step 1:** Failing tests: (a) determinism — same 4-tuple twice ⇒ identical result; (b) sensitivity — changing any one of the 4 inputs changes the output; (c) range — 10k samples all in `[0,1)`; (d) uniformity — 10k samples, mean within `0.5 ± 0.02`, each decile gets 800–1200 hits; (e) golden vectors — a table of 6 fixed 4-tuples asserting exact outputs (write the test with placeholder `0` expectations first so it FAILS red).
- [ ] **Step 2:** Implement cyrb53 + wrappers. Run once, print actual values for the 6 golden tuples, freeze them into the test as literals. All pass.
- [ ] **Step 3:** Commit `feat(core): hashed prng with golden vectors`.

### Task F3: `core/sim-time.ts`

**Files:** Create `src/core/sim-time.ts`, `src/core/sim-time.test.ts`

**Interfaces — Produces:**
```ts
export const TICKS_PER_MINUTE = 60;
export const TICKS_PER_HOUR = 3600;
export const TICKS_PER_DAY = 86_400;
export const tickToDay = (tick: number): number => Math.floor(tick / TICKS_PER_DAY);
export const tickToSeconds = (tick: number): number => tick; // 1 tick = 1 sim second (design §3.1)
export const patternStepIndex = (tick: number): number => tick % 60; // 60-step power pattern (design §3.4)
export const offlineRateFor = (elapsedOfflineSeconds: number): number =>
  elapsedOfflineSeconds <= 24 * 3600 ? 1.0 : elapsedOfflineSeconds <= 72 * 3600 ? 0.5 : 0; // design §3.2
```

- [ ] **Step 1:** Failing tests: `tickToDay(86_399) === 0`, `tickToDay(86_400) === 1`; `patternStepIndex(61) === 1`; `offlineRateFor` at 0h/24h/24h+1s/72h/72h+1s ⇒ `1.0/1.0/0.5/0.5/0`.
- [ ] **Step 2:** Implement, pass, commit `feat(core): sim-time conversions + offline accrual curve`.

### Task F4: `core/log.ts` — structured ring buffer

**Files:** Create `src/core/log.ts`, `src/core/log.test.ts`

**Interfaces — Produces:**
```ts
export type LogLevel = 'DEBUG' | 'INFO' | 'WARN' | 'ERROR';
export interface LogEntry { level: LogLevel; domain: string; tags: Record<string, string>; msg: string; tick: number; }
export interface RingLogger {
  log(level: LogLevel, domain: string, tags: Record<string, string>, msg: string, tick: number): void;
  debug(domain: string, tags: Record<string, string>, msg: string, tick: number): void; // + info/warn/error
  setLevel(min: LogLevel): void;            // default INFO; DEBUG is the ?debug=1 firehose switch
  query(filter: { domain?: string; tag?: [string, string]; level?: LogLevel }): LogEntry[];
  entries(): readonly LogEntry[];
}
export function createLogger(capacity?: number): RingLogger; // capacity default 2000 (design §8.3)
export const logger: RingLogger; // module singleton — save-EXCLUDED by construction (never referenced by save.ts)
```

- [ ] **Step 1:** Failing tests: level gating (DEBUG suppressed at INFO min-level, WARN not); eviction (push 2001 → oldest gone, length 2000); `query({ tag: ['rackId','r1'] })` returns only tagged entries; `query({ domain: 'power' })` filters.
- [ ] **Step 2:** Implement (plain array head-index ring). Pass. Commit `feat(core): ring-buffer structured logger`.

### Task F5: `core/balance.ts` — every tuning constant

**Files:** Create `src/core/balance.ts`, `src/core/balance.test.ts`

**Interfaces — Produces:** a single exported `const BALANCE` object (`export type Balance = typeof BALANCE`), data only, no logic. Exact values (all verbatim from design spec — the test transcribes these same numbers independently):

| Key | Value | Source |
|---|---|---|
| `startingCashCents` | 4_500_000 | §5.1 |
| `powerRateCentsPerMWh` | 8_000 | §3.4 (alpha flat rate, arch §6) |
| `tiers.AC1` | `{ costCents: 800_000, computeSlots: 4, idleDrawMW: 0.2, maxDrawMW: 1.0, heatRatio: 1.0, repairCostCents: 80_000, cpuClass: true }` | §3.6, §3.8 |
| `tiers.G1` | `{ costCents: 2_100_000, computeSlots: 4, idleDrawMW: 0.4, maxDrawMW: 2.5, heatRatio: 1.0, repairCostCents: 210_000, cpuClass: false }` | §3.6 |
| `tiers.G2` | `{ costCents: 9_000_000, computeSlots: 6, idleDrawMW: 0.5, maxDrawMW: 4.0, heatRatio: 1.0, repairCostCents: 900_000, cpuClass: false }` | §3.6 |
| `tiers.L1` | `{ costCents: 22_000_000, computeSlots: 8, idleDrawMW: 0.6, maxDrawMW: 6.0, heatRatio: 0.6, repairCostCents: 2_200_000, cpuClass: false }` | §3.6 |
| `marginMultiplier` | `{ cpuClassAtAC1: 1.8, G1: 2.0, G2: 2.2, L1: 2.4 }` | §5.1 |
| `trainingPremium` | 0.125 | §5.1 (spec range 10–15%; 12.5% chosen, tunable) |
| `anchorBonus` | `{ 3: 0.6, 4: 1.0, 5: 1.4 }`, `anchorStandardVariantDelta: -0.2` | §5.1 |
| `reputation` | `{ pointsPerActiveRackCleanDay: 1, starThresholds: { 3: 55, 4: 130, 5: 190 } }` | §3.7 |
| `site1` | `{ floorPositions: 10, rowBreakerMW: 13, rowBreakerUpgradeCents: 1_000_000, l1RowBreakerUpgradeCents: 1_500_000, coolingUnitCents: 1_200_000, stockFeedMW: 30, feedUpgrade1: { addMW: 10, costCents: 2_500_000 }, feedUpgrade2: { addMW: 10, costCents: 3_500_000 } }` | §3.5.1 |
| `rowSlots` | 5 | §3.3 |
| `rowFitOutCents` | 400_000 | §5.1 |
| `roomLeasePerDayCents` | 15_000 | §5.1 |
| `roomPurchaseCents` | 2_700_000; `roomBuildCents`: 1_600_000 | §5.1 |
| `verdigrisTierCents` | `{ ev2: 600_000, signals: 1_800_000, orchestration: 4_500_000 }` (per site) | §5.1 |
| `trialEv2DurationTicks` | 1800 | §3.10 (30 min) |
| `hireCents` | 200_000; `technicianSalaryPerDayCents`: 40_000 | §5.1 |
| `siteBuildCents` | 15_000_000; `fiberLinkCents`: 2_500_000 | §5.1 |
| `surge` | `{ multiplier: 1.15, durationTicks: 5 }` | §3.4 |
| `brownoutDurationTicks` | 60 | §3.4 |
| `warnLeadTicks` | `{ min: 300, max: 900 }` | §3.8 |
| `founderOfflineEffectiveness` | 0.5 | §4.1 |
| `bookValue` | `{ currentGen: 0.5, superseded: 0.25 }` | §5.5 |
| `retention` | `{ workOrdersPerSite: 200, eventsPerAsset: 50, incidents: 500, contracts: 100 }` | §5.5 |
| `envelopes` | `{ floorCents: 100_000, repairsFloorCents: 300_000 }` | §5.4 |
| `abandonment` | `{ negativeCashSeconds: 86_400, starterRoomExemptDays: 21 }` | §5.3 |
| `crewScalingFloor` | 0.25; `roomBuildBaselineTicks`: 14_400; `siteBuildBaselineTicks`: 86_400 | §4.5, §3.3 |
| `laborHours` | `{ repair: 2, maintenance: 1, install: 1.5, move: 1, electricalFitOut: 3, coolingInstall: 2, fiberPull: 4, construction: 0 }` (base labor-hours per work-order kind; ÷ crew rate × tool multipliers = duration, §4) | §4 (tunable) |
| `hazard` | `{ base: 1.2e-6, loadExponent: 1.5, conditionKnee: 60, conditionMaxMult: 8, overTempMult: 3 }` | §3.8 shape; coefficients tunable, validated by bot-sim (I6) |
| `patterns` | `{ inference: number[60], batch: number[60] }` — inference: `0.55 + 0.35 * sin(2π·i/60)` sampled i=0..59 rounded to 3dp; batch: 15 ticks at 1.0 / 15 at 0.25, repeated | §3.4 |
| `contractJitter` | 0.05 | §3.4 ("small seeded per-contract jitter") |
| `board` | `{ refreshTicks: 1800, offerTtlTicks: { min: 7200, max: 43_200 }, guaranteedFillableOfferTicks: 10_800, anchorOfferLagDays: 3 }` | §3.7, §2 (tunable, bot-sim-validated) |
| `sla` | `{ standardUptimePct: 99.0, anchorPremiumUptimePct: 99.9, trailingWindowTicks: 604_800, breachRevenuePenaltyPct: 25, repLossCapPerEvent: 10 }` | §3.7 (tunable where spec gives no number) |
| `autosaveIntervalSeconds` | 30 | §8.3 |
| `catchup` | `{ fineResolutionSeconds: 3600, perfBudgetMsFor72h: 2000 }` | §3.2 |

- [ ] **Step 1:** Write `balance.test.ts` FIRST: a snapshot-style test asserting every value in the table above as an independent literal (e.g. `expect(BALANCE.tiers.G1.costCents).toBe(2_100_000)`), grouped by design-spec section. FAIL (module missing).
- [ ] **Step 2:** Implement `balance.ts`. All pass. Also assert `Object.isFrozen(BALANCE)` (deep-freeze at module init).
- [ ] **Step 3:** Commit `feat(core): balance constants transcribed from design spec`.

### Task F6: `core/domain-types.ts` + `core/domain-module.ts` + `core/domain-events.ts` + minimal domain interface files + `core/types.ts`

**Files:** Create `src/core/domain-types.ts`, `src/core/domain-module.ts`, `src/core/domain-events.ts`, `src/core/types.ts`, and 13 minimal `src/core/domains/<domain>.ts` files, `src/core/types.test.ts`, `src/core/domain-events.test.ts`

**Interfaces — Produces:**
- `domain-types.ts` — shared cross-domain value vocabularies (on every domain's ESLint allow-list, breaking what would otherwise be illegal domain→domain type imports):
```ts
export type HardwareTier = 'AC1' | 'G1' | 'G2' | 'L1';
export type Archetype = 'inference' | 'batch' | 'training' | 'researchCpu';
export type WorkloadClass = 'cpu' | 'gpu';
export type EnvelopeCategory = 'repairs' | 'maintenance' | 'freight' | 'contractors' | 'capex' | 'salaries';
export type IncidentKind = 'rack.failed' | 'cooling.failed' | 'breaker.tripped' | 'contract.slaBreached' | 'budget.breach' | 'link.cut';
// 'cooling.failed' is a plan-level addition to arch §2.10's enumerated 5: design §3.5/§3.8 make cooling
// units first-class failable assets, and §6.5's away report lists "failures" generically — same depth-1
// companion-event + paired-resolution mechanics as 'rack.failed'.
export type MilestoneKind = 'firstContractRevenue' | 'firstRackPost' | 'firstPreventedFailure'
  | 'firstMillionMonth' | 'firstMegawatt' | 'fiveNines' | 'threeSites' | 'firstSiteConstruction';
```
Domain tasks that previously defined these (T1.3 `HardwareTier`, T4.1 `Archetype`/`WorkloadClass`, T4.3 `EnvelopeCategory`, T6.3 `MilestoneKind`) now **import** them from `@core/domain-types` instead.
- `domain-module.ts`: `TickContext` + `DomainModule<S>` exactly as arch §2.2 (fields: `tick`, `simTimeSeconds`, `rng`, `balance`, `prevState`, `selectors`, `offlineRateMultiplier`; methods: `initial`, `tick`, `applyAction`, `applyEvent`, `nextScheduledEventTick`, `advanceContinuous`, optional `migrations`, `retentionPolicy`) — **plus one plan-level extension: `readonly isCatchUp: boolean`** (false for live ticks, true for every tick/advance driven by `catchUp()`, including the fine-resolution first hour). This is what keys founder fatigue (T3.2) and trial-meter accrual (T1.5); recorded as a deviation from arch §2.2's field list, motivated by design §4.1/§3.10 fidelity.
- `domain-events.ts`: `DomainEvent` discriminated union with **13 labeled append-only regions** (one per domain). Day-1 known set (each in its owning domain's region, owner = consuming domain per arch §2.10):
  - topology: `topology.slotOccupancyChanged { rackId; fromSlotId: SlotId | null; toSlotId: SlotId | null }`, `topology.rowEnergized { rowId }`, `topology.roomAbandonForced { roomId }` (emitted by `economy` on the §5.3 abandonment trigger; owned/consumed by `topology`), `construction.completed { buildId; targetKind; targetId }` (emitted by `construction`, owned/consumed by `topology` — arch §1.2; kind string kept arch-verbatim)
  - assets: `assets.rackRepaired { rackId; jobId }`, `assets.coolingUnitRepaired { coolingUnitId; jobId }`, `assets.maintenanceCompleted { assetId }`, `assets.rackInstalled { rackId; slotId }`, `assets.coolingUnitRegistered { coolingUnitId; roomId }`
  - power: `power.rackDrawZeroed { rackId }`, `power.breakerReset { rowId }`
  - thermal: `thermal.overTempEntered { roomId }`, `thermal.overTempCleared { roomId }`, `thermal.coolingCapacityAdded { roomId; coolingUnitId }`
  - workforce: `workforce.repairJobRequested { targetAssetId; siteId; costCents }`
  - construction: `construction.laborContributed { buildId; ticks }` (`construction.completed` lives in the topology region above — its consumer/owner is `topology`)
  - contracts: `contract.slaBreached { contractId; siteId }`, `contracts.placementResumed { placementId }`
  - economy: `economy.spendRequested { category: EnvelopeCategory; amountCents: number; refId: string }` (emitted by `workforce` to request spend; owned/consumed by `economy`), `economy.spendAuthorized { category; amountCents; refId }`, `economy.spendRejected { category; amountCents; refId }`
  - network: `network.fiberLinkActivated { linkId }`
  - events: *(empty region, 1.0)*
  - verdigris: `verdigris.trialExpired { siteId }`
  - incidents: `incident.recorded { siteId; kind: IncidentKind; severity: 'info' | 'warn' | 'breach'; refId: string; atTick: number }`, `incident.resolved { kind: IncidentKind; refId: string }` (`IncidentKind` from `@core/domain-types`)
  - progression: `milestone.reached { milestone: MilestoneKind }` (`MilestoneKind` from `@core/domain-types`)

  Event-kind strings are **verbatim from arch §2.5/§2.10**, including the singular `contract.slaBreached` beside plural `contracts.placementResumed` — do not normalize; the exhaustive `EVENT_OWNER` mapped type makes any typo a compile error.
- Each minimal `domains/<d>.ts`: exports `interface <D>State` (empty-but-real starting shape, e.g. `export interface ConstructionState { builds: Record<BuildId, never>; }` — refined additively by the owning track), an `initial<D>State(): <D>State`, and its `Action` variants union (empty union `never` where the domain has no day-1 actions).
- `types.ts`: `GameState` + `MetaState` exactly as arch §2.1; `Action` = union of all domain action unions; `DomainKey = Exclude<keyof GameState, 'meta'>`.

- [ ] **Step 1:** Failing tests: `types.test.ts` asserts a constructed `GameState` literal has all 13 domain keys + `meta` (compile-level; use `expectTypeOf<keyof GameState>()`); `domain-events.test.ts` asserts every `DomainEvent['kind']` string is unique (runtime walk over a `KNOWN_EVENT_KINDS` const array that the union derives from).
- [ ] **Step 2:** Implement all files. Pass. Commit `feat(core): DomainModule contract, event vocabulary, GameState composition`.

### Task F7: Domain stubs + reducer skeleton + stub fixture

**Files:** Create 13 × `src/core/domains/<domain>.stub.ts`, `src/core/reducer.ts` (skeleton), `src/core/fixtures/gameState.stubOnly.ts`, `src/core/reducer.skeleton.test.ts`

**Interfaces — Produces:**
- Each `.stub.ts`: `export const <domain>StubModule: DomainModule<<D>State>` — `initial()` returns the minimal state, `tick`/`applyAction`/`applyEvent` return `{ state, events: [] }` unchanged, `nextScheduledEventTick: () => null`, `advanceContinuous: (s) => s`.
- `reducer.ts` skeleton: `export const DOMAIN_ORDER` exactly as arch §2.5 (`topology, verdigris, assets, power, thermal, workforce, construction, contracts, economy, network, events, progression, incidents`); `export const modules: { [K in DomainKey]: DomainModule<GameState[K]> }` registry pointing at all stubs — **each registry entry on its own region-marked line** (same per-domain marker comments as `ACTION_OWNER`/`EVENT_OWNER`; F8's own-domain swap allowance keys off these markers); `ACTION_OWNER` and `EVENT_OWNER` as regioned exhaustive `Record`s over the day-1 action/event kinds; `tick`/`apply`/`settle` declared but implemented by Track 5 (T5.1) — skeleton exports a `makeTickContext` signature and throws-free no-op `tick` that only increments `meta.tick` so `gameState.stubOnly` tests can run.
- `gameState.stubOnly.ts`: `export const stubOnlyState: GameState` assembled from every stub's `initial()` + `meta: { seed: 'fixture', saveVersion: 1, tick: 0 }`.

- [ ] **Step 1:** Failing tests: registry has all 13 keys in `DOMAIN_ORDER` and `DOMAIN_ORDER.length === 13`; every `Action['kind']` appears in `ACTION_OWNER` and every `DomainEvent['kind']` in `EVENT_OWNER` (compile-enforced by mapped types; runtime asserts region labels present via a comment-marker scan of the source file — simple `readFileSync` + regex for `=== <domain> region` markers, 13 each).
- [ ] **Step 2:** Implement. Pass. Commit `feat(core): domain stubs, DOMAIN_ORDER, regioned ownership maps, stub fixture`.

### Task F8: Region-diff CI check + import-restriction lint proof

**Files:** Create `scripts/check-owner-regions.mjs`, extend `.github/workflows/ci.yml` lint job, `scripts/check-owner-regions.test.mjs` (run via `node --test`)

The `modules` registry in `reducer.ts` gets the same per-domain region markers as `ACTION_OWNER`/`EVENT_OWNER` — **one labeled line per domain** — and one extra allowance: the CP1 stub→real swap is an *edit* of exactly the editing track's own domain's registry line, and that specific edit is legal.

- [ ] **Step 1:** Write the check: given `git diff --unified=0 origin/main...HEAD` over `src/core/reducer.ts` + `src/core/domain-events.ts`, every added line must fall inside a region whose label matches a domain owned by the same track as the PR's other changed `src/core/domains/*` files; deletions/edits of existing lines fail, **except** an edit to the `modules` registry line of a domain the PR's track owns (the CP1 swap). (Track→domain map hardcoded from this plan's ownership table.) Test with three synthetic diffs: an in-region append (pass), a cross-region edit (fail), an own-domain registry-line stub→real swap (pass) + a foreign-domain registry-line edit (fail).
- [ ] **Step 2:** Prove the ESLint domain-import rule fires: add a temporary test fixture file importing `power.ts` from `thermal.ts` context, assert `eslint` exits non-zero on it, then delete the fixture. Wire `node scripts/check-owner-regions.mjs` into the CI lint job.
- [ ] **Step 3:** Commit `chore(ci): append-only region check + import-restriction proof`.

### Task F9: Selector signature stubs + `SelectorBag` skeleton (arch §4: "signatures agreed during the Foundation phase")

**Files:** Create 13 × `src/core/selectors/<domain>.ts` (signature stubs), `src/core/selectors/index.ts` (SelectorBag type + composition), `src/core/selectors/signatures.test.ts`

**Interfaces — Produces:** every selector function named in tasks T1.1, T1.3, T1.5, T2.1, T2.3, T3.1, T4.1, T4.3, T4.4, T6.3 exists from Foundation with its **frozen, final signature** and a trivial body (returns `0` / `false` / `[]` / `null` / empty record as typed). `index.ts` exports `SelectorBag` (namespace-import of all 13 modules, stable singleton) — `TickContext.selectors` (F6) type-imports it. Owning tracks later replace bodies **in their own files** (no signature change, ever — a signature change is a review-blocking diff). Domains with no consumers named in this plan get an empty module + region comment.

- [ ] **Step 1:** Failing test: `signatures.test.ts` imports every module, asserts each expected function name exists and is a function (name list transcribed from the track tasks' selector lists), and `SelectorBag` has all 13 keys.
- [ ] **Step 2:** Implement stubs + barrel. Pass. Commit `feat(core): frozen selector signatures + SelectorBag skeleton`.

---

# Phase 2 — Parallel tracks

Tracks 1–6 run as parallel agents after Foundation. Within a track, tasks are sequential **in the order listed in the dispatch-gate table below** (Track 1 runs T1.1 → T1.5 → T1.2 → T1.3 → T1.4 — verdigris lands before the assets reducer that gates on it).

**Dispatch gates (orchestrator-enforced):** a task may be dispatched only after every task it depends on has merged — where "depends on" covers BOTH (a) consuming another domain's selector *behavior* and (b) a selector body reading another domain's real *state shape* directly (the selector convention permits raw slice reads, which compile only after that domain's real interface lands). F9's signature stubs guarantee compile-safety for callers; these gates cover producers and behavioral tests:

| Task | Must be merged first |
|---|---|
| T2.1 (power interface/selectors) | T1.1 (selectSiteDraw/selectPUE read `s.topology`'s real room/row shape) |
| T1.4 (assets logic) | T1.5 (verdigris) |
| T2.2 (power logic) | T1.1, T1.3, T4.1 |
| T2.3 (thermal) | T1.1, T1.3, T1.5, T2.1 |
| T3.2 (workforce logic) | T1.5, T4.1 |
| T4.2 (contracts logic) | T1.1, T1.3, T1.5, T2.1 |
| T4.3 (economy) | T1.3, T2.1 |
| T4.4 (incidents) | none beyond own track (T4.1/T4.3 precede it in Track 4's internal order) |
| T6.3 (progression) | T1.3, T4.3 |
| T6.4–T6.8 (fixture-driven panels) | none (fixtures + F9 signatures suffice) |

Where a track task's Files list says Create for `src/core/selectors/<domain>.ts`, read **Modify** — F9 already created the signature-stub file; the track fills bodies without ever changing a signature. Every domain-logic task follows the same TDD loop: write the named failing tests → implement → pass → refactor → commit. Every domain task ends by (a) appending its `Action`/`DomainEvent` kinds to its own regions, (b) swapping its stub for the real module in `modules` (registry) — that swap is Checkpoint-1 activity and is safe at any time (arch §4).

## Track 1 — Facilities (`topology`, `assets`, `verdigris`)

### Task T1.1: `TopologyState` interface + fixture + selectors

**Files:**
- Modify: `src/core/domains/topology.ts` (complete the interface)
- Create: `src/core/domains/__fixtures__/topology.realistic.ts`, `src/core/selectors/topology.ts`, `src/core/selectors/topology.test.ts`

**Interfaces — Produces:**
```ts
export interface Site { id: SiteId; name: string; feedCapacityMW: number; feedUpgradesPurchased: 0 | 1 | 2; }
export interface Room {
  id: RoomId; siteId: SiteId;
  acquisition: 'leased' | 'purchased' | 'built';
  leasePerDayCents: number;               // 0 unless leased
  floorPositions: number;                  // 10 for site-1 rooms (balance.site1)
  status: 'active' | 'underConstruction' | 'abandoned';
  openedAtTick: number;
  isStarterRoom: boolean;                  // drives §5.3 21-day abandonment exemption
}
export interface Row {
  id: RowId; roomId: RoomId; floorPosition: number;
  breakerLimitMW: number; breakerUpgrade: 'none' | 'g2' | 'l1';
  energized: boolean;                      // false until electricalFitOut completes
}
export interface Slot { id: SlotId; rowId: RowId; rackId: RackId | null; }
export interface TopologyState {
  sites: Record<SiteId, Site>; rooms: Record<RoomId, Room>;
  rows: Record<RowId, Row>; slots: Record<SlotId, Slot>;
}
export type TopologyAction =
  | { kind: 'row.leaseOpen'; roomId: RoomId }        // opens a new row (fit-out work order is enqueued by workforce; this action creates row entity un-energized)
  | { kind: 'room.lease'; siteId: SiteId }
  | { kind: 'room.purchase'; siteId: SiteId }        // instant, acquisition 'purchased', no rent — REAL + unit-tested, UI never dispatches in alpha (arch §6)
  | { kind: 'room.build'; siteId: SiteId }           // creates room status 'underConstruction'; comes online via construction.completed — REAL + unit-tested, UI-unreachable in alpha
  | { kind: 'room.abandon'; roomId: RoomId };
```
Selectors: `selectSlotsForRow(s, rowId): Slot[]` (sorted by id), `selectRowForSlot(s, slotId): Row | null`, `selectRoomForRow`, `selectSiteForRoom(s, roomId): SiteId | null`, `selectOpenFloorPositions(s, roomId): number`, `selectRowsInRoom`, `selectStarterRoom(s): Room | null`, `selectSiteOfRack(s, rackId): SiteId | null`, `selectAllSiteIds(s): SiteId[]` (sorted — progression/T6.3 iterates this for per-site milestone polls).

Fixture: 1 site `PDX-1` (30 MW feed), 1 active leased starter room (10 positions, `isStarterRoom: true`, lease 15_000¢/day), 3 rows (2 energized @13 MW, 1 not), 15 slots, 5 occupied by rack ids matching `assets.realistic` fixture ids (`rack-ac1-1..3`, `rack-g1-1..2`).

- [ ] **Step 1:** Failing selector tests against the fixture (each selector, plus a "selector never mutates" `Object.freeze` property test). **Step 2:** Implement interface + fixture + selectors; append `TopologyAction` kinds to `ACTION_OWNER` topology region. Pass. **Step 3:** Commit `feat(topology): state interface, realistic fixture, selectors`.

### Task T1.2: `topology` reducer logic

**Files:** Modify `src/core/domains/topology.ts`; Create `src/core/domains/topology.test.ts`

**Interfaces:**
- Consumes: `topology.slotOccupancyChanged`, `topology.rowEnergized`, `topology.roomAbandonForced` (forced-abandon: same transition as `room.abandon`, leased rooms only), `construction.completed` events (applyEvent); `room.lease`/`room.abandon`/`row.leaseOpen` actions.
- Produces: state transitions only (topology emits no events in alpha).

- [ ] **Step 1:** Failing tests: `room.lease` adds an active leased room instantly (design §3.3); `room.purchase` adds an active purchased room instantly with `leasePerDayCents: 0`; `room.build` adds a room with `status: 'underConstruction'` that flips active only on `applyEvent(construction.completed)` (event applied directly in the test — construction domain stays stub); `room.abandon` on a leased room ⇒ `status: 'abandoned'`, on purchased/built ⇒ rejected unchanged (v2.0 rule); `row.leaseOpen` creates a row with `energized: false`, `breakerLimitMW` = `balance.site1.rowBreakerMW`, and 5 slots, and is rejected when the room's open floor positions < 2 (row + its paired cooling unit both take one — §3.5.1); `applyEvent(topology.slotOccupancyChanged)` vacates `fromSlotId` and occupies `toSlotId` and never leaves a slot pointing at a non-existent rack (property test: random scripted fill/vacate sequences, occupancy invariant holds); `applyEvent(topology.rowEnergized)` flips `energized`; scripted lease→abandon sequence keeps rows/slots consistent.
- [ ] **Step 2:** Implement `topologyModule: DomainModule<TopologyState>` (pure; `tick` is identity in alpha — rooms/rows have no per-tick behavior; `nextScheduledEventTick: () => null`; `advanceContinuous` identity). Swap stub → real in registry. Pass.
- [ ] **Step 3:** Commit `feat(topology): room/row/slot lifecycle reducer`.

### Task T1.3: `AssetsState` interface + fixture + selectors

**Files:** Modify `src/core/domains/assets.ts`; Create `src/core/domains/__fixtures__/assets.realistic.ts`, `src/core/selectors/assets.ts`, `src/core/selectors/assets.test.ts`

**Interfaces — Produces:**
```ts
import type { HardwareTier } from '@core/domain-types';  // defined in F6, shared legally
export interface Rack {
  id: RackId; tier: HardwareTier;
  condition: number;                 // 0..100
  ageTicks: number; purchaseCents: number; purchasedAtTick: number;
  location: { kind: 'slot'; slotId: SlotId } | { kind: 'storage'; siteId: SiteId };
  online: boolean;                   // false while failed / being moved / uninstalled
  scheduledFailure: { dueTick: number; warnAtTick: number } | null;  // §3.8 Signals warning window
  history: AssetEvent[];             // rolling 50 (retentionPolicy)
}
export interface AssetEvent { atTick: number; kind: 'installed' | 'failed' | 'repaired' | 'maintained' | 'moved' | 'resold'; }
export interface CoolingUnit { id: CoolingUnitId; roomId: RoomId; floorPosition: number; ratingMW: number; condition: number; online: boolean; scheduledFailure: { dueTick: number; warnAtTick: number } | null; history: AssetEvent[]; }  // cooling fails like any asset (design §3.5/§3.8)
export interface Tool { id: ToolId; siteId: SiteId; name: string; speedMultiplier: number; }
export interface AssetsState {
  racks: Record<RackId, Rack>; coolingUnits: Record<CoolingUnitId, CoolingUnit>; tools: Record<ToolId, Tool>;
  preventedFailureCount: number;     // arch §1.2 — sole owner
  unlockedTiers: HardwareTier[];     // ['AC1'] at start; G1 unlock is a purchase-gate flag
  lifetimeAggregates: { failures: number; repairs: number; maintenances: number };
}
export type AssetsAction =
  | { kind: 'rack.purchase'; tier: HardwareTier; siteId: SiteId }
  | { kind: 'rack.resell'; rackId: RackId }
  | { kind: 'rack.move'; rackId: RackId; toSlotId: SlotId }   // enqueue is workforce's; this validates + marks pending
  | { kind: 'cooling.purchase'; roomId: RoomId };
```
Selectors (all `(s: Readonly<GameState>, ...ownParams)` per the Global Constraints convention): `selectRack(s, rackId): Rack | null`, `selectHazardousRacks(s): RackId[]` (condition < knee or over-temp room), `selectPreventedFailureCount(s, siteId): number`, `selectHighestTopTierRepairCostCents(s): number` (max over owned racks' tier repair cost — the §5.4 indexed floor input), `selectBookValueCents(s, rackId): number` (50% current-gen / 25% superseded — alpha: always 50%), `selectCoolingCapacityMW(s, roomId): number` (sum of online units' rating), `selectOnlineRacksInRoom(s, roomId): RackId[]` (reads `s.topology.slots` directly — legal in selector files).

Fixture: 3× AC1 (cond 92/88/71) + 2× G1 (cond 97/95) in the topology fixture's occupied slots, 2 cooling units (rating 8 MW, 10 MW), 1 diagnostic-kit tool, `preventedFailureCount: 1`, `unlockedTiers: ['AC1','G1']`.

- [ ] **Steps:** failing selector tests — named: `selectHighestTopTierRepairCostCents` over the AC1+G1 fixture `=== 210_000` (G1 repair, §3.8); `selectBookValueCents` for a G1 rack `=== 1_050_000` (50% current-gen); `selectCoolingCapacityMW` sums only online units (fixture 8+10=18; flip one offline ⇒ 10); `selectPreventedFailureCount === 1` from fixture; selector-never-mutates freeze test → implement interface+fixture+selectors → append action kinds to assets region → commit `feat(assets): state interface, fixture, selectors`.

### Task T1.4: `assets` reducer logic

**Files:** Modify `src/core/domains/assets.ts`; Create `src/core/domains/assets.test.ts`

**Interfaces:**
- Consumes: `thermal.overTempEntered/Cleared` (condition-decay hazard multiplier), `assets.rackRepaired`, `assets.maintenanceCompleted`, `assets.rackInstalled`, `assets.coolingUnitRegistered` (applyEvent); `verdigris` Signals gate via `ctx.selectors.verdigris.selectTierAtLeast` (warning exposure §3.8); purchase/resell actions with spend routed through economy events.
- Produces (tick): condition decay per load-hours+heat stress; hazard scheduling + failure firing for **racks AND cooling units** (design §3.5/§3.8) — a rack failure emits the sibling set `workforce.repairJobRequested` + `power.rackDrawZeroed` + `incident.recorded` (arch §2.5 rack-fails row); a cooling-unit failure emits `workforce.repairJobRequested` + `incident.recorded` (kind `cooling.failed`; no power sibling — capacity loss propagates via `selectCoolingCapacityMW` reading `online`); Signals warning at `warnAtTick` when Signals tier active (emits `incident.recorded` severity `warn`); increments `preventedFailureCount` when a repair/maintenance cancels a scheduled failure before `dueTick` (either asset class).

- [ ] **Step 1 (failing tests, all named):** condition-decay curve (condition falls monotonically with load-hours; over-temp room multiplies decay by `balance.hazard.overTempMult`); failure hazard uses `hashRoll(seed, rackId, 'failure', tick)` and failure ⇒ `online: false` + the exact 3-event sibling set in one `tick()` return; repair event restores condition to 100 and emits nothing further; scheduled-failure warning fires only at Signals tier (test both tiers); prevented-failure increments **only** when repair lands before `dueTick` (boundary test at `dueTick - 1` and `dueTick`); book value 50%; resell removes rack and requests `economy` credit; retention pruning at 50 events/asset (boundary 50/51); `rack.purchase` rejected when tier not in `unlockedTiers`.
- [ ] **Step 1b:** cooling-unit hazard tests: a cooling unit rolls hazard and fails (⇒ `online: false` + its 2-event sibling set); its repair (`assets.coolingUnitRepaired`) restores condition + `online`; cooling failure while Signals active raises the warn incident.
- [ ] **Step 2:** Implement; `advanceContinuous` applies exact aggregate wear over `[fromTick, toTick]` using the precomputed per-cycle wear of the 60-tick pattern (design §3.2 exact-aggregates rule — same function for 1 tick or 10k ticks); `nextScheduledEventTick` returns the min over racks' **and cooling units'** `scheduledFailure.dueTick`/`warnAtTick`. Swap stub → real. Pass.
- [ ] **Step 3:** Commit `feat(assets): condition, hazards, failures, prevented-failure counter`.

### Task T1.5: `verdigris` domain complete (state + fixture + selectors + logic)

**Files:** Modify `src/core/domains/verdigris.ts`; Create `src/core/domains/__fixtures__/verdigris.realistic.ts`, `src/core/selectors/verdigris.ts`, tests for both.

**Interfaces — Produces:**
```ts
export type VerdigrisTier = 0 | 1 | 2 | 3;      // None / EV2 / Signals / Orchestration (§3.10)
export interface SiteVerdigris { tier: VerdigrisTier; trial: { remainingTicks: number } | null; }  // countdown, decremented only on live (non-catch-up) ticks; null = no trial (never granted, expired, or superseded by purchase)
export interface VerdigrisState { perSite: Record<SiteId, SiteVerdigris>; }
export type VerdigrisAction = { kind: 'verdigris.purchaseTier'; siteId: SiteId; tier: 1 | 2 | 3 };
```
Selectors (the gating API every surface reads — arch §1.2): `selectTier(s, siteId): VerdigrisTier`, `selectTierAtLeast(s, siteId, tier): boolean`, `selectPowerVisible(s, siteId): boolean` (tier ≥1 or trial non-null), `selectWarningsEnabled(s, siteId)` (tier ≥2), `selectAutomationEnabled(s, siteId)` (tier ≥3), `selectTrialRemainingTicks(s, siteId): number` (reads the stored countdown; 0 when null).

**Decision (recorded, final):** the trial meter counts **online play only** — `SiteVerdigris.trial.remainingTicks` (the type's one trial field) is a countdown decremented once per `tick()` where `ctx.isCatchUp === false`; at 0 it becomes `null` and `verdigris.trialExpired` is emitted. Catch-up never expires the trial (design §2/§3.10: "30 minutes **of play**"), so `nextScheduledEventTick` returns `null` for trials (it can't fire offline). Tier purchases are sequential (buying tier 2 requires tier 1; no downgrade).

- [ ] **Step 1 (failing tests):** trial expires after exactly 1800 non-catch-up ticks (emits `verdigris.trialExpired`, boundary test at `remainingTicks` 1/0); catch-up ticks leave `remainingTicks` untouched (run 500 `isCatchUp: true` ticks — no decrement); purchasing EV2 nulls the trial immediately (§3.10); tier purchase is per-site (site A purchase never flips site B); sequential-purchase + no-downgrade tests; gating-selector matrix over (tier 0/1/2/3 + trial) × (powerVisible, warningsEnabled, automationEnabled) matching §3.10's table exactly.
- [ ] **Step 2:** Implement module (tick: live-tick trial countdown only; `nextScheduledEventTick: () => null` — nothing schedulable offline). Swap stub → real. Append kinds. Commit `feat(verdigris): per-site tiers, trial meter, gating selectors`.

## Track 2 — Environment (`power`, `thermal`)

### Task T2.1: `PowerState` interface + fixture + selectors

**Files:** Modify `src/core/domains/power.ts`; Create `src/core/domains/__fixtures__/power.realistic.ts`, `src/core/selectors/power.ts`, selector tests.

**Interfaces — Produces:**
```ts
export interface RowPower { instantaneousMW: number; breakerTripped: boolean; }
export interface SurgeWindow { placementId: PlacementId; startedAtTick: number; }  // 115% for 5 ticks (§3.4)
export interface PowerState {
  rowDraw: Record<RowId, RowPower>;
  facilityDraw: Record<RoomId, number>;          // cooling equipment draw (§3.4)
  siteBrownoutUntilTick: Record<SiteId, number>; // 0 = none; brownout = 60 ticks (§3.4)
  surges: SurgeWindow[];
  energyBilledWhCents: number;                   // cumulative billed cost (exact aggregate)
  drCurtailment: never[];                        // type-real, always empty in alpha (arch §6)
}
export type PowerAction = { kind: 'breaker.reset'; rowId: RowId };
```
Selectors: `selectRowITDraw(s, rowId): number`, `selectFacilityDraw(s, roomId): number`, `selectSiteDraw(s, siteId): number` (IT + facility, reads `s.topology` for the room/row tree), `selectPUE(s, siteId): number` ((IT+facility)/IT, 1.0 when IT=0), `selectBreakerTripped(s, rowId): boolean`, `selectSiteBrownedOut(s, siteId, tick): boolean`, `selectDrIntervals(s): readonly never[]` (alpha: empty — contracts' SLA classifier consumes this shape).

Fixture: draws matching the assets/topology fixtures (row A 7.2 MW of 13, row B tripped at 0, facility 3.1 MW), one active surge, `energyBilledWhCents` non-zero.

- [ ] **Steps:** failing selector tests (incl. PUE math: IT 10 + facility 2 ⇒ 1.2) → implement → append `breaker.reset` to `ACTION_OWNER`'s power region → commit `feat(power): state interface, fixture, selectors`.

### Task T2.2: `power` reducer logic

**Files:** Modify `src/core/domains/power.ts`; Create `src/core/domains/power.test.ts`

**Interfaces:**
- Consumes: placements + patterns via `ctx.selectors.contracts` (archetype, max draw, assigned rack/tier — frozen read-only), racks online/tier via `ctx.selectors.assets`, rows via `ctx.selectors.topology`; `power.rackDrawZeroed`, `power.breakerReset` context: breaker reset is a **player action** `breaker.reset` (applyAction) — `power.breakerReset` event + `incident.resolved` sibling emitted from it (arch §2.10 auto-clear row).
- Produces (tick): per-row instantaneous draw = Σ placements' pattern step × max draw (+15% surge inside 5-tick window); trip when draw > breaker limit ⇒ suspend row (`rowDraw.breakerTripped = true`) + emit `incident.recorded` (`breaker.tripped`, depth-1); site brownout when site draw > feed for the tick ⇒ `siteBrownoutUntilTick = tick + 60` + `incident.recorded`; continuous billing at `$80/MWh` from actual draw.

- [ ] **Step 1 (failing tests):** pattern evaluation (inference placement at step i draws `patterns.inference[i] × maxDraw` ± jitter seeded by `hashRoll(seed, placementId, 'jitter', 0)`); surge window (first 5 ticks after start draw 115%, tick 6 back to pattern); breaker-trip threshold (draw 13.01 MW on 13 MW row trips; 12.99 doesn't); trip suspends all row placements' draw to 0 next tick; manual `breaker.reset` rejected while projected surge sum > limit, accepted otherwise, emits `power.breakerReset` + `incident.resolved` siblings; brownout fires only on site draw > site feed and lasts exactly 60 ticks; *(recorded decision: Orchestration's auto-staggered-restart, design §3.4/§3.10, is deferred to Beta with Orchestration itself — unlike `blueprint.stamp`/`anchor.renew` it adds no state or action shape to the save schema, purely tick behavior, so deferral carries no migration risk and the R15 types-real-from-day-one rule is not implicated)*; exact-aggregate billing: 3600 fine ticks ≡ one `advanceContinuous(0, 3600)` call to the cent (this is the §3.2 coarse≡fine guarantee for energy).
- [ ] **Step 2:** Implement; `advanceContinuous` uses precomputed per-60-tick-cycle energy aggregates per placement × elapsed cycles + remainder steps — exact, not averaged. `nextScheduledEventTick`: earliest surge end / brownout end. Swap stub → real. Commit `feat(power): draw, surge, breaker, brownout, exact billing`.

### Task T2.3: `thermal` domain complete

**Files:** Modify `src/core/domains/thermal.ts`; Create fixture, `src/core/selectors/thermal.ts`, tests.

**Interfaces — Produces:**
```ts
export interface ThermalState {
  roomTempC: Record<RoomId, number>;        // ambient 22; rises when heatLoad > capacity
  overTemp: Record<RoomId, boolean>;        // hysteresis: enters >27°C, clears <25°C (tunable)
  coolingThrottle: Record<RoomId, number>;  // 1.0 normal; <1 when facility feed overdrawn (§3.4)
}
```
Selectors: `selectRoomOverTemp(s, roomId): boolean`, `selectRoomTempC(s, roomId): number`, `selectStrandedCapacity(s, roomId): { strandedMW: number; bindingConstraint: 'power' | 'cooling' }` (Signals-gated at the UI, computed always), `selectHeatLoadMW(s, roomId): number` (Σ rack draw × tier heatRatio — reads `s.power`/`s.assets` directly, legal in selector files).

- [ ] **Step 1 (failing tests):** heat load = draw × heatRatio (L1 0.6 ratio test uses fixture math even though L1 is post-alpha — the domain doesn't branch); temp rises when heatLoad > cooling capacity, falls back toward 22 when under; over-temp enter/clear hysteresis boundaries; `thermal.overTempEntered`/`Cleared` emitted exactly once per transition (no repeat spam); cooling throttle proportional when facility draw > facility capacity, never touches IT breakers (assert no `rowDraw` interaction), never silent (emits `incident.recorded`? — **no**: overdraw throttling alerts via AlertFeed reading the selector; only the five §2.10 kinds are incident-worthy. Alert surfacing is Task T6.8); stranded-capacity classifier: (breaker headroom 3 MW, cooling headroom 1 MW) ⇒ binding `cooling`, and reverse; over-temp signals `assets` via event consumed in T1.4 (pairwise-tested at I1).
- [ ] **Step 2:** Implement module + selectors (temp model: `temp += k·(heatLoad − capacity·throttle)` per tick, clamped ≥22, k tuned so a 2 MW deficit crosses 27°C in ~10 min); `advanceContinuous` closed-form exact for constant deficit intervals. Swap stub → real. Commit `feat(thermal): heat, over-temp hysteresis, throttle, stranded-capacity`.

## Track 3 — Labor (`workforce`, `construction` interface)

### Task T3.1: `WorkforceState` interface + fixture + selectors

**Files:** Modify `src/core/domains/workforce.ts`; Create fixture, `src/core/selectors/workforce.ts`, tests.

**Interfaces — Produces:** `WorkOrderPayload`, `WorkOrder`, `WorkforceState`, `BlueprintTemplate` **exactly as arch §2.9** (all 8 payload kinds; `priorityBand: 0|1|2|3`; `claimedBy`; `progressTicks`/`requiredTicks`; `staff`, `queue`, `history` rolling-200/site, `blueprints`) — with one plan-level extension: `WorkOrder` gains `spendAuth: 'notRequired' | 'pending' | 'authorized' | 'rejected'` (costed jobs block while pending/rejected — the T3.2 authorization handshake's state). Plus:
```ts
export interface CoolingUnitSpec { ratingMW: number; costCents: number; }  // BlueprintTemplate.rowSpec references this; arch §2.9 leaves it undefined
export interface StaffMember {
  id: StaffId; name: string; role: 'founder' | 'technician' | 'electrician' | 'pm';
  skill: 1 | 2 | 3; siteId: SiteId; salaryPerDayCents: number;  // founder: 0
}
export interface WorkOrderHistoryEntry {
  jobId: JobId; siteId: SiteId; payloadKind: WorkOrderPayload['kind'];
  completedAtTick: number; durationTicks: number; executedBy: StaffId; costCents: number;
}
export type WorkforceAction =
  | { kind: 'job.enqueue'; payload: WorkOrderPayload; siteId: SiteId; priorityBand?: 0 | 1 | 2 | 3 }
  | { kind: 'job.cancel'; jobId: JobId }
  | { kind: 'staff.hire'; siteId: SiteId; role: 'technician' }      // real; UI-unreachable in alpha
  | { kind: 'blueprint.save'; template: BlueprintTemplate }          // real; UI-unreachable until 1.0
  | { kind: 'blueprint.stamp'; templateId: string; targetRoomId: RoomId };
```
Selectors: `selectQueueForSite(s, siteId): WorkOrder[]` (band-then-FIFO order), `selectBlockedJobs(s, siteId): WorkOrder[]` (jobs with `spendAuth: 'pending' | 'rejected'`), `selectActiveJobForStaff(s, staffId): WorkOrder | null`, `selectFounder(s): StaffMember`.

Fixture: founder + 4 queued orders (1 costed repair band 1 with `spendAuth: 'pending'`, 1 install band 2, 1 maintenance band 3, 1 repair band 0), history with 4 entries.

- [ ] **Steps:** failing selector tests — named: `selectQueueForSite` returns band order 0<1<2<3 with FIFO inside a band (fixture enqueue order deliberately scrambled); `selectBlockedJobs` returns exactly the pending-auth repair; `selectFounder` returns the `role: 'founder'` member with `salaryPerDayCents === 0`; selector-never-mutates freeze test → implement → append all 5 `WorkforceAction` kinds to `ACTION_OWNER`'s workforce region → commit `feat(workforce): state interface, fixture, selectors`.

### Task T3.2: `workforce` reducer logic

**Files:** Modify `src/core/domains/workforce.ts`; Create `src/core/domains/workforce.test.ts`

**Interfaces:**
- Consumes: `workforce.repairJobRequested` (applyEvent → enqueue repair order; anchor-carrying rack ⇒ band 0 per §4.3, read via `ctx.selectors.contracts.selectAnchorRackIds`); `economy.spendAuthorized/spendRejected` (a costed job blocks until authorized); verdigris tier gates (`blueprint.stamp` needs Orchestration — arch §2.9 `stampBlueprint`).
- Produces (tick): claim → progress → complete pipeline. Completion emits the **exact per-kind sibling sets of arch §2.10's fan-out table** (repair on a rack ⇒ `assets.rackRepaired` [+ `contracts.placementResumed` if suspended placement] [+ `incident.resolved` if tracked failure]; repair on a cooling unit ⇒ `assets.coolingUnitRepaired` [+ `incident.resolved` kind `cooling.failed`]; install ⇒ `topology.slotOccupancyChanged` + `assets.rackInstalled`; move ⇒ `topology.slotOccupancyChanged` [+ `contracts.placementResumed`]; electricalFitOut ⇒ `topology.rowEnergized`; coolingInstall ⇒ `thermal.coolingCapacityAdded` + `assets.coolingUnitRegistered`; construction ⇒ `construction.laborContributed`). Spend requests: a costed job (`spendAuth: 'pending'`) emits `economy.spendRequested` (F6 day-1 vocabulary, owned/consumed by `economy` per the §2.10 consumer-owned convention); `economy` answers with `economy.spendAuthorized`/`economy.spendRejected`, which workforce's `applyEvent` maps onto the job's `spendAuth` field.

**Recorded decision (final, no alternatives):** founder-fatigue 0.5× effectiveness applies exactly when `ctx.isCatchUp === true` (the F6 TickContext extension) — every catch-up tick, including the fine-resolution first hour, per design §4.1's intent that the modifier governs all unattended founder work. Live ticks are always 1.0×. Additionally, the blueprint-stamp gate resolves the site first: `const siteId = ctx.selectors.topology.selectSiteForRoom(ctx.prevState, targetRoomId)` then `ctx.selectors.verdigris.selectTierAtLeast(ctx.prevState, siteId, 3)` — arch §2.9's sketch passing `targetRoomId` directly is superseded (verdigris tiers are per-site).

- [ ] **Step 1 (failing tests, named):** claiming is atomic & deterministic (two idle staff, one job ⇒ exactly one claims, stable across replays — same seed twice, deep-equal); priority-band ordering (band 0 claimed before band 1 regardless of enqueue order); anchor-rack repair enqueued at band 0 (arch §4.3); founder progress rate ×0.5 when `ctx.isCatchUp`, ×1.0 on live ticks (test both, plus a catch-up tick with `offlineRateMultiplier: 1.0` — still 0.5×); costed job stays `spendAuth: 'pending'` and makes no progress until `economy.spendAuthorized` arrives, proceeds after, stays blocked on `spendRejected`; job completion emits the exact sibling set per payload kind (one test per kind, asserting event kinds AND that they're all in the single tick-return array); work-order history retention 200/site boundary; `blueprint.stamp` rejected below Orchestration tier, and at tier 3 expands to 1 electricalFitOut + 5 install + 1 coolingInstall ordinary orders (arch §2.9); salary accrual → emits daily `economy.spendRequested` (salaries category) at day boundaries — founder salary 0.
- [ ] **Step 2:** Implement (`requiredTicks` = `balance.laborHours[kind] × 3600` ÷ (skill rate × tool multipliers), §4). `advanceContinuous` progresses jobs exactly; `nextScheduledEventTick` = earliest job-completion tick. Swap stub → real. Commit `feat(workforce): queue, claiming, completion fan-out, blueprint stamp`.

### Task T3.3: `construction` interface + fixture (body stays stub through alpha)

**Files:** Modify `src/core/domains/construction.ts` (complete real interface); Create fixture.

```ts
export interface Build { id: BuildId; targetKind: 'room' | 'site'; targetId: RoomId | SiteId; laborTicksContributed: number; baselineTicks: number; startedAtTick: number; }
export interface ConstructionState { builds: Record<BuildId, Build>; }
```
- [ ] **Steps:** interface + fixture (1 in-flight room build) + a type-level test that `ConstructionState` composes into `GameState`; stub body remains registered. Commit `feat(construction): real state interface + fixture (stub body, alpha)`. *(Crew-scaling logic, `construction.completed` emission: Beta — not in this plan.)*

## Track 4 — Demand & Money (`contracts`, `economy`, `incidents`)

### Task T4.1: `ContractsState` interface + fixture + selectors

**Files:** Modify `src/core/domains/contracts.ts`; Create fixture, `src/core/selectors/contracts.ts`, tests.

**Interfaces — Produces:**
```ts
import type { Archetype, WorkloadClass, HardwareTier } from '@core/domain-types';  // F6 shared vocabulary
export interface Offer {
  id: OfferId; archetype: Archetype; workloadClass: WorkloadClass;
  requiredTier: HardwareTier;        // min tier: cpu-class → AC1+; gpu-class → G1+ (§3.7)
  computeSlots: number; maxDrawMW: number;
  ratePerHourCents: number;          // derived: drawShare × rate × multiplier — stored for display
  durationTicks: number | null;      // null = open-ended (inference); fixed-term (batch)
  slaUptimePct: number; expiresAtTick: number;
  anchor: boolean;                   // real in type; board never generates anchor offers in alpha UI scope
}
export interface Placement { id: PlacementId; contractId: ContractId; rackId: RackId; suspended: boolean; suspendedReason: 'breakerTrip' | 'rackFailed' | 'move' | null; }
export interface OutageInterval { placementId: PlacementId; startTick: number; endTick: number | null; slaExempt: boolean; } // DR-exempt classification, §3.2/R8
export interface ActiveContract {
  id: ContractId; offer: Offer; acceptedAtTick: number;
  placements: PlacementId[]; outages: OutageInterval[];
  breaches: number; cancelled: boolean;
  anchorVariant: 'premium' | 'standard' | null;
  anchorBonusStars: 3 | 4 | 5 | null;   // STORED applied bonus step (§5.1 round-8) — never auto-scales with live rep; steps up only via anchor.renew
  anchorSignedTier: HardwareTier | null; // signing-time grandfathering (§5.1)
}
export interface ContractHistoryEntry {
  contractId: ContractId; archetype: Archetype;
  outcome: 'completed' | 'cancelled' | 'boughtOut' | 'expired';
  closedAtTick: number; lifetimeRevenueCents: number; breaches: number;
}
export interface ContractsState {
  board: Record<OfferId, Offer>;
  active: Record<ContractId, ActiveContract>;
  placements: Record<PlacementId, Placement>;
  repPoints: Record<SiteId, number>;
  anchorSlot: Record<SiteId, ContractId | null>;   // one per site (§5.1)
  history: ContractHistoryEntry[];                  // rolling 100 + lifetime stats
  lifetime: { completed: number; cancelled: number; breached: number };
}
export type ContractsAction =
  | { kind: 'contract.accept'; offerId: OfferId }
  | { kind: 'contract.assign'; contractId: ContractId; rackId: RackId }
  | { kind: 'contract.buyout'; contractId: ContractId }
  | { kind: 'anchor.sign'; offerId: OfferId; variant: 'premium' | 'standard' }   // real; UI-withheld in alpha
  | { kind: 'anchor.renew'; contractId: ContractId };  // §5.1 round-8 voluntary renewal: steps anchorBonusStars up to current rep stars, gated on the anchor rack pair's tier (4★ needs G2+, 5★ needs L1) — real + unit-tested, UI-withheld in alpha
```
Selectors: `selectIsSLAHealthy(s, contractId): boolean`, `selectRepStars(s, siteId): 0|1|2|3|4|5` (thresholds 55/130/190 for 3/4/5; below 55 scaled 0–2 linearly at 0/18/36 — decision, display-only), `selectActivePlacements(s): Placement[]`, `selectPlacementsForRack(s, rackId)`, `selectAnchorRackIds(s): RackId[]`, `selectRevenueMultiplier(s, contractId): number` (base + anchor bonus; imports `BALANCE` directly — selector files may), `selectBoardOffers(s): Offer[]` sorted by expiry, `selectPlacementDrawMW(s, placementId, tick): number` (pattern step × maxDraw, `BALANCE` imported directly — power's read path).

Fixture: 4 board offers (2 cpu-inference, 1 gpu-batch, 1 gpu-inference), 3 active contracts placed on the assets fixture's racks, 1 closed outage interval (non-exempt), repPoints `{ 'PDX-1': 23 }`.

- [ ] **Steps:** failing selector tests (incl. rep-star thresholds boundary 54/55/129/130/189/190) → implement → append all 5 `ContractsAction` kinds to `ACTION_OWNER`'s contracts region → commit `feat(contracts): state interface, fixture, selectors`.

### Task T4.2: `contracts` reducer logic

**Files:** Modify `src/core/domains/contracts.ts`; Create `src/core/domains/contracts.test.ts`

- Consumes: `contracts.placementResumed` (applyEvent → unsuspend); breaker/DR state via `ctx.selectors.power` (SLA-exempt classification, R8); rack/slot via `ctx.selectors.assets`/`topology`; Orchestration gate via `ctx.selectors.verdigris` (auto-router — Beta feature, gate wired, unreachable).
- Produces (tick): deterministic board refresh via `hashRoll(seed, siteId, 'board', floor(tick/refreshTicks))` — offers generated with hashed sizes/rates, guaranteed fill-able offer for owned capacity at current rep (§3.7 floor); offer expiry; outage-interval open/close from suspension state; SLA trailing-window math from timestamped intervals (never per-tick sampling); breach ⇒ revenue penalty, repeat breach ⇒ cancel + rep hit capped at `sla.repLossCapPerEvent`, emits `contract.slaBreached` + `incident.recorded` siblings; rep accrual 1 pt/active-rack-clean-day at day boundaries; anchor signing validation (2 dedicated top-tier racks, one slot/site, grandfathering — real logic, alpha-unreachable from UI).

- [ ] **Step 1 (failing tests):** accept moves offer → active; assign validates tier legality (cpu-class on AC1 OK; gpu-class on AC1 rejected; §3.7) and slot capacity; board refresh is deterministic (same seed+tick ⇒ same offers) and always contains ≥1 fill-able offer for current unused capacity; offers expire during catch-up (expiry honored by `nextScheduledEventTick`); outage opens on placement suspend, closes on resume; DR intervals are SLA-exempt, breaker-trip intervals are NOT (classification test — alpha DR list is empty but the classifier branch is tested with a synthetic exempt interval); SLA breach at uptime < target over trailing window ⇒ penalty + capped rep loss (cap boundary test); repeat breach ⇒ cancelled + `contract.slaBreached` + `incident.recorded` in one array; rep accrues exactly `activeCleanRacks × 1` per day boundary; buyout: cash cost + small rep hit < breach hit (§3.7); anchor.sign: rejected without 2× top-tier dedicated racks, rejected when slot filled, records variant + `anchorSignedTier` + initial `anchorBonusStars: 3`; anchor.renew: rejected at 4★ rep with a G1 pair, accepted with a G2+ pair (steps `anchorBonusStars` 3→4), rejected 5★ without L1 pair; `selectRevenueMultiplier` uses the STORED `anchorBonusStars` — a rep climb alone never changes revenue (the §5.1 round-8 no-auto-scale test); history retention 100 boundary.
- [ ] **Step 2:** Implement; `advanceContinuous` accrues rep/day-boundaries and closes expiries exactly; `nextScheduledEventTick` = min(next offer expiry, next board refresh, next fixed-term completion, next day boundary). Swap stub → real. Commit `feat(contracts): board, SLA intervals, reputation, anchor mechanics`.

### Task T4.3: `economy` domain complete

**Files:** Modify `src/core/domains/economy.ts`; Create fixture, `src/core/selectors/economy.ts`, tests.

**Interfaces — Produces:** `BudgetEnvelope`, `EconomyState` **exactly as arch §2.9** (`EnvelopeCategory` imported from `@core/domain-types`, F6) plus:
```ts
export interface MonthlyPL { monthIndex: number; revenueCents: number; powerCents: number; leasesCents: number; salariesCents: number; maintenanceCents: number; repairsCents: number; freightCents: number; contractorCents: number; depreciationCents: number; }
export interface EconomyState {
  cashCents: number;
  envelopes: Record<EnvelopeCategory, BudgetEnvelope>;
  trailing30dRevenueCents: number;
  plHistory: MonthlyPL[];
  negativeCashSinceTick: number | null;      // §5.3 interval tracking
  spendThisMonthCents: Record<EnvelopeCategory, number>;
}
export type EconomyAction = { kind: 'budget.setEnvelope'; shares: Record<EnvelopeCategory, number> }; // must sum to 1.0
```
Selectors: `selectCashCents`, `selectEffectiveEnvelopeCap` (arch §2.9 code verbatim — repairs/maintenance floor `max($3k, selectHighestTopTierRepairCostCents)`), `selectEnvelopeBreached(s, category): boolean`, `selectTrailing30dRevenueCents`, `selectMonthlyPL`.

- [ ] **Step 1 (failing tests):** revenue accrual per tick = Σ active unsuspended placements' `drawMW × $80/MWh × multiplier / 3600` (margin-floor structural test: every (archetype, tier, anchorBonus) combo in the multiplier table yields multiplier > 1 ⇒ revenue > power cost — the §8.4 structural check lives here at unit level AND in bot-sim); `economy.spendRequested` → authorized when `spendThisMonth + amount ≤ cap` (online path always authorizes but flags alert-state via selector; **offline/automated path hard-rejects** — authorization branches on `ctx.offlineRateMultiplier < 1.0` OR requester-flagged automated), rejected above the **fleet-wide** cap regardless of requesting site (R11 test); indexed repairs floor test across mixed-tier fixture (G1 fleet ⇒ floor $3k; synthetic G2 fleet ⇒ $9k); 24h-continuous-negative-cash tracked as interval (broken streak resets `negativeCashSinceTick`); abandonment trigger emits `topology.roomAbandonForced` (F6 day-1 vocabulary, owned/consumed by `topology`) for each leased room; **dedicated starter-room 21-day exemption test** (day 20 streak >24h ⇒ no abandon; identical streak day 22 ⇒ abandon — the §5.3 named test, not folded into the general one); lease/salary daily opex postings at day boundaries; monthly P&L rollup + envelope recompute + re-allocation flag; `budget.setEnvelope` rejects shares not summing to 1.0 (±1e-9). Append `budget.setEnvelope` to `ACTION_OWNER`'s economy region.
- [ ] **Step 2:** Implement; `advanceContinuous` accrues revenue/opex with exact aggregates (uses power's billed energy via selector for cost; revenue from per-placement cycle aggregates); `nextScheduledEventTick` = next day boundary / month boundary / `negativeCashSinceTick + 86400`. Swap stub → real. Commit `feat(economy): fleet ledger, envelopes with teeth, abandonment`.

### Task T4.4: `incidents` domain complete

**Files:** Modify `src/core/domains/incidents.ts`; Create fixture, `src/core/selectors/incidents.ts`, tests.

**Interfaces — Produces:**
```ts
export interface Incident {
  id: IncidentId; kind: IncidentKind; siteId: SiteId; refId: string;
  severity: 'info' | 'warn' | 'breach'; atTick: number;
  status: 'active' | 'acknowledged' | 'resolved';
  snoozedUntil: { kind: 'tick'; tick: number } | { kind: 'nextSession' } | null;
  resolvedAtTick: number | null;
}
export interface IncidentsState { feed: Incident[]; aggregates: Record<IncidentKind, number>; }
export type IncidentsAction =
  | { kind: 'incident.acknowledge'; incidentId: IncidentId }
  | { kind: 'incident.snooze'; incidentId: IncidentId; until: 'hour' | 'nextSession' };
```
Selectors: `selectActiveIncidents(s, tick): Incident[]` (excludes snoozed), `selectUnacknowledgedCount`, `selectIncidentsSince(s, tick): Incident[]` (away-report input), `selectFeed`.

- [ ] **Step 1 (failing tests):** `applyEvent(incident.recorded)` appends with dedupe key `(kind, refId)` — an already-active same-key incident is not duplicated; `applyEvent(incident.resolved)` resolves the matching active incident (auto-clear); **selector-poll auto-clear** in `tick()`: an active `contract.slaBreached` incident self-resolves when `ctx.selectors.contracts.selectIsSLAHealthy` flips true, and `budget.breach` when spend back under cap (arch §2.10 table rows 4–5); acknowledge moves to `acknowledged` without resolving; snooze 1h = exactly 3600 ticks; snooze `nextSession` survives until save/load boundary (cleared by `save.ts` deserialize hook — coordinate: incidents exposes `clearSessionSnoozes(state)`, called by Track 5's `deserialize`); retention 500 boundary + aggregates preserved; **companion-event static test**: source-scan `src/core/domains/*.ts` asserting every emission site of **every kind in `IncidentKind`** (iterate the exported union's runtime kind list — never a hardcoded count, so the test can't drift when the enum grows) also pushes `incident.recorded` in the same array (regex-based lint-adjacent test per arch §1.2).
- [ ] **Step 2:** Implement; append both `IncidentsAction` kinds to `ACTION_OWNER`'s incidents region; swap stub → real. Commit `feat(incidents): persisted feed, ack/snooze, auto-clear both mechanisms`.

## Track 5 — Engine (`reducer` bodies, `catchup`, `save`, selector barrel)

### Task T5.1: `reducer.ts` — tick/apply/settle against stubs

**Files:** Modify `src/core/reducer.ts`; Create `src/core/reducer.test.ts`

**Interfaces — Produces:** `tick(state, opts?)`, `apply(state, action)`, `settle` (internal), `makeTickContext` — **exactly arch §2.5's reference code** including `MAX_SETTLE_DEPTH = 2`, stable event ordering (DOMAIN_ORDER then push order), `offlineRateMultiplier` option (R16), plus the F6 `isCatchUp` extension: `tick(state, { offlineRateMultiplier?, isCatchUp? })` defaults `isCatchUp: false`; `catchUp()` (T5.2) passes `isCatchUp: true` on every tick it drives. Also `diffGameState(a, b): { domain, path, before, after }[]` dev utility (arch §5).

- [ ] **Step 1 (failing tests, against the all-stub registry):** `tick` increments `meta.tick` by exactly 1; domain tick order follows `DOMAIN_ORDER` (instrument with spy stubs); events returned by a domain tick are dispatched to their `EVENT_OWNER` in the same settle pass; a settle-emitted event cascades exactly once more (depth 2); a depth-3 cascade throws the `MAX_SETTLE_DEPTH` error; `apply` routes via `ACTION_OWNER` to exactly one domain; unknown action kind is a compile error (type test); `prevState` seen by every domain in a tick is the identical frozen pre-tick snapshot (spy asserts reference equality across domains + `Object.isFrozen`); `tick(state)` with no opts yields `ctx.isCatchUp === false` (spy on a stub's tick); `diffGameState` pinpoints a single-domain divergence.
- [ ] **Step 2:** Implement. Pass. Commit `feat(engine): tick pipeline + settle pass + action routing`.
- [ ] **Step 3 (standing duty):** as each real domain lands (CP1), re-run this suite with the real registry — add `reducer.realwiring.test.ts` doing one 100-tick run over `gameState.midgame` asserting no throw and monotonic `meta.tick` (grows as domains swap in).

### Task T5.2: `catchup.ts`

**Files:** Create `src/core/catchup.ts`, `src/core/catchup.test.ts`, `tests/integration/catchup-perf.test.ts`

**Interfaces — Produces:** `catchUp(state, elapsedRealSeconds): { state; report: AwayReport }` — **exactly arch §2.6's corrected reference code** (fine first 3600s; event-jump loop with `fromTick` captured before advance — the round-2 stale-read bugfix; `advanceContinuousAll` to `toTick − 1`; single `tick()` fires the due event; negative-elapsed clamp; offline rate from `core/sim-time.offlineRateFor`).
```ts
export interface AwayReport {
  awaySeconds: number; simulatedSeconds: number;   // differ when >72h cap idles operations
  netCashDeltaCents: number;
  contractsCompleted: number; contractsExpired: number;
  incidents: Incident[];                            // from incidents feed, atTick > departure
  savesAndMisses: { rackId: RackId; outcome: 'saved' | 'missed'; responder: string }[];
  severity: 'clean' | 'warn' | 'breach';            // headline: worst incident severity (§6.5)
}
```

- [ ] **Step 1 (failing tests):** negative elapsed clamps to 0 (no-op); ≤3600s runs pure fine ticks (tick count == elapsed); >3600s event-jumps: a job due at +7200s completes, and **sim time advances exactly `elapsedRealSeconds`** across multi-jump gaps (the regression test for the arch §2.6 stale-read bug — 3 scheduled events, assert final `meta.tick − start === elapsed`); coarse-vs-fine equivalence (field-scoped): 2h gap run fine (7200 ticks) vs. catch-up ⇒ cash/wear/energy equal within fixture tolerance, PRNG internals exempt (§8.4); offline accrual buckets applied (25h gap: first 24h at 1.0, rest at 0.5; 80h gap: nothing past 72h and report says idled); hazard windows use `1−(1−p)^n` (statistical test over seeds against closed form); **every `tick()` call `catchUp()` issues — in both the fine-resolution loop and the event-jump loop — receives `isCatchUp: true`** (spy over a multi-jump gap counts zero `isCatchUp: false` calls); away report: cash delta, completed/expired counts, severity = worst incident, saves/misses attribution from assets warnings + workforce completions.
- [ ] **Step 2:** Implement (+ `advanceContinuousAll` helper calling every domain's `advanceContinuous` in `DOMAIN_ORDER`). Perf test: build a midgame state, `catchUp(state, 72*3600)` wall-clock `< 2000ms` (dedicated file, CI job in I7). Commit `feat(engine): discrete-event catch-up + away report`.

### Task T5.3: `save.ts`

**Files:** Create `src/core/save.ts`, `src/core/save.test.ts`, `src/core/save/migrations/` (empty dir + `index.ts`)

**Interfaces — Produces:** arch §2.7 verbatim: `SaveFile<V>`, `CURRENT_VERSION = 1`, `serialize`, `migrate` (chains per-domain `migrations` in `DOMAIN_ORDER`), `deserialize` (runs `retentionPolicy` per domain + `incidents.clearSessionSnoozes`); `exportSave(state): string` / `importSave(json): GameState` (validated, throwing typed errors on malformed input); localStorage adapter `loadFromStorage() / saveToStorage(state)` with try/catch (quota, privacy mode) logging WARN — **the only impure file in core, isolated at the bottom**.

- [ ] **Step 1 (failing tests):** round-trip `deserialize(serialize(s))` deep-equals `s` for `stubOnly` and `midgame` fixtures; unknown version throws typed `SaveMigrationError`; a synthetic v0→v1 domain migration chains correctly (register a test-only migration); retention pruning runs on deserialize (oversized fixture history gets pruned to 200/50/500/100); `nextSession` snoozes cleared on deserialize; malformed JSON / wrong shape → typed error not crash; log ring buffer never serialized (assert serialized string lacks marker content).
- [ ] **Step 2:** Implement. Commit `feat(engine): versioned saves, migration chain, retention orchestration`.

### Task T5.4: Selector barrel tests + shared fixtures

**Files:** Modify `src/core/selectors/index.ts` (created by F9); Create `src/core/selectors/index.test.ts`, `src/core/fixtures/gameState.minimal.ts`, `src/core/fixtures/gameState.midgame.ts`

**Interfaces — Produces:** verified `SelectorBag` composition (F9's skeleton hardened: stable singleton, no per-tick allocation — arch open-question resolution). `gameState.minimal`: smallest valid alpha state (starter room, 1 rack, 1 contract, day 0). `gameState.midgame`: **assembled by importing + merging every domain's `__fixtures__/*.realistic.ts`** (R14 — never hand-authored).

- [ ] **Steps:** failing tests (bag has all 13 keys; barrel imports only from `selectors/*` — source-scan test; midgame assembles without type error and passes each domain's own fixture invariants) → implement → commit `feat(engine): SelectorBag barrel + composed fixtures`.

## Track 6 — Presentation (+ `progression` domain)

Track 6 builds against `gameState.stubOnly` / `gameState.midgame` fixtures and frozen selector signatures; panels go live per-panel at CP2. All components: Preact + @testing-library/preact; all numeric readouts JetBrains Mono; brand tokens as CSS custom properties.

### Task T6.1: Brand tokens + `GameStore` + fixed-timestep loop

**Files:** Create `src/ui/theme.css`, `src/ui/store/GameStore.ts`, `src/ui/store/GameStore.test.ts`, `src/ui/store/loop.ts`, `src/ui/store/loop.test.ts`

**Interfaces — Produces:**
```ts
// GameStore.ts
export interface GameStore {
  getState(): GameState;
  dispatch(action: Action): void;                       // apply() + notify
  tickOnce(opts?: { offlineRateMultiplier?: number }): void;
  subscribe<T>(selector: (s: GameState) => T, cb: (v: T) => void): () => void;  // selector-scoped, shallow-equal gate
  replaceState(s: GameState): void;                     // catch-up / import
}
export function createStore(initial: GameState): GameStore;
export function useGameSelector<T>(selector: (s: GameState) => T): T;  // Preact hook
// loop.ts — fixed-timestep accumulator decoupled from rAF (design §3.1); wall-clock delta driven
export function startLoop(store: GameStore, now?: () => number): { stop(): void };
```
`theme.css`: `--vg-teal: #0fc8c3; --vg-surface-0/1/2` (zinc 950/900/800), `--vg-alert` (purple-magenta), `--vg-financial` (orange-yellow), `--vg-radius: 0.625rem`, 4px spacing scale, font stacks (Lato 700 headings / Inter body / JetBrains Mono numerics — self-hosted woff2 in `public/fonts`, no CDN).

- [ ] **Step 1 (failing tests):** dispatch notifies only subscribers whose selected value changed (shallow-equal); unsubscribe stops notifications and is called on unmount (leak test); loop with a mocked clock fires exactly `floor(elapsed)` ticks regardless of call cadence (3 calls at +0.4s ⇒ 1 tick; one call at +5s ⇒ 5 ticks); loop never uses timer fire counts (inject `now`).
- [ ] **Step 2:** Implement. Commit `feat(ui): brand tokens, selector-scoped store, fixed-timestep loop`.

### Task T6.2: App shell, router, StatsBar

**Files:** Rewrite `src/ui/App.tsx`; Create `src/ui/ScreenRouter.tsx`, `src/ui/StatsBar.tsx`, `src/ui/SitePanel.tsx`, tests for each.

- Three-column shell (design §6.1): left rail `SitePanel` (sites/rooms tree + BudgetPanel/AssetLedger nav entries), center stage (Scene/Table swap), right rail (NowPanel top + tabs: ContractBoard / WorkOrderPanel). `AlertFeed` is a **standalone persistent strip visible in every view, outside the tab set** (design §6.1 — never hidden behind a tab selection); shell reserves its slot from day one. `StatsBar` top: cash (mono, live), power draw, PUE, active-site reputation stars, sim clock — **progressive-disclosure-exempt, fully populated from minimal fixture** (arch §1.4 test).
- [ ] **Steps:** failing render tests (shell mounts with stubOnly fixture no-crash; StatsBar shows all 5 chips against `gameState.minimal`; SitePanel renders site→room tree from topology fixture; view toggle switches Scene↔Table) → implement → commit `feat(ui): shell, router, stats bar, site nav`.

### Task T6.3: `progression` domain complete (Track 6-owned)

**Files:** Modify `src/core/domains/progression.ts`; Create fixture, `src/core/selectors/progression.ts`, tests.

**Interfaces — Produces:**
```ts
import type { MilestoneKind } from '@core/domain-types';  // F6 shared vocabulary
export type TutorialStep = 'acceptStarterContract' | 'dragToRack' | 'tripBreaker' | 'buyEv2' | 'placeSecond' | 'done';
export interface ProgressionState { milestones: Record<MilestoneKind, number | null>; tutorialStep: TutorialStep; }
```
Detection (tick, selector-polls per arch §1.2): firstRackPost = first rack `online` (assets); firstPreventedFailure = `selectPreventedFailureCount` 0→1 transition (arch round-2 fix); firstMegawatt = site IT draw ≥ 1 MW; firstContractRevenue = trailing revenue > 0; firstMillionMonth = monthly P&L revenue ≥ $1M. Emits `milestone.reached` exactly once per save (fired = non-null tick). Tutorial advances off the same selector polls (accept → placement exists → breaker tripped once → EV2 purchased → 2nd placement).

- [ ] **Steps:** one failing test per milestone trigger + no-double-fire test + 0→1 prevented-failure boundary + tutorial-step sequence test → implement (tick-only domain; `nextScheduledEventTick: null`) → swap stub → commit `feat(progression): milestones + tutorial state`.

### Task T6.4: Scene renderer + hit-test + drag

**Files:** Create `src/scene/renderer.ts`, `src/scene/sprites/` (rack, coolingUnit, founder walker), `src/scene/renderer.test.ts`, `src/ui/dnd/pointer-drag.ts` + test, `src/ui/dnd/canvas-hit-test.ts` + test, `src/ui/RoomScene.tsx` + test.

**Interfaces — Produces:**
```ts
// scene/renderer.ts — pure view; no text (DOM overlay handles all text, §6.2)
export interface SceneEntity { id: string; kind: 'rack' | 'coolingUnit' | 'row' | 'slot' | 'staff'; x: number; y: number; w: number; h: number; state: 'ok' | 'warn' | 'alert' | 'offline' | 'selected' | 'dropTarget'; progress?: number; }
export function buildScene(s: GameState, roomId: RoomId, bag: SelectorBag): SceneEntity[];
export function render(ctx2d: CanvasRenderingContext2D, entities: SceneEntity[], dpr: number): void;
// dnd/canvas-hit-test.ts
export function hitTest(entities: SceneEntity[], x: number, y: number): SceneEntity | null;
export function toCanvasCoords(el: HTMLElement, clientX: number, clientY: number): { x: number; y: number };
// dnd/pointer-drag.ts — framework-agnostic, 8px threshold, ESC/right-click cancel (§6.3)
export function attachDrag(el: HTMLElement, opts: { threshold?: number; onStart(p): void; onMove(p): void; onDrop(p): void; onCancel(): void }): () => void;
```
Programmatic placeholder art only (flat shapes, brand tokens): racks = rounded rects (teal live edge, magenta alert), cooling = circles, founder = 4px dot with 2-frame walk offset.

- [ ] **Steps:** failing tests — `buildScene` on midgame fixture returns one entity per rack/unit/slot with correct states; `render` smoke on 90-sprite fixture (OffscreenCanvas in jsdom-safe guard, or node-canvas skip w/ browser e2e cover); hit-test accuracy against known boxes incl. overlapping z-order; drag: synthetic pointer sequence below 8px never starts, ≥8px starts, ESC cancels, right-click cancels, drop fires with hit entity; `RoomScene` mounts canvas + DOM overlay with coordinate sync (overlay label positioned at entity box). Implement → commit `feat(scene): canvas renderer, hit-testing, pointer drag`.

### Task T6.5: Core interaction panels — RoomTable, RowCard, RackCard, ContractBoard

**Files:** Create `src/ui/RoomTable.tsx`, `src/ui/RowCard.tsx`, `src/ui/RackCard.tsx`, `src/ui/ContractBoard.tsx`, tests for each.

- `RoomTable` is the **accessibility floor** (design §6.1): every Scene action keyboard-reachable. Maintain `SCENE_ACTIONS` const list (assign, migrate, move, reset breaker, repair, maintain, install, acknowledge) — **parity test enumerates it and asserts each has a Table-view keyboard path** (arch §1.4).
- `ContractBoard`: offers with expiry countdown, accept → dispatches `contract.accept`; pattern preview on hover post-EV2 (chart stub wired T6.7); drag source for contract→rack.
- [ ] **Steps:** failing tests (render against fixtures across condition/hazard ranges; accept dispatches exact action; parity test; keyboard interaction via testing-library `fireEvent.keyDown`) → implement → commit `feat(ui): table view, entity cards, contract board`.

### Task T6.6: Alert & ops panels — AlertFeed, NowPanel, WorkOrderPanel, AwayReportModal

**Files:** Create `src/ui/AlertFeed.tsx`, `src/ui/NowPanel.tsx`, `src/ui/WorkOrderPanel.tsx`, `src/ui/AwayReportModal.tsx`, tests.

- `AlertFeed`: persistent strip, all views; hysteresis/debounce — repeat triggers inside window collapse to one entry + count (design §6.4); sources: active incidents + thermal/power alert selectors.
- `NowPanel`: blocked jobs, envelope prompts, expiring offers, unacked incidents; refresh-queue item ABSENT in alpha (progressive disclosure — source vacuous, design §6.1); snooze/ack dispatch incidents actions.
- `AwayReportModal`: severity headline styled by severity, line items, one-click **costed** repair-all/reset-all dispatching batched actions.
- [ ] **Steps:** failing tests (debounce collapse against scripted repeat-trigger fixture; NowPanel auto-clear-on-resolve + snooze-duration + no-refresh-queue-item; AwayReport snapshots for clean-run and worst-incident fixtures; repair-all dispatches one action per failed rack with summed cost shown) → implement → commit `feat(ui): alert feed, now panel, work orders, away report`.

### Task T6.7: Finance & data panels — AssetLedger, BudgetPanel, SettingsPanel, DebugPanel, charts

**Files:** Create `src/ui/AssetLedger.tsx`, `src/ui/BudgetPanel.tsx`, `src/ui/SettingsPanel.tsx`, `src/ui/DebugPanel.tsx`, `src/charts/RowDrawChart.tsx`, `src/charts/PatternPreview.tsx`, `src/charts/SiteSparkline.tsx`, tests.

- `AssetLedger`: windowed/virtualized rows (hand-rolled: fixed row height + scroll offset slice — no dependency), bulk-select + bulk actions, saved-view scaffolding (refresh-queue view arrives Beta); 2000-row fixture scroll test.
- `BudgetPanel`: envelope shares editor (sum-to-100% constraint mirrored from economy validation), forecast-vs-envelope warning, monthly re-allocation prompt.
- `DebugPanel` (R4): mounts only at `?debug=1`; live ring-buffer view (level filter), `GameState` JSON dump, **download replay bundle** (seed + action log — store records dispatched actions when debug on).
- Charts: uPlot wrappers; **unmount destroys uPlot instance** (arch §1.4 test — spy on `destroy()`).
- [ ] **Steps:** failing tests (virtualization renders ≤ viewport+overscan rows of 2000; bulk action dispatches per-selected; query-param gating both ways; replay bundle round-trips through `importReplay` → same final state hash; uPlot destroy-on-unmount; **each chart renders its current/peak values as DOM text alongside the canvas** — design §6.7 accessibility text-equivalents, one assertion per chart component) → implement → commit `feat(ui): ledger, budget, settings, debug panel, charts`.

### Task T6.8: Audio + StaffPanel (inert) + progressive disclosure wiring

**Files:** Create `src/audio/sfx.ts` + test, `src/ui/StaffPanel.tsx` + test; Modify `App.tsx` disclosure logic.

- `sfx.ts`: 6–8 synthesized cues (WebAudio oscillator/noise envelopes — no audio assets, bundle-friendly), off until first user gesture, subscribes to `milestone.reached`.
- `StaffPanel`: **not mounted** while no non-founder staff (design §6.1) — gating test both ways.
- [ ] **Steps:** failing tests (cue triggers on milestone event with mocked AudioContext; no AudioContext before first gesture; StaffPanel absent in alpha fixture / present with synthetic hire) → implement → commit `feat(ui): sfx, staff panel gating`.

---

# Phase 3 — Integration & ship

### Task I1: Checkpoint 1 — pairwise integration tests

**Files:** Create `tests/integration/pairwise/*.test.ts` — one file per pair from arch §4 Level-1 list that is alpha-real:
`topology↔assets`, `assets↔power`, `power→thermal`, `thermal↔assets` (both directions), `power↔contracts` (breaker-trip SLA classification; DR branch synthetic), `contracts→economy`, `contracts→assets`, `contracts→topology`, `workforce↔assets`, `workforce↔contracts`, `workforce→topology`, `economy→workforce`, `workforce→verdigris`, `assets→verdigris`, `thermal→verdigris`, `contracts→verdigris`, `progression→assets`.
*(Deferred with the Beta/1.0 domains: `construction→topology`.)*

Each test: build a real two-domain scenario over the full `tick()` pipeline (all other domains stubbed or real, snapshot-isolation makes the mix safe — arch §4), drive the triggering domain, assert the consuming domain's observable state next tick/settle. Examples that MUST exist: rack fails in `assets.tick` ⇒ same-settle repair order in workforce queue AND power draw zeroed AND incident recorded; over-temp room ⇒ assets condition decays at multiplied rate; breaker trip opens a non-exempt outage interval on affected placements; repair completion un-suspends an SLA-suspended placement and resolves the incident; blueprint.stamp rejected below Orchestration via real verdigris state.

- [ ] **Steps:** write all pair files red where behavior is missing → fix domains → green → commit `test(integration): pairwise domain contracts (CP1)`.

### Task I2: Level-2 suites — tick-pipeline, replay, save-roundtrip

**Files:** Create `tests/integration/tick-pipeline.test.ts`, `tests/integration/replay.test.ts`, `tests/integration/save-roundtrip.test.ts`

- Replay (§8.4): same seed + 500-action scripted playthrough (accept/assign/purchase/reset/repair mix) run twice ⇒ `deepEqual`; divergence report via `diffGameState` on failure. Includes work-order claiming atomicity under contention.
- Save round-trip mid-run: 2h sim → serialize → deserialize → continue 1h ≡ uninterrupted 3h run (field-scoped).
- Tick-pipeline: 6h midgame run — invariants each 1000 ticks: no slot points at missing rack; cash equation (Δcash = revenue − opex − capex to the cent); settle depth never exceeds 2; every incident-worthy occurrence has a feed entry.
- [ ] **Steps:** red → fix → green → commit `test(integration): determinism, replay, save-continuity (CP1 gate)`.

### Task I3: Checkpoint 2 — panels live + `main.tsx` boot

**Files:** Rewrite `src/main.tsx`; Modify panels to drop fixture providers for `useGameSelector`; Create `src/ui/boot.test.tsx`

Boot sequence (arch §1.5): `loadFromStorage()` → found ? `migrate`+`deserialize` : fresh `initialGameState(seed = crypto.randomUUID())` → `catchUp(state, wallClockDelta)` → show AwayReportModal if `awaySeconds > 60` → `createStore` → mount `<App/>` → `startLoop` → autosave every 30s + on `visibilitychange`/`pagehide`; `visibilitychange` hidden→visible routes through the same catch-up path (design §3.2). New-game path seeds the tutorial state: starter room + **exactly 1 free starter AC1 rack** (design §2/§3.5.1: the other 2 AC1s are player purchases at ~$8k each — this is what keeps real Day-0 cash on the audited $45k − 2×$8k = $29,925 curve of §2's hire-schedule table) + trial-EV2 grant + starter CPU-inference offer on the board (design §2).

- [ ] **Steps:** failing boot tests (fresh boot creates starter state matching design §2's first-10-minutes preconditions; simulated stored save + 2h wall delta ⇒ away modal with report; visibilitychange fires catch-up — mocked document events; autosave interval writes — fake timers) → implement → panel-by-panel live-wiring (each panel keeps its fixture test AND gains a live smoke test) → commit `feat: boot, autosave, catch-up wiring (CP2)`. *(Process note: arch §4 allows per-panel cutover as each domain lands; this plan batches all cutovers here because all Phase-2 tracks have merged by this point — an accepted sequencing simplification, not a functional change.)*

### Task I4: Playwright e2e

**Files:** Create `tests/e2e/boot-assign-revenue.spec.ts`, `tests/e2e/save-reload-catchup.spec.ts`; extend `playwright.config.ts` (chromium, build+preview server).

- Spec 1 (arch §1.5): fresh boot → tutorial starter offer visible → accept → drag (or Table-view keyboard assign) onto starter rack → cash increases within 10 sim seconds → StatsBar PUE populated.
- Spec 2: play 60s → capture cash → reload with clock mocked +2h (`page.clock` API) → away modal shows, cash grew ≈ catch-up amount → dismiss → sim continues.
- [ ] **Steps:** specs red → fix app → green headless → commit `test(e2e): boot/assign/revenue + save/reload/catch-up`.

### Task I5: Bot-sim balance harness + assertion manifest

**Files:** Create `tests/balance-sim/bot-player.ts`, `tests/balance-sim/greedy-roi-policy.ts`, `tests/balance-sim/fixed-queue-policy.ts`, `tests/assertions/manifest.md`, `tests/balance-sim/assertions/*.test.ts` (one file per manifest entry — R7)

`manifest.md`: 1:1 enumeration of every design §8.4 assertion with status:
| Assertion | Alpha-runnable? |
|---|---|
| margin-floor structural | ✅ |
| no runaway exponential | ✅ |
| rep-vs-capacity bound (fill-able offers never starve owned capacity at current rep, §3.7) | ✅ |
| day 0–11 cash floor ≥$4k (loaded scenario) | ✅ |
| saturation-day bound (day 14–18 / +3) | ✅ (AC1/G1 + capacity ceiling all real) |
| tier-window-organic G1 | ✅ |
| daily check-ins out-earn 3-day gaps | ✅ |
| unlucky-run rep recovery | ✅ |
| lease-and-abandon nets worse | ✅ |
| packing-band 3–10× | ✅ |
| no-beat-gap >5–6 days (pre-Fleet-Command) | ⛔ gated: full span needs construction/network real (Beta/1.0) — alpha runs day 0–18 sub-span |
| tier-window-organic G2→L1, total-to-Fleet-Command, anchor-beat window, anchor-slot fill, anchor-renewal-reachable-organically (§5.1 round-8), anchor-rack offline containment | ⛔ gated on Beta/1.0 domains (anchor signing/renewal sim-reachable but windows depend on full-span economy) — files exist, `describe.todo` with gate reason |

Bot driver: pure loop over `tick`/`apply` with policy functions (no UI); day-indexed trace output matching design §2's table format for auditability.
- [ ] **Steps:** manifest first → harness → each ✅ assertion red/green (tuning `balance.hazard`/`board` coefficients is expected here — balance changes are one-file PRs per arch §1.1) → commit `test(balance): bot-sim harness + alpha assertion manifest`.

### Task I6: CI completion + Pages deploy

**Files:** Modify `.github/workflows/ci.yml` (add jobs: `catchup-perf` dedicated, `e2e` on built artifact, `balance-sim` path-filtered on `core/domains/**`+`balance.ts` + nightly cron, `deploy` Pages gated on 1–7); Create `.github/workflows/` Pages config; vite `base` set for repo Pages URL.

- [ ] **Steps:** wire all 9 arch §7 gates in order → push → verify all green on GitHub → Pages URL serves the game AND `/v1.html` serves legacy → commit `chore(ci): full gate ladder + pages deploy`.

### Task I7: Browser verification + alpha sign-off

- [ ] **Step 1:** Against the deployed Pages URL in a real browser (claude-in-chrome): fresh boot → complete the full first-10-minutes tutorial arc (accept starter contract, drag to rack, trip breaker via overload, reset, buy EV2, place second contract) — verifying revenue ticks, alerts, StatsBar, Scene+Table parity spot-check.
- [ ] **Step 2:** Leave-and-return: play ≥2 min, close tab, wait ≥2 min, return → away report modal with correct duration/cash delta; accept a costed catch-up action.
- [ ] **Step 3:** `?debug=1` panel: ring buffer live, JSON dump, replay bundle downloads.
- [ ] **Step 4:** File and fix any findings (each fix follows TDD: failing test reproducing the finding first). Re-verify. Alpha done = all CI gates green + this checklist clean.

---

## Self-Review (completed by plan author)

1. **Spec coverage:** every design §9.1 bullet maps to tasks (1 site/lease-only → T1.1/T1.2; founder-only → T3.2; AC1+G1 → T1.3/F5; Inference/Batch cpu/gpu variants → T4.1/T4.2; EV2+Signals → T1.5; within-site moves → T3.2/T6.4-5; cooling/facility-pool → T2.2/T2.3; asset registry → T6.7; placeholder art → T6.4; saves/catch-up/away report → T5.2/T5.3/I3; budget envelopes with offline hard caps → T4.3; brand skin → T6.1). Arch §6 module table: all alpha-real domains have logic tasks; `construction`/`network`/`events` interface-only, stub bodies registered. All 9 arch §7 CI gates → S1/F8/I6. Milestones/tutorial → T6.3.
2. **Placeholder scan:** all "decision:" markers resolve inline to a recorded choice (trial-expiry ticks, founder-fatigue keying, sequential verdigris tiers, `economy.spendRequested` region append, rep-star sub-3★ display scaling, labor-hours balance amendment) — flagged for the adversarial plan review rather than left TBD.
3. **Type consistency:** id types (F1) used uniformly; `WorkforceState`/`EconomyState` match arch §2.9 verbatim; event names match arch §2.10 fan-out table exactly (`assets.rackRepaired`, `topology.slotOccupancyChanged`, `contracts.placementResumed`, `thermal.coolingCapacityAdded`, `topology.rowEnergized`); selector names consistent between producing tasks and consuming tasks (`selectTierAtLeast`, `selectPreventedFailureCount`, `selectHighestTopTierRepairCostCents`, `selectIsSLAHealthy`, `selectRowITDraw`).
