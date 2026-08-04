// Table view (design §6.1, task-T6.5-brief.md): the ACCESSIBILITY FLOOR —
// every action available in Scene view must be achievable here via
// keyboard/AT. Dense entity table for a room: racks, cooling units, empty
// slots, and the site's work-order queue. SCENE_ACTIONS enumerates the
// full canvas-drag action set (design §6.3); this component alone covers
// 6 of the 8 (assign/migrate live in ContractBoard, since they're
// contract/placement-scoped, not room-entity-scoped) — the parity test
// below renders both together to verify full coverage.
//
// Condition is rendered via .toFixed(1) (task-I7-brief.md finding):
// condition decays by a continuous per-tick float subtraction
// (assets.ts), so raw values accumulate floating-point noise
// (99.99999061018525% observed live) — 1 decimal place is the real
// precision this number means anything at, not a display bug tolerance.
import { Fragment } from 'preact';
import { useCallback } from 'preact/hooks';
import { BALANCE } from '@core/balance';
import type { CoolingUnit, Rack } from '@core/domains/assets';
import type { Incident } from '@core/domains/incidents';
import type { Room, Row, Slot } from '@core/domains/topology';
import type { WorkOrder } from '@core/domains/workforce';
import type { IncidentId, RoomId, SiteId } from '@core/ids';
import { selectRack } from '@core/selectors/assets';
import { selectBuildForTarget, selectBuildProgress } from '@core/selectors/construction';
import { selectActiveIncidents } from '@core/selectors/incidents';
import { selectBreakerTripped, selectRowITDraw } from '@core/selectors/power';
import { selectRowsInRoom, selectSiteForRoom, selectSlotsForRow } from '@core/selectors/topology';
import { selectWarningsEnabled } from '@core/selectors/verdigris';
import { selectQueueForSite } from '@core/selectors/workforce';
import type { GameState } from '@core/types';
import { assetVisualState } from '@scene/renderer';
import { buildProgressLabel, coolingUnitLabel, rackLabel, roomLabel, slotLabel, workOrderKindLabel } from './format';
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
  // label: rackLabel(s, rack.id) when occupied, slotLabel(s, slot.id) when
  // empty — precomputed here (selection time, full GameState in scope) so
  // the render below never touches a raw rack/slot id.
  slots: { slot: Slot; rack: Rack | null; label: string }[];
}

interface CoolingRow {
  unit: CoolingUnit;
  label: string;
}

interface RoomTableData {
  siteId: SiteId | null;
  room: Room | null;
  // null unless room.status === 'underConstruction' AND its Build has
  // already been created (construction.ts's Build creation is itself a
  // next-tick poll — task-B3.1-brief.md — so this can briefly be null right
  // after room.build, before the poll runs).
  buildProgress: number | null;
  rows: RowData[];
  coolingUnits: CoolingRow[];
  storageRacks: Rack[];
  workOrders: WorkOrder[];
  signalsEnabled: boolean;
  activeIncidents: Incident[];
}

function byId<T extends { id: string }>(a: T, b: T): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function selectRoomBuildProgress(s: GameState, room: Room | null): number | null {
  if (room?.status !== 'underConstruction') return null;
  const build = selectBuildForTarget(s, room.id);
  return build ? selectBuildProgress(s, build.id) : null;
}

function selectRoomTableData(s: GameState, roomId: RoomId): RoomTableData {
  const siteId = selectSiteForRoom(s, roomId);
  const room = s.topology.rooms[roomId] ?? null;

  const rows: RowData[] = selectRowsInRoom(s, roomId).map((row) => ({
    row,
    itDrawMW: selectRowITDraw(s, row.id),
    breakerTripped: selectBreakerTripped(s, row.id),
    slots: selectSlotsForRow(s, row.id).map((slot) => {
      const rack = slot.rackId !== null ? selectRack(s, slot.rackId) : null;
      return { slot, rack, label: rack ? rackLabel(s, rack.id) : slotLabel(s, slot.id) };
    }),
  }));

  const coolingUnits = Object.values(s.assets.coolingUnits)
    .filter((unit) => unit.roomId === roomId)
    .sort(byId)
    .map((unit) => ({ unit, label: coolingUnitLabel(s, unit.id) }));

  const storageRacks =
    siteId === null
      ? []
      : Object.values(s.assets.racks)
          .filter((rack) => rack.location.kind === 'storage' && rack.location.siteId === siteId)
          .sort(byId);

  const workOrders = siteId === null ? [] : selectQueueForSite(s, siteId);
  const signalsEnabled = siteId === null ? false : selectWarningsEnabled(s, siteId);
  const activeIncidents = selectActiveIncidents(s, s.meta.tick);
  const buildProgress = selectRoomBuildProgress(s, room);

  return { siteId, room, buildProgress, rows, coolingUnits, storageRacks, workOrders, signalsEnabled, activeIncidents };
}

function isHazardous(state: ReturnType<typeof assetVisualState>): boolean {
  return state === 'warn' || state === 'alert';
}

// I3: incidents.ts's IncidentsAction is real now (T4.4 landed) — a
// hazardous rack/cooling unit's Acknowledge button (was a keyboard-
// reachable no-op placeholder, task-T6.5-brief.md, flagged for CP2/I3)
// now looks up the matching ACTIVE incident by (kind, refId — the asset's
// own id) and dispatches incident.acknowledge against its real id. Note:
// `isHazardous` (condition/hazard-derived, assetVisualState) can be true
// before a matching incident exists — assets.ts only emits
// incident.recorded for a rack/cooling unit at its `warnAtTick`, and only
// when Signals (tier >= 2) is active on the site (design: "silent without
// Signals, warned with it") — so a hazardous asset with no Signals yet
// correctly has nothing to acknowledge; returns null rather than
// fabricating a dispatch target.
function findActiveIncidentId(incidents: readonly Incident[], kind: Incident['kind'], refId: string): IncidentId | null {
  return incidents.find((incident) => incident.kind === kind && incident.refId === refId)?.id ?? null;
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

  // Acknowledges the matching active incident for a hazardous rack/cooling
  // unit, if one exists (see findActiveIncidentId's comment above for why
  // it might not) — a no-op when there's nothing to acknowledge yet,
  // rather than throwing or fabricating an incidentId.
  const handleAcknowledge = (kind: Incident['kind'], refId: string) => () => {
    const incidentId = findActiveIncidentId(data.activeIncidents, kind, refId);
    if (incidentId === null) return;
    store.dispatch({ kind: 'incident.acknowledge', incidentId });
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
        {/* task-B6.2-brief.md: the room-level build-progress row — the
            table-view equivalent of Scene view's single 'construction'
            SceneEntity (scene/renderer.ts's buildScene). Only rendered
            while buildProgress is non-null (room really is underConstruction
            AND its Build has already been created — see selectRoomBuildProgress's
            comment for why that second condition can briefly be false). */}
        {data.room !== null && data.buildProgress !== null && (
          <tr data-testid="table-room-construction">
            <th scope="row">Room</th>
            <td>{roomLabel(data.room)}</td>
            <td class="vg-state-offline">Under construction</td>
            <td class="vg-mono" data-testid="room-build-progress">
              {buildProgressLabel(data.buildProgress)}
            </td>
            <td />
          </tr>
        )}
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
                    class="vg-btn"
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
            {slots.map(({ slot, rack, label }) =>
              rack ? (
                <tr key={`rack-${rack.id}`} data-testid={`table-rack-${rack.id}`}>
                  <th scope="row">Rack</th>
                  <td>
                    {label} ({rack.tier})
                  </td>
                  <td class={`vg-state-${assetVisualState(rack)}`}>{rack.online ? 'Online' : 'Offline'}</td>
                  <td class="vg-mono">{rack.condition.toFixed(1)}%</td>
                  <td>
                    {data.siteId !== null && (
                      <>
                        <button
                          type="button"
                          class="vg-btn"
                          data-scene-action="repair"
                          data-testid={`repair-${rack.id}`}
                          onClick={handleRepair(rack, data.siteId)}
                          onKeyDown={onActivateKey(handleRepair(rack, data.siteId))}
                        >
                          Repair
                        </button>
                        <button
                          type="button"
                          class="vg-btn"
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
                      class="vg-btn"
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
                        class="vg-btn"
                        data-scene-action="acknowledge"
                        data-testid={`acknowledge-${rack.id}`}
                        onClick={handleAcknowledge('rack.failed', rack.id)}
                        onKeyDown={onActivateKey(handleAcknowledge('rack.failed', rack.id))}
                      >
                        Acknowledge
                      </button>
                    )}
                  </td>
                </tr>
              ) : (
                <tr key={`slot-${slot.id}`} data-testid={`table-slot-${slot.id}`}>
                  <th scope="row">Slot</th>
                  <td>{label}</td>
                  <td class="vg-state-offline">Empty</td>
                  <td />
                  <td>
                    {data.siteId !== null && (
                      <button
                        type="button"
                        class="vg-btn"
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
        {data.coolingUnits.map(({ unit, label }) => (
          <tr key={`cooling-${unit.id}`} data-testid={`table-cooling-${unit.id}`}>
            <th scope="row">Cooling</th>
            <td>{label}</td>
            <td class={`vg-state-${assetVisualState(unit)}`}>{unit.online ? 'Online' : 'Offline'}</td>
            <td class="vg-mono">{unit.condition.toFixed(1)}%</td>
            <td>
              {data.siteId !== null && (
                <button
                  type="button"
                  class="vg-btn"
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
                  class="vg-btn"
                  data-scene-action="acknowledge"
                  data-testid={`acknowledge-${unit.id}`}
                  onClick={handleAcknowledge('cooling.failed', unit.id)}
                  onKeyDown={onActivateKey(handleAcknowledge('cooling.failed', unit.id))}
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
            <td>{workOrderKindLabel(order.payload.kind)}</td>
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
