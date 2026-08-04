// Work order queue panel (design §6.1, task-T6.6-brief.md): the site's
// full work-order queue, band-then-FIFO ordered (selectQueueForSite's own
// contract), with claimed-by, a progress readout, and a spendAuth badge
// per order. A right-rail tab (task T6.2 reserved its slot); this task
// only builds the panel itself.
import { useCallback } from 'preact/hooks';
import { selectQueueForSite } from '@core/selectors/workforce';
import type { SiteId, StaffId } from '@core/ids';
import type { StaffMember, WorkOrder } from '@core/domains/workforce';
import type { GameState } from '@core/types';
import { useGameSelector } from './store/GameStore';

interface WorkOrderPanelData {
  orders: WorkOrder[];
  staff: Record<StaffId, StaffMember>;
}

function selectWorkOrderPanelData(s: GameState, siteId: SiteId): WorkOrderPanelData {
  return { orders: selectQueueForSite(s, siteId), staff: s.workforce.staff };
}

function claimedByName(data: WorkOrderPanelData, order: WorkOrder): string {
  if (order.claimedBy === null) return 'Unclaimed';
  return data.staff[order.claimedBy]?.name ?? 'Unclaimed';
}

export function WorkOrderPanel({ siteId }: { siteId: SiteId }) {
  const data = useGameSelector(useCallback((s: GameState) => selectWorkOrderPanelData(s, siteId), [siteId]));

  return (
    <ul class="vg-work-order-panel" aria-label="Work orders">
      {data.orders.map((order) => (
        <li key={order.id} data-testid={`work-order-${order.id}`}>
          <span>
            {order.payload.kind} (band {order.priorityBand})
          </span>
          <span data-testid={`work-order-claimed-${order.id}`}>{claimedByName(data, order)}</span>
          <span class="vg-mono" data-testid={`work-order-progress-${order.id}`}>
            {order.progressTicks} / {order.requiredTicks}
          </span>
          <span data-testid={`work-order-spendauth-${order.id}`}>{order.spendAuth}</span>
        </li>
      ))}
    </ul>
  );
}
