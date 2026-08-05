# Hyperscale Beta Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

> Rev 2 — incorporates the 3-lens plan review (spec / consistency / codebase, 2026-08-04): migration mechanism corrected to `DomainModule.migrations`, cross-region appends eliminated (owners declare; gates sequence), rack-move task added (B3.6), dispatch gates rebuilt, saturation levers corrected, balance table consolidated.

**Goal:** Ship the Hyperscale Beta (design spec §9.2) on top of the live alpha: staff hiring/tools/contractors/spare parts, buy/build rooms with real construction, G2/L1 tiers + Training/Research-CPU contracts, the Orchestration tier's automation, hardware generations + the refresh queue, full-scope rack moves, and time-of-day pricing + demand response — plus the alpha's parked saturation-pacing balance fix.

**Architecture:** Everything extends the shipped 13-domain pure-reducer sim (main @ 58e7f08). No new domains: Beta makes `construction` real and deepens the existing ten. All alpha conventions are BINDING and enforced by existing tooling/tests: append-only ACTION_OWNER/EVENT_OWNER regions (a region is written ONLY by its owning domain's track — arch §2.4, no exceptions; cross-track needs are sequenced with dispatch gates), consumer-owned events, settle depth ≤2 with next-tick polls, absolute `nextScheduledEventTick` with the +1 fire-tick convention, `isCatchUp`-keyed offline behavior, selectors `(s, ...ownParams)`, integer cents, no `any`/`!`. Save schema bumps to **v2** with real migrations (arch §8.3: migration tests land with the feature).

**Tech Stack (unchanged, locked):** Vite + TypeScript strict + Preact + uPlot + canvas2d + pointer events + Web Audio; Vitest (+`PW_CHANNEL=chrome` for local Playwright). **Hosting (owner decision 2026-08-04):** the public URL (astiliano.github.io/WebGame/) hosts the ORIGINAL v1 game ONLY; Hyperscale alpha/beta run exclusively on the owner's local machine (`npm run build && npx vite preview`) until the eventual Railway move. No task deploys Hyperscale publicly.

**Binding references:** design spec `docs/superpowers/specs/2026-08-03-datacenter-v2-design.md` (§9.2 is the scope list), architecture `docs/superpowers/specs/2026-08-03-hyperscale-architecture.md`, review resolutions in `docs/superpowers/reviews/`, alpha carry-forwards in `docs/superpowers/ALPHA-FOLLOWUPS.md`. Exemplar conventions live in the code itself — every task lists its exemplar files.

## Global Constraints

- All alpha Global Constraints carry forward verbatim (see `docs/superpowers/plans/2026-08-04-hyperscale-alpha.md` §Global Constraints): TS strict no `any`/`!`, domain import allow-list, regioned ownership maps, selector convention, settle-depth doctrine, determinism (hashed rolls only), integer cents, TDD, ≥90% core coverage, ≤200KB gzip, 72h catch-up <2s.
- **Save-migration mechanism (binding, corrected):** migrations live on each domain's own module object — `migrations: { 1: (v1Slice) => v2Slice }` on `<domain>RealModule` in `src/core/domains/<domain>.ts` (see `src/core/domain-module.ts:40` and `save.ts`'s `migrate()`, which iterates module migrations). There is NO central migrations file — `src/core/save/migrations/index.ts` does not exist and must not be created. `CURRENT_VERSION` bumps 1→2 exactly once (B0.2). **Migration-bearing tasks** (each adds its `migrations[1]` filler to its own domain module, in the same PR as the field): B0.2 (economy), B1.1 (assets), B3.1 (construction), B3.2 + B3.3 + B3.4 (workforce — later tasks EXTEND the same filler function), B4.2 (contracts). Tasks adding no persisted fields need no entry (a missing `migrations[1]` is treated as identity by `migrate()`). New required fields on existing interfaces are forbidden without a migration default. The canned fixture test (B0.2) breaks loudly on violations.
- **Region ownership (re-affirmed, arch §2.4):** an ACTION_OWNER/EVENT_OWNER region line is written only by the owning domain's track. Where an emitter lives on another track, the owner's declaration is sequenced FIRST via B0.2 or a dispatch gate (`economy.drPaymentEarned` → declared+handled in B0.2; `tool.purchase` → owned and implemented by Track 1's B1.2).
- **UI-reachability flips** (alpha's carve-outs going live) never change domain logic — they only add dispatch surfaces: staff.hire, room.purchase/room.build, anchor.sign/anchor.renew, verdigris tier 3, G2/L1 purchase.
- **New tunables** land ONLY via the B0.2 table below (deep-frozen in `core/balance.ts`, each with a balance.test.ts assertion); no task adds its own balance constants outside it. Values not given by the design spec are marked tunable and are fair game for BI2's pacing pass. Constants that ALREADY exist from the alpha (e.g. `BALANCE.trainingPremium` = 0.125, `BALANCE.roomBuildBaselineTicks`, `BALANCE.crewScalingFloor` — flat top-level keys, already tested) stay where they are; the table adds only what's missing.
- The bot-sim manifest (`tests/assertions/manifest.md`) is live documentation: every Beta task that un-gates a ⛔ row updates the manifest in the same PR, using the manifest's verbatim row IDs/filenames.
- 1.0-only scope stays out: multi-site/map/geography, inter-site networking/fiber, Blueprints UI, the §3.11 event system, Fleet Command. `network`/`events` domains stay stubbed.
- Cross-site rack-move MECHANICS go real in B3.6 per §9.2 ("full-scope rack moves": freight cost + slower duration, §3.3) but stay UI-unreachable until 1.0 multi-site — same real-domain/UI-gate pattern as alpha.
- ALPHA-FOLLOWUPS' two Tooling items are consciously RE-DEFERRED to 1.0: the region checker stays regex-based (all owner maps remain flat single-line entries through Beta — any task making one multi-line must flag it), and the `ctx.prevState` destructure ban stays review-enforced.
- New pairwise test files follow the existing naming convention: `domainA-domainB.aspect.test.ts` (domains in DOMAIN_ORDER order).

## New balance constants (single source — Task B0.2 lands ALL of them; values without a design-spec citation are tunable)

| Key | Value | Source |
|---|---|---|
| `tod` | `{ peakMultiplier: 1.35, peakStartHour: 14, peakEndHour: 20, offPeakMultiplier: 0.8, offPeakStartHour: 0, offPeakEndHour: 6 }` (baseline 1.0 otherwise; $80/MWh is the baseline rate, §3.4) | §3.4 (multipliers tunable) |
| `dr` | `{ meanIntervalTicks: 302_400, minLeadTicks: 3600, durationTicks: { min: 1800, max: 7200 }, curtailFraction: 0.5, paymentCentsPerMWhAvoided: 12_000 }` (~2 events/week/site, hashed-scheduled) | §3.4 (all tunable) |
| `parts` | `{ unitCostCents: 40_000, freightTicks: 14_400, orderBatch: 5, defaultRestockThreshold: 2, freightFeeFraction: 0.1 }` (1 part per repair; freight leg = 10% of order value; freight time = 4h reusing the §3.3 freight model) | §4.4 (tunable) |
| `contractor` | `{ costMultiplier: 2.0, speedMultiplier: 0.6 }` ("expensive, slower, always available") | §4.1 (tunable) |
| `tools` | catalog `{ serverLift: { costCents: 350_000, multiplier: 1.25, appliesTo: ['install','move'] }, palletJack: { costCents: 150_000, multiplier: 1.15, appliesTo: ['move'] }, diagnosticKit: { costCents: 250_000, multiplier: 1.25, appliesTo: ['repair','maintenance'] }, electricalToolset: { costCents: 300_000, multiplier: 1.3, appliesTo: ['electricalFitOut'] } }` | §4.1 (tunable) |
| `skills` | `{ jobsPerLevel: 12, rateByLevel: { 1: 1.0, 2: 1.25, 3: 1.5 } }` (rateByLevel = today's SKILL_RATE module constant in workforce.ts, relocated here by B3.2) | §4.1 (tunable) |
| `pm` | `{ extraConcurrentJobs: 1, siteSpeedBonus: 1.1, salaryPerDayCents: 70_000, hireCents: 350_000 }` | §4.1 (tunable) |
| `electrician` | `{ salaryPerDayCents: 55_000, hireCents: 280_000 }` (electricalFitOut/breaker jobs need an electrician OR the founder) | §4.1 (tunable) |
| `generations` | `{ launches: [{ tier: 'G2', atTick: 1_036_800 }, { tier: 'L1', atTick: 2_160_000 }] }` (G2 launch day 12, L1 day 25 — supersession/book-value/refresh-queue events; purchasability is NOT gated on launch, see B1.1's recorded decision) | §3.6 (cadence tunable) |
| `crewScalingExponent` | `0.6` (flat key, joining the existing flat `roomBuildBaselineTicks`/`crewScalingFloor`; duration = baseline ÷ min(crew^exponent × toolMult × pmBonus, 1/crewScalingFloor)) | §4.5 |
| `site1.g2RowBreakerMW` / `site1.l1RowBreakerMW` | `20` / `30` (sized so 5×G2 = 20MW / 5×L1 = 30MW fit exactly; upgrade costs already exist from alpha as `site1.rowBreakerUpgradeCents`) | §3.5.1 |
| `move` | `{ crossSiteDurationMultiplier: 3, crossSiteFreightCentsPerRack: 120_000 }` | §3.3 (tunable) |
| `autoMaintenance` | `{ conditionThreshold: 70 }` | §3.10 (tunable) |
| `patterns.training` | 60-step sawtooth: `i => 0.25 + 0.75 * ((i % 20) / 19)` sampled i=0..59, 3dp ("sawtooth bursts to 100%") | §3.4 |
| `patterns.researchCpu` | 60-step near-flat: `i => 0.7 + 0.05 * Math.sin(2π·i/60)` 3dp (steady CPU research load) | §3.4 (shape tunable) |
| `anchorBoard` | `{ offerLagTicks: 259_200 (3 days, §2 round-7), offerTtlTicks: 172_800 }` | §2/§8.4 |
| `buyout` | `{ costMultipleOfDailyRevenue: 3, repPointsLost: 3 }` (moves buyout constants from contracts.ts into balance, wired by B4.1 — NOTE: these are deliberate Beta REBALANCES of the alpha's effective 1×-daily cost / 5-point rep loss, adjudicated post-B4.1-review; BI2 validates) | §3.7 (tunable) |

---

# Phase B0 — Hygiene + core scaffold (sequential, first)

### Task B0.1: Alpha follow-up hygiene

**Files:**
- Modify: `src/ui/boot.test.tsx` (the `<60s` visibilitychange negative test), `src/core/catchup.ts:143`, `tests/e2e/save-reload-catchup.spec.ts`
- Exemplars: the act()-wrapped positive test right above the negative one; `BALANCE.catchup.fineResolutionSeconds` in `src/core/balance.ts`

Closes the three testing items in `docs/superpowers/ALPHA-FOLLOWUPS.md` §Testing.

- [ ] **Step 1:** Wrap the `<60s` negative test's visibilitychange dispatch in `act()` (mirroring the positive test) so a deleted threshold guard would actually fail it. Run `npx vitest run src/ui/boot.test.tsx` — green (temporarily invert the threshold locally to confirm it goes red, then restore).
- [ ] **Step 2:** Replace `catchup.ts`'s literal `3600` fine-loop bound with `BALANCE.catchup.fineResolutionSeconds`. Run `npx vitest run src/core/catchup.test.ts tests/integration/catchup-perf.test.ts` — green.
- [ ] **Step 3:** Add an e2e case to `save-reload-catchup.spec.ts`: on the live page, `page.evaluate` sets `hyperscale.lastSeen` back 2h, overrides `document.visibilityState` to 'hidden' then 'visible' and dispatches `visibilitychange`; expect the away modal visible. Run `PW_CHANNEL=chrome npx playwright test` — all tests green.
- [ ] **Step 4:** Full suite + typecheck + lint. Commit `chore: close alpha follow-up hygiene items`.

### Task B0.2: Beta balance constants + save v2 + DR-payment economy scaffold

**Files:**
- Modify: `src/core/balance.ts`, `src/core/balance.test.ts`, `src/core/save.ts` (CURRENT_VERSION → 2), `src/core/domains/economy.ts` (economy region append + handler + `migrations[1]`), `src/core/domain-events.ts` (economy region), `src/core/selectors/economy.ts`
- Create: `src/core/save/__fixtures__/save-v1-minimal.json`
- Test: `src/core/balance.test.ts`, `src/core/save.test.ts`, `src/core/domains/economy.test.ts`

**Interfaces — Produces:**
```ts
// 1) Every table row above as BALANCE.* (frozen, tested literal-by-literal, alpha F5 style).
//    crewScalingExponent / site1.g2RowBreakerMW / site1.l1RowBreakerMW join EXISTING flat/site1 keys — no
//    duplication, no renames of the existing roomBuildBaselineTicks/crewScalingFloor/rowBreakerUpgradeCents.
// 2) CURRENT_VERSION = 2 in save.ts. migrate() already iterates DomainModule.migrations — no plumbing change.
// 3) Economy scaffold (owner-declared here so Track 2 can emit without touching the economy region):
//    EVENT_OWNER economy region append: 'economy.drPaymentEarned': 'economy'
//    domain-events.ts economy region: { kind: 'economy.drPaymentEarned'; siteId: SiteId; amountCents: number }
//    economy.applyEvent: credits cash + a NEW MonthlyPL required field drPaymentsCents (creditLiveMonth pattern).
//    economy module gains migrations: { 1: fn } — fills drPaymentsCents: 0 on the live month AND every
//    plHistory entry of a v1 save.
```

- [ ] **Step 1:** balance.test.ts first — one literal assertion per new key (both pattern arrays length-60, training peaks at 1.0 within each 20-step ramp, researchCpu within [0.65, 0.75]); red, implement, green.
- [ ] **Step 2:** Generate `save-v1-minimal.json` ONCE from the current v1 serializer (serialize `initialGameState(seed)` at version 1, prettified) and check it in. This fixture NEVER changes again — save.test.ts asserts it migrates+deserializes under v2 with `meta.saveVersion === 2`; any later task adding a required persisted field without a migration default breaks this test loudly.
- [ ] **Step 3:** economy.test.ts: drPaymentEarned credits cash exactly + drPaymentsCents P&L line; migration fills 0 on the fixture's plHistory entries and live month; red → implement (region append + handler + migration) → green.
- [ ] **Step 4:** Full gates. Commit `feat(core): beta balance constants, save v2, DR-payment scaffold`.

---

# Phase B1 — Parallel tracks (same ownership map as alpha; worktree agents; orchestrator merges)

**Dispatch gates** (B0 before everything; tasks sequential within each track as numbered):
- B1.1 → B4.1, B6.3
- B1.2 → B3.2, B6.1
- B3.1 → B6.2
- B3.2 → B6.1
- B3.3, B3.4, B4.2, B4.3 → B6.4
- B2.1, B2.2, B3.4 → B6.5
- B6.0 → B6.1, B6.2, B6.3, B6.4, B6.5 (design system first — every UI task builds on its tokens, naming layer, and styled primitives)
- all B-tracks → BI1 → BI2 → BI3

(No other cross-track edges. `economy.drPaymentEarned` needs no gate — B0.2 declared it. B4.4 tests P&L crediting with synthetic authorized spends; the real parts/DR paths are BI1's.)

## Track 1 — Facilities (assets, topology, verdigris)

### Task B1.1: Hardware generations + supersession (assets)

**Files:**
- Modify: `src/core/domains/assets.ts` (incl. `migrations[1]`), `src/core/selectors/assets.ts`, `src/core/domains/__fixtures__/assets.realistic.ts`, `src/core/new-game.ts` (unlockedTiers seed), EVENT_OWNER assets region (append)
- Test: `src/core/domains/assets.test.ts`, `src/core/selectors/assets.test.ts`
- Exemplars: assets' existing scheduledFailure/nextScheduledEventTick pattern

**Recorded decision (final):** all four tiers are PURCHASABLE from Beta start — `new-game.ts` seeds `unlockedTiers: ['AC1','G1','G2','L1']` (extends the alpha's affordability-not-mechanism ruling; §8.4's greedy bot "tried L1 every day" implies always-purchasable). Generation *launches* (BALANCE.generations.launches) are scheduled supersession events: at G2's launch tick, AC1+G1 become `superseded` (book value 50%→25%, §5.5); at L1's launch, G2 joins them. Launches populate the refresh queue (B6.3's saved view reads the superseded flag).

**Interfaces — Produces:**
```ts
// AssetsState addition: generationLaunches: { fired: HardwareTier[] };
// assets migrations[1]: fills generationLaunches: { fired: [] } AND widens unlockedTiers to all four on v1 saves.
// Supersession DERIVES from generationLaunches + tier — no per-asset flag.
// New selectors: selectSuperseded(s): RackId[]; selectTierSuperseded(s, tier: HardwareTier): boolean;
// selectBookValueCents behavior change: superseded ⇒ 25% (was always 50%).
// New event (assets region, consumer = assets itself): { kind: 'assets.generationLaunched'; tier: HardwareTier; atTick: number }
//   — handled as a no-op state stamp; UI notification derives from selectSuperseded deltas (B6.3). No new IncidentKind.
```

- [ ] **Step 1 (failing tests, named):** launch fires exactly once at `launches[0].atTick` (no re-fire); book value 50%→25% for AC1/G1 at G2 launch (boundary tick−1/tick); L1 launch supersedes G2; `nextScheduledEventTick` includes next unfired launch +1; catch-up across a launch boundary fires it (real `catchUp()` — exemplar `tests/integration/pairwise/economy-catchup.test.ts`); new-game seeds all 4 tiers; migration widens unlockedTiers + fills generationLaunches (canned v1 fixture).
- [ ] **Step 2:** Implement; update fixture. Full gates. Commit `feat(assets): hardware generation launches + supersession`.

### Task B1.2: Breaker/feed upgrades + tools ownership (topology + assets)

**Files:**
- Modify: `src/core/domains/topology.ts` (+2 actions), `src/core/domains/assets.ts` (+1 action: tool.purchase), ACTION_OWNER topology region (+2) and assets region (+1), `src/core/selectors/topology.ts`, `src/core/selectors/assets.ts` (+selectToolMultiplier)
- Test: `src/core/domains/topology.test.ts`, `src/core/domains/assets.test.ts`, `src/core/selectors/assets.test.ts`
- Exemplars: topology's existing action handlers; verdigris.purchaseTier's spend-emission pattern

**Interfaces — Produces:**
```ts
// Topology actions:
| { kind: 'row.upgradeBreaker'; rowId: RowId; level: 'g2' | 'l1' }   // sets breakerLimitMW to BALANCE.site1.g2RowBreakerMW / l1RowBreakerMW; cost = existing site1.rowBreakerUpgradeCents
| { kind: 'site.upgradeFeed'; siteId: SiteId }                        // +10MW; 1st $25k, 2nd $35k, max 2 (§3.5.1 — costs exist in site1.* from alpha)
// Assets action (assets owns tools — AssetsState.tools from alpha):
| { kind: 'tool.purchase'; siteId: SiteId; tool: keyof typeof BALANCE.tools }  // adds Tool, emits capex spend, rejects duplicates
// All three emit economy.spendRequested (category 'capex') on success, nothing on reject.
// New selectors: selectFeedUpgradeState(s, siteId): { purchased: 0|1|2; nextCostCents: number | null };
// selectToolMultiplier(s, siteId, payloadKind: WorkOrderPayload['kind']): number   // in selectors/assets.ts —
//   product of owned-tool multipliers whose appliesTo includes payloadKind; 1.0 baseline. B3.2 consumes this.
```

- [ ] **Step 1 (failing tests):** upgradeBreaker g2 on a 13MW row ⇒ 20MW + capex spend; l1 ⇒ 30; same-level re-upgrade rejected unchanged/no events; upgradeFeed 1st ⇒ 40MW + $25k, 2nd ⇒ 50MW + $35k, 3rd rejected; G2 rack purchase works via existing rack.purchase (one test: tier 'G2' emits the right capex); tool.purchase adds + spends + rejects duplicates; selectToolMultiplier composes multipliers for matching kinds only (diagnosticKit affects 'repair' not 'install').
- [ ] **Step 2:** Implement + region appends (own regions only). Full gates. Commit `feat(topology,assets): breaker/feed upgrades + purchasable tools`.

## Track 2 — Environment (power, thermal)

### Task B2.1: Time-of-day pricing (power)

**Files:**
- Modify: `src/core/domains/power.ts`, `src/core/selectors/power.ts` (+`selectCurrentRateCentsPerMWh(s, tick): number`)
- Test: `src/core/domains/power.test.ts`
- Exemplars: power's exact-aggregate billing + advanceContinuous cycle math

**Semantics:** rate(tick) = base $80/MWh × todMultiplier(hourOfDay(tick)) per BALANCE.tod. Billing uses rate(tick) per tick; `advanceContinuous` stays EXACT — the 60-tick placement pattern cycle and 86400-tick rate cycle are both periodic; integrate piecewise over band boundaries, never averaged.

- [ ] **Step 1 (failing tests):** rate boundaries (13:59:59 ⇒ 1.0×, 14:00:00 ⇒ 1.35×, 19:59:59 ⇒ 1.35×, 20:00:00 ⇒ 1.0×, midnight ⇒ 0.8×); coarse≡fine to the cent across a span crossing all three bands (86400 fine ticks vs one advanceContinuous call — the load-bearing test); catch-up across band boundaries exact (real catchUp()).
- [ ] **Step 2:** Implement. Full gates (catchup-perf <2s — piecewise integration is O(bands), not O(ticks)). Commit `feat(power): time-of-day pricing with exact aggregates`.

### Task B2.2: Demand response (power)

**Files:**
- Modify: `src/core/domains/power.ts` (DR scheduling/state — `PowerState.drCurtailment: never[]` widens to `DrInterval[]`; v1's `[]` deserializes valid, NO migration needed), `src/core/selectors/power.ts` (selectDrIntervals goes real)
- Test: `src/core/domains/power.test.ts`, extend `tests/integration/pairwise/power-contracts.sla.test.ts`
- Exemplars: brownout scheduling/pairing; contracts' DR-exempt classifier (already consumes `selectDrIntervals` against today's empty list)

**Interfaces — Produces:**
```ts
export interface DrInterval { id: string; siteId: SiteId; startTick: number; durationTicks: number; curtailFraction: number; paymentCentsPerMWhAvoided: number; }
// Scheduling: hashed — hashRoll(seed, siteId, 'dr-schedule', epoch) over BALANCE.dr.meanIntervalTicks, honoring
//   minLeadTicks (≥1h telegraphed; stored ahead so UI can warn). Intervals never overlap per site.
// During an active interval: placement draw scales by (1 − curtailFraction); suspended placements' outage
//   intervals open with slaExempt: true (contracts' classifier already handles exempt intervals).
// At interval END, power emits economy.drPaymentEarned (DECLARED+HANDLED by B0.2 — emit only, never touch the
//   economy region): amountCents = avoided MWh (curtailFraction × Σ draw that would have run) ×
//   paymentCentsPerMWhAvoided — same exact-aggregate math as billing.
// nextScheduledEventTick includes interval start AND end (+1 convention).
```

- [ ] **Step 1 (failing tests):** deterministic schedule per seed; no per-site overlap + minLeadTicks honored; draw scales and outages open slaExempt during an interval (pairwise extension: an SLA-clean contract stays clean through a DR interval but breaches through an equal-length breaker trip); payment event fires once at interval end with exact avoided-MWh math (coarse≡fine); nextScheduledEventTick covers start and end; catch-up across a whole interval yields identical cash to fine ticking (real catchUp() — B0.2's handler credits it).
- [ ] **Step 2:** Implement. Full gates. Commit `feat(power): demand response intervals, SLA-exempt, paid curtailment`.

### Task B2.3: Orchestration staggered breaker auto-restart (power)

**Files:**
- Modify: `src/core/domains/power.ts`
- Test: `src/core/domains/power.test.ts`
- Exemplars: breaker.reset applyAction's projected-surge check + resolve/reopen event pairing

**Semantics (§3.4/§3.10, closes the alpha's recorded deferral):** when a row's breaker is tripped AND the site's verdigris tier ≥3 (via `ctx.selectors.verdigris.selectAutomationEnabled`), power.tick restarts placements one per `BALANCE.surge.durationTicks` window (staggered so projected surge never exceeds the limit), emitting the same `power.breakerReset` + `incident.resolved` pair as a manual reset when the row is fully restored.

- [ ] **Step 1 (failing tests):** tier <3 ⇒ tripped row stays tripped; tier 3 ⇒ restart begins next tick, one placement per surge window, row draw never exceeds limit during recovery (property test over the fixture row); resolve pair emitted exactly once at full restore; works through catch-up (real catchUp() with tripped row + tier-3 site).
- [ ] **Step 2:** Implement. Full gates. Commit `feat(power): orchestration staggered auto-restart`.

## Track 3 — Labor (workforce, construction)

### Task B3.1: Construction goes real

**Files:**
- Modify: `src/core/domains/construction.ts` (gains the real `constructionRealModule` — state/types already live here; add `migrations[1]` filling `status` on any v1 builds), `src/core/reducer.ts` (repoint the registry import from `constructionStubModule` to `constructionRealModule`), `src/core/selectors/construction.ts` (fill signatures: `selectActiveBuilds(s): Build[]`, `selectBuildProgress(s, buildId): number`)
- Delete: `src/core/domains/construction.stub.ts` (the module reducer.ts registers today — the swap removes it)
- Test: `src/core/domains/construction.test.ts`, `tests/integration/pairwise/construction-topology.build.test.ts` (NEW — the pair deferred from alpha's I1)
- Exemplars: any real domain module for the DomainModule shape (workforce.ts); reducer.ts's registry for what to repoint

**Interfaces — Produces:**
```ts
// Wiring (arch §2.10 construction row, verbatim): workforce 'construction' work orders emit
// construction.laborContributed (already in the vocabulary, owned by construction); construction.applyEvent
// accrues laborTicksContributed; construction.tick decides completion and emits construction.completed
// (owned by topology from alpha — flips the room active).
// Build creation: NO topology change and NO new event — construction.tick observes topology via
// ctx.selectors.topology (prevState read): any underConstruction room with no Build gets one created,
// id `build-<roomId>`, on the tick AFTER room.build (the established next-tick poll pattern; deterministic).
// This keeps topology.ts untouched (Track 1's file) and all region appends in-track.
// Duration: requiredEffectiveTicks = BALANCE.roomBuildBaselineTicks ÷ min(crew^BALANCE.crewScalingExponent
//   × toolMult × pmBonus, 1/BALANCE.crewScalingFloor)  — flat balance keys (roomBuildBaselineTicks and
//   crewScalingFloor exist from alpha; exponent lands in B0.2).
// ConstructionState.builds gains status: 'inProgress' | 'complete'.
// Crew = count of staff concurrently assigned construction orders for this build; the UI (B6.2) enqueues N
//   construction work orders (crew size = orders queued).
```

- [ ] **Step 1 (failing tests):** construction.tick creates the Build (id `build-<roomId>`) on the tick after a room goes underConstruction, exactly once; laborContributed accrues; completion at the crew-adjusted threshold — 1 founder at baseline ⇒ exactly baselineTicks of labor; 4 crew ⇒ duration × 4^−0.6 bounded by the floor (curve tests incl. clamp, §4.5); construction.completed flips the room active end-to-end through the REAL pipeline (the new pairwise file: room.build → enqueue construction orders → staff work → room active); a build started before catchUp completes during it (design §2's flagship offline beat — real catchUp()); nextScheduledEventTick returns projected completion +1; no-crew build makes no progress; migration fills status on the canned fixture.
- [ ] **Step 2:** Implement, delete the stub, repoint the registry. Full gates. Commit `feat(construction): real build lifecycle with crew scaling`.

### Task B3.2: Hiring, skill growth, roles (workforce)

**Files:**
- Modify: `src/core/domains/workforce.ts` (staff.hire real + roles; SKILL_RATE module constant deleted — reads `BALANCE.skills.rateByLevel`; `migrations[1]` filling `jobsCompleted: 0` + `role`), `src/core/selectors/workforce.ts` (+`selectStaffBySite`)
- Test: `src/core/domains/workforce.test.ts`
- Exemplars: existing claiming/requiredTicks logic

**Interfaces — Produces:**
```ts
// staff.hire gains roles: { kind: 'staff.hire'; siteId: SiteId; role: 'technician' | 'electrician' | 'pm' }
//   (network tech folds into technician until 1.0, §4.1). Emits economy.spendRequested capex (hireCents by role:
//   technician cost = existing alpha constant; electrician/pm from BALANCE.electrician/pm).
// StaffMember gains: jobsCompleted: number; role: StaffRole. Skill: level = min(3, 1 + floor(jobsCompleted / BALANCE.skills.jobsPerLevel)).
// Role rules: electricalFitOut orders claimable only by electricians or the founder; PMs never claim — each PM at
//   a site adds BALANCE.pm.extraConcurrentJobs to every staff member's concurrent capacity (base 1) and multiplies
//   all job progress at the site by pm.siteSpeedBonus.
// requiredTicks = laborHours[kind]×3600 ÷ (rateByLevel[skill] × toolMult × pmBonus), where
//   toolMult = ctx.selectors.assets selectToolMultiplier (from B1.2 — dispatch-gated before this task).
// Salaries: economy already posts roster salaries; new roles carry their salaryPerDayCents.
```

- [ ] **Step 1 (failing tests):** hire adds staff with role + per-role capex spend; jobsCompleted increments on completion, level flips at exactly 12/24 (boundary); electrician-only claiming for electricalFitOut (founder eligible); PM concurrency (one tech claims 2 jobs when a PM is on site) + speed bonus; requiredTicks composes rate × tool × pm; migration fills jobsCompleted/role on v1 founders (canned fixture).
- [ ] **Step 2:** Implement. Full gates. Commit `feat(workforce): hiring, skill growth, roles`.

### Task B3.3: Contractor fallback + auto-escalation (workforce)

**Files:**
- Modify: `src/core/domains/workforce.ts` (extend `migrations[1]`), `src/core/selectors/workforce.ts` (+`selectContractorPolicy`), ACTION_OWNER workforce region (+2)
- Test: `src/core/domains/workforce.test.ts`

**Interfaces — Produces:**
```ts
// Actions: { kind: 'job.assignContractor'; jobId: JobId }
//          { kind: 'contractor.setAutoEscalate'; category: EnvelopeCategory; enabled: boolean }
// WorkforceState gains: contractorAutoEscalate: Record<EnvelopeCategory, boolean> (migration: all false, §4.4/§4.7).
// WorkOrder gains: contractor: boolean (migration default false).
// Contractor jobs: cost = base job cost × BALANCE.contractor.costMultiplier, progress × speedMultiplier, no claim
//   needed (progresses unclaimed). Spend uses the normal spendRequested handshake with category 'contractors' —
//   the DEDICATED EnvelopeCategory that already exists (arch §2.9, economy.ts) — so contractor fees gate against
//   their own envelope/offline hard-cap, never the in-house job category's.
// Auto-escalation (workforce.tick, depth-1): a job unclaimed > 2h game time with its category enabled converts to
//   contractor (emitting the spend request) — deterministic threshold, no roll. ("Category" here = the job's own
//   envelope category, which is what the toggle keys on; the resulting spend is 'contractors'.)
```

- [ ] **Step 1 (failing tests):** manual assignContractor converts + emits spend with category 'contractors' at the multiplied amount; contractor job progresses unclaimed at 0.6×; rejected spend (offline over the contractors cap) leaves it blocked like staff-costed jobs; auto-escalation fires only when that job-category's toggle is enabled and only past 2h (boundary); never escalates claimed jobs; migration fills both new fields.
- [ ] **Step 2:** Implement. Full gates. Commit `feat(workforce): contractor fallback + envelope-capped auto-escalation`.

### Task B3.4: Spare parts (§4.4, workforce)

**Files:**
- Modify: `src/core/domains/workforce.ts` (parts are labor consumables — workforce owns them; extend `migrations[1]`), `src/core/selectors/workforce.ts` (+`selectPartsStock(s, siteId)`, `selectPendingPartsOrders(s, siteId)`), ACTION_OWNER workforce region (+2)
- Test: `src/core/domains/workforce.test.ts`
- Exemplars: the spendAuth handshake; dueAtTick/nextScheduledEventTick conventions

**Interfaces — Produces:**
```ts
export interface PartsDepot { stock: number; pending: { qty: number; arrivesAtTick: number }[]; autoRestock: boolean; restockThreshold: number; }
// WorkforceState gains parts: Record<SiteId, PartsDepot>. Migration seeds EVERY site in the save's topology with
//   { stock: BALANCE.parts.orderBatch, pending: [], autoRestock: false, restockThreshold: BALANCE.parts.defaultRestockThreshold }
//   so v1 saves don't strand mid-repair jobs.
// Actions: { kind: 'parts.order'; siteId: SiteId; qty: number }
//          { kind: 'parts.setAutoRestock'; siteId: SiteId; enabled: boolean; threshold?: number }
// parts.order emits TWO spendRequested: { category: 'repairs', amountCents: qty × unitCostCents } and
//   { category: 'freight', amountCents: round(qty × unitCostCents × freightFeeFraction) }. Delivery
//   arrivesAtTick = now + freightTicks; nextScheduledEventTick includes arrivals (+1).
// Repair orders: claimable requires stock ≥1 (WorkOrder gains partsBlocked: boolean, derived each tick; migration
//   default false); 1 part consumed at completion. Contractor repairs consume NO site parts (§4.4: premium includes parts).
// Auto-restock (tick, depth-1): stock < threshold && autoRestock && no pending ⇒ emit the order — envelope-capped
//   via the normal offline hard-cap path (§4.4), at most one request per tick.
```

- [ ] **Step 1 (failing tests):** repair blocked at stock 0, claimable at 1; consumption exactly at completion; contractor repair ignores stock; order emits both spend lines and arrival restocks after exactly freightTicks (real catchUp() across arrival); auto-restock fires at threshold−1 only when enabled and nothing pending (no double-orders); offline auto-restock over the repairs cap is rejected and retried when under (one request per tick max); migration seeds depots for the fixture's sites.
- [ ] **Step 2:** Implement. Full gates. Commit `feat(workforce): spare parts inventory, freight orders, auto-restock`.

### Task B3.5: Orchestration auto-maintenance (workforce)

**Files:**
- Modify: `src/core/domains/workforce.ts`
- Test: `src/core/domains/workforce.test.ts`
- Exemplars: B3.3's deterministic tick trigger

**Semantics (§3.10):** at verdigris tier ≥3, workforce.tick auto-enqueues maintenance orders for any rack OR cooling unit (explicitly incl. cooling, §3.5) with condition < `BALANCE.autoMaintenance.conditionThreshold` and no open maintenance/repair order — envelope-capped via the normal handshake, deterministic, at most one enqueue per asset per tick.

- [ ] **Step 1 (failing tests):** tier <3 never auto-enqueues; tier 3 enqueues at condition 69 not 70 (boundary); cooling units included; no duplicate while an order is open; spend gate applies offline.
- [ ] **Step 2:** Implement. Full gates. Commit `feat(workforce): orchestration auto-maintenance`.

### Task B3.6: Full-scope rack moves (§3.3, workforce)

**Files:**
- Modify: `src/core/domains/workforce.ts` (move-payload enqueue/duration/completion paths differentiate scope)
- Test: `src/core/domains/workforce.test.ts`
- Exemplars: the existing move payload handling (today all scopes are treated identically — that's the gap, per §9.2)

**Semantics:** a move order with `scope: 'crossSite'` gets duration × `BALANCE.move.crossSiteDurationMultiplier` and, at enqueue, emits `economy.spendRequested { category: 'freight', amountCents: BALANCE.move.crossSiteFreightCentsPerRack }`; a rejected spend blocks the order (spendAuth pattern). inRoom/crossRoom stay free and fast (unchanged). UI-unreachable until 1.0 (single site — no reachable cross-site target), but the mechanics are real and tested, same pattern as other gated-real features.

- [ ] **Step 1 (failing tests):** crossSite duration = base × 3 (inRoom/crossRoom unchanged); freight spend emitted at enqueue with the exact amount; spend rejection blocks the order, authorization unblocks; completion relocates the rack identically to alpha behavior.
- [ ] **Step 2:** Implement. Full gates. Commit `feat(workforce): cross-site move mechanics (freight + duration)`.

## Track 4 — Demand & Money (contracts, economy)

### Task B4.1: Training + Research-CPU archetypes, tier-led demand, buyout formalization (contracts)

**Files:**
- Modify: `src/core/domains/contracts.ts` (board generation includes new archetypes/tiers; buyout module constants deleted — read `BALANCE.buyout`), `src/core/selectors/contracts.ts` (draw/revenue selectors handle new archetypes)
- Test: `src/core/domains/contracts.test.ts`, `src/core/selectors/contracts.test.ts`
- Exemplars: existing board generation + legality checks

**Semantics (§3.7):** Training = always GPU-class, G1+ legal, fixed-term, multiplier = inference-at-tier × (1 + BALANCE.trainingPremium — EXISTS from alpha, 0.125); Research-CPU = always CPU-class, AC1+ legal, fixed-term, multiplier = cpuClassAtAC1; patterns from BALANCE.patterns.training / .researchCpu (B0.2). Boards mix all 4 archetypes (hashed selection). **Tier-ceiling rule (recorded):** offers demand at most (highest tier the player OWNS) + 1 — demand leads supply by one tier, keeping upgrade pull real. Buyout: relocate T4.2's module constants to `BALANCE.buyout` (values unchanged; contracts reads balance).

- [ ] **Step 1 (failing tests):** training legality (G1+ only, gpu), researchCpu (AC1+, cpu); multipliers exact (training@G2 = 2.2 × 1.125); patterns route to the right arrays; board generates all archetypes deterministically under the tier-ceiling rule (fleet maxing at G1 ⇒ offers up to G2, never L1); fixed-term expiry honored; buyout math unchanged after relocation (existing tests keep passing against BALANCE.buyout).
- [ ] **Step 2:** Implement. Full gates. Commit `feat(contracts): training + research-cpu archetypes, tier-led demand`.

### Task B4.2: Anchor board generation (contracts)

**Files:**
- Modify: `src/core/domains/contracts.ts` (+`migrations[1]`), `src/core/selectors/contracts.ts` (+`selectAnchorOffer(s, siteId): Offer | null`)
- Test: `src/core/domains/contracts.test.ts`
- Exemplars: existing board refresh + anchor.sign/renew logic (real from alpha — only offer GENERATION is missing)

**Semantics (§5.1/§2 round-7):** when a site crosses 3★ AND has ≥2 dedicated-capable racks at its top owned tier (G1+), the board surfaces ONE anchor offer after `BALANCE.anchorBoard.offerLagTicks`, TTL `offerTtlTicks`, regenerating on the same lag if it expires unsigned while still eligible. `ContractsState` gains `anchorOfferState: Record<SiteId, { eligibleSinceTick: number | null; offeredAtTick: number | null }>` (migration: `{}`).

- [ ] **Step 1 (failing tests):** eligibility boundary (repPoints 54/55, 1 vs 2 qualifying racks); offer appears exactly lag ticks after eligibility, flagged `anchor: true`, sized 2 racks at top tier; no offer while one anchor is signed (single-slot rule); expiry regenerates after another lag; catch-up across the lag surfaces it (real catchUp()); migration fills anchorOfferState on the canned fixture.
- [ ] **Step 2:** Implement. Full gates. Commit `feat(contracts): anchor offers surface at eligibility + 3-day lag`.

### Task B4.3: Orchestration auto-assign (contracts)

**Files:**
- Modify: `src/core/domains/contracts.ts`, `src/core/selectors/contracts.ts` (+`selectAssignmentSuggestion(s, contractId): RackId | null`)
- Test: `src/core/domains/contracts.test.ts`

**Semantics (§3.10 Beta scope — auto-assign, NOT 1.0's Fleet-Command auto-router):** at verdigris tier ≥3, contracts.tick auto-assigns each accepted-but-unplaced non-anchor contract to the best legal rack (deterministic ranking: most free compute slots, then lowest current draw share, then rack id), one contract per tick. Anchors categorically excluded (§5.1). `selectAssignmentSuggestion` exposes the same ranking for the UI at any tier.

- [ ] **Step 1 (failing tests):** tier <3 never auto-assigns; tier 3 assigns to the deterministic best rack (3-candidate fixture proves the ranking order); anchors never auto-assign at any tier; illegal-tier contracts stay unassigned; suggestion selector matches what auto-assign would pick.
- [ ] **Step 2:** Implement. Full gates. Commit `feat(contracts): orchestration auto-assign with anchor exclusion`.

### Task B4.4: Economy P&L crediting verification (economy)

**Files:**
- Modify: `src/core/domains/economy.ts` (only if a crediting gap is found — MonthlyPL's contractorCents/freightCents/repairsCents fields EXIST from alpha; drPaymentsCents landed in B0.2)
- Test: `src/core/domains/economy.test.ts`
- Exemplars: creditLiveMonth; the authorization-time category routing

**Semantics:** verification task with teeth — proves (with synthetic authorized spends, no cross-track dependency) that category 'contractors' posts to contractorCents, 'freight' to freightCents, 'repairs' to repairsCents at authorization, and that drPaymentEarned (B0.2) credits during catch-up too. Any silent-drop found (a category authorized but never credited to its P&L line) is fixed here.

**Added scope (B2.1 finding, orchestrator-assigned):** economy.ts's `tickPowerCostCents` independently reimplements power cost at the FLAT rate (pre-existing duplication documented in the alpha's task-T4.3 report), so player cash charges ignore B2.1's time-of-day pricing. Fix here: economy consumes power's band-aware billed aggregate (via ctx.selectors.power / the billed-cents delta — study how power exposes it) instead of recomputing; add a coarse≡fine CASH test across all three rate bands proving the player's wallet actually pays peak prices. This is the difference between time-of-day pricing existing and mattering.

- [ ] **Step 1 (failing-or-green tests):** one test per category → P&L line mapping with exact amounts; drPaymentEarned during real catchUp() credits cash + line; spendThisMonthCents and the P&L line agree per category.
- [ ] **Step 2:** Fix any gap the tests expose. Full gates. Commit `test(economy): P&L category crediting verified (+fixes)`.

## Track 6 — Presentation

### Task B6.0: Design system + human-facing naming layer (added after owner review of the live alpha UI — gates every other B6 task)

**Files:**
- Create: `src/ui/format.ts` (display-copy layer), `src/ui/tokens.css` (design tokens)
- Modify: `src/ui/App.css` (layout/list/control styling on the tokens), `src/ui/AlertFeed.tsx` (event copy via format.ts), `src/ui/ContractBoard.tsx` (offer cards, no raw IDs), `src/ui/NowPanel.tsx` (fix the bare-`0` conditional-render leak; empty states), `src/scene/renderer.ts` + `src/ui/RoomScene.tsx` (scene art pass), `src/ui/AssetLedger.tsx`/`src/ui/WorkOrderPanel.tsx`/`src/ui/StatsBar.tsx`/`src/ui/MonitoringPanel.tsx`/`src/ui/SitePanel.tsx` (apply tokens + display copy)
- Test: `src/ui/format.test.ts`, extend every touched panel's test file
- Exemplars: the verdigris brand tokens in the design spec (§6 visual identity); existing `vg-mono` convention

**Why (recorded):** the shipped alpha UI renders machine IDs (`site-pdx-1-room-1-row-1-slot-2`, `contract-offer-site-pdx-1-12-0`), raw event-kind strings in the alert feed, DOM label boxes instead of scene art, default browser controls, and a stray `0` — because the alpha plan specified behavior contracts only. This task is the visual/copy foundation; the owner reviewed the live page and rejected it.

**Semantics:**
- `tokens.css`: verdigris palette, type scale (Inter/Lato/JetBrains Mono roles per the design spec), spacing/radius/elevation scale, status colors (ok/warn/critical/info) as CSS custom properties. All panel CSS consumes tokens — no ad-hoc hex values.
- `format.ts`: pure functions, selector-style signatures, covering every entity and event the UI renders: `rackLabel` ("Rack A1"), `slotLabel` ("Row 1 · Slot 2"), `roomLabel` ("Starter Room"), `offerLabel` ("Inference — 2 racks · 14 days"), `contractLabel`, `incidentCopy`, `eventCopy` ("Room 1 over temperature"), `moneyFmt`, `durationFmt`. UI components render ONLY these, never raw IDs.
- **The no-machine-IDs gate (enforceable):** a new test renders every panel against the midgame fixture and asserts the document text matches no machine-ID pattern (`/site-pdx|contract-offer|rack-ac1|-row-\d|-slot-\d|\w+\.\w+Entered/`). This test is the reason the regression can't return.
- Scene art pass: racks drawn as status-colored canvas shapes (condition/assignment/incident states) in a room outline with hover/selected affordances; DOM overlay used only for the hover label (human copy). No wrapped-ID boxes.
- Bare-`0` fix: the NowPanel numeric `&&` leak becomes a proper conditional; add the regression assertion.
- Empty states for every list (board, alerts, work orders, ledger) with quiet helper copy; styled select/button primitives shared across panels.

- [ ] **Step 1 (failing tests):** format.ts unit tests (each label fn, exact copy); the no-machine-IDs gate test (red against current UI); NowPanel bare-0 regression; per-panel copy assertions replacing any test that asserted raw IDs as display text (testids stay stable — behavior tests untouched).
- [ ] **Step 2:** Implement tokens → format layer → panel restyle → scene pass. Full gates + all existing UI behavior tests still green.
- [ ] **Step 3:** Visual acceptance: screenshot the running local preview at 1440/1024/768 widths (Playwright screenshots are fine); attach to the task report for orchestrator review against the tokens. Commit `feat(ui): design system, naming layer, scene art pass`.

### Task B6.1: Hiring UI + tools shop (StaffPanel live)

**Files:**
- Modify: `src/ui/StaffPanel.tsx` (roster + hire controls), `src/ui/disclosure.ts` (replace the showStaffPanel predicate BODY — it's a derived predicate, not a flag: Beta shows the tab from game start since hiring is now a day-1 capability; §6.1's "appears at first-hire" described the alpha's no-hiring world), `src/ui/App.tsx` (ToolsPanel entry)
- Create: `src/ui/ToolsPanel.tsx`
- Test: `src/ui/StaffPanel.test.tsx`, `src/ui/ToolsPanel.test.tsx`
- Exemplars: MonitoringPanel (affordability-gated purchase buttons + handler re-check pattern — copy it exactly)

- [ ] **Step 1 (failing tests):** hire buttons per role with costs, affordability-gated, dispatching exact staff.hire actions (panel-local keyboard tests, Enter+Space); roster shows role/skill/salary/jobsCompleted progress-to-next-level; ToolsPanel lists the 4 catalog tools with owned-state, purchase dispatches B1.2's tool.purchase, affordability + already-owned gating; StaffPanel tab visible on a fresh game.
- [ ] **Step 2:** Implement. Full gates. Commit `feat(ui): hiring + tools shop`.

### Task B6.2: Room acquisition + construction UI

**Files:**
- Modify: `src/ui/SitePanel.tsx` (add-room entry), `src/ui/RoomTable.tsx` + `src/scene/renderer.ts` (build-progress via SceneEntity.progress — renderer support exists), `src/ui/WorkOrderPanel.tsx` (construction orders visible — verify only)
- Create: `src/ui/RoomAcquisitionDialog.tsx`
- Test: `src/ui/RoomAcquisitionDialog.test.tsx` + renderer test additions
- Exemplars: SettingsPanel's two-step confirm; RoomScene's selector-driven scene building

**Semantics (§5.2):** the dialog compares Lease ($150/day, instant) / Buy ($27k, instant, no rent) / Build ($16k + timer) with payback copy (lease-vs-buy breakeven ≈ 180 days; build shows its crew-dependent timer). Dispatches room.lease / room.purchase / room.build. After room.build, the dialog prompts crew assignment (enqueues the chosen N construction work orders via job.enqueue).

- [ ] **Step 1 (failing tests):** all three options dispatch exact actions with affordability gating; payback copy present; build flow enqueues N construction orders targeting the new build; scene/table show progress for underConstruction rooms (buildScene emits a progress entity from selectBuildProgress); construction orders appear in WorkOrderPanel.
- [ ] **Step 2:** Implement. Full gates. Commit `feat(ui): room acquisition dialog + construction visibility`.

### Task B6.3: Refresh queue + generation notifications

**Files:**
- Modify: `src/ui/AssetLedger.tsx` (saved view "Refresh queue" = superseded assets; bulk Resell at 25% book), `src/ui/NowPanel.tsx` (refresh-queue count item), `src/ui/disclosure.ts` (showRefreshQueue predicate: any launch fired), `src/ui/AlertFeed.tsx` (launch notice from selectSuperseded delta, debounced)
- Test: extend the three panels' test files
- Exemplars: AssetLedger's type filter + bulk repair; NowPanel's absent-item pattern

- [ ] **Step 1 (failing tests):** refresh view lists exactly superseded assets with 25% book values; NowPanel refresh item ABSENT before any launch, PRESENT with count after (§6.6 "absent, not zeroed"); AlertFeed launch notice fires once (debounced); bulk resell dispatches with superseded prices.
- [ ] **Step 2:** Implement. Full gates. Commit `feat(ui): refresh queue view + generation launch surfacing`.

### Task B6.4: Orchestration purchases, automation toggles, anchor signing

**Files:**
- Modify: `src/ui/MonitoringPanel.tsx` (Buy Orchestration $45,000, tier 2→3, existing gating pattern; tier-3 automation toggles: parts auto-restock per site, contractor auto-escalate per category), `src/ui/ContractBoard.tsx` (anchor offer card with Premium/Standard variant choice → anchor.sign; renewal prompt → anchor.renew; assignment-suggestion chip from selectAssignmentSuggestion)
- Test: extend both test files
- Exemplars: MonitoringPanel's purchase pattern; ContractBoard's accept flow

- [ ] **Step 1 (failing tests):** Orchestration purchase (only at tier 2, $45k affordability, exact dispatch); toggles dispatch parts.setAutoRestock / contractor.setAutoEscalate and reflect state; anchor card renders only for anchor:true offers, BOTH variant buttons dispatch anchor.sign with the chosen variant (keyboard paths); renewal button appears only when rep tier > stored anchorBonusStars AND pair tier qualifies (both gates), dispatches anchor.renew; suggestion chip renders the suggested rack.
- [ ] **Step 2:** Implement. Full gates. Commit `feat(ui): orchestration purchases, automation toggles, anchor signing`.

### Task B6.5: DR/pricing surfaces + parts panel

**Files:**
- Modify: `src/ui/StatsBar.tsx` (current $/MWh chip with band state), `src/ui/AlertFeed.tsx` (upcoming-DR warning — "telegraphed", §3.4), `src/ui/NowPanel.tsx` (parts stockout / pending-order items)
- Create: `src/ui/PartsPanel.tsx` (per-site stock, pending orders with ETA, order button, auto-restock toggle + threshold)
- Test: the four files' tests
- Exemplars: NowPanel sections; MonitoringPanel purchase gating; StatsBar's vg-mono chips

- [ ] **Step 1 (failing tests):** rate chip shows the active band's rate (mono class, band-boundary test); scheduled-DR warning appears ≥1h before start and during (curtail % + payment note); PartsPanel order dispatches parts.order with qty, toggle dispatches parts.setAutoRestock, stock/ETA render; NowPanel stockout item appears only when a repair is partsBlocked.
- [ ] **Step 2:** Implement. Full gates. Commit `feat(ui): pricing/DR surfaces + parts management`.

---

# Phase BI — Integration, balance, ship

### Task BI0: nextScheduledEventTick(now) contract widening (added from B2.2's discovery — sequential, orchestrator-checkout, BEFORE BI1)

**Files:** `src/core/domain-module.ts`, `src/core/catchup.ts`, every `src/core/domains/*.ts` with a real nextScheduledEventTick, their tests.

**Why (recorded):** the shared `nextScheduledEventTick(state): number | null` single-Math.min contract lets an already-elapsed-but-never-invalidated candidate (today: a continuously-drawing placement's SurgeWindow at startedAtTick + SURGE_DURATION_TICKS, a pre-existing alpha flaw B2.2's investigation surfaced) permanently win a domain's internal min, masking that domain's ENTIRE contribution to catch-up scheduling. Bounded impact today (contracts' unconditional 1800-tick board refresh backstops power's candidates; B2.2's payment math stays exact regardless of when it fires), but structurally wrong and it forced B2.2 into an end-only-candidate workaround.

**Semantics:** widen to `nextScheduledEventTick(state, now: number): number | null` — each domain filters its own candidates to `> now` before its min (so stale candidates can't mask live ones); catchup passes its `from`; B2.2's DR interval reverts to reporting BOTH start and end candidates (removing the workaround + its comment); power's surge candidates filter naturally. Regression tests: the surge-masking scenario (continuous placement past SURGE_DURATION_TICKS + a pending DR end ⇒ DR end is still returned); DR start candidate wakes catch-up at interval start again.

**Added scope (B4.4 review finding):** extract power's billing math (tod segments, DR split, jitter, cycles+remainder integration) into exported pure helpers OWNED by domains/power.ts, and make `selectors/power.ts`'s `selectExactPowerCostCentsForRange` consume them instead of its current line-identical reimplementation (drift risk: nothing enforces lockstep today). Add a property test pinning selector≡domain agreement across a span set covering band edges, DR overlaps, and cycle remainders. Also review whether manual breaker.reset's DR-scaled admission projection should align with B2.3's unscaled-conservative choice (deferred finding from B2.3's review) — one decision, documented either way.

- [ ] Steps: failing tests → mechanical widening across domains → gates → commit `refactor(core): nextScheduledEventTick takes now, stale candidates can't mask`.

### Task BI1: Beta pairwise + level-2 extensions

**Files:**
- Create under `tests/integration/pairwise/` (convention `domainA-domainB.aspect.test.ts`): `workforce-economy.parts.test.ts` (stockout→order→freight→arrival→repair unblocks, through real catchUp), `power-contracts.dr.test.ts` (curtail→exempt outage→payment→P&L, asserting economy lines too), `assets-contracts.generations.test.ts` (launch→superseded book value→refresh resell; tier-led offers), `verdigris-workforce.orchestration.test.ts` (auto-maintenance + auto-escalation through real settle at tier 3)
- Verify: `construction-topology.build.test.ts` (landed in B3.1)
- Extend: `tests/integration/replay.test.ts` (script gains hires/builds/parts/DR spans), `tests/integration/save-roundtrip.test.ts` (v2 fields), `tests/integration/tick-pipeline.test.ts` (Beta-midgame invariants: parts stock ≥0; no build progress without labor; DR intervals disjoint per site)
- Exemplars: every existing pairwise file

- [ ] **Steps:** write red where behavior is missing → fix owning domains (findings loop) → green → commit `test(integration): beta pairwise + invariant extensions`.
- [ ] **Added scope (recurring flake, 3 sightings during Beta waves):** a single-test transient failure appears in ~1-in-3 FULL-suite runs and never reproduces in isolation — best identification so far is `tests/integration/tick-pipeline.test.ts`'s 6h-simulation case timing out under parallel worker load (B6.1's reviewer isolated one occurrence to exactly that). Diagnose properly (run the full suite with `--reporter=verbose` a few times to capture the failing test's identity and failure mode), then fix the root cause (likely: an explicit per-test timeout budget for the long-sim cases, or pool isolation for the heavy integration files — NOT a blind global timeout bump). The suite must survive 5 consecutive full runs clean before BI1 closes.

### Task BI2: Balance pass — the saturation window + un-gated manifest rows

**Files:**
- Modify: `src/core/balance.ts` ONLY (plus manifest + policy files under `tests/balance-sim/`)
- Test: `tests/balance-sim/**`

The alpha's parked Finding 3 becomes this task's exit criterion. Policies extend to Beta actions (hire day 3/15 per design §2's curve, G1→G2 swaps at the wall, parts/EV2/Signals per fixed-queue). **Primary tuning levers, per the manifest's own root-cause note:** the site-1 row/floor-position ceiling (`BALANCE.site1.floorPositions`, row-opening/fit-out costs) and capital-accumulation pacing — the fleet plateaus at the floor ceiling late; board-offer mechanics are the SECONDARY lever. Un-gate and make pass (manifest row IDs verbatim from `tests/assertions/manifest.md`; filenames per its table — e.g. `tier-window-organic-g2-l1.test.ts`, `anchor-renewal-reachable-organically.test.ts`): saturation-day-bound (day 14–18 greedy / +3 fixed-queue — THE target), the G2/L1 organic tier-window rows, the anchor beat rows (3★ day 12–15, signed +3 lag; slot fill; organic renewal), no-beat-gap >5–6 days over day 0–22 (§8.4), first-hour (extends through hire day 3–4). Update every affected manifest row with observed values. **Honesty rule:** a window unreachable by tuning balance.ts alone is a FINDING (report, don't fudge); the design-spec pacing table governs.

- [ ] **Steps:** extend policies → un-gate assertions red → tune balance.ts iteratively (each iteration one commit, suite as oracle) → all un-gated rows green or findings filed → commit(s) `balance: beta pacing pass — saturation window` + manifest update.

### Task BI3: Beta e2e + deploy + browser verification

**Files:**
- Create: `tests/e2e/hire-build-return.spec.ts`
- Exemplars: existing specs' helpers (v1.html localStorage-parking trick for lastSeen manipulation)

- [ ] **Step 1:** New e2e: fresh boot → hire a technician → open the room dialog → start a Build with 2 crew → rewind lastSeen 5h (v1.html trick) → reload → away report shows → the built room is ACTIVE (§2's flagship offline-construction beat, real browser). Run all 3 spec files green (`PW_CHANNEL=chrome`): boot-assign-revenue, save-reload-catchup (now 3 cases incl. B0.1's), hire-build-return.
- [ ] **Step 2:** Full local gate ladder (typecheck, lint, full vitest, balance-sim, build, size-limit, catchup-perf).
- [ ] **Step 3:** Local production serve: `npm run build && npx vite preview` — Hyperscale is NOT deployed publicly (the public URL hosts v1 only, owner decision; Railway later). Verify the preview serves the production bundle.
- [ ] **Step 4:** Browser verification (claude-in-chrome) against the local preview URL: hire flow; G2 purchase; room build + leave-and-return completion; DR banner + rate chip; parts order + stockout block; Orchestration purchase + a toggle; anchor offer at an eligible state (crafted save via debug/localStorage); refresh queue after G2 launch (lastSeen rewind past day 12). PLUS the visual gate: screenshots of every primary screen reviewed against B6.0's tokens — machine IDs, unstyled controls, or layout breakage are findings like any other. File and fix findings (TDD) as the alpha's I7 did.
- [ ] **Step 5:** Final whole-branch review (most capable model) → fix wave → ship. Definition of done: §9.2 fully playable on the local production preview, all gates green, manifest rows un-gated and honest, reviewed to zero findings, visual gate passed.

**Owner-ratified ship decisions (2026-08-05, owner: "add in your recommendations"):**
1. **Pacing windows ship as-measured, documented.** BI2 proved every balance constant already matches the design table's own §3.5.1/§5.1 numbers, yet the §2 windows land later (saturation ~day 31 vs 14-18; G2 swap ~day 37 vs 19-22; one 8-day beat gap) — the gap is the design table's internal model, not a mistuned constant. The live test.fails detectors in tests/balance-sim keep every window measured; closing them is a design-table revision scheduled for 1.0's balance work.
2. **Anchor renewal reachability defers to 1.0.** Renewal at a higher tier requires re-pointing a signed anchor's placements onto new racks — the rack-migration mechanics 1.0's multi-site work introduces. Signing, serving, and buyout all work (two production bugs found and fixed in this pass); `anchor-renewal-reachable-organically` stays ⛔ with its structural root cause documented in the manifest.

---

## Self-Review (rev 2 — after incorporating the 3-lens review)

1. **Spec coverage (§9.2 bullet-by-bullet):** staff hiring+tools+contractor → B3.2/B3.3/B6.1 (tools implemented by B1.2, shopped by B6.1); spare parts → B3.4/B6.5; buy/build rooms+construction → B3.1/B6.2; G2/L1 → B1.2 (+B1.1 supersession); training/Research-CPU → B4.1; Orchestration → B2.3 + B3.5 + B4.3 + B6.4; **full-scope rack moves → B3.6** (was falsely claimed done in rev 1); hardware generations+refresh queue → B1.1/B6.3; time-of-day+DR → B2.1/B2.2/B6.5 (+B0.2's economy scaffold). Alpha carry-forwards: hygiene → B0.1; saturation → BI2 (correct levers); anchor UI → B6.4; tooling items consciously re-deferred (Global Constraints).
2. **Region discipline:** zero cross-region appends and zero cross-track file touches — economy.drPaymentEarned declared by B0.2 (sequential phase, owner file), tool.purchase owned+implemented by Track 1 (B1.2), Build creation via construction's next-tick poll of topology state (no buildStarted event, no topology.ts edit in Track 3). Gate table sequences every producer before its consumers; no cycles.
3. **Migrations:** mechanism = DomainModule.migrations (verified against domain-module.ts/save.ts); bearing tasks enumerated in Global Constraints and each task's Files list; MonthlyPL.drPaymentsCents + plHistory backfill in B0.2; the immutable v1 fixture is the tripwire. B2.2 needs none (empty-array widening) — stated explicitly.
4. **Type/name consistency:** DrInterval (B2.2→B6.5/BI1), PartsDepot + partsBlocked (B3.4→B6.5/BI1), generationLaunches + selectSuperseded (B1.1→B6.3/BI1), selectToolMultiplier in selectors/assets.ts (B1.2→B3.2), selectAssignmentSuggestion (B4.3→B6.4), anchorOfferState (B4.2→B6.4), category 'contractors' (B3.3→B4.4) — single names, single owners.
