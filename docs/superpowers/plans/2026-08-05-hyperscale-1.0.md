# Hyperscale 1.0 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship Hyperscale 1.0 (design §9.3) on the shipped Beta (main@ed0971d): multi-site with map + geography staffing, inter-site networking, Blueprints, the event system, Fleet Command, milestones/SFX polish — plus the Beta's ratified debts (design pacing-table revision, anchor renewal via placement migration, economy refund event, deferred minors).

**Architecture:** The last two stub domains (`network`, `events`) go real; every other change deepens the shipped 13-domain reducer. All alpha/Beta conventions are BINDING and tool-enforced: append-only owner regions written only by the owning track, consumer-owned events, settle ≤2 with next-tick polls, `nextScheduledEventTick(state, now)` with per-domain `> now` filtering and already-+1'd candidates, `isCatchUp` keying, selectors `(s, ...params)`, integer cents, hashed rolls only, no `any`/`!`. Save schema bumps to **v3** (migrations on each `DomainModule.migrations[2]`, immutable v2 fixture tripwire per the v1 precedent).

**Tech Stack (unchanged, locked):** Vite + TS strict + Preact + uPlot + canvas2d + pointer events + Web Audio; Vitest (+`PW_CHANNEL=chrome` locally); Hyperscale remains LOCAL-ONLY (public URL serves v1; Railway later) — ship target is the local production preview.

**Binding references:** design spec (§9.3 scope; §3.3 sites, §3.9 fiber, §3.11 events, §4.2 geography, §4.6 blueprints, §7.2 Fleet Command), architecture spec, `docs/superpowers/reviews/` records, `docs/superpowers/BETA-FOLLOWUPS.md` (debts + process lessons), `tests/assertions/manifest.md` (live row authority).

## Global Constraints

- All alpha + Beta Global Constraints carry forward verbatim (see the two prior plans). Migration mechanism: `migrations: { 2: fn }` on each domain module (NOTE: `src/core/save/migrations/index.ts` exists as an inert scaffold — still never used; do not touch it); `CURRENT_VERSION` 2→3 exactly once (C0.2); migration-bearing tasks enumerate their fillers; the immutable v2 fixture (C0.2) is the tripwire.
- **UI-reachability is a deliverable, not an afterthought (Beta's chief process lesson):** every task adding or unlocking a player-facing action MUST name its UI surface in the Produces block, and CI3 re-runs the final review's ACTION_OWNER reachability sweep. An action with no surface and no documented gate is a Critical finding by definition.
- **New tunables** land ONLY via C0.2's table below; spec-given values cited, everything else tunable for CI2.
- No git stash in any parallel worktree agent (repo-wide refs/stash races — two Beta agents were clobbered).
- The `noMachineIds.test.tsx` gate grows with every new surface (map, Fleet Command, blueprints, events) — new destinations get gate cases in the same PR.
- Manifest honesty rules unchanged: windows come from the (revised) design table; unreachable-by-tuning = documented finding, never a fudged assertion.
- 3-site cap (§3.3 "v2.0 ships up to 3 sites") — enforce in the domain, test the boundary.

## New balance constants (single source — C0.2 lands ALL; uncited values tunable)

| Key | Value | Source |
|---|---|---|
| `sites` | `{ max: 3, buildCents: 15_000_000, buildBaselineTicks: 86_400, locations: [{ id: 'PDX-1', x: 12, y: 28 }, { id: 'DFW-2', x: 55, y: 62 }, { id: 'RIC-1', x: 88, y: 34 }] }` ($150k capex per §5.1's back-half note — SPEC-GIVEN, not tunable; 24h baseline per §4.5; fictional names per §3.3; coords are abstract units) | §3.3/§4.5/§5.1 (coords tunable; cost fixed) |
| `geography` | `{ travelTicksPerUnit: 60, defaultCoverageRange: 40, homeRelocateCents: 100_000 }` (travel time = manhattan distance × ticksPerUnit before work starts, §4.2) | §4.2 (tunable) |
| `networkTech` | `{ salaryPerDayCents: 60_000, hireCents: 300_000 }` (role unfolds from technician in 1.0, §4.1) | §4.1 (tunable) |
| `fiber` | `{ linkCostCents: 2_500_000, buildBaselineTicks: 28_800, bandwidthGbps: 100, cutMeanIntervalTicks: 1_814_400, cutRepairLaborHours: 4 }` ($25k per §5.1's back-half note — SPEC-GIVEN; 8h baseline; cuts ≈ 1/link/3wk via hazard framework, Signals-catchable) | §3.9/§5.1 (cost fixed; rest tunable) |
| `distributed` | `{ trainingBandwidthGbps: 60, geoInferenceBandwidthGbps: 25, geoInferencePremium: 0.2 }` (bandwidth-requirement fields validated against link capacity) | §3.9 (tunable) |
| `events` | `{ meanIntervalTicksPerSite: 604_800, heatWave: { minTicks: 21_600, maxTicks: 86_400, ambientDeltaC: 8 }, gpuGlut: { priceFactorMin: 0.5, priceFactorMax: 0.7, durationTicks: 259_200 }, contractFlood: { durationTicks: 86_400, bonusOffers: 6 } }` (1/site/week; 6-24h heat wave; 30-50% resale drop for days; 24h board bonus) | §3.11 (magnitudes tunable) |
| `fleetRouter` | `{ sizeValueThresholdCentsPerHour: 15_000 }` (auto-router places only offers below threshold + within envelopes; anchors categorically excluded) | §7.2 (tunable) |
| `blueprints` | `{ maxSaved: 5 }` | §4.6 (tunable) |
| `remap` | `{ baseDowntimeTicksPerSlot: 450, crossRoomMultiplier: 1.5 }` (placement.remap downtime = placement's slot share × base × scope multiplier: same-room 1×, cross-room 1.5×, cross-site reuses `move.crossSiteDurationMultiplier` — §6.3's "scaled by contract size, same-room cheapest, cross-site most expensive", consistent with the sibling rack-move scaling) | §6.3 (tunable) |
| `milestones1_0` | MilestoneKind ALREADY has dormant `threeSites` (live check, fires once 3 sites exist) and `firstSiteConstruction` (hardcoded false, awaiting site.build — C6.6 makes its detection real). NEW kinds (append-only): `secondSiteOnline`, `firstFiberLink`, `firstDistributedContract`, `fleetCommandUnlocked`. SFX cues via the existing Web Audio module. NO duplicate of the two dormant kinds. | §2/§6 (set fixed by this row) |

---

# Phase C0 — Sequential groundwork

### Task C0.1: Design pacing-table revision (the ratified Beta debt)

**Files:**
- Modify: `docs/superpowers/specs/2026-08-03-datacenter-v2-design.md` (§2 pacing table ONLY), `tests/balance-sim/assertions/saturation-day-bound.test.ts`, `tier-window-organic-g2-l1.test.ts`, `anchor-beat-window.test.ts`, `no-beat-gap-5-6-days.test.ts`, `tests/assertions/manifest.md`
- Test: the assertion files themselves become the proof

The owner ratified "pacing ships as-measured; design-table revision → 1.0". This task IS that revision: replace §2's aspirational windows with windows derived from the MEASURED Beta traces (recorded in the manifest: saturation plateau ~day 40; G2 swap ~day 37; 3★ ~day 8; anchor sign ~day 22; the day5→13 gap), widened to honest tolerance bands (e.g. saturation day 36-44), then UN-WRAP the corresponding `test.fails` detectors so each asserts its revised window as a PASSING test. The §2 narrative text updates to match (a slower, steadier arc is the design now — Fleet Command beat moves from day 31-33 to the measured multi-site reality; CI2 re-measures it with 1.0 mechanics). The day5→13 8-day gap gets the design answer consistent with the owner-ratified rationale (constants are correct; the table was wrong): revise §2 to name the day 5-13 span the deliberate "first consolidation trough" (cash rebuilds toward the day-13 hire/EV2 beats), with trace evidence recorded; the no-beat-gap assertion carves out the named trough and keeps its bound everywhere else. (Balance tuning is CI2's job, never C0.1's.)

- [ ] **Step 1:** Extract measured values from the manifest + rerun the two policies' traces to confirm currency. **Step 2:** Write the revised §2 table + narrative; update each assertion to its revised window (un-wrapping test.fails); manifest rows flip to ✅ with the revision note. **Step 3:** Full balance-sim green with ZERO expected-fails remaining from the pacing family (the only permissible remaining test.fails after this task: none — anchor-renewal's row un-gates in C4.3/CI2). Full gates. Commit `design: revise §2 pacing table to measured reality (1.0, owner-ratified)`.

### Task C0.2: Save v3 + 1.0 balance constants + economy scaffolds

**Files:**
- Modify: `src/core/balance.ts` + `balance.test.ts` (the table above), `src/core/save.ts` (CURRENT_VERSION → 3), `src/core/domains/economy.ts` (+`migrations[2]` if fields added; the two scaffolds below), `src/core/domain-events.ts` (economy region)
- Create: `src/core/save/__fixtures__/save-v2-minimal.json` (generated ONCE from the current serializer pre-bump; immutable tripwire, v1 precedent)
- Test: `balance.test.ts`, `save.test.ts`, `economy.test.ts`

**Interfaces — Produces:**
```ts
// 1) Every table row above as BALANCE.* (frozen, literal-tested).
// 2) CURRENT_VERSION = 3; migrations[2] treated-as-identity when absent; v2 fixture canary test.
// 3) Economy scaffold A (Beta debt — refund event, owner-declared here so workforce can emit):
//    EVENT_OWNER economy region: 'economy.spendRefunded': 'economy'
//    domain-events economy region: { kind: 'economy.spendRefunded'; category: EnvelopeCategory; amountCents: number; refId: string }
//    applyEvent: credits cash + decrements spendThisMonthCents[category] (floor 0) + posts a negative to the
//    matching P&L line via the closeMonth mapping. Workforce's abandoned-mixed-parts-order path (see
//    workforce.ts's documented residual) emits it in C3.1's cleanup step when an in-flight half-paid order is
//    explicitly cancelled (parts.setAutoRestock disable does NOT cancel; add action parts.cancelOrder {siteId,
//    refId} — ACTION_OWNER workforce region, C3.1).
// 4) Economy scaffold B (Beta debt): economy's nextScheduledEventTick gains the day-boundary candidate
//    (next salary/lease posting tick, already-+1'd convention) — closing the documented T4.3-era gap.
```

- [ ] **Steps:** TDD as C0-precedent (B0.2's shape): balance literals red→green; fixture generated + canary; refund handler + day-boundary candidate with real catchUp() tests. Full gates. Commit `feat(core): 1.0 balance constants, save v3, refund + day-boundary scaffolds`.

---

# Phase C1 — Parallel tracks (worktree agents; same ownership map; no git stash)

**Dispatch gates** (C0 before everything; sequential within tracks):
- C1.1 → C3.1, C4.1, C6.1, C6.2
- C3.1 → C2.1 (fiber builds ride C3.1's construction-poll extension — REQUIRED ordering, review finding C-3)
- C2.1 → C4.1, C6.2
- C1.2, C2.2, C4.1 → C5.1
- C4.2, C4.3 → C6.5 (KPIs/router UI + the placement-migrate control); C3.2 → C6.4; C3.1 → C6.3 (geography UI consumes homeSiteId/relocate/networkTech); C4.3 → CI2's anchor-renewal un-gate
- C5.1 → C6.6
- all C-tracks → CI1 → CI2 → CI3

## Track 1 — Facilities (topology, assets)

### Task C1.1: Multi-site — site.build, map model, 3-site cap

**Files:**
- Modify: `src/core/domains/topology.ts` (+`migrations[2]`), `src/core/selectors/topology.ts`, `src/core/new-game.ts` (site gains location from BALANCE.sites.locations[0])
- Test: `topology.test.ts`, extend `tests/integration/pairwise/construction-topology.build.test.ts`

**Interfaces — Produces:**
```ts
// Site gains: location: { x: number; y: number } (migration: PDX-1 coords for the existing site).
// New action | { kind: 'site.build'; locationId: string }  — rejects: >= BALANCE.sites.max sites, unknown/taken
//   location, duplicate in-flight build. Emits economy.spendRequested capex (sites.buildCents) and creates the
//   site SHELL (status 'underConstruction', zero rooms) + a Build record via construction's existing next-tick
//   poll — construction gains targetKind 'site' handling (C1.1 owns construction? NO — construction is Track 3's
//   file. RECORDED: site builds reuse the EXACT room-build pipeline: topology creates the site with an
//   underConstruction marker; construction.tick's createMissingBuilds already polls topology — EXTEND ITS POLL
//   in C3.1 (Track 3, gated after C1.1) to also derive site builds (id `build-<siteId>`, baseline
//   sites.buildBaselineTicks; Build.targetKind already supports 'site'). C1.1 lands the topology side + the
//   completion consumer: construction.completed with targetKind 'site' flips the site active (topology owns
//   the event). C1.1 ALSO widens ConstructionCompletedEvent.targetKind to 'room'|'site'|'fiber' (topology's
//   region — only this task may touch it; review finding C-2) and adds topology's explicit no-op guard for
//   'fiber' (network handles fiber completions via its own poll, C2.1).
// New sites come online with feedCapacityMW = BALANCE.site1.stockFeedMW and zero feed upgrades — site1.* is
//   a fleet-wide constant namespace despite its name (verified: every consumer reads it unconditionally).
// selectAllSiteLocations(s), selectSiteBuildable(s, locationId): { ok: boolean; reason: string | null }.
// UI surface (binding): C6.2's map Build Site flow.
```

- [ ] **Steps:** TDD: cap boundary (3rd site builds, 4th rejects), location validation, spend emission, shell-then-active lifecycle via the real pipeline (pairwise extension driven with C3.1's poll once merged — until then a direct construction.completed event test), migration fills location. Full gates. Commit `feat(topology): buildable sites, map locations, 3-site cap`.

### Task C1.2: GPU-glut pricing hook (assets)

**Files:**
- Modify: `src/core/domains/assets.ts`, `src/core/selectors/assets.ts`
- Test: `assets.test.ts`

**Interfaces — Produces:**
```ts
// AssetsState gains: resalePriceFactor: number (default 1.0; NOT persisted-critical — but persisted anyway with
//   migrations[2] fill 1.0 so an away glut survives reload).
// New event (assets region, consumer assets): { kind: 'assets.resaleFactorChanged'; factor: number; untilTick: number }
//   — C5.1's events domain EMITS it (declared here by the owner, gate C1.2 → C5.1 sequences it).
// selectBookValueCents multiplies by resalePriceFactor for RESALE paths only (book-value display + rack.resell
//   crediting — audit both call sites from the Beta resell fix); factor auto-reverts at untilTick via tick()
//   (>= self-healing, nextScheduledEventTick candidate +1'd).
// UI surface: existing AssetLedger book values reflect it live; C6.6 adds the glut notice copy.
```

- [ ] **Steps:** TDD: factor applies to resell credit + display, never to purchase prices; revert at untilTick incl. real catchUp(); migration fill. Full gates. Commit `feat(assets): resale price factor hook for GPU-glut events`.

## Track 2 — Environment (power, thermal, network)

### Task C2.1: Network goes real — fiber links, bandwidth, link cuts

**Files:**
- Modify: `src/core/domains/network.ts` (real module replacing the stub body — mirror B3.1's stub-swap: delete `network.stub.ts`, repoint reducer.ts; NetworkState's `never`-typed fields get FULL replacement, not extension), `src/core/selectors/network.ts` (currently an empty `export {}` — CREATE the selector bodies, no frozen signatures exist), ACTION_OWNER + EVENT_OWNER network regions, `src/core/domains/__fixtures__/network.realistic.ts` (create)
- Test: `network.test.ts` (create), pairwise `tests/integration/pairwise/network-workforce.fiber.test.ts` (create)

**Interfaces — Produces:**
```ts
export interface FiberLink { id: LinkId; siteA: SiteId; siteB: SiteId; bandwidthGbps: number; status: 'building' | 'up' | 'cut'; builtAtTick: number | null; scheduledCut: { atTick: number } | null; }
// NetworkState.links: Record<LinkId, FiberLink>; migrations[2]: {} fill.
// Action | { kind: 'fiber.build'; siteA: SiteId; siteB: SiteId } — rejects duplicate pair / same-site / either
//   site not active; emits capex spend (fiber.linkCostCents) + enqueues a workforce 'fiberFitOut' work order
//   (NEW WorkOrderPayload kind — workforce is Track 3's file: RECORDED, same solution as construction —
//   network.tick next-tick-polls its own 'building' links and accrues from workforce labor via the
//   laborContributed pattern? NO — simpler and precedented: fiber build reuses the CONSTRUCTION domain pipeline
//   (Build targetKind 'fiber', id `build-<linkId>`) exactly like site builds; C3.1 extends the poll. network
//   consumes construction.completed targetKind 'fiber' (append in NETWORK's EVENT_OWNER region as consumer —
//   construction.completed has ONE owner (topology)... RECORDED FINAL: network polls construction state
//   next-tick (builds[`build-<linkId>`].status === 'complete' ⇒ link up) — and on flipping a link up, network
//   emits its OWN pre-staged event NetworkFiberLinkActivatedEvent (domain-events.ts:198-202, owner network,
//   declared since the alpha and until now orphaned) — self-consumed bookkeeping + the away-report/UI
//   visibility hook. No cross-region touch; construction.completed stays topology's.)
// Link cuts: hashed schedule per up-link (hashRoll seed/linkId/'fiber-cut'/epoch, mean cutMeanIntervalTicks);
//   cut ⇒ status 'cut' + incident using the EXISTING IncidentKind 'link.cut' (domain-types.ts — already
//   reserved for network per arch §2.10; do NOT add a new kind; UN-SKIP incidents.test.ts's pre-wired
//   companion-event omission-guard for it in the same PR) + repair via a normal 'repair'-kind work order
//   targeting the link (parts-gated like rack repairs); Signals tier ≥2 surfaces the warning pre-cut
//   (warnAtTick pattern from assets scheduledFailure).
// selectLinkBetween(s, a, b), selectLinkBandwidth(s, a, b): number (0 if no up link), selectAllLinks(s).
// nextScheduledEventTick: build-completion poll ticks, scheduled cuts, warn ticks (all +1'd, > now filtered).
// UI surface: C6.2's map link drawing + build flow.
```

- [ ] **Steps:** TDD: build lifecycle through the real construction pipeline (post-C3.1 pairwise; pre-merge, poll-unit tests with hand-set builds), duplicate/invalid rejects, deterministic cuts + Signals warning gating, repair restores 'up', real catchUp() across build completion and a cut. Full gates. Commit `feat(network): fiber links, bandwidth, deterministic link cuts`.

### Task C2.2: Thermal ambient-modifier hook (heat waves)

**Files:**
- Modify: `src/core/domains/thermal.ts`, `src/core/selectors/thermal.ts`
- Test: `thermal.test.ts`

**Interfaces — Produces:**
```ts
// ThermalState gains: ambientDeltaC: Record<SiteId, { deltaC: number; untilTick: number }> (migrations[2]: {}).
// Event (thermal region, consumer thermal): { kind: 'thermal.ambientShift'; siteId; deltaC; untilTick } —
//   emitted by C5.1's events domain (owner-declared here, gate C2.2 → C5.1).
// Effect: site's cooling load/heat-stress math shifts by deltaC while active (wire into the existing overTemp
//   computation exactly where room ambient enters it); auto-revert at untilTick (>= self-healing, candidate +1'd).
// UI surface: existing over-temp alerts carry the story; C6.6 adds the heat-wave notice copy.
```

- [ ] **Steps:** TDD: delta shifts the overTemp threshold behavior measurably (a room stable at delta 0 goes overTemp at +8 under load), revert incl. real catchUp(), migration fill. Full gates. Commit `feat(thermal): ambient-shift hook for heat-wave events`.

## Track 3 — Labor (workforce, construction)

### Task C3.1: Geography, coverage, network-tech role, site/fiber build polls, parts.cancelOrder

**Files:**
- Modify: `src/core/domains/workforce.ts` (+`migrations[2]`), `src/core/domains/construction.ts` (poll extension), `src/core/selectors/workforce.ts`, ACTION_OWNER workforce region (+2)
- Test: `workforce.test.ts`, `construction.test.ts`

**Interfaces — Produces:**
```ts
// StaffMember gains: homeSiteId: SiteId (migration: their current siteId); staff siteId becomes DERIVED
//   deployment... RECORDED: keep siteId as-is (where they work today) and ADD homeSiteId; coverage: a staff
//   member may claim jobs at sites within BALANCE.geography.defaultCoverageRange of home (manhattan on
//   BALANCE.sites.locations via ctx.selectors.topology); claiming a job at a non-home site adds travelTicks
//   (distance × travelTicksPerUnit) to the order's requiredTicks (travel before work, §4.2 — model as a
//   one-time additive on claim, documented).
// New role 'networkTech' (§4.1 unfold): required for 'fiberFitOut'-class construction crew and link repairs
//   (founder still eligible, alpha precedent); staff.hire accepts it (BALANCE.networkTech costs).
// New action | { kind: 'staff.relocate'; staffId; homeSiteId } — capex homeRelocateCents, reject unknown site.
// New action | { kind: 'parts.cancelOrder'; siteId; refId } — cancels an in-flight (incl. half-authorized mixed)
//   parts order; emits economy.spendRefunded for whatever was already authorized (C0.2's event) — closing the
//   Beta refund debt end-to-end.
// construction.ts poll extension: createMissingBuilds also derives site builds (underConstruction sites,
//   id `build-<siteId>`, baseline sites.buildBaselineTicks) and fiber builds (building links, id
//   `build-<linkId>`, baseline fiber.buildBaselineTicks) — crew rules unchanged; fiber builds require ≥1
//   networkTech (or founder) in crew to progress (tested).
// UI surfaces: C6.3 (relocate + coverage display), C6.2 (fiber build flow), PartsPanel gains Cancel (C6.6).
```

- [ ] **Steps:** TDD: coverage boundary (in/out of range claim), travel additive exact math, networkTech gating on fiber crew, relocate action, cancelOrder refund round-trip through real economy (both halves and half-authorized cases), poll derives site+fiber builds exactly once, migrations fill. Full gates. Commit `feat(workforce): geography + network techs + build polls + parts cancel/refund`.

### Task C3.2: Blueprints complete

**Files:**
- Modify: `src/core/domains/workforce.ts` — a REDESIGN, not a finish (review finding): the alpha's BlueprintTemplate (workforce.ts:200-204) is a single uniform rowSpec stamped N times with placeholder id allocation (documented at :1314-1318); replace it with the heterogeneous multi-row Blueprint shape below, add capture-from-room logic (none exists), resolve the placeholder id-allocation against real topology allocation, and migrate `blueprints` state (trivial — the alpha shape was never UI-reachable so real saves carry `[]`; still add a defensive `migrations[2]` mapping). Plus `src/core/selectors/workforce.ts`
- Test: `workforce.test.ts`

**Interfaces — Produces:**
```ts
// Blueprint: { id; name: string; rows: number; racksPerRow: { tier: HardwareTier; count: number }[]; coolingUnits: number }
//   — captured FROM an existing room via | { kind: 'blueprint.save'; roomId; name } (max BALANCE.blueprints.maxSaved,
//   reject over; ALSO tier ≥3 gated domain-side — §4.6 titles the whole feature "Orchestration unlock", and
//   Beta's reachability lesson bans UI-only gates; name via UI, format-layer sanitized).
// | { kind: 'blueprint.stamp'; blueprintId; roomId } (exists partially): stamps the layout as ONE composite work
//   order set — rows (electricalFitOut), rack purchases (capex spends per tier price), cooling purchases, installs —
//   Orchestration tier ≥3 gated (§3.10). Audit + finish the existing partial impl against §4.6; every spend goes
//   through the normal handshake; rejects: room too small, tier unaffordable at stamp time (all-or-nothing check,
//   documented), non-tier-3.
// UI surface: C6.4.
```

- [ ] **Steps:** TDD: save/cap/reject; stamp produces the exact order set + spends for a 2-row blueprint (hand-computed); all-or-nothing affordability; tier gate; migrations if Blueprint shape changed from the alpha stub (check + fill). Full gates. Commit `feat(workforce): blueprints save + stamp complete`.

## Track 4 — Demand & Money (contracts, economy)

### Task C4.1: Distributed contracts + contract-flood hook

**Files:**
- Modify: `src/core/domains/contracts.ts` (+`migrations[2]` if fields), `src/core/selectors/contracts.ts`
- Test: `contracts.test.ts`

**Interfaces — Produces:**
```ts
// Offer gains: bandwidthGbps?: number; distributed?: 'multiSiteTraining' | 'geoInference' (absent = classic).
// Board generation: distributed offers appear only when ≥2 active sites AND ≥1 up link exist (via ctx.selectors:
//   topology + network); multiSiteTraining = training economics + trainingBandwidthGbps, requires placements on
//   ≥2 sites (TWO placements, per-rack halves — the anchor pair precedent); geoInference = inference ×
//   (1 + geoInferencePremium) + geoInferenceBandwidthGbps, same 2-site shape.
// Assignment legality: distributed placements validate the two sites have an up link with
//   selectLinkBandwidth ≥ requirement; a link cut SUSPENDS both placements (outage, slaExempt FALSE — cuts are
//   real hazards §3.9; Signals warning is the counterplay) until repaired.
// Contract-flood hook: event (contracts region, consumer contracts): { kind: 'contracts.boardFlood'; siteId;
//   bonusOffers: number; untilTick } — emitted by C5.1 (owner-declared here; gate C4.1 → C5.1). While active,
//   refreshBoardForSite's cap raises by bonusOffers (the Beta cap machinery composes; flood offers marked for
//   C6.6's notice copy).
// UI surface: ContractBoard renders bandwidth + 2-site requirements via format.ts (C6.5/C6.6 polish); assignment
//   via existing flows + Fleet Command (C6.5).
```

- [ ] **Steps:** TDD: gating on sites+links; both archetypes' economics exact; link-bandwidth legality; cut ⇒ suspension both ends + repair resumes (pairwise with network fixture); flood raises cap while active, reverts; catchUp() across a flood. Full gates. Commit `feat(contracts): distributed contracts + board-flood hook`.

### Task C4.2: Fleet Command auto-router (contracts)

**Files:**
- Modify: `src/core/domains/contracts.ts`, `src/core/selectors/contracts.ts`
- Test: `contracts.test.ts`

**Interfaces — Produces:**
```ts
// At tier ≥3 sites, contracts.tick auto-ACCEPTS+places board offers that are: below
//   BALANCE.fleetRouter.sizeValueThresholdCentsPerHour (ratePerHourCents), non-anchor (the spec's ONLY
//   categorical exclusion, §7.2), legal to place (for distributed offers legality includes the 2-site+link
//   check — in practice their rates exceed the threshold, but the rule is threshold+legality, not category),
//   and within
//   the capex/envelope discipline (placement itself is free; acceptance is the decision — envelope teeth apply
//   to any spend the placement causes, none directly). One routed offer per tick (B4.3 precedent, deterministic
//   oldest-first), catch-up wake candidate (B4.3's unconditional-near-term precedent).
// selectRoutedSuggestions(s): ranked { offerId, siteId, rackId, reason: string }[] for ABOVE-threshold offers —
//   the manual Fleet Command queue (reasons via a pure helper the UI copy layer consumes; same fn feeds both).
// UI surface: C6.5 Fleet Command (router toggle state? RECORDED: router is intrinsic to tier 3 — no toggle,
//   matching Orchestration's other automations; the threshold makes it self-limiting).
// selectSiteKpis(s, siteId): { revenuePerDayCents; utilizationPct; bindingConstraint: 'power'|'cooling'|'space'|
//   'bandwidth'|'demand'; repStars } — composes existing selectors + the stranded-capacity finder's breakdown.
```

- [ ] **Steps:** TDD: threshold boundary both sides; anchors + distributed never routed at any value; deterministic pick; one per tick; real catchUp() drains backlog; KPI selector exact against a 2-site fixture; suggestions ranked + reasoned. Full gates. Commit `feat(contracts): fleet-command auto-router + site KPIs`.

### Task C4.3: Anchor renewal via placement migration (the ratified Beta debt)

**Files:**
- Modify: `src/core/domains/contracts.ts` (+`migrations[2]` if fields), `src/core/selectors/contracts.ts`
- Test: `contracts.test.ts`, extend `tests/balance-sim/assertions/anchor-renewal-reachable-organically.test.ts` (un-gate)

**Interfaces — Produces:**
```ts
// The §6.3 voluntary migrate-with-downtime path, scoped to what renewal needs:
// | { kind: 'placement.remap'; placementId; toRackId } — legal when: contract active; target rack online, tier
//   ≥ the contract's requiredTier, free slots ≥ the placement's share; NOT mid-move. Effect: placement re-points
//   to toRackId with a DOWNTIME OUTAGE (slaExempt FALSE — §6.3 "migrate-with-downtime", the player's risk call)
//   scaled per §6.3 via BALANCE.remap (C0.2 table): downtime = placement slot share × baseDowntimeTicksPerSlot
//   × scope multiplier (same-room 1×, crossRoomMultiplier 1.5×, cross-site reuses move.crossSiteDurationMultiplier)
//   — boundary-tested per scope tier and per slot count.
// Renewal reachability: weakestPairTier reads rack tiers live (Beta fix) — remapping both anchor placements onto
//   G2 racks makes anchor.renew's existing gate pass. No renewal-specific code needed beyond remap itself.
// Un-gate the manifest row: extend greedy-roi-policy to remap anchor placements onto G2 when affordable post-wall;
//   assertion: renewal reachable organically within the (C0.1-revised) window. Honesty rule applies.
// UI surface: C6.5/C6.6 — a Migrate control on placements (rack picker), reusing the assignment-suggestion UI shape.
```

- [ ] **Steps:** TDD: remap legality matrix; downtime outage non-exempt + SLA math; anchor pair remap ⇒ weakestPairTier rises ⇒ anchor.renew succeeds (end-to-end through real reducers); policy extension + row un-gate (or documented finding). Full gates. Commit `feat(contracts): placement remap — anchor renewal reachable`.

## Track 5 — Events (sequential: after C1.2 + C2.2 + C4.1)

### Task C5.1: Events domain goes real

**Files:**
- Modify: `src/core/domains/events.ts` (real module; delete `events.stub.ts`, repoint reducer.ts; EventsState's `never`-typed fields get FULL replacement), `src/core/selectors/events.ts` (currently empty `export {}` — CREATE the bodies), EVENT_OWNER events region (its own bookkeeping events only — the three effect events are owned by their consumer domains, declared in C1.2/C2.2/C4.1), `+migrations[2]`
- Test: `events.test.ts` (create), pairwise `tests/integration/pairwise/events-thermal.heatwave.test.ts` (create)

**Interfaces — Produces:**
```ts
// EventsState: { nextEventTick: Record<SiteId, number>; active: ActiveEvent[] } — hashed scheduling per site
//   (hashRoll seed/siteId/'site-event'/epoch over events.meanIntervalTicksPerSite; archetype via a second purpose
//   'site-event-kind'), fires during catch-up (nextScheduledEventTick candidates, +1'd/filtered).
// On fire, emits the consumer-owned effect event: thermal.ambientShift (heat wave) / assets.resaleFactorChanged
//   (glut) / contracts.boardFlood (flood) — parameters rolled from the BALANCE.events ranges, deterministic.
// Away-report visibility (§3.11 "every event visible in the away report"): events appearing during catchUp are
//   surfaced through the existing AwayReport builder — extend catchup.ts's report assembly to include fired
//   site events with human copy fields (report-carried copy, the AwayReportModal precedent).
// selectActiveEvents(s): ActiveEvent[] for the UI (C6.6 notices).
```

- [ ] **Steps:** TDD: deterministic schedule/archetype; each archetype's effect event lands on its consumer through real settle (pairwise for heat wave; unit + targeted for glut/flood); frequency sanity over a simulated month (≈4 events/site ±); away-report entries carry copy incl. offline firing via real catchUp(); migration fill. Full gates. Commit `feat(events): site events — heat waves, GPU gluts, contract floods`.

## Track 6 — Presentation

### Task C6.1: Map destination

**Files:**
- Create: `src/ui/MapView.tsx` (+test), map scene drawing in `src/scene/` if canvas (RECORDED: DOM/SVG-free CSS-positioned map is fine at 3 sites — no canvas needed; absolute-positioned site nodes + SVG lines for links inside the existing stage, tokens-styled)
- Modify: `src/ui/App.tsx` (the CenterDestination pattern at App.tsx:52,128-156 is the real destination surface — ScreenRouter only swaps Scene/Table within a room; wire the map there), `src/ui/format.ts` (site/location/travel copy), `noMachineIds.test.tsx` (map case)
- Test: per-file

Map shows the 3 locations (built/unbuilt/underConstruction states), fiber links with status, staff home bases (count chips), travel-time isochrones as simple range rings (coverage display). Selecting a site navigates to it (multi-site site switcher — audit every panel's activeSiteId assumption: the Beta is single-site-shaped in places; this task makes the site switcher real and sweeps panels that hardcode `siteIds[0]`, listing each fix).

- [ ] **Steps:** TDD per convention (render states, switcher round-trip, no machine ids); the activeSiteId sweep documented file-by-file. Full gates. Commit `feat(ui): map destination + real site switching`.

### Task C6.2: Site build + fiber build flows

**Files:**
- Modify: `src/ui/MapView.tsx` (build-site flow on unbuilt locations: cost, confirm two-step, crew assignment reusing RoomAcquisitionDialog's crew-step pattern; fiber flow: pick two active sites, cost+time, networkTech requirement copy), `format.ts`, `noMachineIds.test.tsx`
- Test: `MapView.test.tsx`

- [ ] **Steps:** TDD: exact dispatches (site.build, fiber.build + job.enqueue construction orders), affordability + reject copy, progress rendering on map (site/fiber under construction from selectBuildProgress), confirm re-entrancy guards (dialog one-shot semantics — the B6.2 precedent applies here). Full gates. Commit `feat(ui): site + fiber construction flows`.

### Task C6.3: Staffing geography UI

**Files:**
- Modify: `src/ui/StaffPanel.tsx` (home base display, relocate control with cost+confirm, coverage copy, travel-time note on cross-site claims), `format.ts`, tests

- [ ] **Steps:** TDD: relocate dispatch exact; out-of-coverage explanation rendered (why a job isn't being claimed); networkTech hire button joins the role list (per-role costs from C3.1). Full gates. Commit `feat(ui): staff geography + network-tech hiring`.

### Task C6.4: Blueprints UI

**Files:**
- Create: `src/ui/BlueprintsPanel.tsx` (+test)
- Modify: `App.tsx` (tier-3-gated entry, §6.6 absent-below-tier), `RoomTable.tsx`/`SitePanel.tsx` ("Save as blueprint" on a room; "Stamp" on an empty-enough room), `format.ts`, `noMachineIds.test.tsx`

- [ ] **Steps:** TDD: save flow (name input sanitized via format layer), cap rendering, stamp flow with the all-or-nothing cost summary + confirm, tier gating (absent below 3), exact dispatches. Full gates. Commit `feat(ui): blueprints save + stamp`.

### Task C6.5: Fleet Command dashboard

**Files:**
- Create: `src/ui/FleetCommand.tsx` (+test)
- Modify: `App.tsx` (CenterDestination pattern — same surface as C6.1's map; disclosure: visible when ≥2 sites AND ≥1 tier-3 site — §7.2 "built on top of Orchestration-tier sites"), `format.ts` (KPI/constraint/reason copy), `noMachineIds.test.tsx`, `ContractBoard.tsx` (distributed offers render bandwidth/2-site copy; Migrate control on placements per C4.3 — RECORDED: the placement-migrate picker lives in ContractBoard's contract rows, reusing the suggestion-chip pattern)
- Test: per-file

Per §7.2: per-site KPI cards (selectSiteKpis — revenue/day, utilization, binding constraint, rep stars), side-by-side comparison table, the manual-routing queue (selectRoutedSuggestions ranked with reasons, one-click accept+place per suggestion), auto-router activity feed (below-threshold placements it made). Anchors and distributed marked always-manual.

- [ ] **Steps:** TDD: KPI cards against a 2-site fixture; suggestion accept dispatches the exact accept+assign pair; router activity renders from state; disclosure boundary (1 site / no tier-3 ⇒ absent); migrate picker legality display; no machine ids. Full gates. Commit `feat(ui): fleet command dashboard`.

### Task C6.6: Events surfaces, milestones, SFX polish

**Files:**
- Modify: `src/ui/AlertFeed.tsx` + `NowPanel.tsx` (active-event notices: heat wave/glut/flood with human copy + time remaining; absent-not-zeroed), `src/ui/AwayReportModal.tsx` (event entries render report-carried copy), `src/core/domains/progression.ts` (+`migrations[2]`: the C0.2 table's 4 NEW milestone kinds detected — secondSiteOnline, firstFiberLink, firstDistributedContract, fleetCommandUnlocked — AND the dormant `firstSiteConstruction` check flipped from hardcoded-false to real site.build detection, per the C0.2 milestone row; consumer-owned progression events per alpha pattern), `src/audio/` (SFX cues for the new milestones via the existing Web Audio module + its arm/test seam), `src/ui/PartsPanel.tsx` (Cancel order control → parts.cancelOrder), `format.ts`, `noMachineIds.test.tsx`
- Test: per-file

- [ ] **Steps:** TDD: each event notice (present during, absent after, copy exact); milestone detection boundaries (2nd site active fires once; fleet command first-open); SFX cue registry entries (unit-level: cue requested — the audio seam from alpha); parts cancel flow with refund reflected in cash; away-report event entries. Full gates. Commit `feat(ui): event notices, 1.0 milestones + sfx, parts cancel`.

---

# Phase CI — Integration, balance, ship

### Task CI1: 1.0 pairwise + sweeps + deferred-minors closure

**Files:**
- Create pairwise: `network-contracts.bandwidth.test.ts` (link cut ⇒ both placements suspend, SLA burns, repair resumes — real catchUp), `events-assets.glut.test.ts` (glut ⇒ resale factor ⇒ refresh-queue resell credits at factored price ⇒ revert), `topology-workforce.travel.test.ts` (cross-site claim travel math through real settle), `contracts-network.distributed.test.ts` (2-site training placement end-to-end incl. revenue halves)
- Extend: `replay.test.ts` (script gains site build/fiber/remap/event spans — determinism byte-equality holds), `save-roundtrip.test.ts` (v3 fields), `tick-pipeline.test.ts` (invariants: link bandwidth never oversubscribed by placements; ≤3 sites; active events bounded + time-boxed; travel additive non-negative)
- Close the Beta test-coverage minors (BETA-FOLLOWUPS list): zero-entry plHistory migration case; anchor offer eligibility-loss-to-TTL test; StaffPanel leveling boundary; NowPanel parts absence axes; AssetLedger view×filter empty composition. Plus `.gitattributes` for the CRLF phantom (text=auto eol=lf for *.snap or the specific file).
- [ ] **Steps:** red where behavior missing → fix owning domains (findings loop) → green → 5 consecutive clean full runs → commit `test(integration): 1.0 pairwise + invariants + beta minors closed`.

### Task CI2: 1.0 balance pass

**Files:** `src/core/balance.ts` ONLY + manifest + policy/assertion files.

Policies extend to 1.0 actions (site 2 build post-saturation, fiber, distributed acceptance, remap-for-renewal per C4.3). Against the C0.1-REVISED table: assert the multi-site arc (site-2 build window, first distributed contract window, Fleet-Command-unlock window — propose windows from measured traces if §2's revision left them TBD, updating spec+manifest per the C0.1 method), re-verify all revised-window rows still pass with 1.0 mechanics live, un-gate the LAST manifest rows (`total-to-fleet-command`, `packing-band` reassessment, `anchor-rack-offline-failure-containment` (the un-named Beta ⛔ residual — review finding), anchor-renewal if C4.3 left residue). Honesty rule absolute. Exit: manifest has ZERO ⛔ rows — every row passing or a documented-finding test.fails with an owner-visible note.

- [ ] **Steps:** policy extension → measure → window proposals recorded → assertions green/honest → manifest final. Commit(s) `balance: 1.0 pass — multi-site arc`.

### Task CI3: Ship

**Files:** `tests/e2e/multi-site-journey.spec.ts` (create), `tests/e2e/helpers.ts` (ADD a crafted-save loader — serialize a hand-built GameState via save.ts's real serializer, inject into localStorage pre-boot; only freshBoot exists today)

- [ ] **Step 1:** New e2e: crafted mid-game save (post-saturation cash) → build site 2 with crew → fiber link → hire networkTech → accept a distributed contract via Fleet Command → leave 6h → return: site 2 active, link up, distributed revenue flowing (the 1.0 flagship beat). All 5 spec files green under PW_CHANNEL=chrome.
- [ ] **Step 2:** Full gate ladder (tsc, eslint, vitest all projects, build, size ≤200KB gzip, catchup-perf <2s).
- [ ] **Step 3:** Local production serve (build + detached vite preview) — NO public deploy (owner decision stands).
- [ ] **Step 4:** Browser verification checklist on the preview: map + site switcher; site 2 build + offline completion; fiber flow; coverage/travel surfacing; blueprint save+stamp; Fleet Command KPIs + manual queue + router activity; each event archetype (time-crafted saves); anchor renewal via remap; parts cancel/refund. PLUS the ACTION_OWNER reachability sweep (every player-facing action has a surface or documented gate) and the visual gate (screenshots 1440/1024 against tokens).
- [ ] **Step 5:** Final whole-branch review (most capable model) with the ledger's deferred-minors triage → fix wave → re-review to SHIP. Definition of done: §9.3 fully playable on the local preview, all gates green, manifest ⛔-free and honest, reachability sweep clean, visual gate passed, reviewed to zero findings.

---

## Self-Review (completed by plan author)

1. **§9.3 coverage:** multi-site+map+geography → C1.1/C3.1/C6.1-C6.3; inter-site networking → C2.1/C4.1/C6.2; Blueprints → C3.2/C6.4; events → C1.2/C2.2/C4.1(hooks)/C5.1/C6.6; Fleet Command → C4.2/C6.5; milestones/SFX → C6.6. Beta debts: pacing revision → C0.1; refund event → C0.2+C3.1+C6.6; anchor renewal → C4.3; day-boundary candidate → C0.2; test minors + .gitattributes → CI1; manifest completion → CI2.
2. **Region/file discipline:** all effect events owner-declared before C5.1 emits (C1.2/C2.2/C4.1 gates); construction-poll extensions are Track 3 in-track; network consumes construction state via next-tick poll (no event-ownership change); IncidentKind append flagged as shared-vocab single line.
3. **Placeholder scan:** all RECORDED decisions resolved inline (site/fiber builds reuse the construction pipeline via C3.1's poll with C1.1 owning the completion-event widening; router has no toggle and follows the spec's threshold+legality rule; map is DOM/SVG; migrate picker in ContractBoard; remap downtime is the scaled BALANCE.remap row in C0.2's table).
4. **Type consistency:** FiberLink/selectLinkBandwidth (C2.1→C4.1/CI1), ambientShift (C2.2→C5.1), resaleFactorChanged (C1.2→C5.1), boardFlood (C4.1→C5.1), selectSiteKpis/selectRoutedSuggestions (C4.2→C6.5), placement.remap (C4.3→C6.5), homeSiteId/travel additive (C3.1→C6.3/CI1), site.build shell lifecycle (C1.1→C3.1→C6.2) — single names, single owners.
