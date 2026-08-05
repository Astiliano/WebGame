# Plan Review — Implementability Against the Actual Codebase

**Plan reviewed:** `docs/superpowers/plans/2026-08-05-hyperscale-1.0.md`
**Base verified:** working tree at `ed0971d` (matches plan's stated base) — confirmed via `git log --oneline -1`.
**Lens:** does every "exists / already / partial" claim in the plan match what's actually in source? Are the proposed interfaces free of undisclosed conflicts with existing types/state?

---

## CRITICAL findings

### C1. `MilestoneKind` already reserves two of C0.2's "new" milestone kinds — plan is unaware, risks duplicate/dead vocabulary

`src/core/domain-types.ts:56-64`:
```ts
export type MilestoneKind =
  | 'firstContractRevenue'
  | 'firstRackPost'
  | 'firstPreventedFailure'
  | 'firstMillionMonth'
  | 'firstMegawatt'
  | 'fiveNines'
  | 'threeSites'
  | 'firstSiteConstruction';
```
`src/core/domains/progression.ts:121` and `:136` already implement live `MILESTONE_CHECKS` entries for both:
```ts
threeSites: (ctx) => ctx.selectors.topology.selectAllSiteIds(ctx.prevState).length >= 3,
...
// No action or selector exists anywhere for constructing a NEW SITE ...
// Structurally present; never fires in alpha.
firstSiteConstruction: () => false,
```
The comments are explicit: `threeSites` is "checked every tick like any other milestone, it just never actually evaluates true within alpha's reachable content. Not a stub: the code is correct for whenever multi-site content exists," and `firstSiteConstruction` is waiting specifically on "no action or selector exists anywhere for constructing a NEW SITE" — i.e. it is pre-wired for exactly C1.1's `site.build`.

C0.2's balance table (`docs/.../2026-08-05-hyperscale-1.0.md:36`) proposes `secondSiteOnline`, `firstFiberLink`, `firstDistributedContract`, `fleetCommandUnlocked`, `threeSitesOnline` as *additions* to `MilestoneKind`, with no acknowledgment that `threeSites` (near-identical semantics, already implemented, already tested-ready) and `firstSiteConstruction` (already reserved, already wired into `MILESTONE_CHECKS`/`MILESTONE_KINDS`) exist. Landing `threeSitesOnline` alongside `threeSites` creates two milestones checking the same condition; landing `secondSiteOnline` without reconciling `firstSiteConstruction` either leaves `firstSiteConstruction` permanently dead (`() => false` forever, MilestoneKind is documented elsewhere as append-only/never-pruned) or duplicates its intended trigger. This needs a reconciliation decision in C0.2/C6.6, not a blind append.

### C2. `IncidentKind` already has `'link.cut'` — C2.1's proposed `'network.linkCut'` is a duplicate

`src/core/domain-types.ts:27-34`:
```ts
export type IncidentKind =
  | 'rack.failed'
  | 'cooling.failed'
  | 'breaker.tripped'
  | 'power.brownout'
  | 'contract.slaBreached'
  | 'budget.breach'
  | 'link.cut';
```
`link.cut` is already a member of the shared, append-only `IncidentKind` vocabulary (and of `KNOWN_INCIDENT_KINDS`, domain-types.ts:41-49) — clearly reserved for exactly the fiber-cut incident C2.1 describes. The plan's C2.1 Interfaces block (line 158-159) says: "add 'network.linkCut' to IncidentKind in domain-types.ts — shared vocab file, single-line append, flagged" — unaware `link.cut` already exists for this purpose. Implementers must reuse `'link.cut'`; adding `'network.linkCut'` creates two incident kinds for the same event class in an append-only enum that (per the plan's own Global Constraints) never gets cleaned up.

### C3. `network` region already declares an owner event C2.1's chosen mechanism never emits

`src/core/domain-events.ts:198-202`:
```ts
// === network region — owner: network — append-only ===
export interface NetworkFiberLinkActivatedEvent {
  readonly kind: 'network.fiberLinkActivated';
  readonly linkId: LinkId;
}
```
This event is pre-declared and owned by `network`, presumably staged during alpha/Beta scaffolding for exactly the fiber-build-completes moment C2.1 implements. But C2.1's "RECORDED FINAL" decision (plan line 154-156) is a **silent poll**: "network polls construction state next-tick (builds[`build-<linkId>`].status === 'complete' ⇒ link up) — no event ownership change, no cross-region touch." Under that design `network.fiberLinkActivated` is never emitted by anything C2.1 builds, leaving a real, owner-flagged, already-reserved event orphaned. Either the plan should use this event (network.tick emits it when a link transitions to 'up', consumed by whoever needs the moment — UI notice, `firstFiberLink` milestone, etc.) or explicitly document the decision to leave it permanently unused. Right now the plan doesn't know it exists.

---

## IMPORTANT findings

### I1. `selectors/network.ts` and `selectors/events.ts` have no "frozen signatures" to fill — they are empty stub files

`src/core/selectors/network.ts` and `src/core/selectors/events.ts` (both, verbatim):
```ts
// No consumers named in this plan yet (task-F9-brief.md) — empty module.
// Ships as a no-op stub through alpha and Beta (global-constraints.md).
export {};
```
C2.1's file list (plan line 140) says "Modify: ... `src/core/selectors/network.ts` (fill frozen signatures)" and C5.1 similarly (line 322) talks about `selectors/events.ts`. There is nothing frozen to fill — these files are empty. Not a blocker (selectors are cheap to author from scratch, and `selectLinkBetween`/`selectLinkBandwidth`/`selectAllLinks`/`selectActiveEvents` are reasonably specified elsewhere in the plan), but the "fill" framing is factually wrong and should be corrected to "author" so an implementer doesn't go looking for signatures that don't exist.

Related: `NetworkState.links: Record<LinkId, never>` (network.ts:7) and `EventsState.scheduled: never[]` (events.ts:6) are `never`-typed placeholders, not "minimal-but-real" extensible shapes — C2.1/C5.1 correctly plan a full type replacement, but should be aware this is a hard replacement of the field's type, not an additive change (existing `initialNetworkState`/`initialEventsState` factory functions and the `NetworkAction`/`EventsAction = never` action-union stubs also need replacing, not extending).

### I2. Existing `BlueprintTemplate`/`blueprint.save`/`blueprint.stamp` shapes materially differ from C3.2's proposed interfaces — "audit + finish" undersells the rework

`src/core/domains/workforce.ts:200-204`:
```ts
export interface BlueprintTemplate {
  id: string;
  name: string;
  rowSpec: { rackTier: HardwareTier; coolingUnitSpec: CoolingUnitSpec };
}
```
This is a single uniform row spec, stamped N times (`ctx.balance.rowSlots` installs) into one room. The plan's C3.2 (line 226) proposes:
```ts
Blueprint: { id; name; rows: number; racksPerRow: { tier: HardwareTier; count: number }[]; coolingUnits: number }
```
— a materially different, heterogeneous-multi-row shape. These are not the same data model; adopting the plan's shape is a redesign of `BlueprintTemplate`, not a completion of it.

Action shapes also differ:
- Existing: `{ kind: 'blueprint.save'; template: BlueprintTemplate }` (workforce.ts:266) — the caller constructs and passes the whole template; there is **no** existing "capture a template from a live room" logic anywhere.
- Plan (line 227-228): `{ kind: 'blueprint.save'; roomId; name }` — "captured FROM an existing room." This is new capture logic, not present today.
- Existing stamp payload: `{ kind: 'blueprint.stamp'; templateId: string; targetRoomId: RoomId }` (workforce.ts:267, `stampBlueprintAction` workforce.ts:1293-1338) vs. plan's `{ kind: 'blueprint.stamp'; blueprintId; roomId }` (line 229) — field renames (`templateId`→`blueprintId`, `targetRoomId`→`roomId`) that need an explicit decision, not silent renaming.

Additionally, `stampBlueprintAction`'s current implementation carries a documented placeholder (workforce.ts:1314-1318): row/slot/cooling ids are "a deterministic placeholder ... generated the same ctx.rng-derived way ... pending a real topology allocation call once that track lands (task-T3.2-report.md)." C3.2's plan doesn't address whether this placeholder is still live or has since been resolved by topology — worth a direct check before scoping C3.2 as "finish the existing partial impl."

### I3. `BALANCE.site1.*` is a fleet-wide constant with a misleading name, not a per-site namespace — resolves the reviewer's "does site-scoped balance block 3 sites" concern as NO, but C1.1 doesn't say what a new site's `feedCapacityMW` should be

`src/core/balance.ts:124-140` defines `site1: { floorPositions, rowBreakerMW, rowBreakerUpgradeCents, l1RowBreakerUpgradeCents, coolingUnitCents, stockFeedMW, feedUpgrade1, feedUpgrade2, roomFacilityFeedMW, g2RowBreakerMW, l1RowBreakerMW }`. Every consumer — `topology.ts:116,120,219,264-265,279` (room build, row build, breaker upgrade, feed upgrade), `assets.ts:162,585` (cooling purchase cost), and 3 UI files — reads `BALANCE.site1.X` **unconditionally**, with no siteId branching anywhere. Despite the name, this already functions as a fleet-wide constant applied identically to any site's rooms — it does **not** block a 3-site world; there's no site-scoped balance data to reconcile.

However, C1.1's Interfaces block (plan line 97-111) never states what `feedCapacityMW` a newly `site.build`-created site gets. `new-game.ts:79` sets the starter site's `feedCapacityMW: BALANCE.site1.stockFeedMW` — the obvious, only-consistent answer for site 2/3 is to reuse the same (confusingly-named) constant, but the plan should say so explicitly in the Produces block rather than leave it implicit.

### I4. `ScreenRouter.tsx` is not the app's destination-switching surface — the real pattern is `App.tsx`'s `CenterDestination`

`src/ui/ScreenRouter.tsx` only swaps Scene/Table for a single active room (`roomId` is its only prop); its own header comment already anticipates this: "MapView/FleetCommandPanel are later center-stage states (post-alpha)." The actual top-level destination mechanism already exists in `src/ui/App.tsx:52` (`export type CenterDestination = 'stage' | 'budget' | 'assets' | 'settings'`) plus the `CenterStage` component (App.tsx:128-156) and `SitePanel`'s `onSelectDestination` wiring. `ScreenRouter` is only rendered when `destination === 'stage'` (App.tsx:139) — it needs zero map/Fleet-Command-related changes.

C6.1 (line 343) and C6.5 (line 377) both list "Modify: ... `ScreenRouter.tsx`/`App.tsx` (destination)" as if these are two candidate files for the same job. They aren't — extending `CenterDestination` to `'map' | 'fleetCommand'` and wiring `SitePanel`'s nav is the entire job; `ScreenRouter.tsx` itself is out of scope for this task. Minor as stated, but worth correcting so an implementer doesn't go looking for a destination router that isn't there.

### I5. CI3's flagship e2e needs a "crafted mid-game save" loader that doesn't exist and isn't in the plan's file list

`tests/e2e/helpers.ts` exports only `freshBoot`, `readDebugCashCents`, `acceptAndAssignStarterOffer`, `readGameStateDump`, `dismissAwayReportIfPresent`, `findUnderConstructionRoomId`, `readRoomStatus` — every existing e2e spec boots from a genuine fresh `new-game` state (`freshBoot`) and reaches its target state via real gameplay actions plus clock-mocked catch-up (see `save-reload-catchup.spec.ts`). CI3 (plan line 416) requires starting from "a crafted mid-game save (post-saturation cash)" — no such loader exists today. It's buildable (`src/core/save.ts:214` — `STORAGE_KEY = 'hyperscale.save'`, `exportSave(state)` — write a crafted `GameState` via `exportSave` into `localStorage` before navigation, same technique the `visibilitychange` test already uses for `hyperscale.lastSeen`), but CI3's file list only creates the `.spec.ts`; it doesn't call out modifying `helpers.ts` to add this loader, which is real, non-trivial new work (constructing a valid post-saturation v3 `GameState` fixture).

### I6. `Build.targetKind` already includes `'site'` but not `'fiber'` — the plan's two "reuse the pipeline" claims aren't equally true

`src/core/domains/construction.ts:20`: `targetKind: 'room' | 'site';` — and `siteIdForBuild` (construction.ts:81-83) already branches on `targetKind === 'site'`. So C1.1's claim that construction "gains targetKind 'site' handling" is mostly already scaffolded at the type level (only `createMissingBuilds`, construction.ts:111-138, needs to actually *create* `'site'` builds — today it only derives from `topology.selectRoomsForSite`). By contrast, C2.1's fiber-build-reuses-construction claim (line 151-156) requires a **third** union member, `'fiber'`, that doesn't exist yet at all — a bigger lift than the site case, but the plan's "same solution as construction" phrasing implies parity between the two that isn't there in the current code.

---

## Confirmed sound (no conflict found)

- `Site` interface (`topology.ts:9-14`) has no `location` field today — C1.1's addition is clean, no conflict.
- `StaffMember` (`workforce.ts:123-138`) has no `homeSiteId` — C3.1's addition is clean.
- `hashRoll(seed, entityId, purpose, timeIndex)` (`src/core/prng.ts:21`) matches the argument order used by every plan citation (`hashRoll seed/linkId/'fiber-cut'/epoch`, `hashRoll seed/siteId/'site-event'/epoch`).
- `total-to-fleet-command` manifest row (`tests/assertions/manifest.md:26`) is cited verbatim and its current text ("out of Beta 1.0 scope... not attempted this round") is consistent with the plan's intent to un-gate it in CI2.
- C4.3's `placement.remap` is well-grounded: `tests/balance-sim/assertions/anchor-renewal-reachable-organically.test.ts` documents in detail (lines 11-55) that the real blocker is "no domain mechanism ... to change what those 2 placements point at" (immutable `Rack.tier`, append-only `Placement.rackId`) — exactly what `placement.remap` (re-pointing `placementId` to `toRackId`) fixes. The file also flags a second, independent bug (`contract.buyout` doesn't clear `anchorSlot`) that C4.3 correctly does not need to touch since remap sidesteps the buyout path entirely.
- `ACTION_OWNER`/`EVENT_OWNER` region scaffolding for `network` and `events` already exists in `domain-events.ts` (lines 198, 204) as append-only headers — structurally ready for C2.1/C5.1 to add to (module the C3 finding about the pre-existing `network.fiberLinkActivated` entry).

---

## Verdict

**NOT READY — 3 Critical, 6 Important findings.** The plan's architecture and phasing are sound and most "exists/partial" claims check out, but it was written without discovering pre-existing forward-declared scaffolding: two of C0.2's five "new" milestone kinds duplicate already-implemented `MilestoneKind` entries (`threeSites`, `firstSiteConstruction`), C2.1's incident-kind addition duplicates the existing `'link.cut'`, and C2.1's chosen no-event poll design orphans an already-declared, owner-flagged `network.fiberLinkActivated` event. None of these are hard blockers — each is a same-day reconciliation (reuse vs. add, confirm vs. abandon) — but landing the plan as literally written would create real vocabulary duplication in files the plan itself calls "append-only, never pruned." C0.2 and C2.1 need a pass against `domain-types.ts` and `domain-events.ts` as they actually stand before dispatch.
