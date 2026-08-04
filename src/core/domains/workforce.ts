// Staff, work-order queue, history, blueprint templates (arch §1.2/§2.9).
// Minimal-but-real starting shape for F6 — refined additively by Track 3 as
// the real reducer lands.
import type { SiteId, StaffId } from '../ids';

export interface WorkforceState {
  staff: Record<StaffId, never>;
  queue: never[];
  history: Record<SiteId, never>;
}

export function initialWorkforceState(): WorkforceState {
  return { staff: {}, queue: [], history: {} };
}

// No day-1 action kinds in F6 — Track 3 appends real variants (e.g. 'staff.hire',
// 'job.claim', arch §2.4) alongside its real reducer.
export type WorkforceAction = never;
