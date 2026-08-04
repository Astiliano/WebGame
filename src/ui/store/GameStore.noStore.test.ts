// Split from GameStore.test.ts: activeStore is a module-level singleton
// set by createStore() with no teardown (by design — one store per app
// lifetime). The "no store yet" error path is only observable in a module
// instance that has never seen a createStore() call, so this file must
// never import/call createStore anywhere, including transitively.
import { describe, expect, it } from 'vitest';
import { renderHook } from '@testing-library/preact';
import { useGameSelector, useGameStore } from './GameStore';

describe('useGameSelector (no store created yet)', () => {
  it('throws a clear error instead of silently reading undefined state', () => {
    expect(() => {
      renderHook(() => useGameSelector((s) => s.meta.tick));
    }).toThrow(/createStore/);
  });
});

describe('useGameStore (no store created yet)', () => {
  it('throws a clear error instead of returning null', () => {
    expect(() => {
      renderHook(() => useGameStore());
    }).toThrow(/createStore/);
  });
});
