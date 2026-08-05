# Hyperscale 1.0 Plan Review — Spec Fidelity & Coverage

Reviewing `docs/superpowers/plans/2026-08-05-hyperscale-1.0.md` against
`docs/superpowers/specs/2026-08-03-datacenter-v2-design.md` (§9.3 scope list
and every section the plan cites), `docs/superpowers/BETA-FOLLOWUPS.md`, and
the Beta plan's owner-ratified decisions (`docs/superpowers/plans/
2026-08-04-hyperscale-beta.md` lines 515–517).

## Finding 1 (Critical) — `sites.buildCents` contradicts §5.1's explicit $150k

Plan C0.2's balance table (line 27):

> `sites` | `{ max: 3, buildCents: 25_000_000, ... }` ($250k capex — the
> game's largest...) | §3.3/§4.5 (cost/coords tunable)

`buildCents: 25_000_000` = **$250,000**. But design §5.1's starting price
list gives an explicit, spec-fixed number: *"site build **$150k**"* — not a
range, not a placeholder. It's corroborated a second time in §2's Round-6
back-half note: *"a second site ($150k, structurally the same kind of move
the escalation ladder... already points the player toward)"*. Two
independent spec passages agree on $150k; the plan sets $250k, a $100k
(67%) markup, and cites §3.3/§4.5 (which give no dollar figure at all) as
the source instead of §5.1 (which does), then marks the whole row "cost...
tunable" — exactly the pattern the review brief flags as illegitimate:
*"only where the spec GIVES a value... plan-marked tunables are legitimate"*
otherwise.

This isn't cosmetic: §2's entire Round 6–8 back-half pacing analysis (the
thing C0.1 is chartered to re-derive from) is built arithmetically on the
$150k number — "day 29–32... second site + fiber" beats price out capex
against that exact figure. Landing 1.0 with a $250k site-build cost silently
invalidates the economic model the whole pacing narrative (and C0.1's
"measured reality" revision) is supposed to be re-measuring against.

## Finding 2 (Critical) — `fiber.linkCostCents` contradicts §5.1's explicit $25k

Same table, `fiber` row (line 30):

> `fiber` | `{ linkCostCents: 8_000_000, ... }` (link = work order, 8h
> baseline...) | §3.9 (tunable)

`linkCostCents: 8_000_000` = **$80,000**. Design §5.1's price list is
explicit: *"fiber link **$25k** + fit-out work order"* — again corroborated
in §2's back-half note, same sentence as Finding 1: *"...plus its first
fiber link ($25k)"*. The plan's $80k is a 3.2× markup over the spec-given
number, sourced to §3.9 (which specifies no dollar figure — only capacity/
hazard framing) instead of §5.1, and again mislabeled tunable.

Same downstream consequence as Finding 1: "First fiber link" is a named
pacing beat (§2, day 29–32 / day 32–33) whose window was measured against a
$25k link cost. C0.2 lands this wrong number before C0.1 even measures
anything, and CI2's balance pass would be validating windows against a
different game than the one §2's narrative describes.

**Recommendation for both:** correct `buildCents` to `15_000_000` and
`linkCostCents` to `2_500_000`, and re-cite the source column as §5.1 (spec
value, not tunable).

## Finding 3 (Important) — distributed-contract router exclusion not in spec

Plan C4.2:

> At tier ≥3 sites, contracts.tick auto-ACCEPTS+places board offers that
> are: below `BALANCE.fleetRouter.sizeValueThresholdCentsPerHour`, **non-
> anchor, non-distributed (distributed always manual — significant by
> construction)**, legal on some rack at a tier-3 site...

Design §7.2 defines the router's eligibility rule with exactly two
conditions plus one named categorical exception:

> "it auto-places only offers **below a size/value threshold** (balance.ts)
> **and within budget envelopes**... **Anchor contracts are categorically
> excluded** from the router (§5.1), independent of the size/value
> threshold — they always require manual signing and manual placement."

§3.10 repeats the same two-factor framing (threshold + envelope) and names
only anchors as the hard exemption ("threshold-independent"). Neither
section mentions distributed contracts as excluded. The plan's
justification — "significant by construction" — is an assertion, not a
spec citation: a geo-inference placement at modest bandwidth could
plausibly price below the size/value threshold just as a small classic
inference offer could, since §3.7's revenue formula scales continuously
with `drawShare_MW`, not archetype. Distributed contracts additionally
carry legality preconditions (2-site placement, link bandwidth) the router
would need to check regardless — that's a real implementation constraint,
but it argues for the router *evaluating* distributed offers under the
existing threshold rule (same as anchors would if they weren't explicitly
carved out), not for silently adding a second categorical exception the
spec never states. If the intent is genuinely "this should behave like the
anchor carve-out," the plan should say so as a RECORDED decision with that
argument, not present it as spec-derived ("significant by construction")
alongside the router's real, spec-cited threshold rule.

## Finding 4 (Important) — flat `remapDowntimeTicks` contradicts §6.3's scaling requirement

Plan C4.3:

> Effect: placement re-points to toRackId with a DOWNTIME OUTAGE (slaExempt
> FALSE — §6.3 "migrate-with-downtime", the player's risk call) lasting
> `BALANCE.remapDowntimeTicks` (add to C0.2 table: 1_800, tunable...)

The plan cites §6.3 as its authority for this mechanic, but §6.3's actual
text is explicit that migrate downtime is **not** a flat constant:

> "placement chip → another rack (migrate — has real downtime, **checkpoint/
> transfer time scaled by contract size, same-room cheapest, cross-site most
> expensive**; no free laundering of rack moves)"

`remapDowntimeTicks: 1_800` is one number for every placement, every
distance, every contract size — it drops both scaling dimensions the spec
names. This isn't just prose the plan is entitled to simplify away as a
"tunable magnitude": §6.3 states a *rule shape* (scales with size, cheaper
same-room, more expensive cross-site), and the plan's action doesn't
implement that shape at all, nor does it restrict `placement.remap` to
same-site targets where the omission would be harmless.

The codebase already has a working precedent for exactly this rule shape,
for the sibling rack-move mechanic (§3.3's physical rack moves, not
placement migration, but the same "cross-site costs and takes longer" rule):
`balance.ts`'s `move: { crossSiteDurationMultiplier: 3,
crossSiteFreightCentsPerRack: 120_000 }`. That the game already models
same-site/cross-site cost and duration differentials for one migrate-family
mechanic, while C4.3 introduces a second migrate-family mechanic that is
flat, is an internal inconsistency on top of the spec deviation — a player
who's seen a cross-site rack move cost freight and take 3× as long will
find a cross-site placement remap costing the same 30 minutes as a same-
room one.

**Recommendation:** scale `remapDowntimeTicks` by same-room/cross-room/
cross-site (mirroring the existing `move.crossSiteDurationMultiplier`
precedent) and by the placement's `drawShare_MW`/contract size, or — if
truly scoping down to "what renewal needs" as the plan claims — restrict
`placement.remap`'s legality to same-site targets only and say so
explicitly, so the flat constant is at least never wrong within its
domain. As written, the action's signature (`placementId; toRackId`, no
site restriction) is general enough to be used cross-site, which walks
straight into the omitted scaling.

## Finding 5 (Important) — C0.1's second gap-closing option risks contradicting the ratified rationale

The Beta plan's owner-ratified decision (2026-08-04-hyperscale-beta.md:516)
is explicit about *why* the pacing gap exists:

> "BI2 proved every balance constant already matches the design table's own
> §3.5.1/§5.1 numbers, yet the §2 windows land later... **the gap is the
> design table's internal model, not a mistuned constant.**"

That's a specific causal claim: the economy is fine, the *table* is wrong.
Task C0.1 correctly builds most of its revision around that (measured
values → revised windows → un-wrap `test.fails`). But for the day 5→13
gap specifically, C0.1 offers the implementer two options with equal
standing:

> "revise §2 to name the day 5-13 span as the deliberate 'first
> consolidation trough'... **OR** tighten a board tunable to add a beat —
> the task proposes one of the two with trace evidence and records it"

The second option is a balance-tuning change, not a table revision — and
CI2 (not C0.1) is the phase scoped for balance tuning
("`src/core/balance.ts` ONLY"). Offering it inside a task whose entire
justification is "ship pacing as measured, fix the document, not the
numbers" invites exactly the outcome the ratified decision foreclosed:
retuning the game to manufacture a beat that satisfies an assertion, rather
than accepting and documenting the measured trough. If the manifest's own
Finding 6/9 analysis (day-5→day-13, 8 days, the only surviving
`no-beat-gap` violation) already concluded the constants are correct, C0.1
re-opening "add a tunable beat" as a live option for that exact gap is in
tension with the ratified reasoning, not an application of it. Recommend
narrowing C0.1 to the document-only path (name the consolidation trough)
and, if a genuine beat is later found missing, routing that through CI2 as
a balance decision with its own trace evidence rather than folding it into
the design-table-revision task.

## Finding 6 (Important) — `blueprint.save` tier-gating stated only for `stamp`, not `save`

Design §4.6 titles the entire feature "Blueprints (**Orchestration
unlock**)" — the heading gates the feature, not just one action inside it.
Plan C3.2's interface block states the tier gate explicitly for
`blueprint.stamp` ("Orchestration tier ≥3 gated (§3.10)... rejects:...
non-tier-3") but says nothing about a domain-level tier check for
`blueprint.save`; the only gating mentioned for save is UI-level (C6.4:
"App.tsx (tier-3-gated entry, §6.6 absent-below-tier)").

Given BETA-FOLLOWUPS.md's own named process lesson — the Beta's recurring
bug class was **domain-real-but-UI-unreachable actions**, and the
inverse failure mode (UI-gated but domain-ungated) is the same category of
reachability/enforcement mismatch the plan's Global Constraints explicitly
call out as a "Critical finding by definition" when unreachability isn't
documented — leaving `blueprint.save` without a stated domain-level reject
for sub-tier-3 callers is worth requiring explicitly in C3.2's TDD steps,
not left implicit. A save action reachable via replay/direct dispatch
below tier 3 (bypassing the UI gate) would let a player accumulate saved
blueprints before ever unlocking Orchestration.

## Non-findings (checked, confirmed consistent)

- **Fiber cuts `slaExempt: FALSE`** (C2.1/C4.1) is consistent with spec:
  §3.9 places link cuts inside "the hazard-framework incident type (§3.8)"
  general to rack/cooling failures, and only demand-response curtailment is
  explicitly named SLA-exempt anywhere in the spec (§3.4, §3.2). Treating
  fiber cuts as a real, non-exempt hazard — with Signals as the
  counterplay — matches the framework's only stated exemption being DR.
- **Router "no toggle" ruling** (C4.2) — the spec is silent on a
  toggle for the auto-router or any Orchestration-unlocked automation
  (auto-placement, staggered restart, auto-maintenance, blueprint
  stamping); this is a legitimate RECORDED decision filling a genuine gap,
  not a spec contradiction. (Note: §4.4's auto-restock and §4.7's
  contractor auto-escalation *are* explicitly toggle-gated in the spec, but
  neither is an Orchestration-tier automation in the §3.10 list the plan is
  drawing the "other automations" comparison from, so this doesn't
  undermine the ruling.)
- **§9.3 scope coverage** — all five bullets (multi-site+map+geography,
  inter-site networking+Blueprints, light event system, milestones/SFX,
  Fleet Command) are traced to tracks in the plan's own Self-Review §1 and
  independently verified against the task bodies; no bullet is narrowed or
  dropped.
- **BETA-FOLLOWUPS.md debts** — pacing-table revision (C0.1), anchor
  renewal (C4.3), refund event (C0.2/C3.1/C6.6), day-boundary
  `nextScheduledEventTick` candidate (C0.2), test-coverage minors +
  `.gitattributes` (CI1) are all present and mapped. One gap: the manifest
  also carries an `anchor-rack-offline-failure-containment` ⛔ row (deferred
  in Beta "for a dedicated follow-up," not for a structural/multi-site
  reason like `total-to-fleet-command`) that appears in neither
  BETA-FOLLOWUPS.md nor any 1.0 task's named file list — CI2's "zero ⛔
  rows" exit bar technically still forces it to be addressed, but the task
  text's explicit enumeration ("un-gate the LAST manifest rows: `total-to-
  fleet-command`, `packing-band` reassessment, anchor-renewal") omits it by
  name where the other three residual ⛔ rows are called out. Minor —
  flagging so it isn't silently missed at CI2 time, not blocking.

## Verdict

**REVISE.** Findings 1 and 2 are Critical: the plan's own C0.2 balance
table sets `sites.buildCents` and `fiber.linkCostCents` to values that
directly contradict explicit, twice-stated spec numbers ($150k/$25k vs.
the plan's $250k/$80k), mislabeled as tunable and mis-sourced away from
§5.1 where the real numbers live. Because §2's entire pacing narrative —
the thing C0.1 is chartered to revise faithfully — is arithmetically built
on the $150k/$25k figures, shipping C0.2 as written would have C0.1 and
CI2 measuring and asserting windows against a different economic model
than the one the design spec's back-half analysis describes. Findings 3–6
are Important and should be resolved before implementation but don't block
scoping the fix for 1 and 2 first.
