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
