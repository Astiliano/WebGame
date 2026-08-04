# Spec Review Round 1 — Findings & Resolutions

Two adversarial reviews of `2026-08-03-datacenter-v2-design.md` (game-design lens; architecture lens). Every finding below is RESOLVED as stated; the v2 implementation must honor these resolutions. Do not regress them.

## Game-design findings → resolutions

1. **[BLOCKER] Tutorial showed live power before EV2 purchase** → Starter rack ships with a trial EV2 meter (taste of visibility, then dark again — doubles as the sales beat).
2. **[BLOCKER] Fate of racks/contracts on forced lease abandonment undefined** → Racks move to storage (unpowered, safe); contracts in the room terminate with a **capped** reputation hit. Punishing but bounded; no free undo, no death spiral.
3. **[MAJOR] No voluntary exit from open-ended contracts** → Add contract buyout: cash cost + small rep hit (always cheaper reputationally than breach-cancellation).
4. **[MAJOR] Free placement-migration defeated loaded-rack-move tension** → Migration has downtime too (checkpoint/transfer time scaled by contract size); same-room migration cheapest, cross-site most expensive. No free laundering of rack moves.
5. **[MAJOR] Signals tier worthless while offline** → Signals warnings are auto-acted-on during away time **if an on-site (or in-range, see geography) tech is employed** — staff are the hands that act on Signals; Orchestration only removes the human bottleneck. Signals-only + staffed = protected; Signals-only + unstaffed = exposed (and the away report says exactly why).
6. **[MINOR] No salvage path for obsolete racks** → Racks sellable at depreciated value; ties into hardware-generation obsolescence system.
7. **[MINOR] Contract offer expiry unstated** → Offers carry explicit expiry timestamps; they expire during offline catch-up (board simulated with hashed randomness).

## Architecture findings → resolutions

1. **[BLOCKER] Coarse/fine tick equivalence unwritable; shared PRNG stream desyncs** → Replace sequential PRNG stream with **counter-based hashed randomness**: every roll derives from `hash(seed, entityId, purpose, timeIndex)`. Call-count divergence becomes impossible by construction. Equivalence tests are field-scoped (economics exact ± epsilon; PRNG state exempt by design).
2. **[BLOCKER] Mean-load coarse ticks understate wear for bursty patterns (close-tab exploit)** → Patterns are fixed arrays ⇒ precompute **exact per-cycle aggregates** (energy, time-above-threshold, wear units) per pattern; coarse ticks apply exact aggregates, not mean load. Coarse wear == fine wear exactly.
3. **[BLOCKER] Discrete irreversible transitions (lease auto-abandon) sensitive to tick granularity** → All discrete transitions defined granularity-independently: abandonment requires 24h continuously-negative cash (tracked as interval, not sampled); SLA computed from timestamped outage intervals, not per-tick sampling.
4. **[BLOCKER] Backgrounded-tab throttling regime undesigned** → `visibilitychange` hidden→visible routes through the same wall-clock-delta catch-up path as page load, including progress splash for large gaps. Accumulator trusts wall clock, never timer fire counts.
5. **[MAJOR] SLA trailing window sub-resolution** → Covered by interval-based outage tracking (above).
6. **[MAJOR] Contract board offline behavior unspecified** → Board simulated during catch-up via hashed randomness; offers appear/expire on schedule.
7. **[MAJOR] Store subscription granularity / chart instance risk** → Selector-scoped subscriptions per entity; off-screen room views unmounted (uPlot instances destroyed, not CSS-hidden); tick dispatch must not jank the drag rAF loop.
8. **[MAJOR] v2.0 scope too big to build before first playtest** → Phased delivery: **Alpha slice first** (1 site, founder-does-all-labor, lease-only rooms, 2 rack tiers, 2 contract archetypes, EV2+Signals, in-room rack moves, saves + catch-up) → playtest gate → expand toward full vision.
9. **[MAJOR] Bot-player balance sim mislabeled as TDD-first** → Reclassified: it is an integration/balance harness built after core systems; reducer-level unit tests are the TDD-first layer.
10. **[MINOR ×7]** → All accepted: in-flight-entity schema (constructions, moves, warnings) written before migrate() tests; negative elapsed time clamped to 0; save-scumming explicitly accepted (client-only marketing game, one sentence in spec); 200KB budget enforced by CI not vibes; PRNG-relevant iteration pinned to stable sorted ids; log ring buffer excluded from saves; perf-budget test: 72h catch-up < 2s.
