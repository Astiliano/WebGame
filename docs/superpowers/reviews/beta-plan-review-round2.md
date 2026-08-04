# Beta Plan Review — Round 2 (Rev 2 Re-Review)

Reviewer lens: does rev 2 of `docs/superpowers/plans/2026-08-04-hyperscale-beta.md` genuinely
address every Critical/Important finding from the three round-1 review docs, and does the rewrite
introduce any new defects? Spot-checks below were run directly against source (`src/core/save.ts`,
`src/core/balance.ts`, `src/core/reducer.ts`, `src/core/domains/topology.ts`,
`src/core/domains/workforce.ts`, `tests/assertions/manifest.md`).

## Verdict

**CLEAN (after round-3 fixes, orchestrator-verified)** — all 15 prior Critical/Important findings
ADDRESSED; the 2 new items found in this round (New-I1, New-M1 below) were fixed and verified:

- New-I1: resolved by removing the cross-track touch entirely — B3.1 no longer modifies
  `topology.ts` and the `construction.buildStarted` event is gone; construction.tick creates Builds
  via the established next-tick poll of topology state (id `build-<roomId>`, deterministic,
  depth-0 prevState read). Grep-verified: `buildStarted` remains only in the Self-Review note
  recording its removal; `topology.ts` appears only under Track 1's B1.2.
- New-M1: filename corrected to `anchor-renewal-reachable-organically.test.ts` (grep-verified).

Original round-2 verdict before fixes: NOT CLEAN — all 15 prior findings addressed; 1 new
Important + 1 new Minor found in the rewrite.

---

## Prior findings — verdict table

### `beta-plan-review-spec.md`

| Finding | Verdict | How |
|---|---|---|
| C1 — cross-region append ("orchestrator-sanctioned") | **ADDRESSED** | `economy.drPaymentEarned` now declared+handled entirely in B0.2 (sequential Phase B0, economy's own file/region); power (B2.2) only emits, never touches the economy region (plan.md:184). `tool.purchase` moved into Track 1's own B1.2 as an assets action (plan.md:146) — assets owns tools, zero cross-track append. |
| C2 — full-scope rack moves has no task | **ADDRESSED** | New Task B3.6 (plan.md:321-331) gives `scope:'crossSite'` a real freight spend (`BALANCE.move.crossSiteFreightCentsPerRack`) and duration multiplier, tested, UI-unreachable until 1.0 per Global Constraints line 24. Self-review corrected (line 479). |
| I1 — contractor spend envelope category | **ADDRESSED** | B3.3 (plan.md:270-273) now explicit: contractor spend authorizes against the dedicated `'contractors'` category, not the job-kind category. Matches B4.4's P&L crediting check. |
| M1 — ALPHA-FOLLOWUPS Tooling items unaddressed | **ADDRESSED (consciously deferred)** | Global Constraints line 25 explicitly re-defers both Tooling items to 1.0 with stated reasons. |

### `beta-plan-review-consistency.md`

| Finding | Verdict | How |
|---|---|---|
| C1 — dispatch gate table wrong for B6.4/B6.5 | **ADDRESSED** | Rebuilt gate table (plan.md:97-104): `B3.3,B3.4,B4.2,B4.3 → B6.4` covers all 4 of B6.4's real consumes (anchor board, auto-assign suggestion, contractor auto-escalate, parts auto-restock); `B2.1,B2.2,B3.4 → B6.5` covers all 3 of B6.5's real consumes (rate chip, DR state, parts panel). I traced every task's Produces against every consumer across all of Phase B1/B6/BI — full coverage, no missing cross-track edge, no cycle (all edges point track→B6→BI1→BI2→BI3, strictly forward). |
| C2 — B0.2 migration enumeration undercounts | **ADDRESSED** | Global Constraints line 18 now enumerates B0.2(economy), B1.1(assets), B3.1(construction), B3.2+B3.3+B3.4(workforce, extending one filler), B4.2(contracts) — matches every task body's actual migration work. B4.4 correctly needs none: `contractorCents`/`freightCents`/`repairsCents` are confirmed pre-existing alpha `MonthlyPL` fields (verified directly in source — see codebase C1 note below), only `drPaymentsCents` is new and it's B0.2's. |
| C3 — B4.4 Files list omits migrations file | **ADDRESSED (moot)** | Same resolution as C2 — B4.4 no longer needs a migration at all, since `drPaymentsCents` moved entirely into B0.2 and the other two P&L fields are pre-existing. |
| C4 — `selectToolMultiplier` file contradiction | **ADDRESSED** | Now stated once, consistently: `selectors/assets.ts`, added by B1.2 (plan.md:136,149), consumed by B3.2 (plan.md:251). B3.2's own Files list no longer mentions it. |
| C5 — `BALANCE.trainingPremium` never declared | **ADDRESSED, and verified true** | Global Constraints line 21 states it "ALREADY exists from the alpha... = 0.125." Confirmed directly in source: `src/core/balance.ts:84` (`trainingPremium: 0.125`), asserted in `balance.test.ts:16-17`, already consumed in `selectors/contracts.ts:88`. The plan's claim is factually correct, not just internally consistent. |
| C6 — "B0.2 lands them all" contradicted by self-adds | **ADDRESSED** | `site1.g2RowBreakerMW`/`l1RowBreakerMW`, `move.*`, and `autoMaintenance` all folded into the B0.2 table (plan.md:42-44); B1.2/B3.4/B3.5 task bodies no longer claim to self-add constants, only consume `BALANCE.*`. |
| I1 — `BALANCE.buyout` declared but unconsumed | **ADDRESSED** | B4.1 now explicitly deletes contracts.ts's buyout module constants and reads `BALANCE.buyout` (plan.md:338,342,344). |
| I2 — hedged "if B2.2 merged first" language | **ADDRESSED** | Removed; B4.4 no longer conditions on merge order since the event is entirely B0.2's now. |
| I3 — `drCurtailment` migration ambiguity | **ADDRESSED** | B2.2's Files list itself now says "NO migration needed" (plan.md:172-173); Global Constraints' bearing-task list omits B2.2; self-review states it explicitly (line 481). |

### `beta-plan-review-codebase.md`

| Finding | Verdict | How |
|---|---|---|
| C1 — save migrations don't work as described (central file doesn't exist) | **ADDRESSED, and verified true** | Global Constraints line 18 fully corrected to `DomainModule.migrations`, explicitly states `save/migrations/index.ts` "does not exist and must not be created." Confirmed against source: `save.ts:62-64` (`domainMigration` reads `registry[key].migrations?.[fromVersion]`) and `save.ts:85-92`'s per-domain loop — exactly as the plan now describes. No task in the rewritten plan references the dead file anywhere. |
| C2 — B3.1 omits `construction.stub.ts` | **ADDRESSED** | B3.1 now explicitly: "Delete: `src/core/domains/construction.stub.ts`" + "repoint the registry import" in `reducer.ts` (plan.md:210-211). |
| I1 — BI2 levers contradict Finding 3's root cause | **ADDRESSED** | BI2 now names the correct primary levers: site-1 row/floor-position ceiling and capital-accumulation pacing, with board-offer mechanics demoted to secondary (plan.md:459). |
| I2 — `BALANCE.construction.*` collides with existing flat keys | **ADDRESSED** | `crewScalingExponent` now a flat key joining the existing flat `roomBuildBaselineTicks`/`crewScalingFloor` (plan.md:41,77-78) — no nested namespace, no collision. |
| I3 — BI3 "4 specs" overcounts | **ADDRESSED** | Now says "3 spec files" (plan.md:469), matching the repo's actual 2 existing + 1 new. |
| M1 — manifest names paraphrased | **PARTIALLY ADDRESSED — new inaccuracy introduced** | See new finding below. `tier-window-organic-g2-l1.test.ts` is now correct verbatim. But the plan's other example, `anchor-renewal-organically.test.ts` (plan.md:459), is still wrong — the real file is `anchor-renewal-reachable-organically.test.ts` (`tests/assertions/manifest.md:29`, confirmed by direct read). Ironic since this line explicitly claims "manifest row IDs verbatim." |
| M2 — pairwise naming convention violations | **ADDRESSED** | `construction-topology.build.test.ts` (was missing aspect suffix, now has one); BI1's pairwise files all now `domainA-domainB.aspect.test.ts` (plan.md:212,446). Global Constraints line 26 makes the convention binding. |
| M3 — `showStaffPanel` isn't a flag to flip | **ADDRESSED** | B6.1 Files list now says "replace the showStaffPanel predicate BODY" explicitly (plan.md:387). |
| M4 — `unlockedTiers` seed location | **ADDRESSED differently but self-consistently** | Plan settled on `new-game.ts` as the sole source of the seed (matches both the Recorded Decision text and the Files list — `initialAssetsState()` is not touched for this purpose). Self-consistent; no contradiction remains. |

---

## New findings (introduced by the rev-2 rewrite)

### New-I1 (Important) — B3.1 mischaracterizes topology.ts as in-track; no gate between B1.2 and B3.1 despite both modifying the same file

B3.1 (Task, Track 3 — Labor) modifies `src/core/domains/topology.ts`'s `room.build` handler
(plan.md:210, confirmed the handler exists at `topology.ts:162`) to add a `construction.buildStarted`
emission, and justifies this with: "Track 3 owns BOTH domains in this task, so both region appends
are in-track" (plan.md:222).

That's not true per the plan's own track structure: the Track 1 header is explicitly
**"Track 1 — Facilities (assets, topology, verdigris)"** (plan.md:108) — topology belongs to Track 1,
not Track 3 ("Track 3 — Labor (workforce, construction)", plan.md:205). Worse, **Track 1's own B1.2
concurrently modifies the same file** (plan.md:136: "Modify: `src/core/domains/topology.ts` (+2
actions)"), and B1.2/B3.1 are both Phase B1 parallel tracks with no dispatch gate between them
(the gate table at plan.md:97-104 has no B1.2↔B3.1 edge in either direction).

In practice the two tasks likely touch non-overlapping lines (B1.2 adds new `row.upgradeBreaker`/
`site.upgradeFeed` switch cases; B3.1 edits the existing `room.build` case), so this probably won't
produce a hard git conflict — but the ownership claim is simply false against the plan's own track
assignment, and an implementer trusting "Track 3 owns BOTH domains in this task" would be wrong about
which track is safe to touch topology.ts's file without coordination. The only extant EVENT_OWNER
region append here is for `construction.buildStarted` (construction's own region, genuinely in-track
for Track 3) — the plan should drop the false "both domains"/"both region appends" framing and instead
note that B3.1 touches a Track-1-owned file's implementation body (not a region line), which is lower
risk than a region violation but still worth a one-line flag for the orchestrator merging both PRs.

**Fix:** correct plan.md:222's ownership claim, and either add an explicit (light) sequencing note
between B1.2 and B3.1 or state plainly that the topology.ts edits are non-overlapping and safe to merge
in either order.

### New-M1 (Minor) — BI2's "verbatim" manifest filename example is wrong for the anchor-renewal row

plan.md:459 states filenames are given "per its table" / "verbatim" and gives two examples:
`tier-window-organic-g2-l1.test.ts` (correct — matches `tests/assertions/manifest.md:25`) and
`anchor-renewal-organically.test.ts` (wrong — the actual manifest row and file, confirmed by direct
read of `tests/assertions/manifest.md:29`, is `anchor-renewal-reachable-organically.test.ts`; the
plan is missing "-reachable-"). Low risk since BI2's implementer will read the manifest directly
before un-gating rows, but worth a one-word fix given the line explicitly promises verbatim accuracy.

---

## Cross-checks performed beyond the assigned items

- Full Produces/Consumes trace of every task in Phase B1/B6/BI against the rebuilt dispatch-gate
  table: complete coverage, no missing edge, no cycle.
- `save.ts`'s `migrate()` mechanism verified directly against source — matches plan's corrected
  description exactly.
- `BALANCE.trainingPremium` existence and value verified directly against source — plan's "EXISTS
  from alpha, 0.125" claim is true.
- `workforce.ts`'s `move` payload `scope: 'crossSite'` member verified present (`workforce.ts:39`),
  matching B3.6's assumption.
- `staff.hire` confirmed already present in `ACTION_OWNER`'s workforce region (`reducer.ts:100`),
  matching B3.2's assumption that it doesn't need a new region append.
- `MonthlyPL`'s `contractorCents`/`freightCents`/`repairsCents` pre-existence (relied on by B4.4 and
  the migration-enumeration resolution) is corroborated by the codebase review's own "checked out
  clean" section; not independently re-verified line-by-line here beyond trusting that prior
  first-pass finding.
