import { describe, expect, test } from 'vitest';
import { progressionRealisticFixture } from '../domains/__fixtures__/progression.realistic';
import { stubOnlyState } from '../fixtures/gameState.stubOnly';
import type { GameState } from '../types';
import { selectMilestoneReachedTick, selectTutorialStep } from './progression';

const state: GameState = { ...stubOnlyState, progression: progressionRealisticFixture };

describe('selectMilestoneReachedTick', () => {
  test('returns the tick a reached milestone first fired', () => {
    expect(selectMilestoneReachedTick(state, 'firstRackPost')).toBe(500);
    expect(selectMilestoneReachedTick(state, 'firstContractRevenue')).toBe(1_200);
  });

  test('returns null for an unreached milestone', () => {
    expect(selectMilestoneReachedTick(state, 'fiveNines')).toBeNull();
    expect(selectMilestoneReachedTick(state, 'threeSites')).toBeNull();
  });
});

describe('selectTutorialStep', () => {
  test('returns the current tutorial step', () => {
    expect(selectTutorialStep(state)).toBe('tripBreaker');
  });

  test('returns the initial step for a fresh (stubOnly) state', () => {
    expect(selectTutorialStep(stubOnlyState)).toBe('acceptStarterContract');
  });
});
