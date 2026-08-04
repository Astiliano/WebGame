// Frozen selector signatures for workforce (task-F9-brief.md, arch §4).
// Real bodies (task-T3.1-brief.md) — signatures unchanged from the frozen
// contract.
import type { SiteId, StaffId } from '../ids';
import type { StaffMember, WorkOrder } from '../domains/workforce';
import type { GameState } from '../types';

// Band-then-FIFO order. WorkOrder has no explicit sequence field by design
// (arch §2.9) — insertion order in workforce.queue *is* enqueue order, and
// Array.prototype.sort is a stable sort (ES2019+), so sorting only by
// priorityBand naturally preserves FIFO order among same-band ties without
// needing a separate tie-break key.
export function selectQueueForSite(s: Readonly<GameState>, siteId: SiteId): WorkOrder[] {
  return s.workforce.queue
    .filter((order) => order.siteId === siteId)
    .sort((a, b) => a.priorityBand - b.priorityBand);
}

export function selectBlockedJobs(s: Readonly<GameState>, siteId: SiteId): WorkOrder[] {
  return s.workforce.queue.filter(
    (order) => order.siteId === siteId && (order.spendAuth === 'pending' || order.spendAuth === 'rejected'),
  );
}

export function selectActiveJobForStaff(s: Readonly<GameState>, staffId: StaffId): WorkOrder | null {
  return s.workforce.queue.find((order) => order.claimedBy === staffId) ?? null;
}

// Alpha scope: founder-only labor (global-constraints.md) — always returns
// the single founder record.
export function selectFounder(s: Readonly<GameState>): StaffMember {
  const founder = Object.values(s.workforce.staff).find((member) => member.role === 'founder');
  if (founder === undefined) {
    throw new Error('selectFounder: no founder present in workforce.staff — invariant violation');
  }
  return founder;
}
