// Stub DomainModule for network (task-F7-brief.md). Ships as a no-op stub
// through alpha and Beta (global-constraints.md) — identity behavior only,
// no state change, no events emitted, no scheduled catch-up jumps.
import type { DomainModule } from '../domain-module';
import { initialNetworkState, type NetworkState } from './network';

export const networkStubModule: DomainModule<NetworkState> = {
  initial: initialNetworkState,
  tick: (state) => ({ state, events: [] }),
  applyAction: (state) => ({ state, events: [] }),
  applyEvent: (state) => ({ state, events: [] }),
  nextScheduledEventTick: () => null, // task-BI0: (state, now) contract widened; unused params, always null
  advanceContinuous: (state) => state,
};
