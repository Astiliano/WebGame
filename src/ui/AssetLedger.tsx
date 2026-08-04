// Asset ledger (design §6.1, task-T6.7-brief.md): the fleet-wide rack
// registry. Hand-rolled virtualization — fixed row height + a scroll-
// offset slice, no dependency (windowing libraries weigh more than the
// 200KB total bundle budget affords, same rationale as the hand-rolled
// canvas renderer, design §6.2) — so a 2000-rack fleet renders only the
// rows actually in view (+ overscan), never all 2000 DOM rows at once.
import { useCallback, useState } from 'preact/hooks';
import { BALANCE } from '@core/balance';
import type { Rack } from '@core/domains/assets';
import type { RackId } from '@core/ids';
import { selectBookValueCents } from '@core/selectors/assets';
import { selectSiteOfRack } from '@core/selectors/topology';
import type { GameState } from '@core/types';
import { assetVisualState } from '@scene/renderer';
import { onActivateKey } from './keyboardActivation';
import { useGameSelector, useGameStore } from './store/GameStore';

export const ROW_HEIGHT_PX = 32;
const OVERSCAN_ROWS = 5;

function byId(a: Rack, b: Rack): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function selectAllRacks(s: GameState): Rack[] {
  return Object.values(s.assets.racks).sort(byId);
}

function locationText(rack: Rack): string {
  return rack.location.kind === 'slot' ? rack.location.slotId : `storage (${rack.location.siteId})`;
}

export function AssetLedger({ viewportHeightPx = 480 }: { viewportHeightPx?: number }) {
  const racks = useGameSelector(useCallback((s: GameState) => selectAllRacks(s), []));
  const bookValueByRack = useGameSelector(
    useCallback((s: GameState) => Object.fromEntries(racks.map((r) => [r.id, selectBookValueCents(s, r.id)])), [racks]),
  );
  const store = useGameStore();

  const [scrollTop, setScrollTop] = useState(0);
  const [selected, setSelected] = useState<Set<RackId>>(new Set());

  const totalHeightPx = racks.length * ROW_HEIGHT_PX;
  const firstIndex = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT_PX) - OVERSCAN_ROWS);
  const visibleRowCount = Math.ceil(viewportHeightPx / ROW_HEIGHT_PX) + OVERSCAN_ROWS * 2;
  const lastIndex = Math.min(racks.length, firstIndex + visibleRowCount);
  const visibleRacks = racks.slice(firstIndex, lastIndex);

  const toggleSelected = (rackId: RackId) => () => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(rackId)) next.delete(rackId);
      else next.add(rackId);
      return next;
    });
  };

  const bulkMaintain = (): void => {
    const state = store.getState();
    for (const rackId of selected) {
      const siteId = selectSiteOfRack(state, rackId);
      if (siteId === null) continue;
      store.dispatch({ kind: 'job.enqueue', siteId, payload: { kind: 'maintenance', targetAssetId: rackId } });
    }
  };

  const bulkRepair = (): void => {
    const state = store.getState();
    for (const rackId of selected) {
      const siteId = selectSiteOfRack(state, rackId);
      if (siteId === null) continue;
      const rack = state.assets.racks[rackId];
      if (!rack) continue;
      store.dispatch({
        kind: 'job.enqueue',
        siteId,
        payload: { kind: 'repair', targetAssetId: rackId, costCents: BALANCE.tiers[rack.tier].repairCostCents },
      });
    }
  };

  const bulkResell = (): void => {
    for (const rackId of selected) {
      store.dispatch({ kind: 'rack.resell', rackId });
    }
  };

  return (
    <section class="vg-asset-ledger" aria-label="Asset ledger">
      <div class="vg-asset-ledger-views" role="tablist" aria-label="Saved views">
        {/* Saved-view scaffolding (minimal, task-T6.7-brief.md): one
            hardcoded "All assets" view. The hardware-generation refresh-
            queue view is a Beta feature (progressive disclosure, design
            §6.6) — its source is vacuous in alpha, so it's absent, not a
            disabled/empty placeholder. */}
        <button type="button" role="tab" aria-selected="true" data-testid="asset-ledger-view-all">
          All assets
        </button>
      </div>

      <div class="vg-asset-ledger-bulk-actions">
        <button type="button" data-testid="bulk-maintain" disabled={selected.size === 0} onClick={bulkMaintain} onKeyDown={onActivateKey(bulkMaintain)}>
          Maintain Selected
        </button>
        <button type="button" data-testid="bulk-repair" disabled={selected.size === 0} onClick={bulkRepair} onKeyDown={onActivateKey(bulkRepair)}>
          Repair Selected
        </button>
        <button type="button" data-testid="bulk-resell" disabled={selected.size === 0} onClick={bulkResell} onKeyDown={onActivateKey(bulkResell)}>
          Resell Selected
        </button>
      </div>

      <div
        class="vg-asset-ledger-scroll"
        data-testid="asset-ledger-scroll"
        style={{ height: `${String(viewportHeightPx)}px`, overflowY: 'auto', position: 'relative' }}
        onScroll={(event) => {
          setScrollTop(event.currentTarget.scrollTop);
        }}
      >
        <div style={{ height: `${String(totalHeightPx)}px`, position: 'relative' }}>
          <table style={{ position: 'absolute', top: `${String(firstIndex * ROW_HEIGHT_PX)}px`, left: 0, right: 0 }}>
            <tbody>
              {visibleRacks.map((rack) => {
                const state = assetVisualState(rack);
                return (
                  <tr key={rack.id} data-testid={`asset-row-${rack.id}`} style={{ height: `${String(ROW_HEIGHT_PX)}px` }}>
                    <td>
                      <input
                        type="checkbox"
                        data-testid={`select-${rack.id}`}
                        checked={selected.has(rack.id)}
                        onChange={toggleSelected(rack.id)}
                      />
                    </td>
                    <td>{rack.id}</td>
                    <td>{rack.tier}</td>
                    <td class={`vg-state-${state}`} data-testid={`asset-condition-${rack.id}`}>
                      {rack.condition}%
                    </td>
                    <td class="vg-mono" data-testid={`asset-age-${rack.id}`}>
                      {rack.ageTicks}
                    </td>
                    <td data-testid={`asset-location-${rack.id}`}>{locationText(rack)}</td>
                    <td class="vg-mono" data-testid={`asset-book-value-${rack.id}`}>
                      ${((bookValueByRack[rack.id] ?? 0) / 100).toFixed(2)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
