# Beta Plan Review — Spec Fidelity & Coverage

Reviewer lens: does `docs/superpowers/plans/2026-08-04-hyperscale-beta.md` accurately implement
`docs/superpowers/specs/2026-08-03-datacenter-v2-design.md` (Rev 8) and
`docs/superpowers/specs/2026-08-03-hyperscale-architecture.md` (Rev 3), and does it absorb
`docs/superpowers/ALPHA-FOLLOWUPS.md`?

## Verdict

**2 Critical, 1 Important, 1 Minor.**

---

## Critical findings

### C1 — Plan invents an "orchestrator-sanctioned" cross-region append that architecture explicitly forbids

**Where:** plan.md:151 (Task B2.2, `economy.drPaymentEarned`) and plan.md:215-222 (Task B3.2,
`tool.purchase`), referenced again at plan.md:331 (Task B4.4).

Task B2.2's own text is internally contradictory: it first states "this event is declared in the
ECONOMY region by Track 4's B4.4 PR," then reverses itself in the same sentence: "B2.2 declares
the event in the economy region itself as an ORCHESTRATOR-SANCTIONED cross-region append (one
line, flagged in PR)." Task B3.2 does the identical thing for `tool.purchase` in `ACTION_OWNER`'s
ASSETS region: "`tool.purchase` goes in the ASSETS region (one-line append, **orchestrator-sanctioned
cross-track** since Track 3 implements it — flag in PR)." Both tasks have Track 2 (power) and
Track 3 (workforce) respectively proposing to write into another track's labeled region of
`ACTION_OWNER`/`EVENT_OWNER`.

Architecture §2.4 (`2026-08-03-hyperscale-architecture.md:226-227`) states this plainly, with no
carve-out: "A PR may only append lines inside its own region; touching another region's lines is a
**review-blocking diff, not a merge conflict resolution**." §2.4 also says the shared-edit surface
is made low-conflict specifically because "concurrent PRs from different tracks touch **different**
labeled regions" — a same-domain-track constraint, not a "flag it in the PR description" escape
hatch. Nothing in the architecture doc defines an "orchestrator-sanctioned" override mechanism;
the plan's own Global Constraints section (plan.md:7) even calls the region convention "BINDING and
enforced by existing tooling/tests," which this construct directly violates.

The precedent B2.2 cites to justify the move — "`construction.completed` precedent" (emitter ≠
owner) — doesn't actually support a cross-region *append*. `construction.completed` is owned by
`topology` and *emitted* by `construction.ts`, but the `EVENT_OWNER['construction.completed'] =
'topology'` entry itself was added by `topology`'s own (Track 1) PR, in Track 1's own region —
consistent with §2.4. Emitter ≠ owner is fine and well-established; a non-owning track editing the
owning track's region is the thing §2.4 calls review-blocking. The plan's citation conflates the
two.

**Fix:** route both region-append lines through the actual owning track (Track 4/economy for
`economy.drPaymentEarned`; Track 1/assets for `tool.purchase`), sequenced ahead of the task that
needs to emit/consume them — exactly the dispatch-gate mechanism the plan already uses elsewhere
(e.g., "B1.1 before B6.3 and B4.1").

### C2 — "Full-scope rack moves" (§9.2 Beta scope) has no implementing task; the plan's self-review claims it's already done, but the mechanics don't exist in the codebase

Design §9.2 lists "Orchestration; **full-scope rack moves**" as a named Beta scope item. Design §3.3
defines what that means: "across sites (slow + **freight cost** — freight is a P&L line, §5.1)."
The plan's Global Constraints (plan.md:21) says these mechanics "go real per §9.2 ... full-scope
rack moves" — i.e., acknowledges they are *not yet real*. But the plan's Self-Review (plan.md:437)
asserts the opposite: "full-scope rack moves → mechanics **already real from alpha** (workforce
move payload has crossSite scope; freight P&L exists) ... no task needed beyond BI1 regression
coverage."

That claim doesn't hold up against the shipped code: `WorkOrderPayload`'s `move` variant
(`src/core/domains/workforce.ts:39`) carries a `scope: 'inRoom' | 'crossRoom' | 'crossSite'` field,
but the completion handler (`workforce.ts:330-352`) treats all three scopes identically — no
freight cost, no differentiated duration, no `economy.spendRequested` emission tied to `crossSite`
anywhere in `workforce.ts` or `assets.ts`. `assets.ts`'s own `rack.move` action
(`assets.ts:90,462-464`) doesn't even take a `scope` parameter. `'freight'` exists only as an inert
`EnvelopeCategory` literal exercised by synthetic unit-test fixtures (`economy.test.ts`) — nothing
in the real domain logic ever emits a freight spend request. Grepping the whole `src/core` tree for
a freight cost/time formula returns nothing.

So the "mechanics" the design spec requires for full-scope rack moves — an actual freight cost
model and the slower cross-site work-order duration described in §3.3 — are not implemented in
alpha, and no Beta task builds them. This is a genuine §9.2 coverage gap masked by an inaccurate
self-review line, not a UI-reachability carve-out (the Global Constraints' own UI-gate framing would
be fine *if* the underlying mechanics were real, matching the pattern used correctly elsewhere for
generation purchasability and Orchestration tier 3 — they just aren't real here).

**Fix:** add a task (Track 1 or 2, wherever freight/P&L crediting is judged to belong) that gives
`move` with `scope: 'crossSite'` a real freight cost (§3.3/§5.1: "freight and contractor fees are
explicit P&L lines") and a slower duration than `inRoom`/`crossRoom`, with tests — even though it
stays UI-unreachable until a second site exists in 1.0. Then correct the self-review line.

---

## Important finding

### I1 — Contractor spend's envelope-authorization category is unreconciled against architecture's dedicated `contractors` category

Architecture §2.9 (`hyperscale-architecture.md:463`) defines `EnvelopeCategory = 'repairs' |
'maintenance' | 'freight' | 'contractors' | 'capex' | 'salaries'` — `'contractors'` is its own peer
category, distinct from `'repairs'`/`'maintenance'`, and the codebase already carries it end-to-end
(`domain-types.ts:15`, `economy.ts:110`, `economy.ts:356` crediting `contractorCents`).

Task B3.3 (plan.md:240-242) states contractor job spend "flows through the SAME
spendRequested/spendAuth handshake (**category matches the job kind**; offline hard-cap applies)" —
i.e., a contractor-executed repair authorizes against the `'repairs'` envelope cap, not
`'contractors'`. Task B4.4 (plan.md:335) separately says "Contractor spend posts to
`contractorCents`" for P&L purposes. The plan never states whether the *authorization* cap
(offline hard-ceiling check, §5.4: "for all automated or offline spending ... they are hard
ceilings") is `'repairs'` or `'contractors'` — B3.3 says one thing, and the existence of a
dedicated `'contractors'` category in the type (which would be pointless to carry if contractor
spend never authorizes against it) implies the other. If B3.3 is implemented as literally written,
contractor spend never touches its own dedicated envelope cap at all, only the job-kind cap it
would have consumed if a human had done the work — which conflicts with §5.1's framing of
contractor fees as their own explicit line specifically because they're a different cost category
from in-house labor, not a re-skin of it.

**Fix:** make B3.3 explicit that contractor-job spend authorizes against `'contractors'` (not the
underlying job's category), matching the architecture type and B4.4's P&L crediting.

---

## Minor finding

### M1 — Two ALPHA-FOLLOWUPS.md Tooling items are neither absorbed nor explicitly re-deferred

`ALPHA-FOLLOWUPS.md`'s Tooling section lists two items: `scripts/check-owner-regions.mjs`'s
close-detectors are regex line-matching, not brace-depth-aware (would misattribute "if a registry
entry ever becomes a nested multi-line literal"), and the `ctx.prevState.<domain>` destructuring ban
being convention-only, not lint-enforced. The Beta plan's Self-Review (plan.md:437) only credits
absorbing three specific follow-up buckets ("hygiene → B0.1; saturation → BI2; anchor UI → B6.4")
and is silent on Tooling/Cosmetics-docs. Given how heavily Beta leans on the region-append
convention (worked by nearly every task) and introduces at least one genuinely nested literal
(`generations: { launches: [...] }` in `balance.ts`, plan.md:35) — not itself an `ACTION_OWNER`/
`EVENT_OWNER` entry, so the checker gap likely doesn't bite this cycle — leaving the checker
un-hardened is a live, if currently dormant, risk the plan doesn't call out either way. Not
blocking; flagging so it's a conscious carry-forward rather than a silent drop.

---

## Scope items checked and found consistent (no finding)

- §9.2 bullet-by-bullet: all six bullets have at least one task mapped in the Self-Review, and the
  mapping is accurate except for "full-scope rack moves" (C2 above).
- Site-1 capacity numbers (§3.5.1: row breaker 13MW, row-breaker upgrade $10k/$15k, site feed
  upgrade $25k/$35k for +10MW each, G2/L1 row-breaker sizing 20MW/30MW) all match Task B1.2 exactly.
- Reputation thresholds, anchor bonus table, anchor size threshold, variant spread (§3.7/§5.1) —
  not re-litigated by this plan (already alpha-real); no Beta task contradicts them.
- Training/Research-CPU archetype legality (§3.7: Training always GPU-class G1+, Research-CPU
  always CPU-class AC1+) matches Task B4.1 exactly.
- Hardware-tier purchasability-from-Beta-start (Task B1.1's "RECORDED" decision) is a reasonable
  resolution of genuine spec silence: the pacing table's own "G1 tier unlocked ~Day 5-6" language
  already uses "unlocked" to mean organic first-purchase, not availability, since G1 is purchasable
  from alpha's start (§9.1) — the same reading extended to G2/L1 for Beta is consistent, not a
  contradiction.
- 1.0-only scope (Blueprints, Fleet Command, multi-site, event system) correctly excluded per
  Global Constraints and cross-checked against architecture §2.9's Blueprint-phasing note and the
  Alpha-mapping table (§6).
- Track assignments (Facilities/Environment/Labor/Demand&Money/Presentation) match architecture §3's
  round-2-rebalanced track list exactly.
