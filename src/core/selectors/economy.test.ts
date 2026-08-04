// Real selector bodies against the economy.realistic fixture
// (task-T4.3-brief.md).
import { describe, expect, test } from 'vitest';
import { stubOnlyState } from '@core/fixtures/gameState.stubOnly';
import type { GameState } from '@core/types';
import { economyRealisticFixture } from '@core/domains/__fixtures__/economy.realistic';
import { selectCashCents, selectEffectiveEnvelopeCap, selectEnvelopeBreached, selectMonthlyPL, selectTrailing30dRevenueCents } from './economy';

const fixtureState: GameState = { ...stubOnlyState, economy: economyRealisticFixture };

function deepFreeze<T>(value: T): T {
  if (value !== null && (typeof value === 'object' || typeof value === 'function')) {
    for (const key of Object.getOwnPropertyNames(value)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
    Object.freeze(value);
  }
  return value;
}

describe('selectCashCents', () => {
  test('returns the fixture cash balance', () => {
    expect(selectCashCents(fixtureState)).toBe(12_345_000);
  });
});

describe('selectEffectiveEnvelopeCap (arch §2.9)', () => {
  test('repairs: share-derived cap is below the repairs/maintenance floor, so the floor binds', () => {
    // 0.15 * 2_000_000 = 300_000; floor = max(300_000, 0 racks owned) = 300_000.
    expect(selectEffectiveEnvelopeCap(fixtureState, 'repairs')).toBe(300_000);
  });

  test('capex: share dominates the general $1k floor', () => {
    // 0.35 * 2_000_000 = 700_000 > 100_000 floor.
    expect(selectEffectiveEnvelopeCap(fixtureState, 'capex')).toBe(700_000);
  });

  test('freight: share exactly equals the general floor', () => {
    // 0.05 * 2_000_000 = 100_000 == floor.
    expect(selectEffectiveEnvelopeCap(fixtureState, 'freight')).toBe(100_000);
  });
});

describe('selectEnvelopeBreached', () => {
  test('repairs is breached (350_000 spent > 300_000 cap)', () => {
    expect(selectEnvelopeBreached(fixtureState, 'repairs')).toBe(true);
  });

  test('every other category is under cap', () => {
    expect(selectEnvelopeBreached(fixtureState, 'maintenance')).toBe(false);
    expect(selectEnvelopeBreached(fixtureState, 'freight')).toBe(false);
    expect(selectEnvelopeBreached(fixtureState, 'contractors')).toBe(false);
    expect(selectEnvelopeBreached(fixtureState, 'capex')).toBe(false);
    expect(selectEnvelopeBreached(fixtureState, 'salaries')).toBe(false);
  });
});

describe('selectTrailing30dRevenueCents', () => {
  test('returns the fixture trailing-30d revenue', () => {
    expect(selectTrailing30dRevenueCents(fixtureState)).toBe(2_000_000);
  });
});

describe('selectMonthlyPL', () => {
  test('returns both fixture months, closed month 0 then open month 1', () => {
    const pl = selectMonthlyPL(fixtureState);
    expect(pl.map((m) => m.monthIndex)).toEqual([0, 1]);
    expect(pl[0]?.revenueCents).toBe(1_800_000);
    expect(pl[1]?.revenueCents).toBe(900_000);
  });

  test('does not leak a mutable reference to the underlying plHistory array', () => {
    const pl = selectMonthlyPL(fixtureState);
    pl.push({
      monthIndex: 99,
      revenueCents: 0,
      powerCents: 0,
      leasesCents: 0,
      salariesCents: 0,
      maintenanceCents: 0,
      repairsCents: 0,
      freightCents: 0,
      contractorCents: 0,
      depreciationCents: 0,
      drPaymentsCents: 0,
    });
    expect(fixtureState.economy.plHistory).toHaveLength(2);
  });
});

describe('selectors never mutate state (frozen-state property test)', () => {
  const frozenState = deepFreeze({ ...stubOnlyState, economy: economyRealisticFixture });

  test('every economy selector runs against a frozen GameState without throwing', () => {
    expect(() => {
      selectCashCents(frozenState);
      selectEffectiveEnvelopeCap(frozenState, 'repairs');
      selectEnvelopeBreached(frozenState, 'repairs');
      selectTrailing30dRevenueCents(frozenState);
      selectMonthlyPL(frozenState);
    }).not.toThrow();
  });

  test('the frozen economy slice is unchanged after every selector runs', () => {
    expect(Object.isFrozen(frozenState.economy)).toBe(true);
    expect(frozenState.economy.cashCents).toBe(12_345_000);
  });
});
