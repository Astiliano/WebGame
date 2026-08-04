import { describe, expect, test } from 'vitest';
import { hashRoll, makeRng } from '@core/prng';

describe('hashRoll: determinism', () => {
  test('the same 4-tuple produces the same result every time', () => {
    const a = hashRoll('seed-1', 'rack-1', 'failure-check', 42);
    const b = hashRoll('seed-1', 'rack-1', 'failure-check', 42);
    expect(a).toBe(b);
  });
});

describe('hashRoll: sensitivity', () => {
  test('changing seed changes the output', () => {
    const a = hashRoll('seed-1', 'rack-1', 'failure-check', 42);
    const b = hashRoll('seed-2', 'rack-1', 'failure-check', 42);
    expect(a).not.toBe(b);
  });

  test('changing entityId changes the output', () => {
    const a = hashRoll('seed-1', 'rack-1', 'failure-check', 42);
    const b = hashRoll('seed-1', 'rack-2', 'failure-check', 42);
    expect(a).not.toBe(b);
  });

  test('changing purpose changes the output', () => {
    const a = hashRoll('seed-1', 'rack-1', 'failure-check', 42);
    const b = hashRoll('seed-1', 'rack-1', 'demand-roll', 42);
    expect(a).not.toBe(b);
  });

  test('changing timeIndex changes the output', () => {
    const a = hashRoll('seed-1', 'rack-1', 'failure-check', 42);
    const b = hashRoll('seed-1', 'rack-1', 'failure-check', 43);
    expect(a).not.toBe(b);
  });
});

describe('hashRoll: range', () => {
  test('10k samples all fall in [0, 1)', () => {
    for (let i = 0; i < 10_000; i++) {
      const v = hashRoll('range-seed', `entity-${String(i)}`, 'range-check', i);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});

describe('hashRoll: uniformity', () => {
  test('10k samples: mean within 0.5 +/- 0.02, each decile 800-1200 hits', () => {
    const deciles = new Array<number>(10).fill(0);
    let sum = 0;
    const n = 10_000;
    for (let i = 0; i < n; i++) {
      const v = hashRoll('uniformity-seed', `entity-${String(i)}`, 'uniformity-check', i);
      sum += v;
      const bucket = Math.min(9, Math.floor(v * 10));
      deciles[bucket] = (deciles[bucket] ?? 0) + 1;
    }
    const mean = sum / n;
    expect(mean).toBeGreaterThanOrEqual(0.48);
    expect(mean).toBeLessThanOrEqual(0.52);
    for (const count of deciles) {
      expect(count).toBeGreaterThanOrEqual(800);
      expect(count).toBeLessThanOrEqual(1200);
    }
  });
});

describe('hashRoll: golden vectors', () => {
  test('fixed 4-tuples produce exact frozen outputs', () => {
    expect(hashRoll('seed-1', 'rack-1', 'failure-check', 42)).toBe(0.062263908618598096);
    expect(hashRoll('seed-2', 'rack-1', 'failure-check', 42)).toBe(0.38115355227207426);
    expect(hashRoll('seed-1', 'rack-2', 'failure-check', 42)).toBe(0.5576054314696957);
    expect(hashRoll('seed-1', 'rack-1', 'demand-roll', 42)).toBe(0.8807258359617389);
    expect(hashRoll('seed-1', 'rack-1', 'failure-check', 43)).toBe(0.0007053970195270987);
    expect(hashRoll('alpha', 'site-PDX-1', 'catchup', 0)).toBe(0.11629615785811687);
  });
});

describe('makeRng', () => {
  test('returns a (purpose, entityId) => number function bound to seed and tick', () => {
    const rng = makeRng('seed-1', 42);
    const a = rng('failure-check', 'rack-1');
    const b = hashRoll('seed-1', 'rack-1', 'failure-check', 42);
    expect(a).toBe(b);
  });

  test('is deterministic across calls with the same purpose/entityId', () => {
    const rng = makeRng('seed-1', 42);
    expect(rng('failure-check', 'rack-1')).toBe(rng('failure-check', 'rack-1'));
  });
});
