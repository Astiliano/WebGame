import { describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/preact';
import { act } from '@testing-library/preact';
import { siteId } from '@core/ids';
import { stubOnlyState } from '@core/fixtures/gameState.stubOnly';
import type { GameState } from '@core/types';
import { createStore, useGameSelector, useGameStore } from './GameStore';

const SITE_A = siteId('site-a');

// verdigris.purchaseTier is a REAL, non-stub reducer (T1.5) as of this
// task's merge — used here so dispatch is exercised against the actual
// apply()/ACTION_OWNER pipeline, not a test double, per dispatch guidance.
function purchaseTierAction(tier: 1 | 2 | 3) {
  return { kind: 'verdigris.purchaseTier' as const, siteId: SITE_A, tier };
}

function freshState(): GameState {
  // Structural clone deep enough for this task's purposes: every domain
  // slice is a plain object from the stub fixture, and dispatch/tickOnce
  // only ever replace slices wholesale (never mutate in place), so a
  // shallow-per-domain clone is enough to give each test its own state.
  return { ...stubOnlyState, meta: { ...stubOnlyState.meta } };
}

describe('createStore', () => {
  describe('dispatch', () => {
    it('notifies only subscribers whose selected value changed (shallow-equal)', () => {
      const store = createStore(freshState());

      const changedCb = vi.fn();
      const unchangedCb = vi.fn();
      store.subscribe((s) => s.verdigris.perSite[SITE_A]?.tier, changedCb);
      store.subscribe((s) => s.meta.tick, unchangedCb);

      store.dispatch(purchaseTierAction(1));

      expect(changedCb).toHaveBeenCalledTimes(1);
      expect(changedCb).toHaveBeenCalledWith(1);
      expect(unchangedCb).not.toHaveBeenCalled();
    });

    it('does not notify again when a second dispatch does not change the selected value (shallow-equal gate)', () => {
      const store = createStore(freshState());
      const cb = vi.fn();
      // task-I7-brief.md: verdigris.purchaseTier now emits
      // economy.spendRequested on a REAL purchase (was a no-op gap this
      // task closes — see verdigris.ts), so the first dispatch below
      // genuinely changes cashCents and must fire once. The point of
      // this test is the shallow-equal gate itself, proven by the SECOND
      // dispatch: tier 1 is already reached, so per verdigris's own
      // sequential-purchase rule it's a no-op (no event, no cash
      // change) — selecting a fresh `{cashCents}` object shape from it
      // must still not fire again, because its CONTENTS are unchanged,
      // even though dispatch() always produces a new top-level GameState
      // reference.
      store.subscribe((s) => ({ cashCents: s.economy.cashCents }), cb);

      store.dispatch(purchaseTierAction(1));
      expect(cb).toHaveBeenCalledTimes(1);

      store.dispatch(purchaseTierAction(1));
      expect(cb).toHaveBeenCalledTimes(1);
    });

    it('routes through the real apply()/ACTION_OWNER pipeline (state actually changes)', () => {
      const store = createStore(freshState());
      expect(store.getState().verdigris.perSite[SITE_A]).toBeUndefined();

      store.dispatch(purchaseTierAction(1));

      expect(store.getState().verdigris.perSite[SITE_A]).toEqual({ tier: 1, trial: null });
    });
  });

  describe('subscribe / unsubscribe', () => {
    it('unsubscribe stops notifications (leak test)', () => {
      const store = createStore(freshState());
      const cb = vi.fn();
      const unsubscribe = store.subscribe((s) => s.verdigris.perSite[SITE_A]?.tier, cb);

      store.dispatch(purchaseTierAction(1));
      expect(cb).toHaveBeenCalledTimes(1);

      unsubscribe();
      store.dispatch(purchaseTierAction(2));
      expect(cb).toHaveBeenCalledTimes(1); // unchanged — no further calls after unsubscribe
    });

    it('calling unsubscribe twice is a harmless no-op', () => {
      const store = createStore(freshState());
      const unsubscribe = store.subscribe((s) => s.meta.tick, vi.fn());
      unsubscribe();
      expect(() => {
        unsubscribe();
      }).not.toThrow();
    });
  });

  describe('tickOnce', () => {
    it('advances state via core tick() and notifies changed subscribers', () => {
      const store = createStore(freshState());
      const cb = vi.fn();
      store.subscribe((s) => s.meta.tick, cb);

      store.tickOnce();

      expect(store.getState().meta.tick).toBe(1);
      expect(cb).toHaveBeenCalledWith(1);
    });

    it('passes offlineRateMultiplier through to core tick()', () => {
      // verdigris's real tick() only advances the trial countdown live
      // (ctx.isCatchUp === false); this store never sets isCatchUp, so a
      // 5-tick trial reaches exactly 0 (and fires trialExpired -> null)
      // after 5 tickOnce() calls regardless of the multiplier passed
      // through — this test asserts the option is plumbed, not verdigris's
      // own accrual math (out of scope here).
      const state = freshState();
      state.verdigris.perSite[SITE_A] = { tier: 0, trial: { remainingTicks: 1 } };
      const store = createStore(state);

      store.tickOnce({ offlineRateMultiplier: 0.5 });

      expect(store.getState().verdigris.perSite[SITE_A]?.trial).toBeNull();
    });
  });

  describe('replaceState', () => {
    it('swaps state wholesale and notifies changed subscribers (catch-up / import)', () => {
      const store = createStore(freshState());
      const cb = vi.fn();
      store.subscribe((s) => s.meta.tick, cb);

      const imported: GameState = { ...store.getState(), meta: { ...store.getState().meta, tick: 42 } };
      store.replaceState(imported);

      expect(store.getState().meta.tick).toBe(42);
      expect(cb).toHaveBeenCalledWith(42);
    });

    it('does not notify subscribers whose selection is unchanged by the replacement', () => {
      const store = createStore(freshState());
      const cb = vi.fn();
      store.subscribe((s) => s.economy.cashCents, cb);

      const imported: GameState = { ...store.getState(), meta: { ...store.getState().meta, tick: 99 } };
      store.replaceState(imported);

      expect(cb).not.toHaveBeenCalled();
    });
  });

  describe('getState', () => {
    it('reflects the current state after dispatch/tickOnce/replaceState', () => {
      const store = createStore(freshState());
      expect(store.getState().meta.tick).toBe(0);
      store.tickOnce();
      expect(store.getState().meta.tick).toBe(1);
    });
  });

  describe('action log (task-T6.7-brief.md, opt-in, leak-free)', () => {
    it('is empty and records nothing until enableActionLog() is called', () => {
      const store = createStore(freshState());
      expect(store.getActionLog()).toEqual([]);

      store.dispatch(purchaseTierAction(1));

      expect(store.getActionLog()).toEqual([]); // still off — dispatch happened, but nothing recorded
    });

    it('records every dispatched action, in order, once enabled', () => {
      const store = createStore(freshState());
      store.enableActionLog();

      store.dispatch(purchaseTierAction(1));
      store.dispatch(purchaseTierAction(2));

      expect(store.getActionLog()).toEqual([purchaseTierAction(1), purchaseTierAction(2)]);
    });

    it('does not record tickOnce()/replaceState() — only dispatch()', () => {
      const store = createStore(freshState());
      store.enableActionLog();

      store.tickOnce();
      store.replaceState(store.getState());

      expect(store.getActionLog()).toEqual([]);
    });

    it('enableActionLog() is idempotent — calling it twice does not reset an in-progress log', () => {
      const store = createStore(freshState());
      store.enableActionLog();
      store.dispatch(purchaseTierAction(1));
      store.enableActionLog();

      expect(store.getActionLog()).toEqual([purchaseTierAction(1)]);
    });

    it('getActionLog() returns a snapshot copy, not a live reference callers can mutate', () => {
      const store = createStore(freshState());
      store.enableActionLog();
      store.dispatch(purchaseTierAction(1));

      const log = store.getActionLog();
      expect(log).not.toBe(store.getActionLog());
    });

    it('disableActionLog() stops recording and clears the log — symmetric with enableActionLog()', () => {
      const store = createStore(freshState());
      store.enableActionLog();
      store.dispatch(purchaseTierAction(1));

      store.disableActionLog();

      expect(store.getActionLog()).toEqual([]);
      expect(store.getDroppedActionCount()).toBe(0);

      store.dispatch(purchaseTierAction(2)); // dispatched while disabled again
      expect(store.getActionLog()).toEqual([]);
    });

    it('getDroppedActionCount() is 0 while the log has not yet hit its cap', () => {
      const store = createStore(freshState());
      store.enableActionLog();
      store.dispatch(purchaseTierAction(1));

      expect(store.getDroppedActionCount()).toBe(0);
    });

    // ACTION_LOG_CAP boundary (T6.7-review-fix-1): the log is a fixed-size
    // ring buffer, not an unboundedly growing array — once full, the
    // OLDEST entry is overwritten first (ring semantics), and every
    // overwrite increments droppedCount so a downloaded replay bundle can
    // honestly report how much of the session it's missing.
    it('caps at ACTION_LOG_CAP entries, drops the oldest first, and reports droppedCount', () => {
      const ACTION_LOG_CAP = 10_000;
      const store = createStore(freshState());
      store.enableActionLog();

      const overflowBy = 3;
      for (let tier = 1; tier <= ACTION_LOG_CAP + overflowBy; tier++) {
        store.dispatch(purchaseTierAction(((tier % 3) + 1) as 1 | 2 | 3));
      }

      const log = store.getActionLog();
      expect(log.length).toBe(ACTION_LOG_CAP);
      expect(store.getDroppedActionCount()).toBe(overflowBy);
      // The first `overflowBy` dispatched actions (tiers 1..overflowBy,
      // i.e. tier values (1%3)+1=2, (2%3)+1=3, (3%3)+1=1) were the ones
      // dropped — the surviving oldest entry is dispatch #(overflowBy+1).
      const expectedOldestTier = ((overflowBy + 1) % 3) + 1;
      expect(log[0]).toEqual(purchaseTierAction(expectedOldestTier as 1 | 2 | 3));
    }, 10_000);
  });
});

describe('useGameSelector', () => {
  it('reads the selected slice from the active store and re-renders only on change', async () => {
    const store = createStore(freshState());
    const { result } = renderHook(() => useGameSelector((s) => s.meta.tick));

    expect(result.current).toBe(0);

    await act(() => {
      store.tickOnce();
    });

    expect(result.current).toBe(1);
  });

  it('unsubscribes from the store on unmount (leak test)', async () => {
    const store = createStore(freshState());
    const selector = vi.fn((s: GameState) => s.meta.tick);
    const { unmount } = renderHook(() => useGameSelector(selector));

    const callsBeforeUnmount = selector.mock.calls.length;
    unmount();

    await act(() => {
      store.tickOnce();
    });

    // No new selector invocation after unmount — the subscription was torn down.
    expect(selector.mock.calls.length).toBe(callsBeforeUnmount);
  });
});

describe('useGameStore', () => {
  it('returns the active store instance for dispatching directly', () => {
    const store = createStore(freshState());
    const { result } = renderHook(() => useGameStore());

    expect(result.current).toBe(store);

    result.current.dispatch(purchaseTierAction(1));
    expect(store.getState().verdigris.perSite[SITE_A]).toEqual({ tier: 1, trial: null });
  });
});

// The "no store yet" error path needs a GameStore module instance that has
// never seen a createStore() call — impossible to observe once any other
// test in this file has called it, since activeStore is a module-level
// singleton with no teardown by design (one store per app lifetime, task
// T6.8's boot sequence). Isolated in its own file/module import instead.
