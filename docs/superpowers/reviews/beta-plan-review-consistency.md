# Beta Plan Review — Internal Consistency & Interface Coherence

Reviewer lens: internal consistency and interface coherence only (no scope/product judgment). Plan reviewed: `docs/superpowers/plans/2026-08-04-hyperscale-beta.md`. Alpha Global Constraints incorporated by reference from `docs/superpowers/plans/2026-08-04-hyperscale-alpha.md` §Global Constraints.

---

## Critical findings

### C1. Dispatch-gate table doesn't match B6.4/B6.5's actual producer/consumer relationships

Line 75: `Cross-track: B3.2 (hiring) before B6.1; B3.1 (construction) before B6.2; B1.1 (generations) before B6.3 and B4.1; B2.2 (DR) before B4.4; B3.4 (parts) before B4.4; B4.2 (anchor board) before B6.5; all B-tracks before BI1.`

- **B6.4** (lines 376–384, "Orchestration & automation surfaces + anchor signing UI") consumes: `anchor.sign`/`anchor.renew`/`selectAnchorOffer` (produced by **B4.2**), `selectAssignmentSuggestion` (produced by **B4.3**), `contractor.setAutoEscalate` (produced by **B3.3**), and `parts.setAutoRestock` (produced by **B3.4**) — see Step 1 at line 383: "toggles dispatch `parts.setAutoRestock` / `contractor.setAutoEscalate`... anchor card renders only for `anchor:true` offers with BOTH variant buttons dispatching `anchor.sign`... suggestion chip renders the suggested rack." **None of B4.2, B4.3, B3.3, B3.4 are gated before B6.4.** Track-internal "sequential as listed" only guarantees B6.1–B6.3 precede B6.4 within Track 6; it says nothing about these cross-track dependencies.
- **B6.5** (lines 386–395, "DR/pricing surfaces + parts panel") consumes `selectCurrentRateCentsPerMWh` (**B2.1**), the DR interval/warning state (**B2.2**), and `parts.order`/`selectPartsStock`/`partsBlocked` (**B3.4**) — none of B2.1, B2.2, B3.4 are gated before it. Instead the table gates B6.5 on **B4.2 (anchor board)**, which B6.5 has no dependency on at all (nothing in B6.5's Files/Step 1 touches anchors).

This reads as a transposition error: the "B4.2 before B6.5" entry almost certainly belongs on B6.4 (which *does* need anchor board), and the real B6.4/B6.5 dependencies are simply missing from the gate list. As written, an orchestrator following the gate table literally could dispatch B6.4's worktree with zero of its four cross-track prerequisites merged (its own toggles/selectors don't exist yet) while B6.5 sits blocked on an anchor-board dependency it doesn't have and is free to start before its real prerequisites (B2.1/B2.2/B3.4) land.

### C2. B0.2's migration-filler task list omits three tasks that add their own fillers

Line 65: `a v1ToV2 migration registry entry per domain that later tasks EXTEND (each starts as identity; tasks B1.1/B2.2/B3.2/B3.4/B4.2 append their default-fillers here in their own PRs).`

This is B0.2's authoritative enumeration of which tasks touch the migration registry. But three other tasks explicitly declare their own fillers in their own task bodies:
- **B3.1** (construction, line 175 Files list includes `src/core/save/migrations/index.ts`; line 197 commit is `feat(construction): real build lifecycle...` after "migration filler" step) — not in B0.2's list.
- **B3.3** (contractor, line 231 Files list includes `src/core/save/migrations/index.ts`; line 238 `contractorAutoEscalate` migration, plus `WorkOrder.contractor` migration default false) — not in B0.2's list.
- **B4.4** (economy, `drPaymentsCents` migration — see C3 below) — not in B0.2's list, and B4.4's own Files section doesn't even list the migrations file (see C3).

An implementer of B0.2 relying on line 65's enumeration to scaffold "which domains get a filler-appending PR later" would build for 5 domains and miss construction, and would under-provision workforce (which per the actual tasks gets filler appends from B3.2 *and* B3.3 *and* B3.4, not just B3.2/B3.4 as implied).

### C3. B4.4's Files list omits the migrations file its own test requires

B4.4's Files section (lines 330–333) lists only `src/core/domains/economy.ts`, `src/core/domain-events.ts`, `src/core/selectors/economy.ts`, and the two test files — **no `src/core/save/migrations/index.ts`.**

But the task body requires exactly this: "MonthlyPL is a required-field interface — ADD `drPaymentsCents: number` with the v1→v2 migration filling 0 on every historical entry" (line 335), and Step 1's acceptance test explicitly requires it: "migration fills `drPaymentsCents: 0` on v1 plHistory entries (canned fixture test)" (line 337). A task brief that shows an implementer only its own Files list + brief (per this plan's own worktree-agent model) would not know to touch the migrations file at all, despite the task's own red test requiring it.

Additionally, B4.4's semantics text (line 335) names **two more new MonthlyPL fields** — `contractorCents` (new in Beta: alpha was founder-only labor, no contractors existed) and `freightCents` (new: parts freight legs are new to Beta) — alongside `drPaymentsCents`. If MonthlyPL truly requires all fields present (the plan's own stated reason `drPaymentsCents` needs a migration), `contractorCents` and `freightCents` need migration defaults too, but neither is named in any migration-filler task, and B4.4's Step 1 test only asserts the `drPaymentsCents` backfill. Per the review brief's migration-coherence rule, every new persisted field named in the plan needs a named default — these two are named but ownerless.

### C4. `selectToolMultiplier` — Files header contradicts the task's own Produces block

B3.2's Files list (line 202): `src/core/selectors/workforce.ts (+selectStaffBySite, selectToolMultiplier(s, siteId, payloadKind): number), ...`

B3.2's Interfaces — Produces block (line 221): `...ctx.selectors.assets → selectToolMultiplier moves to selectors/assets.ts (assets owns tools).`

These directly disagree on which file `selectToolMultiplier` lives in, and — unlike the `tool.purchase` ownership question in the same task, which is worked through with explicit "NO ... RECORDED ... FINAL" resolution markers (lines 215–221) — this one has no resolution flag at all. It's a silent contradiction between the task's own summary header and its detailed body. The self-review (line 439) asserts the intended final state ("selectToolMultiplier moved to assets' selectors in B3.2"), which only confirms the Files-list entry at line 202 is stale and should read `src/core/selectors/assets.ts`, not `workforce.ts`.

### C5. `BALANCE.trainingPremium` is referenced but never declared

B4.1 (line 300, semantics text): "Training = ... revenue multiplier = inference-at-tier × (1 + `BALANCE.trainingPremium`)"; Step 1 (line 302) pins an exact value via example: "multipliers exact (training@G2 = 2.2×1.125)" (implying `trainingPremium = 0.125`).

`trainingPremium` does not appear anywhere in the B0.2 balance-constants table (lines 23–41) — that table has `patterns.training` (a 60-step sawtooth *shape* array), which is a different constant serving a different purpose (board-generation weighting, not the revenue multiplier). No task adds `BALANCE.trainingPremium` with its own `balance.test.ts` assertion, which the Global Constraints require for every new tunable ("New tunables go in `core/balance.ts` only, each with a balance.test.ts assertion," alpha §Global Constraints carried forward at line 15/18). B4.1 cannot be implemented as specified without this constant existing somewhere.

### C6. "B0.2 lands them all" is violated by three later tasks that add their own new constants

The balance table's own header (line 23) states: "New balance constants (single source — Task B0.2 lands them all...)". This is contradicted by:
- **B1.2** (line 118): `site1.g2RowBreakerMW: 20, l1RowBreakerMW: 30` — "add ... in THIS task with balance tests."
- **B3.4** (line 270): `parts.freightFeeFraction: 0.1` — "added to balance in THIS task."
- **B3.5** (line 286): `BALANCE.autoMaintenance = { conditionThreshold: 70 }` — "tunable, added here."

Each is a genuinely new key not present in the B0.2 table, added by a task other than B0.2, directly contradicting the section header's "single source" claim. Either the header is wrong (should scope itself to "the baseline constant set" and acknowledge later per-task additions), or B1.2/B3.4/B3.5 are wrong to self-add rather than routing through B0.2. As written it's an unresolved contradiction about where a Beta implementer is allowed to add tunables.

---

## Important findings

### I1. `BALANCE.buyout` is declared but no task consumes it

The B0.2 table (line 40) adds `buyout: { costMultipleOfDailyRevenue: 3, repPointsLost: 3 }` "(formalizes T4.2's constants into balance)" — implying an *existing* alpha buyout mechanism should be rewired to read from this constant. No task in Phase B1 or BI touches buyout logic or references `BALANCE.buyout`, and the plan's own spec-coverage self-review (line 437) doesn't mention buyout at all. B0.2 would add a balance-tested constant with nothing wiring it to the code path it's meant to formalize, leaving it declared-but-dead unless the wiring is assumed to already exist (unstated) elsewhere.

### I2. Hedged "if B2.2 merged first" language is inconsistent with the stated dispatch gate

B4.4's Files entry for `domain-events.ts` (lines 331): "declared here even though B2.2 emits it; **if B2.2 merged first** with the sanctioned one-line append, this task verifies/tests it instead." But line 75 states the dispatch gate is unconditional: "B2.2 (DR) before B4.4." Given that gate, B2.2 is *always* merged before B4.4 starts — the "if" framing contradicts the gate's own guarantee and reads as though merge order between B2.2 and B4.4 is still up for grabs. This won't cause broken code as long as the gate is honored, but it's exactly the kind of "decision phrased as a question" an implementer executing B4.4 in isolation could misread as license to add the declaration themselves "just in case," risking a genuine double-declaration in an append-only region.

### I3. `PowerState.drCurtailment` migration: Files list vs. Produces block redundancy/ambiguity

B2.2's Files list (line 141) includes `src/core/save/migrations/index.ts (power filler)`, but the Produces block (line 147) says `drCurtailment: never[] → DrInterval[] (MIGRATION: v1's [] stays valid)` — i.e., no actual filler transformation is needed since an empty array round-trips as valid `DrInterval[]`. The task commits to modifying the migrations file for a filler that its own text says isn't necessary. Not contradictory in effect, but it leaves an implementer unsure whether to write a no-op filler entry (and if so, why it's listed as a deliverable) — worth tightening to say explicitly "identity filler, no transformation."

---

## Verdict

**FAIL — 6 Critical, 3 Important findings.** The plan has real interface/gate defects, not just wording: (1) the Track 6 dispatch-gate table is transposed/incomplete for B6.4 and B6.5, letting implementers start UI tasks before their actual cross-track dependencies exist; (2) the migration-filler task enumeration in B0.2 and the Files list in B4.4 both undercount which tasks/files touch the save-migration registry, and B4.4 has two more unaddressed new required MonthlyPL fields; (3) `selectToolMultiplier`'s owning file is stated two different ways within the same task with no resolution flag; (4) `BALANCE.trainingPremium` is consumed with a pinned example value but never declared anywhere; (5) three tasks (B1.2/B3.4/B3.5) contradict the balance table's "B0.2 lands them all" single-source claim by self-adding new constants. These need fixing before dispatch — a worktree agent given only its own task brief could not resolve any of the Critical items without guessing or reading sibling tasks it isn't shown.

Full findings above.
