# Architecture Review Round 2 — Findings & Rev-3 Patch Scope

Three lenses re-verified architecture rev 2. All round-1 items (18 resolutions) substantively closed — fixes verified as real mechanisms, not prose. New findings, all resolved into one rev-3 patch:

## Coverage lens (6/7 orphans closed)
1. **Blueprint stamping still orphaned** → workforce.ts owns template storage (`blueprints` in WorkforceState — saved layout recipes as pure data) AND blueprint.save/stamp actions; stamp expands into existing work-order payload kinds (install/coolingInstall/electricalFitOut — no new cases downstream); Orchestration-gated via verdigris selector; **1.0-scoped per design §9.3** (stubbed through alpha AND Beta — designer-verified correction of this record's original "Beta" error).
2. §5.3 21-day bootstrap exemption itemized as its own named test on economy.ts.

## Parallel lens (7/8 closed; 1 new bug)
3. **[BUG] §2.6 catchUp() reference code**: `remaining -= (toTick - 1 - s.meta.tick)` reads s AFTER reassignment → decrements 0 per event jump → sim fast-forwards past real away-time for gaps >1h. Fix: capture fromTick before the advance call.
4. **Track-5 rebalance taken now** (reviewer ruling: Track 5 gates both integration checkpoints — critical path): verdigris→Track 1, incidents→Track 4, progression→Track 6.
5. §2.9 non-null assertion (`.find()!`) contradicts the doc's own CI gate → envelopes keyed as Record.
6. Cascade-table invariant stated for future events: incident-worthy events must be depth-0/1; settle-emitted (depth-2) events may not be incident-worthy.

## Contracts lens (F1-F7 closed; 3 new)
7. **[HIGH] Verdigris consumer relationships**: 4 pairwise entries + 4 dependency notes (verdigris→assets/thermal/workforce/contracts) — alpha-day-one paths, same template as power↔contracts.
8. incidents auto-clear mechanism specified: paired resolution companion events where natural; selector-poll for level-triggered conditions; per-kind mapping stated for current 5 incident kinds.
9. "First prevented failure" milestone: assets exposes preventedFailureCount (owns both the scheduled-failure and the cancelling-repair facts); progression polls it; dependency declared.
10. contracts↔topology added to Level-1 pairs.
11. Job-completion fan-out event kinds enumerated/convention stated per WorkOrderPayload kind.

Gate: rev 3 = rev 2 + items 1-11. Final confirm: coverage re-checks blueprint row; parallel re-checks catchUp() fix + track tables; contracts re-checks verdigris pairs. Then architecture consensus.
