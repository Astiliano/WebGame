import { describe, expect, expectTypeOf, test } from 'vitest';
import { KNOWN_EVENT_KINDS } from '@core/domain-events';
import type { DomainEvent } from '@core/domain-events';

describe('DomainEvent vocabulary (arch §2.5/§2.10)', () => {
  test('every DomainEvent kind string is unique, walked at runtime over KNOWN_EVENT_KINDS', () => {
    const seen = new Set<string>();
    for (const kind of KNOWN_EVENT_KINDS) {
      expect(seen.has(kind)).toBe(false);
      seen.add(kind);
    }
    expect(seen.size).toBe(KNOWN_EVENT_KINDS.length);
  });

  test('KNOWN_EVENT_KINDS is exactly the DomainEvent kind union, at the type level', () => {
    expectTypeOf<DomainEvent['kind']>().toEqualTypeOf<(typeof KNOWN_EVENT_KINDS)[number]>();
  });
});
