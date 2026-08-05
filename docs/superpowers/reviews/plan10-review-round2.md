# Hyperscale 1.0 Plan Review — Round 2 (Rev-2 Re-Review)

Reviewing `docs/superpowers/plans/2026-08-05-hyperscale-1.0.md` (rev 2) against the three round-1
findings docs (`plan10-review-spec.md`, `plan10-review-consistency.md`, `plan10-review-codebase.md`)
and independently re-tracing the dispatch gate table for completeness/cycles, plus spot-verifying
codebase citations against current source.

## Verdict table — round-1 findings

| # | Finding | Severity | Verdict | How |
|---|---|---|---|---|
| Spec-1 | `sites.buildCents` $250k vs spec $150k | Critical | ADDRESSED | C0.2 table: `buildCents: 15_000_000`, cited §5.1, marked "SPEC-GIVEN, not tunable" |
| Spec-2 | `fiber.linkCostCents` $80k vs spec $25k | Critical | ADDRESSED | C0.2 table: `linkCostCents: 2_500_000`, cited §5.1, marked "SPEC-GIVEN" |
| Spec-3 | router's distributed-contract exclusion not in spec | Important | ADDRESSED | C4.2 rewritten: "non-anchor (the spec's ONLY categorical exclusion, §7.2) ... rule is threshold+legality, not category" — distributed offers now evaluated under the threshold rule like anything else |
| Spec-4 | flat `remapDowntimeTicks` contradicts §6.3 scaling | Important | ADDRESSED | C0.2 adds scaled `remap: { baseDowntimeTicksPerSlot: 450, crossRoomMultiplier: 1.5 }`; C4.3 references it consistently: "downtime = placement slot share × baseDowntimeTicksPerSlot × scope multiplier (same-room 1×, crossRoomMultiplier 1.5×, cross-site reuses move.crossSiteDurationMultiplier)" — mirrors the `move.crossSiteDurationMultiplier` precedent as recommended |
| Spec-5 | C0.1's second gap-closing option (tune a balance constant) risked contradicting the ratified "table was wrong, not the constants" rationale | Important | ADDRESSED | C0.1 now states the single document-only resolution: "revise §2 to name the day 5-13 span the deliberate 'first consolidation trough' ... (Balance tuning is CI2's job, never C0.1's.)" — the second option is gone |
| Spec-6 | `blueprint.save` had no stated domain-side tier gate (only UI-level) | Important | ADDRESSED | C3.2: `blueprint.save` now states "ALSO tier ≥3 gated domain-side — §4.6 titles the whole feature 'Orchestration unlock', and Beta's reachability lesson bans UI-only gates" |
| Spec non-finding | `anchor-rack-offline-failure-containment` ⛔ row omitted by name from CI2's enumeration | Minor | ADDRESSED | CI2 now names it explicitly: "`anchor-rack-offline-failure-containment` (the un-named Beta ⛔ residual — review finding)" |
| C-1 | `IncidentKind` collision — plan proposed new `'network.linkCut'` over existing `'link.cut'` | Critical | ADDRESSED | C2.1: "incident using the EXISTING IncidentKind 'link.cut' ... do NOT add a new kind; UN-SKIP incidents.test.ts's pre-wired companion-event omission-guard for it in the same PR" |
| C-2 | No task resolves `ConstructionCompletedEvent.targetKind` widening for `'fiber'` (type gap, blocked by region-ownership rule as originally written) | Critical | ADDRESSED | C1.1 now explicitly owns it: "C1.1 ALSO widens ConstructionCompletedEvent.targetKind to 'room'\|'site'\|'fiber' (topology's region — only this task may touch it) and adds topology's explicit no-op guard for 'fiber'". Verified against source: `domain-events.ts:53` comment confirms `ConstructionCompletedEvent` is topology-owned ("owned/consumed by topology"), so C1.1 is the correctly-authorized task |
| C-3 | Gate table omitted C2.1↔C3.1's real dependency | Critical | ADDRESSED | Gate table now reads `C3.1 → C2.1 (fiber builds ride C3.1's construction-poll extension — REQUIRED ordering, review finding C-3)`, and transitively includes C1.1 via `C1.1 → C3.1 → C2.1` |
| I-1 | C0.2's 5 new milestone kinds duplicated 2 already-wired `MilestoneKind` entries (`threeSites`, `firstSiteConstruction`) | Important | ADDRESSED (mostly) | C0.2 table now reuses both dormant kinds and adds only 4 genuinely-new kinds (`secondSiteOnline`, `firstFiberLink`, `firstDistributedContract`, `fleetCommandUnlocked`), stating "NO duplicate of the two dormant kinds." **Residual gap:** the C0.2 row promises "C6.6 makes its [`firstSiteConstruction`] detection real," but C6.6's own Files/Produces/Steps text never names `firstSiteConstruction` — it only enumerates "the C0.2 milestone kinds detected — secondSiteOnline etc." An implementer following C6.6 in isolation could miss it. Minor, not blocking. |
| M-1 | `LinkId` already exists (non-issue) | — | N/A | No plan text change needed or made; still correct |
| M-2 | Stale "migrations/index.ts does not exist" constraint text | Minor | ADDRESSED | Global Constraints: "`src/core/save/migrations/index.ts` exists as an inert scaffold — still never used; do not touch it" |
| Codebase-C1 | Same as I-1 (milestone kind duplication) | Critical | ADDRESSED | Same resolution as I-1 above |
| Codebase-C2 | Same as C-1 (`link.cut` duplication) | Critical | ADDRESSED | Same resolution as C-1 above |
| Codebase-C3 | `NetworkFiberLinkActivatedEvent` pre-declared and orphaned by the original no-event poll design | Critical | ADDRESSED | C2.1: "network emits its OWN pre-staged event NetworkFiberLinkActivatedEvent (domain-events.ts:198-202, owner network, declared since the alpha and until now orphaned) — self-consumed bookkeeping + the away-report/UI visibility hook." Verified against source: lines 198-202 are exactly this interface. |
| Codebase-I1 | `selectors/network.ts`/`events.ts` are empty stubs, not "frozen signatures to fill" | Important | ADDRESSED | C2.1: "currently an empty `export {}` — CREATE the selector bodies, no frozen signatures exist"; C5.1: "currently empty `export {}` — CREATE the bodies". Both also now say the `never`-typed state fields get "FULL replacement, not extension" |
| Codebase-I2 | `BlueprintTemplate`/`blueprint.save`/`stamp` shapes materially differ from plan's proposal — "finish" undersold the rework | Important | ADDRESSED | C3.2 reframed: "a REDESIGN, not a finish (review finding)" — explicitly calls out the alpha's single-uniform-rowSpec shape, the placeholder id-allocation at workforce.ts:1314-1318, and requires resolving it "against real topology allocation" plus new capture-from-room logic |
| Codebase-I3 | `BALANCE.site1.*` is fleet-wide despite its name; C1.1 didn't say what a new site's `feedCapacityMW` should be | Important | ADDRESSED | C1.1: "New sites come online with feedCapacityMW = BALANCE.site1.stockFeedMW and zero feed upgrades — site1.* is a fleet-wide constant namespace despite its name (verified...)". Verified against source: `balance.ts:130` `stockFeedMW: 30` exists |
| Codebase-I4 | `ScreenRouter.tsx` wrongly listed as a candidate destination-switching file; real mechanism is `App.tsx`'s `CenterDestination` | Important | ADDRESSED | C6.1 and C6.5 both now cite only `App.tsx` with the `CenterDestination` pattern and line refs (52, 128-156); `ScreenRouter.tsx` no longer appears in either file list. Verified against source: `App.tsx:52` `export type CenterDestination = ...` confirmed |
| Codebase-I5 | CI3 needs a crafted-mid-game-save loader not in `helpers.ts` and not in the plan's file list | Important | ADDRESSED | CI3 file list now explicit: "`tests/e2e/helpers.ts` (ADD a crafted-save loader — serialize a hand-built GameState via save.ts's real serializer, inject into localStorage pre-boot; only freshBoot exists today)" |
| Codebase-I6 | `Build.targetKind` already has `'site'` but not `'fiber'` — plan's parity claim between site/fiber builds wasn't equally true | Important | ADDRESSED (implicitly) | C1.1 correctly states "Build.targetKind already supports 'site'" (accurate — verified `construction.ts:20` is `'room' \| 'site'`). C3.1's poll-extension text doesn't separately flag that it must widen `construction.ts`'s own `Build.targetKind` union to add `'fiber'`, but per C-2's original analysis this was already a same-file, no-ownership-conflict change requiring no cross-task coordination — not a blocker, just implicit rather than stated. |

## New defects found in this round

### NEW-1 (Critical) — Task C6.3 has no dispatch gate at all

Re-tracing the full gate table against every task in the plan: **every task appears in the gate table
except C6.3** (Staffing geography UI). Every other Track-6 task is explicitly gated behind its
data-dependency track — `C1.1 → C6.1`, `C1.1, C2.1 → C6.2`, `C3.2 → C6.4`, `C4.2 → C6.5`, `C5.1 → C6.6`
— establishing that the plan's authors do intend cross-track UI dependencies to be named explicitly.
C6.3 is the one exception: it has zero incoming or outgoing edges anywhere in the gate table.

But C6.3's entire content depends on C3.1: "home base display, relocate control with cost+confirm,
coverage copy, travel-time note on cross-site claims ... networkTech hire button joins the role list
(per-role costs from C3.1)" — `homeSiteId`, `staff.relocate`, coverage/travel logic, and the
`networkTech` role all originate in C3.1. Only the catch-all `all C-tracks → CI1` constrains C6.3, which
guarantees it finishes before integration but does nothing to stop it being dispatched as a concurrent
worktree agent alongside or before C3.1 — precisely the hazard the original C-3 finding was raised
against (C6.3 would be built against types/actions that don't exist yet). Add `C3.1 → C6.3` to the gate
table.

### NEW-2 (Important) — C6.5's Migrate control depends on C4.3, but the gate table only wires C4.2 → C6.5

C6.5's file list explicitly requires C4.3's output: "`ContractBoard.tsx` (... Migrate control on
placements per C4.3 — RECORDED: the placement-migrate picker lives in ContractBoard's contract rows
...)" — this needs the `placement.remap` action C4.3 defines. The gate table has `C4.2 → C6.5` but no
`C4.3 → C6.5` edge, and nothing else transitively orders C4.3 before C6.5 (C4.3 is otherwise only
connected to `C4.3 → CI2's anchor-renewal un-gate`). Add `C4.3 → C6.5` (or fold into the existing
`C4.2, C4.3 → C6.5`).

Both gaps are the same class of defect as the original C-3 finding (missing gate edge enabling
unordered parallel-worktree dispatch of functionally-dependent tasks) and were not present in either
round-1 finding — they're new, introduced or exposed by the rev-2 rewrite's gate-table changes.

## Verdict

**NOT CLEAN.** All 6 spec findings, all 3 consistency-review Critical findings + 1 Important, and all 3
codebase-review Critical findings + 6 Important findings from round 1 are ADDRESSED, verified either by
direct plan-text inspection or by re-checking the cited source lines. One round-1 Important finding
(I-1/C1, milestone kinds) is addressed at the balance-table level but leaves a minor loose thread in
C6.6's own task text (not blocking).

Two NEW gate-table completeness gaps were found in this round's independent re-trace, one Critical
(C6.3 has no gate at all) and one Important (C6.5 missing the C4.3 edge). Both should be fixed —
add `C3.1 → C6.3` and `C4.3 → C6.5` to the dispatch gate table — before dispatch.
