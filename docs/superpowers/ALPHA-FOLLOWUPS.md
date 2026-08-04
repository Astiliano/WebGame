# Hyperscale alpha — parked follow-ups (post-ship)

Final whole-branch review verdict: SHIP (2026-08-04). Everything below was triaged
KEEP-DEFERRED by that review — none blocks the alpha. Ordered by priority.

## Balance (the alpha playtest's open question)
- **Saturation-day pacing gap**: greedy-ROI bot reaches the site-1 G1 wall ~day 34-36
  vs. the design's day 14-18 window (fleet plateaus at the row/floor ceiling late).
  Genuine capital-deployment-pacing gap, documented in `tests/assertions/manifest.md`
  (test.fails detector stays live in `tests/balance-sim/assertions/saturation-day-bound.test.ts`).
  Tuning levers live in `src/core/balance.ts` (board offer sizes/rates most likely).
- Bot-observed: greedy-ROI buys its first G1 on day 0 (affordable immediately) vs. the
  design narrative's day 5-7 — timing observation, not an assertion failure.

## Testing
- `<60s` visibilitychange negative test in `src/ui/boot.test.tsx` should wrap its
  dispatch in `act()` (currently passes for the right reason but wouldn't catch a
  deleted threshold guard).
- Real-browser e2e case for the visibilitychange away-report path (Playwright
  `page.evaluate` overriding `document.visibilityState`) — jsdom-level proof exists.
- `catchUp()` hardcodes `3600` at `src/core/catchup.ts:143` instead of referencing
  `BALANCE.catchup.fineResolutionSeconds` (values match today; DRY risk only).

## Tooling
- `scripts/check-owner-regions.mjs` close-detectors are regex line-matching, not
  brace-depth-aware — inert with today's flat maps; misattributes if a registry entry
  ever becomes a nested multi-line literal.
- `ctx.prevState.<domain>` destructuring ban is convention/review-enforced only
  (ESLint `no-restricted-imports` can't express it; a `no-restricted-syntax` selector
  could approximate it).

## Cosmetics / docs
- `incidents.ts` `budget.breach` auto-clear is any-category coarse (safe direction:
  clears late, never early); per-category needs a refId-granular economy signal.
- `tests/integration/pairwise/verdigris-gates.test.ts` header mentions a
  contracts→verdigris pair that has no alpha-real gate to test.
- Scene-view DOM overlay labels wrap awkwardly at small entity sizes (cosmetic;
  placeholder-art phase).
- Vitest top-line test-count differs between checkouts (reporting artifact of the
  typecheck sub-task; per-file sets verified identical).

## Product notes
- Design §6.5's away modal now covers boot AND tab-return. The progress splash for
  very large gaps (design §3.2 "including the progress splash") is not implemented —
  catch-up is fast enough (<0.3s for 72h) that no splash is currently needed.
- GitHub Actions CI is dormant (account billing lock; user directive: ignore — moving
  to Railway post-alpha). The gate ladder in `.github/workflows/ci.yml` is correct and
  ready; wire the same gates into Railway's build when migrating.
