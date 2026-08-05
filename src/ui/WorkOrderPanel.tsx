// Work order queue panel (design §6.1, task-T6.6-brief.md): the site's
// full work-order queue, band-then-FIFO ordered (selectQueueForSite's own
// contract), with claimed-by, a progress readout, and a spendAuth badge
// per order. A right-rail tab (task T6.2 reserved its slot); this task
// only builds the panel itself.
import { useCallback } from 'preact/hooks';
import { BALANCE } from '@core/balance';
import { selectQueueForSite } from '@core/selectors/workforce';
import { selectCashCents } from '@core/selectors/economy';
import type { SiteId, StaffId } from '@core/ids';
import type { StaffMember, WorkOrder } from '@core/domains/workforce';
import type { GameState } from '@core/types';
import { assignContractorLabel, spendAuthLabel, workOrderClaimantLabel, workOrderKindLabel } from './format';
import { onActivateKey } from './keyboardActivation';
import { useGameSelector, useGameStore } from './store/GameStore';

interface WorkOrderPanelData {
  orders: WorkOrder[];
  staff: Record<StaffId, StaffMember>;
  cashCents: number;
}

function selectWorkOrderPanelData(s: GameState, siteId: SiteId): WorkOrderPanelData {
  return { orders: selectQueueForSite(s, siteId), staff: s.workforce.staff, cashCents: selectCashCents(s) };
}

// Zero-UI trio: job.assignContractor (manual) — workforce.ts's
// assignContractorAction rejects a claimed job, an already-contractor job,
// and any 'construction'-kind order (standing crew assignment, not a
// discrete contractor-able job); mirrored here so the button never renders
// for a job that would silently no-op. Only 'repair' jobs carry a real cash
// cost (workforce.ts's own baseCostCentsFor: "every other kind's labor is
// folded into staff time with no direct $ line"), 2x'd by
// BALANCE.contractor.costMultiplier — assignContractorLabel/costCents below
// mirror that exact formula purely to SHOW the price; the reducer computes
// the real charge independently.
function canManuallyAssignContractor(order: WorkOrder): boolean {
  return order.claimedBy === null && !order.contractor && order.payload.kind !== 'construction';
}

function contractorAssignCostCents(order: WorkOrder): number {
  return order.payload.kind === 'repair' ? Math.round(order.payload.costCents * BALANCE.contractor.costMultiplier) : 0;
}

// B6.1 fix round 1 (coordinator finding): reads the claimant's ROLE via
// format.ts, never `StaffMember.name` directly — workforce.ts's real
// staff.hire action names a hire `${ROLE_LABEL[role]} ${id}`, embedding the
// raw staff id (`Technician staff-technician-1`), which rendered here
// verbatim would leak a machine id straight into the Work Orders tab (the
// exact regression noMachineIds.test.tsx's own hired-claimant case now
// guards against). The alpha fixture's hand-authored founder ('Founder')
// happens to read identically either way (staffRoleLabel('founder') ===
// 'Founder'), so this is a behavior-preserving fix for every pre-existing
// fixture/test, not just a leak patch for the new hired-staff case.
//
// B6.4 routed finding (B3.3's review): a contractor job (order.contractor)
// always has claimedBy: null (workforce.ts's own design — it progresses
// unclaimed), which fell through to "Unclaimed" here even though the job is
// actively being worked, just by external labor. format.ts's
// workOrderClaimantLabel now branches on order.contractor FIRST.
function claimedByName(data: WorkOrderPanelData, order: WorkOrder): string {
  const claimantRole = order.claimedBy !== null ? (data.staff[order.claimedBy]?.role ?? null) : null;
  return workOrderClaimantLabel(order, claimantRole);
}

export function WorkOrderPanel({ siteId }: { siteId: SiteId }) {
  const data = useGameSelector(useCallback((s: GameState) => selectWorkOrderPanelData(s, siteId), [siteId]));
  const store = useGameStore();

  // Re-checks affordability itself (economy never checks cash before
  // authorizing a spend, same pattern as every other purchase control in
  // this app) — most jobs are $0 to convert (only 'repair' carries a real
  // cost), so this only ever actually blocks a costed repair job.
  const assignContractor = (jobId: WorkOrder['id'], costCents: number) => (): void => {
    if (data.cashCents < costCents) return;
    store.dispatch({ kind: 'job.assignContractor', jobId });
  };

  if (data.orders.length === 0) {
    return (
      <ul class="vg-work-order-panel" aria-label="Work orders">
        <li class="vg-empty-state" aria-hidden="true">
          No work orders queued.
        </li>
      </ul>
    );
  }

  return (
    <ul class="vg-work-order-panel" aria-label="Work orders">
      {data.orders.map((order) => (
        <li key={order.id} class="vg-work-order-card" data-testid={`work-order-${order.id}`}>
          <span>{workOrderKindLabel(order.payload.kind)}</span>
          <span data-testid={`work-order-claimed-${order.id}`}>{claimedByName(data, order)}</span>
          <span class="vg-mono" data-testid={`work-order-progress-${order.id}`}>
            {order.progressTicks} / {order.requiredTicks}
          </span>
          <span data-testid={`work-order-spendauth-${order.id}`}>{spendAuthLabel(order.spendAuth)}</span>
          {/* Zero-UI trio: manual job.assignContractor — only the
              contractor.setAutoEscalate TOGGLE was wired (MonitoringPanel);
              the manual per-job convert-to-contractor button never existed.
              Only shown for a job that would actually be accepted
              (canManuallyAssignContractor mirrors workforce.ts's own
              assignContractorAction reject rules exactly). */}
          {canManuallyAssignContractor(order) &&
            (() => {
              const costCents = contractorAssignCostCents(order);
              const assign = assignContractor(order.id, costCents);
              return (
                <button
                  type="button"
                  class="vg-btn"
                  data-testid={`assign-contractor-${order.id}`}
                  disabled={data.cashCents < costCents}
                  onClick={assign}
                  onKeyDown={onActivateKey(assign)}
                >
                  {assignContractorLabel(costCents)}
                </button>
              );
            })()}
        </li>
      ))}
    </ul>
  );
}
