// The GameStore (task-T6.1-brief.md): a single mutable-state container
// wrapping @core/reducer's pure apply()/tick(), with selector-scoped,
// shallow-equal-gated subscriptions so a UI component only re-renders when
// the specific slice it reads actually changed.
import { useEffect, useState } from 'preact/hooks';
import { apply, tick } from '@core/reducer';
import type { Action, GameState } from '@core/types';
import { shallowEqual } from './shallowEqual';
import type { GameStore } from './types';

export type { GameStore } from './types';

interface SubscriptionEntry {
  check(): void;
}

// The most recently created store. useGameSelector reads through this
// module-level singleton rather than a Preact context — boot (task T6.8)
// calls createStore() exactly once, before <App/> mounts, and never swaps
// it out mid-session.
let activeStore: GameStore | null = null;

export function createStore(initial: GameState): GameStore {
  let state = initial;
  const subscriptions = new Set<SubscriptionEntry>();
  // null = disabled (default) — no array ever allocated unless
  // enableActionLog() is called (task-T6.7-brief.md: "OFF by default,
  // leak-free").
  let actionLog: Action[] | null = null;

  function notifyAll(): void {
    for (const sub of subscriptions) sub.check();
  }

  const store: GameStore = {
    getState(): GameState {
      return state;
    },

    dispatch(action: Action): void {
      actionLog?.push(action);
      state = apply(state, action);
      notifyAll();
    },

    tickOnce(opts?: { offlineRateMultiplier?: number }): void {
      state = tick(state, opts);
      notifyAll();
    },

    // Selector-scoped: `cb` fires only when `selector(state)` differs from
    // its last-seen value under shallowEqual, not on every dispatch/tick.
    subscribe<T>(selector: (s: GameState) => T, cb: (v: T) => void): () => void {
      let lastValue = selector(state);
      const entry: SubscriptionEntry = {
        check(): void {
          const nextValue = selector(state);
          if (!shallowEqual(nextValue, lastValue)) {
            lastValue = nextValue;
            cb(nextValue);
          }
        },
      };
      subscriptions.add(entry);
      return () => {
        subscriptions.delete(entry);
      };
    },

    replaceState(s: GameState): void {
      state = s;
      notifyAll();
    },

    enableActionLog(): void {
      actionLog ??= [];
    },

    // A fresh copy each call — callers never get a live reference into the
    // store's internal log (defensive, matches the readonly return type's
    // intent at runtime too, not just compile-time).
    getActionLog(): readonly Action[] {
      return actionLog ? [...actionLog] : [];
    },
  };

  activeStore = store;
  return store;
}

// Preact hook (preact/hooks, dependency-free): subscribes to `activeStore`
// for the lifetime of the component, re-rendering only when `selector`'s
// output changes (same shallow-equal gate as `subscribe`), and unsubscribes
// on unmount.
export function useGameSelector<T>(selector: (s: GameState) => T): T {
  if (activeStore === null) {
    throw new Error('useGameSelector: no store — createStore() must run before any component using this hook renders.');
  }
  const store = activeStore;
  const [value, setValue] = useState<T>(() => selector(store.getState()));

  useEffect(() => {
    // Re-sync in case state changed between this render and the effect
    // running (e.g. a dispatch fired during another effect earlier in the
    // same commit).
    setValue(selector(store.getState()));
    return store.subscribe(selector, setValue);
  }, [store, selector]);

  return value;
}

// Preact hook (task-T6.5-brief.md): the first task needing to DISPATCH
// (not just select) from a component — RoomTable/ContractBoard's action
// buttons. Returns the same active-store singleton useGameSelector reads
// through, so components can call store.dispatch(...)/store.getState()
// directly (e.g. to compute a move's target slot at click-time from
// current state, not stale render-time state).
export function useGameStore(): GameStore {
  if (activeStore === null) {
    throw new Error('useGameStore: no store — createStore() must run before any component using this hook renders.');
  }
  return activeStore;
}
