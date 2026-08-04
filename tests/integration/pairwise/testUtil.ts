// Shared test-only helper for this directory: a `!`-assertion-free way to
// assert "this record lookup is known-present" (global-constraints.md bans
// non-null assertions everywhere under strict lint, tests included) — throws
// with a useful message instead of silently returning `undefined` past the
// type checker.
export function must<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) {
    throw new Error(`expected ${what} to be present`);
  }
  return value;
}
