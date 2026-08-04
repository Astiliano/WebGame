// The GameStore contract (task-T6.1-brief.md). Split into its own file so
// `loop.ts` (and anything else that only needs to *call* a store) can depend
// on the shape without depending on `GameStore.ts`'s `createStore`, whose
// `dispatch` implementation needs `apply` from `@core/reducer` (T5.1,
// landing separately). `GameStore.ts` re-exports this type as its public
// `GameStore` export once that dependency is in place.
import type { Action, GameState } from '@core/types';

export interface GameStore {
  getState(): GameState;
  dispatch(action: Action): void; // apply() + notify
  tickOnce(opts?: { offlineRateMultiplier?: number }): void;
  // selector-scoped: cb fires only when the selected value changes (shallow-equal gate)
  subscribe<T>(selector: (s: GameState) => T, cb: (v: T) => void): () => void;
  replaceState(s: GameState): void; // catch-up / import
  // Opt-in dispatched-action log (task-T6.7-brief.md, DebugPanel's replay
  // bundle download). OFF by default — no array is ever allocated unless
  // enableActionLog() is called, so a normal (non-debug) session pays
  // nothing for this.
  enableActionLog(): void;
  getActionLog(): readonly Action[];
}
