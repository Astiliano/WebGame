// Parts depot (design §4.4, task-B6.5-brief.md): per-site spare-parts stock,
// pending freight orders with ETA, an Order button, and an auto-restock
// toggle + threshold control. Left rail, alongside ToolsPanel/MonitoringPanel
// (App.tsx) — same "site-scoped surface, no room needed" shape (this file's
// own header comment mirrors ToolsPanel's).
//
// Order button (task-B6.5-brief.md: "pick a sensible qty affordance"):
// dispatches parts.order with a fixed qty of BALANCE.parts.orderBatch (the
// same 5-unit batch autoRestockStep itself always orders) — a single clear
// action rather than an arbitrary qty stepper the brief didn't ask for.
// workforce.ts's parts.order reducer does NOT check cash/envelope
// affordability itself (createPartsOrder just emits two
// economy.spendRequested events and lets economy's own authorization
// handshake accept or reject each independently) — so unlike ToolsPanel's
// buy button, there is no client-side affordability gate to replicate here;
// the button is always enabled, and an unaffordable order simply resolves
// as a no-op depot change via the existing spendRejected path (see
// workforce.ts's own "both-or-neither" comment on createPartsOrder).
import { useCallback } from 'preact/hooks';
import { BALANCE } from '@core/balance';
import type { SiteId } from '@core/ids';
import { selectPartsAutoRestock, selectPartsStock, selectPendingPartsOrders } from '@core/selectors/workforce';
import type { GameState } from '@core/types';
import { playUiClick } from '@audio/sfx';
import { moneyFmt, partsEtaCopy, partsStockCopy } from './format';
import { onActivateKey } from './keyboardActivation';
import { useGameSelector, useGameStore } from './store/GameStore';

const ORDER_QTY = BALANCE.parts.orderBatch;
const ORDER_TOTAL_CENTS = Math.round(ORDER_QTY * BALANCE.parts.unitCostCents * (1 + BALANCE.parts.freightFeeFraction));

interface PartsPanelData {
  stock: number;
  pending: { qty: number; arrivesAtTick: number }[];
  autoRestock: { enabled: boolean; threshold: number };
  currentTick: number;
}

function selectPartsPanelData(s: GameState, siteId: SiteId): PartsPanelData {
  return {
    stock: selectPartsStock(s, siteId),
    pending: selectPendingPartsOrders(s, siteId),
    autoRestock: selectPartsAutoRestock(s, siteId),
    currentTick: s.meta.tick,
  };
}

export function PartsPanel({ siteId }: { siteId: SiteId }) {
  const data = useGameSelector(useCallback((s: GameState) => selectPartsPanelData(s, siteId), [siteId]));
  const store = useGameStore();

  const placeOrder = (): void => {
    playUiClick();
    store.dispatch({ kind: 'parts.order', siteId, qty: ORDER_QTY });
  };

  const toggleAutoRestock = (): void => {
    playUiClick();
    store.dispatch({ kind: 'parts.setAutoRestock', siteId, enabled: !data.autoRestock.enabled, threshold: data.autoRestock.threshold });
  };

  const setThreshold = (e: Event): void => {
    const raw = Number((e.target as HTMLInputElement).value);
    if (!Number.isFinite(raw) || raw < 0) return;
    store.dispatch({ kind: 'parts.setAutoRestock', siteId, enabled: data.autoRestock.enabled, threshold: Math.floor(raw) });
  };

  return (
    <section class="vg-parts-panel" aria-label="Parts">
      <h2>Parts</h2>

      <div class="vg-parts-stock" data-testid="parts-stock">
        <span class="vg-mono" data-testid="parts-stock-value">
          {partsStockCopy(data.stock)}
        </span>
      </div>

      <button type="button" class="vg-btn vg-btn-primary" data-testid="parts-order-button" onClick={placeOrder} onKeyDown={onActivateKey(placeOrder)}>
        {`Order ${String(ORDER_QTY)} — ~${moneyFmt(ORDER_TOTAL_CENTS, { decimals: false })}`}
      </button>

      <ul class="vg-parts-pending-list" aria-label="Pending parts orders">
        {data.pending.length === 0 ? (
          <li class="vg-empty-state" aria-hidden="true">
            No pending orders.
          </li>
        ) : (
          data.pending.map((order, index) => (
            // Pending orders have no id of their own (WorkforceState.parts's
            // pending array is a plain { qty, arrivesAtTick } list, task-
            // B3.4-brief.md's shape) — index is stable for the lifetime of
            // this list (key churn here is harmless: entries are only ever
            // removed once they arrive, never reordered).
            <li key={index} data-testid={`parts-pending-${String(index)}`}>
              <span class="vg-mono">{partsEtaCopy(order.qty, order.arrivesAtTick - data.currentTick)}</span>
            </li>
          ))
        )}
      </ul>

      <div class="vg-parts-auto-restock">
        <label>
          <input
            type="checkbox"
            data-testid="parts-auto-restock-toggle"
            checked={data.autoRestock.enabled}
            onChange={toggleAutoRestock}
            onKeyDown={onActivateKey(toggleAutoRestock)}
          />
          Auto-restock
        </label>
        <label>
          Threshold
          <input
            type="number"
            min={0}
            data-testid="parts-auto-restock-threshold"
            value={data.autoRestock.threshold}
            onChange={setThreshold}
          />
        </label>
      </div>
    </section>
  );
}
