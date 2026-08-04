// Replay-bundle round-trip (task-T6.7-brief.md, DebugPanel): reconstructs
// a GameState by replaying a recorded action sequence from a fresh
// initial state seeded identically to the original run — deterministic
// because every roll in core/ is `hash(seed, entityId, purpose,
// timeIndex)` (global-constraints.md), never Math.random(). The fresh
// state is the real `initialGameState(seed)` (task-I3-brief.md) — T6.7
// used `gameState.stubOnly` with an overridden seed as an interim,
// documented placeholder pending this task's boot sequence landing.
import { apply } from '@core/reducer';
import { initialGameState } from '@core/new-game';
import type { Action, GameState } from '@core/types';

export interface ReplayBundle {
  seed: string;
  actions: Action[];
  // How many actions the store's ring-buffer action log had already
  // dropped (oldest-first) by the time this bundle was captured
  // (T6.7-review-fix-1: GameStore's action log is capped at
  // ACTION_LOG_CAP, not unbounded) — a bundle with droppedCount > 0 is
  // honestly a partial replay, missing its earliest actions; 0 means the
  // full session was captured.
  droppedCount: number;
}

export function importReplay(bundle: ReplayBundle): GameState {
  let state: GameState = initialGameState(bundle.seed);
  for (const action of bundle.actions) {
    state = apply(state, action);
  }
  return state;
}

// Non-cryptographic (dev/debug tooling only, never a security boundary) —
// a simple deterministic string hash (32-bit FNV-1a-style multiply/xor)
// over a stable JSON serialization, good enough to prove "same state" for
// a replay round-trip test without pulling in a hashing dependency.
function simpleHash(text: string): string {
  let hash = 0;
  for (let i = 0; i < text.length; i++) {
    hash = (Math.imul(31, hash) + text.charCodeAt(i)) | 0;
  }
  return hash.toString(16);
}

export function hashGameState(state: GameState): string {
  return simpleHash(JSON.stringify(state));
}
