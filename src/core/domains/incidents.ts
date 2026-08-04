// Persisted, save-schema cross-domain alert/incident history (arch §1.2).
// Minimal-but-real starting shape for F6 — refined additively by Track 4 as
// the real reducer lands.
import type { IncidentId } from '../ids';

export interface IncidentsState {
  items: Record<IncidentId, never>;
}

export function initialIncidentsState(): IncidentsState {
  return { items: {} };
}

// No day-1 action kinds in F6 — Track 4 appends real variants (ack/snooze, arch §2.4)
// alongside its real reducer.
export type IncidentsAction = never;

// Placeholder shape (task-F9-brief.md) — src/core/selectors/incidents.ts's
// frozen signatures need a concrete named type without inventing the real
// shape ahead of Track 4's reducer. Track 4 replaces (additive) this with
// the plan's real interface; the selector signatures that reference it do
// not change.
export interface Incident {
  readonly __pending?: never;
}
