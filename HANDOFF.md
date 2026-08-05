# Hyperscale — session handoff (2026-08-05)

State of the world for whoever (or whichever session) picks this up next.

## What's live

- **Playable game (Beta)**: `npm run build && npx vite preview` → http://localhost:4173/WebGame/
  — the shipped Beta. A preview server may still be running from the last session serving the
  Beta bundle (`index-CDE6LVgn.js`, built at the Beta ship commit). Saves live in the browser's
  localStorage (`hyperscale.save`, versioned with automatic migration).
  **Caveat**: `main` now also contains the first two 1.0 tasks (see below), so a fresh rebuild
  serves 1.0-in-progress (gates green; migrates Beta saves v2→v3 automatically).
- **Public URL** (https://astiliano.github.io/WebGame/): serves the ORIGINAL v1 demo ONLY —
  owner decision; Hyperscale stays local until the eventual Railway move. Do not redeploy
  Hyperscale publicly.

## Where the project stands

- **Alpha**: shipped 2026-08-04. **Beta** (design §9.2): shipped 2026-08-05, final review
  verdict SHIP (`docs/superpowers/reviews/beta-final-review.md`), ~1800 tests, all gates green.
  Post-ship record: `docs/superpowers/BETA-FOLLOWUPS.md` (incl. the process lessons — read it).
- **1.0** (design §9.3): plan complete and reviewed to zero findings —
  `docs/superpowers/plans/2026-08-05-hyperscale-1.0.md` (rev 2 + round-3 gate fixes; review
  records in `docs/superpowers/reviews/plan10-review-*.md`). Build in progress on branch
  `v3-1.0`, merged into `main` at wrap-up:
  - **C0.1 COMPLETE** (reviewed to zero): design §2 pacing table revised to measured reality
    (owner-ratified), all pacing `test.fails` detectors converted to passing assertions.
  - **C0.2 COMMITTED, REVIEW PENDING** (`27c400d`): save v3 + full 1.0 balance-constants table +
    economy refund/day-boundary scaffolds. Gates green (1766 tests). Its task review was
    deliberately NOT dispatched (owner checkpoint). Review cruxes are recorded in the ledger:
    (a) it fixed a real pre-existing double-lease-charge catch-up bug, which re-shifted the
    "first consolidation trough" to day 5→9 — C0.1's day-old §2 narrative is now stale and
    needs a doc touch-up; (b) a documented residual day-boundary/bucket-edge under-charge edge
    (bounded, self-correcting) awaits a dedicated follow-up; (c) a floor-at-0 judgment on the
    refund scaffold for C3.1's implementer to confirm.

## Exact resume procedure

1. Open a session in this repo; the goal file is `docs/superpowers/KICKOFF-V2.md` (alpha's
   definition of done long met; operative goal is "finish the game" — 1.0 remains).
2. Read the SDD ledger: `.superpowers/sdd/2026-08-05-hyperscale-1.0/progress.md` (gitignored,
   lives on this machine — the full task/fix/finding history and the marked RESUME POINT).
3. First action: dispatch C0.2's task review (cruxes above), run its fix loop to closed.
4. Then execute the plan's Phase C1 waves per its dispatch-gate table (C1.1 first; note the
   C1.1 → C3.1 → C2.1 ordering is REQUIRED; no `git stash` in worktree agents — ever).
5. Process: subagent-driven development; fresh implementer per task; adversarial task review
   per task; fix loops to zero; merges by the orchestrator with post-merge full gates
   (`npx tsc --noEmit && npx eslint . && npx vitest run`, e2e via `PW_CHANNEL=chrome`);
   final whole-branch review (strongest model) incl. the ACTION_OWNER **UI-reachability sweep**
   — the recurring bug class of this project is domain-real-but-unreachable actions.
6. Ship target for 1.0 = the local production preview (CI3 in the plan), NOT a public deploy.

## Owner decisions in force (do not re-litigate)

- Public URL hosts v1 only; Hyperscale local-only until Railway.
- Pacing ships as-measured; §2 was revised to measured windows (C0.1). Constants were correct.
- Anchor RENEWAL deferred to 1.0's C4.3 (placement.remap) — in the plan.
- GitHub Actions stays dormant (billing lock); local gate ladder is enforcement.

## Key machine quirks

- Playwright needs `PW_CHANNEL=chrome` (bundled chromium crashes on this machine).
- `git stash` is repo-wide across worktrees — banned for parallel agents.
- A `*.snap` file shows phantom-dirty from CRLF; `.gitattributes` fix is a parked minor (CI1).

## Owner playtest feedback (fill in before/at resume)

- (none captured yet — ask the owner what felt good/bad in the Beta; route pacing/UX notes
  into CI2's balance pass and the C6.x polish tasks)
