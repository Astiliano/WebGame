// Shared test-only helper for tests/balance-sim: a `!`-assertion-free way to
// assert "this record lookup is known-present" (global-constraints.md bans
// non-null assertions everywhere under strict lint, tests included) — throws
// with a useful message instead of silently returning `undefined` past the
// type checker. Same shape as tests/integration/pairwise/testUtil.ts;
// duplicated (not imported cross-directory) so tests/balance-sim stays a
// self-contained tree.
export function must<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) {
    throw new Error(`expected ${what} to be present`);
  }
  return value;
}
