// Asset ledger (design §6.1/§5.5, arch §6, task-T6.7-brief.md +
// T6.7-review-fix-1 (alpha scope correction) + T6.7-review-fix-2 (cooling
// repair)): the fleet-wide asset registry. Alpha scope is racks + cooling
// units + tools (arch §6), not racks alone — the Type column/filter
// distinguishes them, since the three kinds don't share a row shape
// (cooling has no tier/age, tools have neither condition nor age nor a
// book value; see LedgerRow below). Both Maintain and Repair are
// dispatchable for racks AND cooling units (the domain fully supports
// cooling repair — see bulkRepair below); only Resell has no cooling
// equivalent.
// Condition is rendered via .toFixed(1) (task-I7-brief.md finding,
// applied here too on review): condition decays by a continuous
// per-tick float subtraction (assets.ts), so raw values accumulate
// floating-point noise (99.99999061018525% observed live on
// RoomTable's identical, since-fixed bug) — 1 decimal place is the
// real precision this number means anything at, not a display bug
// tolerance.
// Hand-rolled virtualization — fixed row height + a scroll-offset slice,
// no dependency (windowing libraries weigh more than the 200KB total
// bundle budget affords, same rationale as the hand-rolled canvas
// renderer, design §6.2) — so a large fleet renders only the rows
// actually in view (+ overscan), never all rows as DOM at once.
import { useState } from 'preact/hooks';
import { BALANCE } from '@core/balance';
import { ALL_HARDWARE_TIERS, COOLING_REPAIR_COST_CENTS } from '@core/domains/assets';
import type { Rack } from '@core/domains/assets';
import type { HardwareTier } from '@core/domain-types';
import type { CoolingUnitId, RackId, RoomId, SiteId, ToolId } from '@core/ids';
import { selectBookValueCents, selectSuperseded } from '@core/selectors/assets';
import { selectCashCents } from '@core/selectors/economy';
import { selectSiteForRoom, selectSiteOfRack } from '@core/selectors/topology';
import type { GameState } from '@core/types';
import { playUiClick } from '@audio/sfx';
import { assetVisualState } from '@scene/renderer';
import { showRefreshQueue } from './disclosure';
import { coolingUnitLabel, moneyFmt, rackLabel, roomName, slotLabel, tierSpecCopy } from './format';
import { onActivateKey } from './keyboardActivation';
import { useGameSelector, useGameStore } from './store/GameStore';

export const ROW_HEIGHT_PX = 32;
const OVERSCAN_ROWS = 5;

type LedgerRowType = 'rack' | 'cooling' | 'tool';
type LedgerAssetId = RackId | CoolingUnitId | ToolId;
// Only racks/cooling are selectable for bulk actions — tools are
// display-only (no maintenance/repair/resell lifecycle exists for them
// in core/, per @core/domains/assets.ts's Tool shape: no condition, no
// age, no scheduledFailure).
type SelectableAssetId = RackId | CoolingUnitId;

interface LedgerRow {
  id: LedgerAssetId;
  type: LedgerRowType;
  // Human identity (format.ts's rackLabel/coolingUnitLabel, or the tool's
  // own `name` field) — rendered in place of the raw id (task-B6.0-brief.md:
  // no raw ids in visible copy).
  displayLabel: string;
  // Tier for racks, rating for cooling, speed multiplier for tools — the
  // one "capability" fact each asset kind actually has, shown in the
  // same column since no row has more than one of these.
  label: string;
  condition: number | null; // racks/cooling only
  ageTicks: number | null; // racks only
  location: string;
  bookValueCents: number | null; // racks only — cooling/tools have no
  // purchaseCents on the instance (only a flat BALANCE price), so a book
  // value can't be derived the same way without fabricating one; shown
  // as "—" rather than a made-up number.
  visualState: ReturnType<typeof assetVisualState> | null; // tools have no online/condition/scheduledFailure shape
  // racks/cooling only — the cost bulk Repair would dispatch for this
  // asset (@core/balance.ts's per-tier cost for racks,
  // @core/domains/assets.ts's COOLING_REPAIR_COST_CENTS for cooling).
  // null for tools, which have no repair lifecycle at all.
  repairCostCents: number | null;
}

function byId(a: LedgerRow, b: LedgerRow): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

// Human copy for a rack's location — its "Row N · Slot M" code when
// installed, or the site's own name when in storage (never a raw
// slot/site id).
function rackLocationText(s: GameState, location: Rack['location']): string {
  if (location.kind === 'slot') return slotLabel(s, location.slotId);
  const site = s.topology.sites[location.siteId];
  return site ? `Storage (${site.name})` : 'Storage';
}

function coolingLocationText(s: GameState, roomId: RoomId): string {
  const room = s.topology.rooms[roomId];
  return room ? roomName(room) : 'Unknown room';
}

function siteNameOrFallback(s: GameState, siteId: SiteId): string {
  return s.topology.sites[siteId]?.name ?? 'Unknown site';
}

function selectAllRows(s: GameState): LedgerRow[] {
  const rackRows: LedgerRow[] = Object.values(s.assets.racks).map((rack) => ({
    id: rack.id,
    type: 'rack',
    displayLabel: rackLabel(s, rack.id),
    label: rack.tier,
    condition: rack.condition,
    ageTicks: rack.ageTicks,
    location: rackLocationText(s, rack.location),
    bookValueCents: selectBookValueCents(s, rack.id),
    visualState: assetVisualState(rack),
    repairCostCents: BALANCE.tiers[rack.tier].repairCostCents,
  }));
  const coolingRows: LedgerRow[] = Object.values(s.assets.coolingUnits).map((unit) => ({
    id: unit.id,
    type: 'cooling',
    displayLabel: coolingUnitLabel(s, unit.id),
    label: `${String(unit.ratingMW)}MW`,
    condition: unit.condition,
    ageTicks: null,
    location: coolingLocationText(s, unit.roomId),
    bookValueCents: null,
    visualState: assetVisualState(unit),
    repairCostCents: COOLING_REPAIR_COST_CENTS,
  }));
  const toolRows: LedgerRow[] = Object.values(s.assets.tools).map((tool) => ({
    id: tool.id,
    type: 'tool',
    displayLabel: tool.name,
    label: `${String(tool.speedMultiplier)}x`,
    condition: null,
    ageTicks: null,
    location: siteNameOrFallback(s, tool.siteId),
    bookValueCents: null,
    visualState: null,
    repairCostCents: null,
  }));
  return [...rackRows, ...coolingRows, ...toolRows].sort(byId);
}

const TYPE_LABEL: Record<LedgerRowType, string> = { rack: 'Rack', cooling: 'Cooling', tool: 'Tool' };

const TYPE_FILTER_OPTIONS = [
  { value: 'all', label: 'All' },
  { value: 'rack', label: 'Racks' },
  { value: 'cooling', label: 'Cooling' },
  { value: 'tool', label: 'Tools' },
] as const satisfies readonly { value: 'all' | LedgerRowType; label: string }[];
type TypeFilter = (typeof TYPE_FILTER_OPTIONS)[number]['value'];

// Beta B6.3 saved views (design §6.6): "All assets" (always present) and
// "Refresh queue" (progressive disclosure — present only once
// showRefreshQueue is true, see the tab below). The refresh-queue view
// filters to exactly selectSuperseded's rack ids — racks are the only kind
// that can ever be superseded (cooling/tools have no HardwareTier), so no
// separate "type" narrowing is needed on top of it.
type SavedView = 'all' | 'refresh-queue';

// Buy Hardware section (verification-finding fix: rack.purchase — real,
// fully tested at the domain level since Track 1 — had zero UI call sites
// anywhere, so a human player had no way to buy any rack beyond the free
// starter AC1). The Asset Ledger is the natural home: it's already the
// fleet-wide asset panel, and rack.purchase lands a new rack into the
// SAME storage location this panel already displays (rackLocationText's
// 'storage' branch above) — a separate destination would just duplicate
// that display logic for no reason.
//
// unlockedTiers is read from state (not hardcoded to ALL_HARDWARE_TIERS)
// even though Beta's new-game/migration both seed it to all four
// (assets.ts's ALL_HARDWARE_TIERS comment) — this is the same array
// applyRackPurchase itself gates on, so the UI can never offer a tier the
// domain would silently reject. Filtered against ALL_HARDWARE_TIERS
// (rather than iterating state.assets.unlockedTiers directly) purely for
// a stable AC1→G1→G2→L1 display order regardless of insertion order.
interface BuyHardwareData {
  unlockedTiers: HardwareTier[];
  cashCents: number;
}

function selectBuyHardwareData(s: GameState): BuyHardwareData {
  return {
    unlockedTiers: ALL_HARDWARE_TIERS.filter((tier) => s.assets.unlockedTiers.includes(tier)),
    cashCents: selectCashCents(s),
  };
}

export function AssetLedger({ activeSiteId, viewportHeightPx = 480 }: { activeSiteId: SiteId | null; viewportHeightPx?: number }) {
  const rows = useGameSelector(selectAllRows);
  const refreshQueueVisible = useGameSelector(showRefreshQueue);
  const supersededRackIds = useGameSelector(selectSuperseded);
  const buyHardwareData = useGameSelector(selectBuyHardwareData);
  const store = useGameStore();

  const [scrollTop, setScrollTop] = useState(0);
  const [selected, setSelected] = useState<Set<SelectableAssetId>>(new Set());
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [savedView, setSavedView] = useState<SavedView>('all');

  // A saved-view toggle to 'all' feature-parity fallback: if the refresh
  // queue view somehow becomes unavailable again while selected (it never
  // does today — showRefreshQueue is monotonic once a launch fires — but
  // this keeps the render defensive rather than assuming that forever).
  const activeView: SavedView = savedView === 'refresh-queue' && refreshQueueVisible ? 'refresh-queue' : 'all';

  const viewRows =
    activeView === 'refresh-queue'
      ? (() => {
          const supersededSet = new Set<RackId>(supersededRackIds);
          return rows.filter((row) => row.type === 'rack' && supersededSet.has(row.id as RackId));
        })()
      : rows;

  const filteredRows = typeFilter === 'all' ? viewRows : viewRows.filter((row) => row.type === typeFilter);

  const totalHeightPx = filteredRows.length * ROW_HEIGHT_PX;
  const firstIndex = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT_PX) - OVERSCAN_ROWS);
  const visibleRowCount = Math.ceil(viewportHeightPx / ROW_HEIGHT_PX) + OVERSCAN_ROWS * 2;
  const lastIndex = Math.min(filteredRows.length, firstIndex + visibleRowCount);
  const visibleRows = filteredRows.slice(firstIndex, lastIndex);

  const toggleSelected = (assetId: SelectableAssetId) => () => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(assetId)) next.delete(assetId);
      else next.add(assetId);
      return next;
    });
  };

  // Maintain applies to both racks and cooling units (design §5.5/arch
  // §6) — site resolution differs per kind (a rack's site comes from its
  // slot's row/room; a cooling unit's comes directly from its room), so
  // each selected id is looked up against both maps at click time (not
  // the reactively-selected `rows`, to avoid stale-closure risk across a
  // bulk-dispatch loop — same rationale as T6.7's original bulk actions).
  const bulkMaintain = (): void => {
    const state = store.getState();
    for (const assetId of selected) {
      const rack = state.assets.racks[assetId as RackId];
      if (rack) {
        const siteId = selectSiteOfRack(state, rack.id);
        if (siteId !== null) store.dispatch({ kind: 'job.enqueue', siteId, payload: { kind: 'maintenance', targetAssetId: rack.id } });
        continue;
      }
      const unit = state.assets.coolingUnits[assetId as CoolingUnitId];
      if (!unit) continue;
      const siteId = selectSiteForRoom(state, unit.roomId);
      if (siteId !== null) store.dispatch({ kind: 'job.enqueue', siteId, payload: { kind: 'maintenance', targetAssetId: unit.id } });
    }
  };

  // Repair applies to both racks and cooling units (T6.7-review-fix-2):
  // the domain already supports it fully —
  // WorkOrderPayload's repair variant is `targetAssetId: RackId |
  // CoolingUnitId` (@core/domains/workforce.ts), and cooling.failed
  // itself emits a real `workforce.repairJobRequested` costed at
  // COOLING_REPAIR_COST_CENTS (@core/domains/assets.ts) — there is no
  // "cooling can't be repaired" constraint anywhere in the domain. This
  // bulk action dispatches the same event shape for either kind, just
  // sourcing the cost from the tier table (racks) or the flat cooling
  // constant.
  const bulkRepair = (): void => {
    const state = store.getState();
    for (const assetId of selected) {
      const rack = state.assets.racks[assetId as RackId];
      if (rack) {
        const siteId = selectSiteOfRack(state, rack.id);
        if (siteId !== null) {
          store.dispatch({
            kind: 'job.enqueue',
            siteId,
            payload: { kind: 'repair', targetAssetId: rack.id, costCents: BALANCE.tiers[rack.tier].repairCostCents },
          });
        }
        continue;
      }
      const unit = state.assets.coolingUnits[assetId as CoolingUnitId];
      if (!unit) continue;
      const siteId = selectSiteForRoom(state, unit.roomId);
      if (siteId !== null) {
        store.dispatch({
          kind: 'job.enqueue',
          siteId,
          payload: { kind: 'repair', targetAssetId: unit.id, costCents: COOLING_REPAIR_COST_CENTS },
        });
      }
    }
  };

  // Resell has no cooling equivalent — `rack.resell` (@core/reducer) is
  // a rack-specific action; there is no domain concept of reselling a
  // cooling unit or tool. A cooling id in the selection is silently
  // skipped here (selection is shared across both selectable row
  // types), not erroring.
  const bulkResell = (): void => {
    const state = store.getState();
    for (const assetId of selected) {
      const rack = state.assets.racks[assetId as RackId];
      if (!rack) continue;
      store.dispatch({ kind: 'rack.resell', rackId: rack.id });
    }
  };

  const rowsById = new Map(rows.map((row) => [row.id, row]));
  let selectedRepairCostCents = 0;
  for (const assetId of selected) {
    const cost = rowsById.get(assetId)?.repairCostCents;
    if (cost !== null && cost !== undefined) selectedRepairCostCents += cost;
  }

  // Re-checks affordability itself, same "the domain doesn't check cash so
  // the UI must" pattern as ToolsPanel/MonitoringPanel's own purchase
  // handlers — not just the <button disabled> attribute, since a synthetic
  // dispatch bypasses that native check. No extra re-entrancy ref guard
  // (unlike RoomAcquisitionDialog's single-shot Confirm, which permanently
  // locks after one commit): every keyboard path already goes through
  // onActivateKey, which calls event.preventDefault() before invoking the
  // handler, so a real Enter/Space press can never ALSO fire the browser's
  // native synthesized click for the same keypress — the specific
  // same-interaction double-dispatch RoomAcquisitionDialog's ref guards
  // against. What's left (a genuine second physical click) is not a bug
  // here the way it is for a one-shot room purchase: this is a repeatable
  // shop row, exactly like ToolsPanel's, where buying twice in a row is
  // the intended interaction, not an accidental double-charge to guard
  // against.
  const buyRack = (tier: HardwareTier) => (): void => {
    if (activeSiteId === null) return;
    if (buyHardwareData.cashCents < BALANCE.tiers[tier].costCents) return;
    playUiClick();
    store.dispatch({ kind: 'rack.purchase', tier, siteId: activeSiteId });
  };

  return (
    <section class="vg-asset-ledger" aria-label="Asset ledger">
      <section class="vg-buy-hardware" aria-label="Buy hardware">
        <h2>Buy Hardware</h2>
        <ul class="vg-buy-hardware-list">
          {buyHardwareData.unlockedTiers.map((tier) => {
            const costCents = BALANCE.tiers[tier].costCents;
            const canAfford = activeSiteId !== null && buyHardwareData.cashCents >= costCents;
            const purchase = buyRack(tier);
            return (
              <li key={tier} class="vg-buy-hardware-row" data-testid={`rack-tier-row-${tier}`}>
                <span>{tier}</span>
                <span class="vg-mono">{tierSpecCopy(tier)}</span>
                <button
                  type="button"
                  class="vg-btn vg-btn-primary"
                  data-testid={`buy-rack-${tier}`}
                  disabled={!canAfford}
                  onClick={purchase}
                  onKeyDown={onActivateKey(purchase)}
                >
                  Buy — {moneyFmt(costCents, { decimals: false })}
                </button>
              </li>
            );
          })}
        </ul>
      </section>
      <div class="vg-asset-ledger-views" role="tablist" aria-label="Saved views">
        <button
          type="button"
          role="tab"
          aria-selected={activeView === 'all'}
          class="vg-btn"
          data-testid="asset-ledger-view-all"
          onClick={() => {
            setSavedView('all');
          }}
          onKeyDown={onActivateKey(() => {
            setSavedView('all');
          })}
        >
          All assets
        </button>
        {/* Beta B6.3 (design §6.6): the hardware-generation refresh-queue
            saved view — present only once showRefreshQueue is true (any
            generation launch fired); absent before that, not a disabled/
            empty placeholder. Lists exactly selectSuperseded's racks. */}
        {refreshQueueVisible && (
          <button
            type="button"
            role="tab"
            aria-selected={activeView === 'refresh-queue'}
            class="vg-btn"
            data-testid="asset-ledger-view-refresh-queue"
            onClick={() => {
              setSavedView('refresh-queue');
            }}
            onKeyDown={onActivateKey(() => {
              setSavedView('refresh-queue');
            })}
          >
            Refresh queue
          </button>
        )}
      </div>

      <label class="vg-asset-ledger-type-filter">
        Type
        <select
          class="vg-select"
          data-testid="asset-ledger-type-filter"
          value={typeFilter}
          onChange={(event) => {
            setTypeFilter(event.currentTarget.value as TypeFilter);
          }}
        >
          {TYPE_FILTER_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>

      <div class="vg-asset-ledger-bulk-actions">
        <button type="button" class="vg-btn" data-testid="bulk-maintain" disabled={selected.size === 0} onClick={bulkMaintain} onKeyDown={onActivateKey(bulkMaintain)}>
          Maintain Selected
        </button>
        <button type="button" class="vg-btn" data-testid="bulk-repair" disabled={selected.size === 0} onClick={bulkRepair} onKeyDown={onActivateKey(bulkRepair)}>
          Repair Selected
        </button>
        {/* Summed cost of the current selection's Repair dispatch — racks
            (BALANCE per-tier cost) + cooling units (COOLING_REPAIR_COST_CENTS),
            T6.7-review-fix-2. Tools contribute nothing (repairCostCents is
            null for them). */}
        <span class="vg-mono" data-testid="bulk-repair-total-cost">
          ${(selectedRepairCostCents / 100).toFixed(2)}
        </span>
        <button type="button" class="vg-btn" data-testid="bulk-resell" disabled={selected.size === 0} onClick={bulkResell} onKeyDown={onActivateKey(bulkResell)}>
          Resell Selected
        </button>
      </div>

      {filteredRows.length === 0 && <p class="vg-empty-state">No assets in this view yet.</p>}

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
              {visibleRows.map((row) => (
                <tr key={row.id} data-testid={`asset-row-${row.id}`} style={{ height: `${String(ROW_HEIGHT_PX)}px` }}>
                  <td>
                    {/* Tools are display-only — no checkbox, since no bulk
                        action (Maintain/Repair/Resell) applies to them. */}
                    {row.type !== 'tool' && (
                      <input
                        type="checkbox"
                        data-testid={`select-${row.id}`}
                        checked={selected.has(row.id as SelectableAssetId)}
                        onChange={toggleSelected(row.id as SelectableAssetId)}
                      />
                    )}
                  </td>
                  <td data-testid={`asset-type-${row.id}`}>{TYPE_LABEL[row.type]}</td>
                  <td>{row.displayLabel}</td>
                  <td>{row.label}</td>
                  <td class={row.visualState ? `vg-state-${row.visualState}` : undefined} data-testid={`asset-condition-${row.id}`}>
                    {row.condition === null ? '—' : `${row.condition.toFixed(1)}%`}
                  </td>
                  <td class="vg-mono" data-testid={`asset-age-${row.id}`}>
                    {row.ageTicks ?? '—'}
                  </td>
                  <td data-testid={`asset-location-${row.id}`}>{row.location}</td>
                  <td class="vg-mono" data-testid={`asset-book-value-${row.id}`}>
                    {row.bookValueCents === null ? '—' : `$${(row.bookValueCents / 100).toFixed(2)}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
