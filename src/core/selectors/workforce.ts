// Frozen selector signatures for workforce (task-F9-brief.md, arch §4).
// Trivial bodies only — Track 3 replaces them in place; signatures never
// change (a signature change is a review-blocking diff).
import type { SiteId, StaffId } from '../ids';
import type { StaffMember, WorkOrder } from '../domains/workforce';
import type { GameState } from '../types';

export function selectQueueForSite(_s: Readonly<GameState>, _siteId: SiteId): WorkOrder[] {
  return [];
}

export function selectBlockedJobs(_s: Readonly<GameState>, _siteId: SiteId): WorkOrder[] {
  return [];
}

export function selectActiveJobForStaff(_s: Readonly<GameState>, _staffId: StaffId): WorkOrder | null {
  return null;
}

// Alpha scope: founder-only labor (global-constraints.md) — always returns
// the single founder record.
export function selectFounder(_s: Readonly<GameState>): StaffMember {
  return {};
}
