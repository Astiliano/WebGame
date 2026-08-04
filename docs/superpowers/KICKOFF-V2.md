# Kickoff prompt for the v2 build session

Paste the prompt below into a fresh Claude Code session in this repo.

---

Build **Hyperscale** — v2 of this repo's game: a realistic, persistent browser sim of "how to start your own GPU data center and scale," shipping at production quality on verdigris.co. The design phase is DONE and committed; do not re-litigate it. Read these three documents before anything else — they are binding:

1. `docs/superpowers/specs/2026-08-03-datacenter-v2-design.md` — full design spec. Section 9 (Addendum) is the final vision and supersedes conflicting earlier text.
2. `docs/superpowers/reviews/2026-08-03-spec-review-round1.md` — adversarial review findings with agreed resolutions; every resolution is a hard requirement.
3. `index.html` — v1 (legacy, being replaced; preserve it as `/v1.html`).

Vision in one paragraph: start as a founder with two racks in a leased colo row, doing your own rack-and-stack and troubleshooting. Grow into a multi-site GPU hyperscaler: accept contracts (inference/training/batch/research) with SLAs, manage power (row breakers, site feeds, time-of-day pricing), actively managed cooling equipment (PUE is a headline score), hire and dispatch staff by geography, buy tools, queue work orders (everything physical takes time based on people + equipment), lease/buy/BUILD space with real construction timers, move racks between rows/rooms/sites, build fiber between sites, ride hardware generations and obsolescence. The game runs while you're away (deterministic offline catch-up + away report); Verdigris products (EV2 metering → Signals → Orchestration) are the progression that makes unattended operation safe — staff act on Signals warnings; Orchestration removes the human bottleneck. Factorio cadence, no end timer, no game over.

Stack (decided): Vite + TypeScript strict + Preact + uPlot + pointer-events drag layer + Web Audio; pure-reducer fixed-timestep sim core with hashed per-decision randomness; versioned localStorage saves + export/import; Vitest; GitHub Actions → GitHub Pages (static).

Process requirements:
- Operate as an ORCHESTRATOR: dispatch subagents for research, implementation tasks, and reviews. Spec/plan approval is agent-gated (adversarial review loops to zero findings), never user-gated; bring me only genuine product decisions.
- Invoke the superpowers writing-plans skill to produce the implementation plan from the spec, then execute it with subagent-driven development and strict TDD (tests first, red-green-refactor, full suite after every change).
- Build in delivery phases per spec §9.7: ship the ALPHA slice first (1 site, founder-only labor, lease-only, AC1+G1 tiers, inference+batch contracts, EV2+Signals, in-room moves, cooling units, saves/catch-up/away report, Verdigris brand skin) to a playable preview URL, then continue to Beta and 1.0 scope.
- Quality gates: TS strict with no `any`/non-null assertions; core sim ≥90% coverage; determinism replay tests; coarse/fine catch-up equivalence tests (field-scoped per review resolutions); 72h catch-up < 2s perf test; ≤200KB gzip JS enforced in CI; structured ring-buffer logging with a `?debug=1` panel; Playwright smoke on the built artifact; browser-verify real gameplay before claiming done.
- Brand: tokens from design.verdigris.co — teal #0fc8c3 accent (≤30% coverage), zinc/neutral dark surfaces, Lato 700 headings, Inter body, JetBrains Mono for all numeric readouts, 0.625rem radius, 4px grid.

Definition of done for this session: alpha slice implemented, tested, reviewed to zero findings, deployed via GitHub Actions to Pages, and verified playable in a real browser (including the leave-and-return catch-up flow).
