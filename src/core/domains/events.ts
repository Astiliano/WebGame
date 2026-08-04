// Scheduled event instances (heat wave, GPU glut, contract flood, arch
// §1.2). Ships as a no-op stub through alpha and Beta
// (global-constraints.md) — this minimal-but-real shape is what the stub
// body operates over.
export interface EventsState {
  scheduled: never[];
}

export function initialEventsState(): EventsState {
  return { scheduled: [] };
}

// No day-1 action kinds in F6 — no-op stub through alpha and Beta (global-constraints.md).
export type EventsAction = never;
