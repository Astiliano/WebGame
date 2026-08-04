// Rack/CoolingUnit/Tool entity registry (arch §1.2). Minimal-but-real
// starting shape for F6 — refined additively by Track 1 as the real
// reducer lands.
import type { CoolingUnitId, RackId, ToolId } from '../ids';

export interface AssetsState {
  racks: Record<RackId, never>;
  coolingUnits: Record<CoolingUnitId, never>;
  tools: Record<ToolId, never>;
}

export function initialAssetsState(): AssetsState {
  return { racks: {}, coolingUnits: {}, tools: {} };
}

// No day-1 action kinds in F6 — Track 1 appends real variants (e.g. 'rack.purchase',
// 'rack.move', arch §2.4) alongside its real reducer.
export type AssetsAction = never;
