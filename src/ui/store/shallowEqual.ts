// One-level shallow equality (task-T6.1-brief.md) — the gate `GameStore`
// subscriptions use to decide whether a selector's output actually changed
// before firing a subscriber's callback. Reference-equal or `Object.is`
// primitives short-circuit true; for two non-null objects, compares own
// enumerable keys one level deep (no recursion into nested values).
export function shallowEqual<T>(a: T, b: T): boolean {
  if (Object.is(a, b)) {
    return true;
  }

  if (typeof a !== 'object' || a === null || typeof b !== 'object' || b === null) {
    return false;
  }

  const objA = a as Record<string, unknown>;
  const objB = b as Record<string, unknown>;
  const keysA = Object.keys(objA);
  const keysB = Object.keys(objB);

  if (keysA.length !== keysB.length) {
    return false;
  }

  return keysA.every((key) => Object.hasOwn(objB, key) && Object.is(objA[key], objB[key]));
}
