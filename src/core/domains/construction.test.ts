// T3.3 (task-T3.3-brief.md): real ConstructionState interface + fixture.
// Stub body stays registered (construction.stub.ts, unchanged) — no
// tick/applyAction/applyEvent behavior is added here.
import { describe, expect, expectTypeOf, test } from 'vitest';
import type { GameState } from '../types';
import { FIXTURE_ROOM_BUILD_ID, constructionRealisticFixture } from './__fixtures__/construction.realistic';
import { initialConstructionState, type ConstructionState } from './construction';

describe('ConstructionState', () => {
  test('composes into GameState (type-level)', () => {
    expectTypeOf<GameState>().toHaveProperty('construction').toEqualTypeOf<ConstructionState>();
  });

  test('initialConstructionState starts with an empty builds map', () => {
    expect(initialConstructionState()).toEqual({ builds: {} });
  });
});

describe('constructionRealisticFixture', () => {
  test('has exactly 1 in-flight room build', () => {
    const builds = Object.values(constructionRealisticFixture.builds);
    expect(builds).toHaveLength(1);
  });

  test('the build is a room build, in flight (partial progress, not yet complete)', () => {
    const build = constructionRealisticFixture.builds[FIXTURE_ROOM_BUILD_ID];
    expect(build).toBeDefined();
    expect(build?.targetKind).toBe('room');
    expect(build?.laborTicksContributed).toBeGreaterThan(0);
    expect(build?.laborTicksContributed).toBeLessThan(build?.baselineTicks ?? 0);
  });

  test('composes into a full GameState value', () => {
    const state: GameState['construction'] = constructionRealisticFixture;
    expect(state).toBe(constructionRealisticFixture);
  });
});
