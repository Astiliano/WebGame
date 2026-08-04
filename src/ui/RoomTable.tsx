// Table view (design §6.1, task-T6.5-brief.md): the ACCESSIBILITY FLOOR —
// every action available in Scene view must be achievable here via
// keyboard/AT. Dense entity table for a room: racks, cooling units, empty
// slots, and the site's work-order queue. SCENE_ACTIONS enumerates the
// full canvas-drag action set (design §6.3); this component alone covers
// 6 of the 8 (assign/migrate live in ContractBoard, since they're
// contract/placement-scoped, not room-entity-scoped) — the parity test
// below renders both together to verify full coverage.
import { Fragment } from 'preact';
import { useCallback } from 'preact/hooks';
import { BALANCE } from '@core/balance';
import type { CoolingUnit, Rack } from '@core/domains/assets';
import type { Row, Slot } from '@core/domains/topology';
import type { WorkOrder } from '@core/domains/workforce';
import type { RoomId, SiteId } from '@core/ids';
import { selectRack } from '@core/selectors/assets';
import { selectBreakerTripped, selectRowITDraw } from '@core/selectors/power';
import { selectRowsInRoom, selectSiteForRoom, selectSlotsForRow } from '@core/selectors/topology';
import { selectWarningsEnabled } from '@core/selectors/verdigris';
import { selectQueueForSite } from '@core/selectors/workforce';
import type { GameState } from '@core/types';
import { assetVisualState } from '@scene/renderer';
import { onActivateKey } from './keyboardActivation';
import { useGameSelector, useGameStore } from './store/GameStore';

// The full canvas-drag action set (design §6.3). 'assign'/'migrate' are
// contract/placement-scoped and live in ContractBoard; the remaining 6 are
// room-entity-scoped and live here.
export const SCENE_ACTIONS = ['assign', 'migrate', 'move', 'resetBreaker', 'repair', 'maintain', 'install', 'acknowledge'] as const;
export type SceneAction = (typeof SCENE_ACTIONS)[number];

interface RowData {
  row: Row;
  itDrawMW: number;
  breakerTripped: boolean;
  slots: { slot: Slot; rack: Rack | null }[];
}

interface RoomTableData {
  siteId: SiteId | null;
  rows: RowData[];
  coolingUnits: CoolingUnit[];
  storageRacks: Rack[];
  workOrders: WorkOrder[];
  signalsEnabled: boolean;
}

function byId<T extends { id: string }>(a: T, b: T): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function selectRoomTableData(s: GameState, roomId: RoomId): RoomTableData {
  const siteId = selectSiteForRoom(s, roomId);

  const rows: RowData[] = selectRowsInRoom(s, roomId).map((row) => ({
    row,
    itDrawMW: selectRowITDraw(s, row.id),
    breakerTripped: selectBreakerTripped(s, row.id),
    slots: selectSlotsForRow(s, row.id).map((slot) => ({
      slot,
      rack: slot.rackId !== null ? selectRack(s, slot.rackId) : null,
    })),
  }));

  const coolingUnits = Object.values(s.assets.coolingUnits)
    .filter((unit) => unit.roomId === roomId)
    .sort(byId);

  const storageRacks =
    siteId === null
      ? []
      : Object.values(s.assets.racks)
          .filter((rack) => rack.location.kind === 'storage' && rack.location.siteId === siteId)
          .sort(byId);

  const workOrders = siteId === null ? [] : selectQueueForSite(s, siteId);
  const signalsEnabled = siteId === null ? false : selectWarningsEnabled(s, siteId);

  return { siteId, rows, coolingUnits, storageRacks, workOrders, signalsEnabled };
}

function isHazardous(state: ReturnType<typeof assetVisualState>): boolean {
  return state === 'warn' || state === 'alert';
}

// Placeholder (task-T6.5-brief.md, flagged to orchestrator): incidents.ts's
// IncidentsAction is still `never` (T4.4 hasn't landed) — there is no
// action object to construct for "acknowledge" yet, unlike the other 7
// SCENE_ACTIONS which are all real Action *types* today even where their
// owning reducer is still a stub body. Keeps the control keyboard-
// reachable (accessibility floor, arch §1.4) ahead of the backend;
// wiring the real dispatch is T4.4's job.
function handleAcknowledgePlaceholder(): void {
  // Intentionally empty — see comment above.
}

export function RoomTable({ roomId }: { roomId: RoomId }) {
  const data = useGameSelector(useCallback((s: GameState) => selectRoomTableData(s, roomId), [roomId]));
  const store = useGameStore();

  const firstEmptySlot = data.rows.flatMap((r) => r.slots).find((entry) => entry.rack === null) ?? null;

  const handleRepair = (rack: Rack, siteId: SiteId) => () => {
    store.dispatch({
      kind: 'job.enqueue',
      siteId,
      payload: { kind: 'repair', targetAssetId: rack.id, costCents: BALANCE.tiers[rack.tier].repairCostCents },
    });
  };

  const handleMaintain = (targetAssetId: Rack['id'] | CoolingUnit['id'], siteId: SiteId) => () => {
    store.dispatch({ kind: 'job.enqueue', siteId, payload: { kind: 'maintenance', targetAssetId } });
  };

  const handleMove = (rack: Rack) => () => {
    if (!firstEmptySlot) return;
    store.dispatch({ kind: 'rack.move', rackId: rack.id, toSlotId: firstEmptySlot.slot.id });
  };

  const handleInstall = (slot: Slot, siteId: SiteId) => () => {
    const rack = data.storageRacks[0];
    if (!rack) return;
    store.dispatch({ kind: 'job.enqueue', siteId, payload: { kind: 'install', rackId: rack.id, slotId: slot.id } });
  };

  const handleResetBreaker = (rowId: Row['id']) => () => {
    store.dispatch({ kind: 'breaker.reset', rowId });
  };

  return (
    <table class="vg-room-table" aria-label="Room entities">
      <thead>
        <tr>
          <th scope="col">Type</th>
          <th scope="col">Entity</th>
          <th scope="col">Status</th>
          <th scope="col">Detail</th>
          <th scope="col">Actions</th>
        </tr>
      </thead>
      <tbody>
        {data.rows.map(({ row, itDrawMW, breakerTripped, slots }) => (
          <Fragment key={row.id}>
            <tr data-testid={`table-row-${row.id}`}>
              <th scope="row">Row</th>
              <td>{row.floorPosition}</td>
              <td class={breakerTripped ? 'vg-state-alert' : row.energized ? 'vg-state-ok' : 'vg-state-offline'}>
                {!row.energized ? 'Not energized' : breakerTripped ? 'Tripped' : 'Normal'}
              </td>
              <td class="vg-mono">
                {itDrawMW.toFixed(2)} / {row.breakerLimitMW} MW
              </td>
              <td>
                {breakerTripped && data.siteId !== null && (
                  <button
                    type="button"
                    data-scene-action="resetBreaker"
                    data-testid={`reset-breaker-${row.id}`}
                    onClick={handleResetBreaker(row.id)}
                    onKeyDown={onActivateKey(handleResetBreaker(row.id))}
                  >
                    Reset Breaker
                  </button>
                )}
              </td>
            </tr>
            {slots.map(({ slot, rack }) =>
              rack ? (
                <tr key={`rack-${rack.id}`} data-testid={`table-rack-${rack.id}`}>
                  <th scope="row">Rack</th>
                  <td>
                    {rack.tier} ({rack.id})
                  </td>
                  <td class={`vg-state-${assetVisualState(rack)}`}>{rack.online ? 'Online' : 'Offline'}</td>
                  <td class="vg-mono">{rack.condition}%</td>
                  <td>
                    {data.siteId !== null && (
                      <>
                        <button
                          type="button"
                          data-scene-action="repair"
                          data-testid={`repair-${rack.id}`}
                          onClick={handleRepair(rack, data.siteId)}
                          onKeyDown={onActivateKey(handleRepair(rack, data.siteId))}
                        >
                          Repair
                        </button>
                        <button
                          type="button"
                          data-scene-action="maintain"
                          data-testid={`maintain-${rack.id}`}
                          onClick={handleMaintain(rack.id, data.siteId)}
                          onKeyDown={onActivateKey(handleMaintain(rack.id, data.siteId))}
                        >
                          Maintain
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      data-scene-action="move"
                      data-testid={`move-${rack.id}`}
                      disabled={!firstEmptySlot}
                      onClick={handleMove(rack)}
                      onKeyDown={onActivateKey(handleMove(rack))}
                    >
                      Move
                    </button>
                    {isHazardous(assetVisualState(rack)) && (
                      <button
                        type="button"
                        data-scene-action="acknowledge"
                        data-testid={`acknowledge-${rack.id}`}
                        onClick={handleAcknowledgePlaceholder}
                        onKeyDown={onActivateKey(handleAcknowledgePlaceholder)}
                      >
                        Acknowledge
                      </button>
                    )}
                  </td>
                </tr>
              ) : (
                <tr key={`slot-${slot.id}`} data-testid={`table-slot-${slot.id}`}>
                  <th scope="row">Slot</th>
                  <td>{slot.id}</td>
                  <td class="vg-state-offline">Empty</td>
                  <td />
                  <td>
                    {data.siteId !== null && (
                      <button
                        type="button"
                        data-scene-action="install"
                        data-testid={`install-${slot.id}`}
                        disabled={data.storageRacks.length === 0}
                        onClick={handleInstall(slot, data.siteId)}
                        onKeyDown={onActivateKey(handleInstall(slot, data.siteId))}
                      >
                        Install
                      </button>
                    )}
                  </td>
                </tr>
              ),
            )}
          </Fragment>
        ))}
        {data.coolingUnits.map((unit) => (
          <tr key={`cooling-${unit.id}`} data-testid={`table-cooling-${unit.id}`}>
            <th scope="row">Cooling</th>
            <td>{unit.id}</td>
            <td class={`vg-state-${assetVisualState(unit)}`}>{unit.online ? 'Online' : 'Offline'}</td>
            <td class="vg-mono">{unit.condition}%</td>
            <td>
              {data.siteId !== null && (
                <button
                  type="button"
                  data-scene-action="maintain"
                  data-testid={`maintain-${unit.id}`}
                  onClick={handleMaintain(unit.id, data.siteId)}
                  onKeyDown={onActivateKey(handleMaintain(unit.id, data.siteId))}
                >
                  Maintain
                </button>
              )}
              {isHazardous(assetVisualState(unit)) && (
                <button
                  type="button"
                  data-scene-action="acknowledge"
                  data-testid={`acknowledge-${unit.id}`}
                  onClick={handleAcknowledgePlaceholder}
                  onKeyDown={onActivateKey(handleAcknowledgePlaceholder)}
                >
                  Acknowledge
                </button>
              )}
            </td>
          </tr>
        ))}
        {data.workOrders.map((order) => (
          <tr key={`wo-${order.id}`} data-testid={`table-workorder-${order.id}`}>
            <th scope="row">Work Order</th>
            <td>{order.payload.kind}</td>
            <td>{order.spendAuth}</td>
            <td class="vg-mono">
              {order.progressTicks} / {order.requiredTicks}
            </td>
            <td />
          </tr>
        ))}
      </tbody>
    </table>
  );
}
