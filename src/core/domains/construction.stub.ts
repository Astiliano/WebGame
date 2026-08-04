// Stub DomainModule for construction (task-F7-brief.md). Ships as a no-op
// stub through alpha (global-constraints.md) — identity behavior only, no
// state change, no events emitted, no scheduled catch-up jumps.
import type { DomainModule } from '../domain-module';
import { initialConstructionState, type ConstructionState } from './construction';

export const constructionStubModule: DomainModule<ConstructionState> = {
  initial: initialConstructionState,
  tick: (state) => ({ state, events: [] }),
  applyAction: (state) => ({ state, events: [] }),
  applyEvent: (state) => ({ state, events: [] }),
  nextScheduledEventTick: () => null,
  advanceContinuous: (state) => state,
};
