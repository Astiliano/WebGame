// Frozen selector signatures for workforce (task-F9-brief.md, arch §4).
// Real bodies (task-T3.1-brief.md) — signatures unchanged from the frozen
// contract.
import { BALANCE } from '../balance';
import type { EnvelopeCategory } from '../domain-types';
import type { RoomId, SiteId, StaffId } from '../ids';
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

// Additive (task-B4.4-brief.md, coordinator-assigned scope addendum):
// economy.ts's own daily salary posting summed ONLY the founder (alpha:
// founder-only labor) — a real gap once staff.hire (B3.2) goes live and
// hired staff start drawing a real salaryPerDayCents of their own; without
// this, hired labor would be free. No "list every staff member" selector
// existed yet (selectFounder deliberately throws if the roster is empty —
// the right contract for "who is THE founder", wrong for "everyone on
// payroll"), so this is the additive fleet-wide roster read economy.ts's
// dailySalaryCents needs. Sorted by id for deterministic summation order
// (same convention as selectActivePlacements/selectAllRackIds elsewhere).
// Empty roster (a brand-new GameState before new-game.ts seeds a founder)
// returns [] rather than throwing — dailySalaryCents' caller no longer needs
// selectFounder's try/catch dance to handle that case.
export function selectAllStaff(s: Readonly<GameState>): StaffMember[] {
  return Object.values(s.workforce.staff).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

// Additive (task-B3.1-brief.md): construction.ts's own crew-scaling formula
// needs "who is currently assigned to this build's construction work" —
// counted as CLAIMED, unblocked 'construction'-kind orders whose
// payload.targetId matches, resolved to their claimant StaffMember (crew
// SIZE feeds the crew^exponent threshold; crew COMPOSITION — is anyone
// non-founder — feeds the catch-up founder-fatigue rate). construction.ts
// never reads s.workforce directly (domain reducers cross domains only via
// ctx.selectors, arch doctrine) — this is that read path.
export function selectConstructionCrew(s: Readonly<GameState>, targetId: RoomId | SiteId): StaffMember[] {
  const crew: StaffMember[] = [];
  for (const order of s.workforce.queue) {
    if (order.payload.kind !== 'construction') continue;
    if (order.payload.targetId !== targetId) continue;
    if (order.claimedBy === null || order.spendAuth === 'pending' || order.spendAuth === 'rejected') continue;
    const member = s.workforce.staff[order.claimedBy];
    if (member) crew.push(member);
  }
  return crew;
}

// Additive (task-B3.2-brief.md): "who's on staff at this site" — the roster
// view B3.3/B3.4's UI tasks need (per-site hiring/roles panels), and a
// reusable building block for the pmBonus computation below.
export function selectStaffBySite(s: Readonly<GameState>, siteId: SiteId): StaffMember[] {
  return Object.values(s.workforce.staff)
    .filter((member) => member.siteId === siteId)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

// Additive (task-B3.2-brief.md, §4.1): the project-manager site-speed
// multiplier — "each PM at a site ... multiplies all job progress at the
// site by pm.siteSpeedBonus" (brief verbatim), read as PER-PM stacking
// (siteSpeedBonus RAISED TO the PM count), 1.0 baseline with none stationed.
// This is workforce's cross-domain read path for construction.ts's own
// PM_BONUS_SEAM replacement (construction.ts never reads s.workforce
// directly, same doctrine as its selectConstructionCrew consumption) — kept
// as its own selector rather than folding into selectConstructionCrew's
// return, since PMs never claim construction orders (or any order) and so
// would never appear in that crew list at all.
export function selectPmBonusForSite(s: Readonly<GameState>, siteId: SiteId): number {
  let pmCount = 0;
  for (const member of Object.values(s.workforce.staff)) {
    if (member.role === 'pm' && member.siteId === siteId) pmCount++;
  }
  return pmCount === 0 ? 1 : Math.pow(BALANCE.pm.siteSpeedBonus, pmCount);
}

// Additive (task-B3.3-brief.md, §4.4/§4.7): read the fleet-wide per-category
// contractor auto-escalate toggle — the Orchestration-tier automation panel
// (task-B6.4-brief.md) reflects each category's stored state via one call
// per toggle row, and dispatches contractor.setAutoEscalate to flip it.
export function selectContractorPolicy(s: Readonly<GameState>, category: EnvelopeCategory): boolean {
  return s.workforce.contractorAutoEscalate[category];
}

// Additive (task-B3.4-brief.md, §4.4): a site's current spare-parts stock.
// Lazy default (BALANCE.parts.orderBatch) for a site with no explicit depot
// entry — see workforce.ts's getDepot for the full "why lazy, not eager
// migration-time seeding" writeup (same default values either way, so this
// selector never needs to know which case it's in).
export function selectPartsStock(s: Readonly<GameState>, siteId: SiteId): number {
  return s.workforce.parts[siteId]?.stock ?? BALANCE.parts.orderBatch;
}

// Additive (task-B3.4-brief.md, §4.4): a site's in-transit freight orders
// (empty for a site with no explicit depot entry, or one with nothing
// currently in flight).
export function selectPendingPartsOrders(
  s: Readonly<GameState>,
  siteId: SiteId,
): { qty: number; arrivesAtTick: number }[] {
  return s.workforce.parts[siteId]?.pending ?? [];
}

// Additive (task-B6.5-brief.md, §4.4): a site's auto-restock toggle state —
// PartsPanel's own on/off + threshold control reads this to render its
// current state (rather than reaching into s.workforce.parts directly,
// same selector-convention discipline as selectPartsStock/
// selectPendingPartsOrders above). Same lazy-default rationale as those two:
// a site with no explicit depot entry reads workforce.ts's own
// defaultPartsDepot() values (autoRestock off, BALANCE.parts.
// defaultRestockThreshold) rather than needing an eager migration-time seed.
export function selectPartsAutoRestock(s: Readonly<GameState>, siteId: SiteId): { enabled: boolean; threshold: number } {
  const depot = s.workforce.parts[siteId];
  return {
    enabled: depot?.autoRestock ?? false,
    threshold: depot?.restockThreshold ?? BALANCE.parts.defaultRestockThreshold,
  };
}
