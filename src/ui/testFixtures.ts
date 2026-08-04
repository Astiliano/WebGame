// Shared UI test helper (task-T6.2-brief.md): builds a GameState from
// gameState.stubOnly with optional per-domain overrides. Every T6.2
// component test creates a fresh GameStore from one of these before
// rendering, since useGameSelector reads through GameStore.ts's
// module-level "active store" singleton.
import type { GameState } from '@core/types';
import { stubOnlyState } from '@core/fixtures/gameState.stubOnly';

export function buildTestState(overrides: Partial<GameState> = {}): GameState {
  return { ...stubOnlyState, meta: { ...stubOnlyState.meta }, ...overrides };
}
