# Kickoff prompt for the Hyperscale build session

Paste the prompt below into a fresh Claude Code session in this repo.

---

Build **Hyperscale** — v2 of this repo's game: a realistic, persistent browser sim of "how to start your own GPU data center and scale," shipping at production quality on verdigris.co. Design AND architecture are COMPLETE, adversarially reviewed to full consensus, and committed — do not re-litigate either. Read these before anything else; they are binding:

1. `docs/superpowers/specs/2026-08-03-datacenter-v2-design.md` — design spec, **Revision 8**. Complete game design: systems, exact economy numbers (verified by independent bot simulations), pacing table (day 0 → Fleet Command day 31-33), alpha/beta/1.0 phasing (§9).
2. `docs/superpowers/specs/2026-08-03-hyperscale-architecture.md` — build architecture, **Revision 3 (final)**. 50 modules, 13 domain reducers, 6 parallel build tracks with file-level ownership, typed contracts (DomainModule, DOMAIN_ORDER + settle pass, sibling depth-1 event emission, ACTION_OWNER append-only regions), stub-first integration checkpoints, per-module test strategy, repo layout, CI gates.
3. `docs/superpowers/reviews/` — 10 review-round records (~130 binding resolutions). Consult when a spec statement seems ambiguous; resolutions are authoritative rationale.
4. `index.html` — v1 (legacy; preserve as `/v1.html`).

Stack (locked): Vite + TypeScript strict + Preact + uPlot + hand-rolled canvas2d scene + pointer-events drag + Web Audio; pure-reducer sim with hashed per-decision randomness; discrete-event offline catch-up; versioned localStorage saves; Vitest; GitHub Actions → GitHub Pages.

Process requirements:
- Operate as an ORCHESTRATOR. Invoke the superpowers writing-plans skill to turn the architecture's build tracks into an implementation plan (Foundation → 6 parallel tracks → integration checkpoints CP1/CP2 → alpha), then execute via subagent-driven development: one agent per track, respecting the architecture's file-ownership boundaries and the append-only shared-file protocol.
- Strict TDD (tests first, red-green-refactor); each domain track's first deliverable is its state interface + realistic fixture per architecture §4.
- Reviews are agent-gated (adversarial loops to zero findings), never user-gated. Bring the user only genuine product decisions.
- Quality gates (CI-enforced, architecture §7): TS strict no any/non-null; core ≥90% coverage; determinism replay + coarse/fine equivalence tests; 72h catch-up <2s; ≤200KB gzip; bot-sim assertion manifest (tests/assertions/); Playwright smoke; structured ring-buffer logging + ?debug=1 panel.
- Ship the ALPHA slice (design §9.1, architecture §6 alpha mapping) to a playable GitHub Pages URL, browser-verified (including the leave-and-return catch-up flow), before expanding to Beta scope.
- Brand: design spec §6 tokens (teal #0fc8c3 ≤30%, zinc dark surfaces, Lato/Inter/JetBrains Mono, schematic digital-twin scene).

Definition of done for the first milestone: alpha implemented, all gates green, reviewed to zero findings, deployed, verified playable in a real browser.
