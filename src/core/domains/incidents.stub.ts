// Stub DomainModule for incidents (task-F7-brief.md). Identity behavior
// only — no state change, no events emitted, no scheduled catch-up jumps.
// Track 4 replaces this with the real reducer; reducer.ts's modules
// registry swaps the import in place (region-marked line, F8's own-domain
// swap allowance).
import type { DomainModule } from '../domain-module';
import { initialIncidentsState, type IncidentsState } from './incidents';

export const incidentsStubModule: DomainModule<IncidentsState> = {
  initial: initialIncidentsState,
  tick: (state) => ({ state, events: [] }),
  applyAction: (state) => ({ state, events: [] }),
  applyEvent: (state) => ({ state, events: [] }),
  nextScheduledEventTick: () => null, // task-BI0: (state, now) contract widened; unused params, always null
  advanceContinuous: (state) => state,
};
