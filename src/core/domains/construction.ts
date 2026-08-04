// Room/site build progress state machine (arch §1.2). Ships as a no-op
// stub through alpha (global-constraints.md) — this real state shape
// (task-T3.3-brief.md) is what the stub body operates over. Crew-scaling
// logic and the construction.completed emission are Beta scope, not this
// task — ConstructionAction stays `never` and the stub body stays
// registered.
import type { BuildId, RoomId, SiteId } from '../ids';

export interface Build {
  id: BuildId;
  targetKind: 'room' | 'site';
  targetId: RoomId | SiteId;
  laborTicksContributed: number;
  baselineTicks: number;
  startedAtTick: number;
}

export interface ConstructionState {
  builds: Record<BuildId, Build>;
}

export function initialConstructionState(): ConstructionState {
  return { builds: {} };
}

// No-op stub through alpha (global-constraints.md) — the real action union
// and reducer body land in Beta.
export type ConstructionAction = never;
