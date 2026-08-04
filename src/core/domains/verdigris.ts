// Per-site Verdigris tier state and trial-meter (arch §1.2). Minimal-but-real
// starting shape for F6 — refined additively by Track 1 as the real reducer
// lands.
import type { SiteId } from '../ids';

export interface VerdigrisState {
  tierBySite: Record<SiteId, never>;
}

export function initialVerdigrisState(): VerdigrisState {
  return { tierBySite: {} };
}

// No day-1 action kinds in F6 — Track 1 appends real variants (e.g.
// 'verdigris.purchaseTier', arch §2.4) alongside its real reducer.
export type VerdigrisAction = never;
