// Room/site build progress state machine (arch §1.2). Ships as a no-op stub
// through alpha (global-constraints.md) — this minimal-but-real shape is
// what the stub body operates over.
import type { BuildId } from '../ids';

export interface ConstructionState {
  builds: Record<BuildId, never>;
}

export function initialConstructionState(): ConstructionState {
  return { builds: {} };
}

// No day-1 action kinds in F6 — no-op stub through alpha (global-constraints.md).
export type ConstructionAction = never;
