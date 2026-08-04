// Gating-selector tests against the realistic verdigris fixture, plus a
// full matrix over (tier 0-3) x (trial present/absent) matching design
// §3.10's tier table exactly (task-T1.5-brief.md).
import { describe, expect, test } from 'vitest';
import {
  SITE_EV2,
  SITE_ORCHESTRATION,
  SITE_TRIAL,
  verdigrisRealisticFixture,
} from '../domains/__fixtures__/verdigris.realistic';
import type { VerdigrisState } from '../domains/verdigris';
import { stubOnlyState } from '../fixtures/gameState.stubOnly';
import { siteId } from '../ids';
import type { GameState } from '../types';
import {
  selectAutomationEnabled,
  selectPowerVisible,
  selectTier,
  selectTierAtLeast,
  selectTrialRemainingTicks,
  selectWarningsEnabled,
} from './verdigris';

const fixtureState: GameState = { ...stubOnlyState, verdigris: verdigrisRealisticFixture };
const UNKNOWN_SITE = siteId('site-never-seen');

function deepFreeze<T>(value: T): T {
  if (value !== null && (typeof value === 'object' || typeof value === 'function')) {
    for (const key of Object.getOwnPropertyNames(value)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
    Object.freeze(value);
  }
  return value;
}

describe('selectTier', () => {
  test('reads the fixture\'s 3 sites at their actual tiers', () => {
    expect(selectTier(fixtureState, SITE_TRIAL)).toBe(0);
    expect(selectTier(fixtureState, SITE_EV2)).toBe(1);
    expect(selectTier(fixtureState, SITE_ORCHESTRATION)).toBe(3);
  });

  test('a site with no perSite entry defaults to tier 0', () => {
    expect(selectTier(fixtureState, UNKNOWN_SITE)).toBe(0);
  });
});

describe('selectTierAtLeast', () => {
  test('compares against the site\'s actual tier', () => {
    expect(selectTierAtLeast(fixtureState, SITE_EV2, 0)).toBe(true);
    expect(selectTierAtLeast(fixtureState, SITE_EV2, 1)).toBe(true);
    expect(selectTierAtLeast(fixtureState, SITE_EV2, 2)).toBe(false);
    expect(selectTierAtLeast(fixtureState, SITE_ORCHESTRATION, 3)).toBe(true);
  });

  test('an unknown site is only at-least tier 0', () => {
    expect(selectTierAtLeast(fixtureState, UNKNOWN_SITE, 0)).toBe(true);
    expect(selectTierAtLeast(fixtureState, UNKNOWN_SITE, 1)).toBe(false);
  });
});

describe('selectTrialRemainingTicks', () => {
  test('reads the stored countdown for a site with an active trial', () => {
    expect(selectTrialRemainingTicks(fixtureState, SITE_TRIAL)).toBe(900);
  });

  test('is 0 for a site with no trial (purchased or never granted)', () => {
    expect(selectTrialRemainingTicks(fixtureState, SITE_EV2)).toBe(0);
    expect(selectTrialRemainingTicks(fixtureState, UNKNOWN_SITE)).toBe(0);
  });
});

describe('gating-selector matrix (design §3.10 tier table)', () => {
  // Explicit expected outcomes transcribed from the table, not re-derived
  // from the selectors' own formulas — a tautological "same formula twice"
  // test would not catch a design/implementation mismatch.
  const cases: {
    label: string;
    tier: 0 | 1 | 2 | 3;
    trial: { remainingTicks: number } | null;
    powerVisible: boolean;
    warningsEnabled: boolean;
    automationEnabled: boolean;
  }[] = [
    { label: 'tier 0, no trial: dark — power is "???", no warnings, no automation', tier: 0, trial: null, powerVisible: false, warningsEnabled: false, automationEnabled: false },
    { label: 'tier 0, trial running: Trial EV2 — power visible early, still no warnings/automation', tier: 0, trial: { remainingTicks: 500 }, powerVisible: true, warningsEnabled: false, automationEnabled: false },
    { label: 'tier 1 (EV2 Metering), no trial: power visible, no warnings/automation', tier: 1, trial: null, powerVisible: true, warningsEnabled: false, automationEnabled: false },
    { label: 'tier 1, trial also running: power visible (either source), no warnings/automation', tier: 1, trial: { remainingTicks: 200 }, powerVisible: true, warningsEnabled: false, automationEnabled: false },
    { label: 'tier 2 (Signals), no trial: power + warnings, no automation', tier: 2, trial: null, powerVisible: true, warningsEnabled: true, automationEnabled: false },
    { label: 'tier 2, trial also running: power + warnings, no automation', tier: 2, trial: { remainingTicks: 50 }, powerVisible: true, warningsEnabled: true, automationEnabled: false },
    { label: 'tier 3 (Orchestration), no trial: everything on', tier: 3, trial: null, powerVisible: true, warningsEnabled: true, automationEnabled: true },
    { label: 'tier 3, trial also running: everything on', tier: 3, trial: { remainingTicks: 10 }, powerVisible: true, warningsEnabled: true, automationEnabled: true },
  ];

  for (const c of cases) {
    test(c.label, () => {
      const targetSite = siteId('site-matrix');
      const verdigris: VerdigrisState = { perSite: { [targetSite]: { tier: c.tier, trial: c.trial } } };
      const state: GameState = { ...stubOnlyState, verdigris };

      expect(selectPowerVisible(state, targetSite)).toBe(c.powerVisible);
      expect(selectWarningsEnabled(state, targetSite)).toBe(c.warningsEnabled);
      expect(selectAutomationEnabled(state, targetSite)).toBe(c.automationEnabled);
    });
  }
});

describe('verdigris selectors never mutate state', () => {
  test('running every selector against a deep-frozen state does not throw and leaves it byte-for-byte unchanged', () => {
    const frozenState: GameState = deepFreeze({
      ...stubOnlyState,
      verdigris: structuredClone(verdigrisRealisticFixture),
    });
    const before = JSON.stringify(frozenState);

    expect(() => {
      selectTier(frozenState, SITE_TRIAL);
      selectTierAtLeast(frozenState, SITE_EV2, 1);
      selectPowerVisible(frozenState, SITE_TRIAL);
      selectWarningsEnabled(frozenState, SITE_ORCHESTRATION);
      selectAutomationEnabled(frozenState, SITE_ORCHESTRATION);
      selectTrialRemainingTicks(frozenState, SITE_TRIAL);
    }).not.toThrow();

    expect(JSON.stringify(frozenState)).toBe(before);
    expect(Object.isFrozen(frozenState.verdigris)).toBe(true);
    expect(Object.isFrozen(frozenState.verdigris.perSite)).toBe(true);
  });
});
