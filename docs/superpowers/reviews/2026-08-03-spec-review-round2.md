# Spec Review Round 2 — Findings & Binding Resolutions

Four parallel reviews of the spec (with §9 addendum): fun-of-scaling, comparable-games research, visual/UX + renderer, systems-interaction. All findings below are RESOLVED as stated. These resolutions are binding on the spec rewrite and implementation. Round-1 resolutions remain in force.

## Decisions locked this round (headline)

- **Renderer**: hand-rolled canvas2d for the scene layer (PixiJS rejected: ~60–150KB gzip vs ~90 sprites/room need). 200KB budget unchanged. Canvas draws shapes/motion only; all text/numeric readouts are DOM overlays synced to canvas coordinates (DPI-crisp JetBrains Mono, selectable, accessible).
- **Art direction**: schematic/vector "digital twin," top-down camera, dashboard color tokens reused exactly (teal=live, purple-magenta=alert, orange-yellow=financial). No isometric, no pixel-art cuteness.
- **Stage**: center panel swaps Scene view ⟷ dense Table view of the same room. **Table view is the accessibility floor** (hard requirement): every scene action must be achievable via Table view with keyboard/AT. Persistent alert strip visible in all views.
- **Facility power pool** (new, fixes cooling routing): each room has a facility feed, separate from IT row breakers, that cooling equipment draws from. Site feed = IT + facility. PUE = (IT + facility) / IT, computable and billable. Cooling load cannot trip IT row breakers; facility feed has its own capacity/upgrade.
- **Budget envelopes have teeth**: while the player is online they alert; for ALL automated/offline spending (Orchestration, auto-maintenance, contractor escalation) they are **hard ceilings**. Orchestration can never hire staff. This bounds offline cash exposure and makes the budget system load-bearing gameplay.
- **Offline accrual curve**: full-rate first 24h away, 50%-rate 24–72h, nothing beyond 72h. Bot-player sim must assert daily check-ins strictly out-earn 3-day gaps per elapsed day (Melvor lesson, adapted to keep weekend-gap friendliness).

## Fun-of-scaling review → resolutions

1. **Endgame automation vacuum** → Late game gets active surfaces: (a) salvage/refresh queue — generation launches populate an actionable "refresh candidates" work list (sell/refurb/demote decisions); (b) budget envelopes as hard caps on automation (above) force periodic re-allocation decisions as the fleet grows; (c) Fleet Command view (see #5). Asset registry and budget are decision surfaces, not ledgers.
2. **Cooling automation path** → Orchestration auto-maintenance explicitly covers cooling equipment (and all maintainable assets).
3. **Throwaway-hire trivializes offline safety** → Signals offline auto-response effectiveness scales: success probability and resolution speed derive from responder skill, tools available at the site, and travel time (a skill-1 tech 20min away misses short-lead warnings; an equipped skill-3 on-site tech catches nearly all). Away report attributes each save/miss to the responder.
4. **Lease-and-abandon speculation** → Reputation regen is explicitly slow (order of one star-tier per multi-day period of clean operation) and abandonment penalties escalate with a decaying repeat counter. Bot-sim asserts habitual speculative abandonment nets worse than planning.
5. **Fleet-level optimization unbacked** → 1.0 adds **Fleet Command**: cross-site dashboard (KPIs, binding constraints per site), contract auto-router (Orchestration-tier, routes new contracts to best site within envelopes), side-by-side site comparison. §2's promise stands, now backed.
6. **Away report severity** → Report opens with a one-line severity headline ("Clean run" / worst incident), styled distinctly, before line items.
7. **First-of-kind moments** → Milestones + SFX cues explicitly mapped to: first rack POST (boot chime), first site construction complete, first prevented failure, first $1M month. 6–8 cue budget allocates these first.
8. **Contract board cadence** → Offer rate/size scales with unfilled capacity and utilization; board guarantees something time-sensitive within a few hours of any check-in (the genre "return clock").

## Comparable-games research → adopted recommendations

1. **Alert hysteresis/debounce** on every threshold alert; repeat triggers collapse into one entry with count. (Signals value depends on this.)
2. **Capacity escalation ladder** added as a spec table: add-a-rack → row/room rebalance + stranded-capacity engineering → Blueprint stamping + site feed upgrades → multi-site + bandwidth planning. Each order of magnitude forces a qualitatively new tool.
3. **Work-order assignment**: priority bands + travel-time-aware cost within band; claiming atomic and deterministic in the reducer (covered by replay tests).
4. **Binding-constraint surfacing**: stranded-capacity finder reports WHICH constraint binds (power / cooling / bandwidth / staff-time) per row/room, not an aggregate MW number.
5. **Offline cap curve** — locked above.
6. **Archetype-infrastructure fit stated as requirement**: Training rewards high tiers + power headroom; Inference rewards steady uptime and low-variance draw; Batch tolerates cheap/loose SLA. Budget/capex choices are strategic fit, not generic maximization.
7. **Asset registry ships with bulk actions, filters, saved views at introduction** (not retrofitted).
8. **Return clock** — folded into fun #8.
9. **No PvP/stock-market/sabotage ever** — non-goal reinforced by ServerTycoon precedent; treat future pressure as out-of-bounds.
10. **Progressive disclosure as UI rule**: panels appear only when their system unlocks (no bandwidth/PUE surfaces before fiber/cooling exist).

## Visual/UX review → resolutions

1. **[MAJOR] Canvas drag spec** → New interaction spec section required in rewrite: pointer-event drag with canvas hit-testing against the render entity list; drop targets computed from sim state; DOM ghost overlay (same coord-sync as text overlays); ESC/right-click cancel; hover highlighting drawn by renderer. Applies to contract→rack, placement→rack, rack→slot.
2. **[MAJOR] Accessibility floor** → Locked above (Table view hard requirement).
3. **[MINOR] Asset ledger virtualization** → Ledger UI uses list virtualization/windowing from day one; the "DOM is fine" argument does not extend to thousands-of-rows screens.
4. **[MINOR] Art pipeline** → Alpha uses programmatic placeholder art (flat shapes + tokens, no spritesheets required for schematic style — a benefit of Direction A); walk cycles are 2–4 frame generated/simple assets; pipeline line added to phasing.

## Systems-interaction review → resolutions

**Couplings:**
1. **[BLOCKER] Cooling power routing** → Facility power pool (locked above).
2. **[BLOCKER] Orchestration offline spend** → Envelope hard ceilings (locked above).
3. **[MAJOR] Spare parts** → Parts are REAL from Beta: repairs consume parts from per-site inventory; stockout delays repair by freight time (or contractor premium includes parts). Alpha simplification: parts cost folded into cash repair cost (registry tracks racks/cooling/tools only in alpha).
4. **[MAJOR] Demand-response vs SLA** → Curtailment is an explicit outage-interval type EXEMPT from SLA accounting; revenue pauses, DR payment compensates. Defined interval-based (start/duration/magnitude), scheduled deterministically via hashed randomness; can fire during offline catch-up.
5. **[MAJOR] Bandwidth in contract schema** → Distributed-archetype contracts carry a bandwidth-requirement field validated against link capacity.
6. **[MAJOR] Orchestration hiring** → Never hires. Dispatches/schedules existing staff and contractor fallback only.
7. **[MINOR] Cooling footprint** → Cooling units occupy room floor slots (rows and cooling units share room floor space) — space vs cooling is a real layout tradeoff.
8. **[MINOR] Construction durations** → Catalog durations (room ≈4h, site ≈24h) are solo-founder-with-basic-tools baselines; crew scaling has diminishing returns with a floor at 25% of baseline.
9. **[MINOR] P&L categories** → Freight and contractor fees added as explicit lines.

**Offline completeness:**
10. **[BLOCKER] Offline dispatch policy** → Defined sub-system: while away, staff execute the standing priority-band queue exactly as online (always-available in v2.0 — stated explicitly; night shifts deferred). New failure → auto-created repair order at standing priority. Contractor auto-escalation only if the player enabled it per-category, envelope-capped.
11. **[BLOCKER] Catch-up is a discrete-event scheduler** → §3.1's "trivial" claim re-scoped: catch-up = dependency-ordered event queue (job completions unlock dependents, skill-ups change subsequent rates, constructions unlock jobs) + linear accrual between events. Perf budget unchanged (72h < 2s) but the design names the scheduler explicitly and it gets its own unit-test suite.
12. **[MAJOR] DR events offline** → Covered in #4.
13. **[MAJOR] Cooling hazards offline** → Hazard rolls explicitly extend to all failable equipment (racks, cooling units, fiber links).
14. **[MINOR] Budget breaches in away report** → Added to incident list.
15. **[MINOR] Generation launches offline** → Scheduled events, fire during catch-up, populate refresh queue.
16. **[MINOR] Link cuts offline** → Same hazard framework (see #13).
17. **[MINOR] Staff availability** → Stated explicitly: always-available in v2.0.

**Tick cost:**
18. **[MAJOR] PUE/heat exact aggregates** → Round-1's exact-aggregate rule explicitly extended to cooling/PUE math (coarse PUE == fine PUE).
19. **[MAJOR] Job queues in coarse windows** → Event-scheduled (covered by #11), never coarse-averaged.
20. **[MINOR] No complication rolls** → Work-order durations are deterministic in v2.0; any future randomness must use hashed-randomness scheme.
21. **[MINOR] DR interval-based** → Covered in #4.

**State size:**
22. **[BLOCKER] Retention rules** → Work-order history: rolling last 200/site + lifetime aggregates. Per-asset history: rolling last 50 events/asset + aggregates. Alert/incident feed: rolling last 500 + aggregates. Contract history: rolling last 100 + lifetime stats. All stated in save schema; debug log stays save-excluded.
23. **[MINOR] Contract history UI** → Covered by #22.
