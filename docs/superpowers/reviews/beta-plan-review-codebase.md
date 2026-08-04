# Beta Plan Review — Implementability Against the Actual Codebase

Reviewer lens: does every "X already exists / already real from alpha" claim
in `docs/superpowers/plans/2026-08-04-hyperscale-beta.md` hold up against the
source, and would an implementer following the plan literally stall on a
wrong path or file?

Repo state reviewed: main, matching the plan's stated baseline (58e7f08 —
current HEAD tree content matches; ~1165 vitest tests, 13-domain reducer).

## Verdict: FAIL — 2 Critical, 3 Important, 4 Minor findings. The plan is not implementable as literally written; the save-migration architecture claim is foundationally wrong and would silently break every migration task in the plan.

---

## Critical

### C1 — Save migrations don't work the way the plan describes; `src/core/save/migrations/index.ts` is a dead scaffold, not the registry

The plan (B0.2 and every task that appends a "migration filler": B1.1, B2.2,
B3.2, B3.4, B4.2, B4.4) treats `src/core/save/migrations/index.ts` as *the*
place each domain's v1→v2 migration function lives, describing it as "a
`v1ToV2` migration registry entry per domain that later tasks EXTEND."

That file exists but is empty:

```ts
// src/core/save/migrations/index.ts
export {};
```

Its own header comment says why: "save.ts's `migrate()` reads each domain's
OWN `migrations` field on its `DomainModule<S>`... — chained here, not
declared here." But `save.ts`'s actual `migrate()` function never imports or
touches this file at all — it calls `domainMigration(registry, domain,
version)`, which does `registry[key].migrations?.[fromVersion]`
(`src/core/save.ts:62-64,85-92`) directly against whatever `DomainModule<S>`
object is registered in `reducer.ts`'s `modules` map. `DomainModule<S>`'s own
contract (`src/core/domain-module.ts:40`) declares `migrations?:
Record<number, (prev: unknown) => unknown>` as a property ON the module
object itself (alongside `tick`/`applyAction`/etc.), not a separate registry.

So a migration only takes effect if it's added directly to (e.g.)
`assetsRealModule`/`workforceRealModule`/`powerRealModule` in each domain's
own `domains/*.ts` file. Following the plan's literal instruction — writing
the filler into `save/migrations/index.ts` — produces code that is never
called by `migrate()`; `save.test.ts`'s canned-fixture migration tests would
either not compile (nothing exported to wire in) or silently no-op depending
on how loosely the implementer follows it. This affects every task in the
plan that carries a "migration default" (essentially all of Phase B1-B4),
not just B0.2.

**Fix needed before dispatch:** rewrite every task's migration instruction
to say "add a `migrations: { 1: fn }` entry on `<domain>RealModule` in
`domains/<domain>.ts`," and drop `save/migrations/index.ts` from every task's
Files list (or repurpose it honestly as dead code / delete it).

### C2 — B3.1's "stub→real swap" omits `construction.stub.ts`, the file `reducer.ts` actually imports today

`reducer.ts` imports the construction stub from a *separate* file:

```ts
import { constructionStubModule } from './domains/construction.stub';
...
construction: constructionStubModule,
```

`src/core/domains/construction.ts` (the file B3.1 lists as "Modify... (real
module)") currently contains ONLY state/types — `Build`, `ConstructionState`,
`initialConstructionState()`, and `export type ConstructionAction = never`.
It exports no `DomainModule` implementation at all today; that identity
implementation lives entirely in `construction.stub.ts`
(`initial`/`tick`/`applyAction`/`applyEvent`/`nextScheduledEventTick`/
`advanceContinuous`, all no-ops).

B3.1's Files list is: `construction.ts`, `reducer.ts`, `selectors/construction.ts`,
`topology.ts`, ACTION_OWNER region, `save/migrations/index.ts` — it never
mentions `construction.stub.ts`. An implementer needs to either delete that
file and move the real `DomainModule` into `construction.ts` (repointing
`reducer.ts`'s import), or leave a dangling unused stub file behind. Compare
to the precedent the plan cites ("the stub→real swap pattern," per assets.ts's
own header comment at `src/core/domains/assets.ts:1-6`) — assets' swap was
"own-domain registry-line allowance" with no separate `.stub.ts` file
involved, so that exemplar doesn't actually demonstrate how to retire a
same-domain sibling stub file. This is a real gap, not merely a missing file
mention — get it wrong and either the stub keeps winning at runtime (import
never repointed) or the repo carries dead code.

---

## Important

### I1 — BI2's saturation-day-bound tuning levers contradict the alpha's own root-cause finding

`tests/assertions/manifest.md` "Finding 3" (lines 92-119, current alpha) is
explicit: `saturation-day-bound.test.ts` fails because the real binding
constraint is **the site's row/floor-position ceiling** —
`BALANCE.site1.floorPositions`, the row-opening cash/labor cost, or the
capital-accumulation rate (`BALANCE.tiers`/`BALANCE.marginMultiplier`) — and
says explicitly this is "a genuine capital-deployment-pacing gap... not a
tier-mix effect," flagged for the orchestrator's balance-pass backlog.

The plan's BI2 task (line 416) frames this exact test as "THE tuning target"
but lists its levers as "board offer size/rate distribution,
`board.refreshTicks`, offer count scaling" — none of which match what
Finding 3 identified as the actual cause. An implementer following the
plan's own lever list would spend the iteration budget tuning board
constants that the alpha's own investigation already ruled out, and could
easily fail to converge or file a false "can't be hit by tuning `balance.ts`
alone" finding when the real fix (floorPositions / row economics) was never
tried.

### I2 — `BALANCE.construction.*` is a new namespace that collides with two pre-existing flat keys

`BALANCE.roomBuildBaselineTicks` and `BALANCE.crewScalingFloor` already exist
today as **top-level** keys (`src/core/balance.ts:173-174`), asserted by
`balance.test.ts:202-210` and consumed by
`src/core/domains/__fixtures__/construction.realistic.ts:17`
(`baselineTicks: BALANCE.roomBuildBaselineTicks`).

B0.2's new-constants table (line 36) introduces `construction: {
roomBuildBaselineTicks: 14_400 (exists), crewScalingExponent: 0.6,
crewScalingFloor: 0.25 (exists) }` — i.e. a **nested** `BALANCE.construction`
object, annotating the two old values as already living there. They don't:
today they're `BALANCE.roomBuildBaselineTicks` / `BALANCE.crewScalingFloor`,
not `BALANCE.construction.roomBuildBaselineTicks` /
`BALANCE.construction.crewScalingFloor`. The plan doesn't say whether B0.2
should (a) move the two flat keys into the new nested object — which breaks
the existing fixture reference and the two `balance.test.ts` assertions
above, both of which B0.2's Files list omits — or (b) duplicate the values
under both paths, inviting drift. This needs an explicit decision before
B0.2 lands, since B3.1 (construction real module) depends on whichever
answer B0.2 picks.

### I3 — BI3's "Run all 4 specs green" overcounts by one

Only two e2e spec files exist in the repo today:
`tests/e2e/boot-assign-revenue.spec.ts` and
`tests/e2e/save-reload-catchup.spec.ts` (plus a shared `tests/e2e/helpers.ts`
— no spec of its own). No task besides BI3 adds a new spec file; BI3 adds
exactly one (`hire-build-return.spec.ts`). Total after Beta is **3** specs,
not 4. Minor on its own, but paired with C1/C2 it's another sign the plan's
"verify only" claims weren't all checked against the tree.

---

## Minor

### M1 — Manifest row/file names are paraphrased, not verbatim

The plan's BI2 (line 416) and the B4.x tasks refer to manifest rows as
`tier-window-organic-g2` and `anchor-renewal-reachable`. The actual files
(and manifest rows) are `tier-window-organic-g2-l1.test.ts` and
`anchor-renewal-reachable-organically.test.ts`
(`tests/assertions/manifest.md` rows 25 and 29;
`tests/balance-sim/assertions/`). Content and ⛔-gating match the plan's
description — this is a naming precision issue only, but worth fixing
before dispatch so an implementer doesn't create a duplicate
`tier-window-organic-g2.test.ts` alongside the real file.

### M2 — New pairwise test names don't follow the existing `domainA-domainB.aspect.test.ts` convention

Every existing file under `tests/integration/pairwise/` follows
`domainA-domainB.aspect.test.ts` (e.g. `power-contracts.sla.test.ts`,
`workforce-contracts.anchor-band.test.ts`, `economy-workforce.spend.test.ts`).
B3.1 names its new file `construction-topology.test.ts` (no aspect suffix).
BI1 lists `workforce-parts-economy`, `assets-contracts.generations`,
`workforce-orchestration` (three domains dashed together, several missing
an aspect suffix). Not fatal — just inconsistent with the convention the
plan itself claims ("every existing pairwise file" as exemplar).

### M3 — `showStaffPanel`'s current predicate isn't a flag to flip

`src/ui/disclosure.ts:10-12` today is `Object.values(s.workforce.staff).some
(m => m.role !== 'founder')` — a real predicate over live state, not a
`false` literal. B6.1's "RECORDED: show always in Beta" needs to *replace*
this function body (or its call site), not toggle a boolean. Low risk since
the plan's decision is already spelled out, but the Files list should say
"replace body" rather than implying a one-line flip.

### M4 — `unlockedTiers: ['AC1','G1']` "today" is a `new-game.ts` seed, not `assets.ts`'s default

The plan's B1.1 preamble table (line 35 area) and its own comment describe
today's baseline as unlockedTiers `['AC1','G1']`. That's only true via
`new-game.ts`'s explicit seed (per `tests/assertions/manifest.md`'s
"Finding 1" fix) — `initialAssetsState()` itself
(`src/core/domains/assets.ts:74-85`) still returns `unlockedTiers: ['AC1']`
only. B1.1's step 1 test target ("unlockedTiers contains all 4 from
`initialAssetsState()`") implicitly requires moving the source of truth
into `initialAssetsState()` itself, which is a reasonable call but isn't
stated as a decision — worth one sentence so the implementer knows to touch
`assets.ts`'s initializer, not just `new-game.ts`.

---

## What checked out clean

For completeness — these plan claims were verified true against source and
need no changes:

- `reducer.ts` DOMAIN_ORDER (13 domains, construction included), regioned
  ACTION_OWNER/EVENT_OWNER maps with append-only region comments, and
  `MAX_SETTLE_DEPTH = 2` all match exactly.
- `workforce.ts`: `WorkOrderPayload` already has `'construction'` (with
  `targetKind`/`targetId`) and `'electricalFitOut'` kinds; `move` payload
  already has `scope: 'inRoom' | 'crossRoom' | 'crossSite'`; `SKILL_RATE`
  module constant exists exactly as described; `spendRequestedAtTick`
  next-tick-poll pattern confirmed.
- `assets.ts`: `tools: Record<ToolId, Tool>` lives on `AssetsState` as
  claimed; `scheduledFailure`/`nextScheduledEventTick` pattern confirmed;
  book value at 50% (`BALANCE.bookValue.currentGen`) confirmed, with a
  `superseded: 0.25` value already sitting unused in `BALANCE.bookValue` —
  a nice pre-existing hook for B1.1.
- `power.ts`: brownout scheduling, breaker trip/reset with the surge
  window, and `advanceContinuous` all confirmed; `BALANCE.surge.durationTicks`
  already consumed as `SURGE_DURATION_TICKS`.
- `contracts.ts`: `anchor.sign`/`anchor.renew` are real actions with real
  handlers (not stubs); the DR-exempt `slaExempt` field and classifier
  branch exist and read `ctx.selectors.power.selectDrIntervals`, currently
  wired against an always-empty list exactly as the plan describes.
- `economy.ts`: `MonthlyPL` already has `repairsCents`, `freightCents`,
  `contractorCents` fields; `creditLiveMonth`/`spendThisMonthCents`/
  `plHistory` all present and named as the plan assumes.
- `verdigris.ts`/`selectors/verdigris.ts`: `selectAutomationEnabled` exists.
- `catchup.ts:143` hardcoded `3600` confirmed present, exactly the B0.1
  target.
- `tests/balance-sim/`: `greedy-roi-policy.ts` and `fixed-queue-policy.ts`
  both exist; the `saturation-day-bound`/`anchor-beat-window`/
  `anchor-slot-fill`/`no-beat-gap-5-6-days`/`first-hour-progression` rows
  all exist and are ⛔-gated (or `test.fails`, for saturation) as the plan
  assumes.
- `src/scene/renderer.ts`: `SceneEntity.progress` already drives
  `drawProgressBar` — confirmed.
- `src/core/domain-module.ts`'s `DomainModule<S>` interface, and
  `src/core/save.ts`'s `CURRENT_VERSION = 1`/`migrate()`/`deserialize()`
  shape otherwise match the plan's description of the *pipeline* (only the
  migration *storage location* claim in C1 above is wrong).
