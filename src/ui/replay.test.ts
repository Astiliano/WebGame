import { describe, expect, it } from 'vitest';
import { apply } from '@core/reducer';
import { initialGameState, NEW_GAME_SITE_ID } from '@core/new-game';
import { stubOnlyState } from '@core/fixtures/gameState.stubOnly';
import type { Action } from '@core/types';
import { hashGameState, importReplay, type ReplayBundle } from './replay';

function purchaseTierAction(tier: 1 | 2 | 3): Action {
  return { kind: 'verdigris.purchaseTier', siteId: NEW_GAME_SITE_ID, tier };
}

describe('importReplay', () => {
  it('round-trips: replaying a bundle reproduces the same final state hash as the original run', () => {
    const seed = 'replay-seed-1';
    // I3: importReplay's "fresh state from seed" is the real
    // initialGameState(seed) (was gameState.stubOnly with an overridden
    // seed, interim, before this task landed) — reconstructing "the
    // original run" the same way is what makes this a genuine round-trip
    // test of importReplay's actual behavior, not a coincidental match
    // against unrelated stub data.
    const original = initialGameState(seed);

    const actions: Action[] = [purchaseTierAction(1), purchaseTierAction(2)];
    let finalOriginal = original;
    for (const action of actions) {
      finalOriginal = apply(finalOriginal, action);
    }

    const bundle: ReplayBundle = { seed, actions, droppedCount: 0 };
    const replayed = importReplay(bundle);

    expect(hashGameState(replayed)).toBe(hashGameState(finalOriginal));
    expect(replayed).toEqual(finalOriginal);
  });

  it('replaying an empty action list reproduces the fresh (seeded) initial state', () => {
    const bundle: ReplayBundle = { seed: 'replay-seed-empty', actions: [], droppedCount: 0 };
    const replayed = importReplay(bundle);

    expect(replayed.meta.seed).toBe('replay-seed-empty');
    expect(replayed).toEqual(initialGameState('replay-seed-empty'));
  });
});

describe('hashGameState', () => {
  it('is deterministic — the same state hashes the same every time', () => {
    expect(hashGameState(stubOnlyState)).toBe(hashGameState(stubOnlyState));
  });

  it('differs for two different states', () => {
    const other = { ...stubOnlyState, meta: { ...stubOnlyState.meta, tick: 1 } };
    expect(hashGameState(stubOnlyState)).not.toBe(hashGameState(other));
  });
});
