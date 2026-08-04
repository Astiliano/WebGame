// Fiber links, bandwidth capacity (arch §1.2). Ships as a no-op stub through
// alpha and Beta (global-constraints.md) — this minimal-but-real shape is
// what the stub body operates over.
import type { LinkId } from '../ids';

export interface NetworkState {
  links: Record<LinkId, never>;
}

export function initialNetworkState(): NetworkState {
  return { links: {} };
}

// No day-1 action kinds in F6 — no-op stub through alpha and Beta (global-constraints.md).
export type NetworkAction = never;
