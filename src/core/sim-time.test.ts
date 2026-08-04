import { describe, expect, test } from 'vitest';
import { offlineRateFor, patternStepIndex, tickToDay, tickToSeconds } from '@core/sim-time';

describe('tickToDay', () => {
  test('last tick of day 0 is still day 0', () => {
    expect(tickToDay(86_399)).toBe(0);
  });

  test('the first tick of day 1 rolls over to day 1', () => {
    expect(tickToDay(86_400)).toBe(1);
  });
});

describe('tickToSeconds', () => {
  test('1 tick = 1 sim second (design section 3.1)', () => {
    expect(tickToSeconds(0)).toBe(0);
    expect(tickToSeconds(42)).toBe(42);
  });
});

describe('patternStepIndex', () => {
  test('wraps around the 60-step power pattern (design section 3.4)', () => {
    expect(patternStepIndex(61)).toBe(1);
    expect(patternStepIndex(0)).toBe(0);
    expect(patternStepIndex(59)).toBe(59);
    expect(patternStepIndex(60)).toBe(0);
  });
});

describe('offlineRateFor (design section 3.2)', () => {
  test('0h elapsed -> full rate 1.0', () => {
    expect(offlineRateFor(0)).toBe(1.0);
  });

  test('exactly 24h elapsed -> still full rate 1.0', () => {
    expect(offlineRateFor(24 * 3600)).toBe(1.0);
  });

  test('24h + 1s elapsed -> half rate 0.5', () => {
    expect(offlineRateFor(24 * 3600 + 1)).toBe(0.5);
  });

  test('exactly 72h elapsed -> still half rate 0.5', () => {
    expect(offlineRateFor(72 * 3600)).toBe(0.5);
  });

  test('72h + 1s elapsed -> zero rate', () => {
    expect(offlineRateFor(72 * 3600 + 1)).toBe(0);
  });
});
