# Hyperscale 1.0 Plan Review — Internal Consistency & Interface Coherence

Reviewer lens: cross-task interface tracing (FiberLink/LinkId, selectLinkBandwidth, thermal.ambientShift,
assets.resaleFactorChanged, contracts.boardFlood, placement.remap, remapDowntimeTicks, selectSiteKpis,
selectRoutedSuggestions, homeSiteId/travel math, site.build↔construction poll, fiber.build↔construction
poll↔network completion poll, blueprint shapes, event-scheduling→effect-event emission, refund event,
milestone kinds), gate-table correctness, region-ownership, settle-depth, and un-writable-test detection.

Plan reviewed: `docs/superpowers/plans/2026-08-05-hyperscale-1.0.md`
Beta plan (Global Constraints incorporated by reference): `docs/superpowers/plans/2026-08-04-hyperscale-beta.md`
Codebase checked against: current `main` (Beta shipped — `CURRENT_VERSION = 2`, construction/workforce/
contracts/economy/power/thermal/topology/progression/verdigris/incidents all real; `network`/`events`
still stubbed).

All findings below were verified by reading the actual current source, not just the plan text.

---

## Critical

### C-1. C2.1's IncidentKind instruction collides with an already-reserved, already-wired kind

C2.1's Produces block says: *"add `'network.linkCut'` to IncidentKind in domain-types.ts — shared vocab
file, single-line append, flagged."*

The codebase already has a designated kind for exactly this: `src/core/domain-types.ts:34` —
`IncidentKind` includes `'link.cut'` (and `KNOWN_INCIDENT_KINDS` line 48), explicitly commented as
following the `entity.verb` convention alongside `rack.failed`/`cooling.failed`/`breaker.tripped`
(domain-types.ts:17-26). It is not vestigial:

- `src/core/domains/incidents.test.ts:440-456` — the companion-event *omission guard* maps
  `'link.cut'` → `{ file: 'network.ts' }` (arch §2.10's designated owner) and currently **skips** the
  emission-scan only because `network.ts` is still a no-op stub, with the skip reason spelled out
  verbatim: *"network.ts is still F6's no-op stub ... no incident.recorded emission exists yet to scan
  for."* This is a pre-built tripwire waiting for exactly the C2.1 task — it activates the moment
  network goes real.
- `src/ui/format.ts:202,250` already has display copy for `'link.cut'` ("fiber link cut").
- The Beta+alpha fixtures (`save-v1-minimal.json:264`, `incidents.realistic.ts:109`) already carry
  `'link.cut'` in their aggregate maps.

If C2.1 is implemented as literally written, it creates a second, differently-named incident kind
(`'network.linkCut'`, breaking the established `entity.verb` naming convention used by every other
kind) while leaving `'link.cut'` permanently unemitted — which **fails the existing omission-guard test**
the moment `network.ts`'s stub is deleted (incidents.test.ts:459's coverage-map test also requires every
`KNOWN_INCIDENT_KINDS` entry be mapped and, once emission-checking activates, actually emitted). C2.1
should use the existing `'link.cut'` kind and simply lands the emission network.ts's incidents-test
skip note is already waiting for — no domain-types.ts edit needed at all.

### C-2. No task resolves `construction.completed`'s type for the fiber target kind it will be asked to carry

Chain: C3.1 (Track 3, owns `construction.ts`) extends `createMissingBuilds` to also derive **fiber**
builds (`Build targetKind: 'fiber'`, `id: build-<linkId>`) alongside the existing room/site kinds. That
requires widening `construction.ts`'s own `Build.targetKind`/`targetId` unions to include `'fiber'` /
`LinkId` — fine, same file, same track, no ownership issue.

But `construction.ts`'s `progressAndCompleteBuilds` (construction.ts:158-164) is generic and
**unconditionally** emits on every completing build:

```ts
events.push({ kind: 'construction.completed', buildId: build.id, targetKind: build.targetKind, targetId: build.targetId });
```

`construction.completed`'s actual type — `ConstructionCompletedEvent` — lives in `domain-events.ts`'s
**topology-owned region** (domain-events.ts:54-59) and is typed `targetKind: 'room' | 'site'`,
`targetId: RoomId | SiteId`. It does **not** include `'fiber'`/`LinkId`. Once `Build.targetKind` widens
to include `'fiber'`, this `events.push(...)` call stops type-checking under TS strict for any fiber
build's completion — a hard compile error, not a judgment call.

C2.1's own "RECORDED FINAL" text heads off the *consumption* side ("network polls construction state
next-tick ... no event ownership change, no cross-region touch") — but that only means network doesn't
need to *read* this event; it does nothing about construction.ts still trying to *construct* one for a
`'fiber'`-targeted build every time one completes. Two ways to fix it exist (special-case the emission
in construction.ts to skip `'fiber'`-targeted builds, or widen `ConstructionCompletedEvent` to include
`'fiber'`/`LinkId`), and the plan picks neither — worse, the second option is **blocked by the plan's
own region-ownership rule** (only topology's track, C1.1, may edit that event's owning region, and C1.1
runs before C2.1/C3.1 exist and its Produces block never mentions `'fiber'`). This is the "un-writable
brief" case: whichever of C2.1/C3.1 lands second hits a real compiler error with no path forward
documented anywhere in the plan.

Compare to how the plan correctly handled the *identical* shape of problem for `'site'`: `'site'` was
pre-added to `ConstructionCompletedEvent.targetKind` (already in the codebase — see the non-issue note
below) and C1.1 explicitly owns wiring `topology.ts`'s consumption of it. Fiber needed the same
treatment and didn't get it.

### C-3. Gate table omits C2.1's real dependency on C3.1

C2.1 (fiber build) rides the same "reuse the construction domain pipeline" mechanism C1.1 (site build)
uses, and for the identical reason: both need C3.1's `createMissingBuilds` poll extension to actually
derive their `Build` records (C1.1's own text: *"EXTEND ITS POLL in C3.1 ... C1.1 lands the topology
side"*; C2.1's own text: *"C3.1 extends the poll"*, and its Steps line literally says *"TDD: build
lifecycle through the real construction pipeline (**post-C3.1** pairwise; pre-merge, poll-unit tests
with hand-set builds)"* — an explicit admission the task can't be fully exercised without C3.1).

The dispatch gate table captures this correctly for C1.1: `C1.1 → C2.1, C3.1` puts C1.1 before C3.1 (so
C3.1's poll extension can see C1.1's site-shell shape). But it captures **nothing** for C2.1↔C3.1: both
are gated only by C1.1 and are otherwise parallel siblings —

```
- C1.1 → C2.1, C3.1, C4.1, C6.1, C6.2
```

— so a subagent-driven-development orchestrator following this table literally can (and, per the "same
ownership map; no git stash" parallel-worktree instruction at the top of Phase C1, is expected to)
dispatch C2.1 and C3.1 as concurrent worktree agents. Whichever merges first leaves the other unable to
land its half of the fiber-build pipeline without a second pass, and C2.1's own tests are stuck at
"hand-set builds" rather than the real pipeline indefinitely unless something outside the gate table
enforces ordering. The gate should read `C1.1, C3.1 → C2.1` (or C2.1 should be moved out of Phase C1's
parallel dispatch entirely and sequenced after C3.1, matching how C5.1 is already sequenced after its
three prerequisites in its own dedicated "Track 5 — sequential" note).

---

## Important

### I-1. C0.2's new milestone kinds duplicate two existing, already-wired MilestoneKind entries the plan never looked at

C0.2's balance table adds `milestones1_0` = `secondSiteOnline, firstFiberLink, firstDistributedContract,
fleetCommandUnlocked, threeSitesOnline`. `MilestoneKind` (domain-types.ts:56-64) **already contains**
`'threeSites'` and `'firstSiteConstruction'`, and both are live, tested code in `progression.ts`, not
placeholders in name only:

- `threeSites` (progression.ts:121): `ctx.selectors.topology.selectAllSiteIds(ctx.prevState).length >= 3`
  — real detection logic, already correct for multi-site, currently untriggerable only because alpha/Beta
  are single-site. `progression.test.ts:161-176` proves it fires exactly once 3 sites structurally exist.
  Once C1.1 ships the 3-site cap, **this milestone starts firing with zero code changes** — `1.0`'s
  proposed `threeSitesOnline` is a straight duplicate of a milestone that already exists and will already
  work.
- `firstSiteConstruction` (progression.ts:136): structurally present, hardcoded `() => false`, with an
  explicit comment: *"No action or selector exists anywhere for constructing a NEW SITE ... multi-site is
  a post-alpha unlock ... never fires in alpha."* C1.1's `site.build` action is exactly the missing
  ingredient this was written to wait for — and no task in the 1.0 plan (including C6.6, the task that
  does touch `progression.ts` for the new milestone kinds) assigns anyone to give it a real check. It
  would ship 1.0 still hardcoded `false` forever, sitting immediately next to a newly-added
  `secondSiteOnline` that (by name) means almost exactly the same thing.

Neither pre-existing kind is mentioned anywhere in the 1.0 plan text, including the plan's own
self-review section ("Placeholder scan: all RECORDED decisions resolved inline") — which is precisely the
class of thing that scan should have caught. C0.2/C6.6 need to either retire/reuse `threeSites` and
`firstSiteConstruction` instead of introducing `threeSitesOnline`/(new) `secondSiteOnline`, or explicitly
record why both should coexist.

---

## Minor

### M-1. LinkId already exists — non-issue, but worth confirming explicitly since the plan never states it

`LinkId` (`src/core/ids.ts:17`, brand + constructor at line 33) already exists, is already imported by
`domain-events.ts` (for the already-shipped `network.fiberLinkActivated` event) and by the current
`network.ts` state-shape file. C2.1 doesn't need to create it and doesn't claim to — it just writes
`id: LinkId` in `FiberLink` as a given. No task collides with it. Flagging only because the review brief
asked the question directly: answer is "pre-existing, C2.1 correctly reuses it, no owning task needed."

### M-2. Stale carried-forward constraint text

The 1.0 plan's Global Constraints say "All alpha + Beta Global Constraints carry forward verbatim,"
which pulls in the Beta plan's claim: *"There is NO central migrations file —
`src/core/save/migrations/index.ts` does not exist and must not be created."* That file **does exist**
today (`src/core/save/migrations/index.ts`, an intentionally-empty scaffold from alpha's T5.3, `export
{}`) — harmless (nothing imports from it, `save.ts`'s real `migrate()` chains `DomainModule.migrations`
per-domain as the constraint correctly describes), but an implementer who checks the constraint against
the repo will find it factually false about the file's existence, only true about it having no exports/
role. Not blocking; worth a one-line correction ("exists as an inert scaffold; still must not gain
migration logic of its own") if anyone revises the carried-forward text.

---

## Verdict

**NOT CONSISTENT — 2 Critical, 1 Critical (gate-table), 1 Important, revise before dispatch.**

Three Critical findings are all concrete, verifiable-against-source defects, not judgment calls: (C-1) a
shared-vocab naming collision that will fail an existing test the moment network.ts goes real, (C-2) a
genuine TypeScript type gap in the fiber-build completion path that no task is positioned to fix under
the plan's own region-ownership rule, and (C-3) a missing dispatch-gate edge that lets two tasks with a
real functional dependency on each other be scheduled as parallel, unordered worktree agents. One
Important finding (I-1) duplicates two already-real pieces of milestone-detection code the plan's own
self-review should have caught. None of these are cosmetic — C-1 and C-2 will produce failing tests /
compile errors respectively if implemented as written, and C-3 creates exactly the kind of parallel-
worktree hazard the plan's own Global Constraints (no-stash, ownership-map discipline) are trying to
guard against.
