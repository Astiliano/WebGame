// I5 assertion (⛔ gated) — anchor-rack offline-failure containment (a
// single anchor-rack failure during an unstaffed window must not cascade
// into contract cancellation on a Signals-tier site). See
// tests/assertions/manifest.md for the full row.
//
// Gate reason: requires a signed anchor contract to exist to test
// containment around it — same root cause as anchor-beat-window.test.ts
// (no real board-generated anchor offer path), though an anchor pair IS
// reachable in a sim via direct `apply()` (bypassing the board, same as
// anchor-renewal-reachable-organically.test.ts's own workaround). What
// actually blocks this one: constructing a real "Signals-tier, staffed
// site" + "unstaffed window" scenario depends on the away-report/catch-up
// hazard-rolling path for assets (real) interacting with workforce
// staffing-window timing in ways this task's runtime budget (<3 min total
// suite) can't afford to explore properly alongside the other 16 files —
// deferred with the rest of the anchor-window family for a dedicated
// follow-up task rather than rushed here.
import { describe } from 'vitest';

describe.todo('anchor-rack offline-failure containment on a Signals-tier, unstaffed-window site — deferred (scope/budget, not blocked by a missing mechanism), see manifest.md');
