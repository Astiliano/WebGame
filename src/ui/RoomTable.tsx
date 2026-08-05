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
import { useCallback, useState } from 'preact/hooks';
import { BALANCE } from '@core/balance';
import type { CoolingUnit, Rack } from '@core/domains/assets';
import type { Incident } from '@core/domains/incidents';
import type { Room, Row, Slot } from '@core/domains/topology';
import type { WorkOrder } from '@core/domains/workforce';
import type { IncidentId, RoomId, RowId, SiteId } from '@core/ids';
import { selectRack } from '@core/selectors/assets';
import { selectBuildForTarget, selectBuildProgress } from '@core/selectors/construction';
import { selectCashCents } from '@core/selectors/economy';
import { selectActiveIncidents } from '@core/selectors/incidents';
import { selectBreakerTripped, selectRowITDraw } from '@core/selectors/power';
import { selectOpenFloorPositions, selectRowsInRoom, selectSiteForRoom, selectSlotsForRow } from '@core/selectors/topology';
import { selectWarningsEnabled } from '@core/selectors/verdigris';
import { selectQueueForSite } from '@core/selectors/workforce';
import type { GameState } from '@core/types';
import { assetVisualState } from '@scene/renderer';
import {
  buildProgressLabel,
  coolingPurchaseLabel,
  coolingUnitLabel,
  openRowCopy,
  rackLabel,
  roomAbandonWarningCopy,
  roomLabel,
  rowBreakerUpgradeLabel,
  slotLabel,
  workOrderKindLabel,
} from './format';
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
  // Whole-branch review fix wave (findings A1-A3): row.leaseOpen/
  // row.upgradeBreaker/cooling.purchase all need live cash for the same
  // "the UI is the only affordability check" pattern every other purchase
  // control in this app already follows (economy.ts never checks cash
  // before authorizing a spend). openFloorPositions gates row.leaseOpen's
  // own reducer guard (>= 2 required) — shown/computed here so the button
  // can disable BEFORE a doomed dispatch, not just rely on the reducer's
  // silent no-op.
  cashCents: number;
  openFloorPositions: number;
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
  const cashCents = selectCashCents(s);
  const openFloorPositions = selectOpenFloorPositions(s, roomId);

  return {
    siteId,
    room,
    buildProgress,
    rows,
    coolingUnits,
    storageRacks,
    workOrders,
    signalsEnabled,
    activeIncidents,
    cashCents,
    openFloorPositions,
  };
}

// row.upgradeBreaker's own strict-progression rule (topology.ts): 'g2' is
// legal only from 'none', 'l1' only from 'g2' — mirrored here (not
// imported; topology.ts's guard lives inside its reducer's switch, not a
// standalone exported predicate) purely to decide which single next level
// (if any) to surface. null once already at 'l1' (nothing left to upgrade
// to) — the control disappears entirely rather than disabling, same
// "surface the next legal upgrade only" convention as Reset Breaker only
// appearing on a tripped row.
function nextBreakerUpgrade(row: Row): { level: 'g2' | 'l1'; costCents: number } | null {
  if (row.breakerUpgrade === 'none') return { level: 'g2', costCents: BALANCE.site1.rowBreakerUpgradeCents };
  if (row.breakerUpgrade === 'g2') return { level: 'l1', costCents: BALANCE.site1.l1RowBreakerUpgradeCents };
  return null;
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
  // Destructive room.abandon confirm step (SettingsPanel's own select-then-
  // confirm/cancel convention) — a single boolean, not per-row, since this
  // component only ever renders ONE room at a time (unlike ContractBoard's
  // per-contract buyout confirm, where multiple rows share one render).
  const [confirmingAbandon, setConfirmingAbandon] = useState(false);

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

  // Whole-branch review finding A1 (CRITICAL): row.leaseOpen was real +
  // fully tested at the domain level with zero UI dispatch surface —
  // "every save in the shipped Beta is permanently capped at 5 rack slots
  // forever" (new-game.ts seeds exactly 1 row; row.leaseOpen is the ONLY
  // action that ever creates another). Re-checks openFloorPositions >= 2
  // AND (fix-now follow-on: row.leaseOpen now charges BALANCE.rowFitOutCents
  // capex on success) cash affordability itself — same "the UI is the only
  // gate" pattern as every purchase control in this app — then, since
  // row.leaseOpen alone creates the row permanently un-energized
  // (topology.ts's own comment: "fit-out work order is enqueued by
  // workforce"), also enqueues the electricalFitOut job that actually
  // energizes it, same as the bot-sim policies
  // (tests/balance-sim/greedy-roi-policy.ts) already do for the identical
  // reason: without it, the new row would sit "Not energized" forever with
  // no other UI control able to reach that job kind. The new row's real id
  // is found the same before/after-diff way RoomAcquisitionDialog's
  // confirm() finds its new room's id (topology.ts's nextRowId derivation
  // isn't exported) — not re-derived from its internal id scheme here.
  const handleOpenRow = (targetRoomId: RoomId, siteId: SiteId) => (): void => {
    if (data.openFloorPositions < 2) return;
    if (data.cashCents < BALANCE.rowFitOutCents) return;
    const before = new Set(selectRowsInRoom(store.getState(), targetRoomId).map((r) => r.id));
    store.dispatch({ kind: 'row.leaseOpen', roomId: targetRoomId });
    const after = selectRowsInRoom(store.getState(), targetRoomId);
    const created = after.find((r) => !before.has(r.id));
    if (created) {
      store.dispatch({ kind: 'job.enqueue', siteId, payload: { kind: 'electricalFitOut', rowId: created.id }, priorityBand: 1 });
    }
  };

  // Whole-branch review finding A2 (CRITICAL): row.upgradeBreaker had zero
  // UI dispatch surface — G2/L1 racks can't run at density (trip the
  // un-upgraded 13MW row breaker) with no player-triggerable recovery path.
  // Re-checks affordability itself (economy never checks cash before
  // authorizing a spend) — nextBreakerUpgrade already filters to the one
  // legal level, so no separate "is this legal" re-check is needed here.
  const handleUpgradeBreaker = (targetRowId: RowId, level: 'g2' | 'l1', costCents: number) => (): void => {
    if (data.cashCents < costCents) return;
    store.dispatch({ kind: 'row.upgradeBreaker', rowId: targetRowId, level });
  };

  // Whole-branch review finding A3 (IMPORTANT): cooling.purchase had zero
  // UI dispatch surface — becomes load-bearing the moment A1 ships (a row
  // opened via handleOpenRow above has no cooling path otherwise).
  const handleAddCooling = (targetRoomId: RoomId, costCents: number) => (): void => {
    if (data.cashCents < costCents) return;
    store.dispatch({ kind: 'cooling.purchase', roomId: targetRoomId });
  };

  // room.abandon (zero-UI trio, destructive — two-step confirm, same
  // select-then-confirm/cancel convention as SettingsPanel's reset).
  const startAbandon = (): void => {
    setConfirmingAbandon(true);
  };
  const cancelAbandon = (): void => {
    setConfirmingAbandon(false);
  };
  const confirmAbandon = (targetRoomId: RoomId) => (): void => {
    store.dispatch({ kind: 'room.abandon', roomId: targetRoomId });
    setConfirmingAbandon(false);
  };

  return (
    <div class="vg-room-table-wrap">
      {data.room !== null && data.siteId !== null && (
        <div class="vg-room-header-actions" data-testid="room-header-actions">
          {/* Whole-branch review finding A1 (CRITICAL): the "Open Row"
              control. Only shown for an active room with headroom — the
              exact same guard row.leaseOpen's own reducer applies
              (openFloorPositions >= 2), surfaced BEFORE the dispatch rather
              than only relying on the reducer's silent no-op. Fix-now
              follow-on: also disabled short of BALANCE.rowFitOutCents cash
              (row.leaseOpen now charges real capex on success). */}
          {data.room.status === 'active' && (
            <button
              type="button"
              class="vg-btn vg-btn-primary"
              data-testid={`open-row-${data.room.id}`}
              disabled={data.openFloorPositions < 2 || data.cashCents < BALANCE.rowFitOutCents}
              onClick={handleOpenRow(data.room.id, data.siteId)}
              onKeyDown={onActivateKey(handleOpenRow(data.room.id, data.siteId))}
            >
              {openRowCopy(BALANCE.rowFitOutCents)}
            </button>
          )}
          {/* Whole-branch review finding A3 (IMPORTANT): cooling.purchase —
              no domain-side cap on count (unlike rows, which
              openFloorPositions gates), so only cash affordability gates
              this. */}
          {data.room.status === 'active' && (
            <button
              type="button"
              class="vg-btn"
              data-testid={`add-cooling-${data.room.id}`}
              disabled={data.cashCents < BALANCE.site1.coolingUnitCents}
              onClick={handleAddCooling(data.room.id, BALANCE.site1.coolingUnitCents)}
              onKeyDown={onActivateKey(handleAddCooling(data.room.id, BALANCE.site1.coolingUnitCents))}
            >
              {coolingPurchaseLabel(BALANCE.site1.coolingUnitCents)}
            </button>
          )}
          {/* Zero-UI trio: room.abandon — only shown when it would actually
              succeed (topology.ts's abandonRoom guard: leased + active),
              same "only surface a legal action" convention as Reset
              Breaker/the breaker-upgrade button above. Destructive —
              two-step confirm, no isStarterRoom carve-out in the domain for
              this voluntary path (see roomAbandonWarningCopy's comment). */}
          {data.room.acquisition === 'leased' &&
            data.room.status === 'active' &&
            (!confirmingAbandon ? (
              <button type="button" class="vg-btn" data-testid={`abandon-room-${data.room.id}`} onClick={startAbandon} onKeyDown={onActivateKey(startAbandon)}>
                Abandon Room
              </button>
            ) : (
              <div role="alertdialog" aria-label="Confirm room abandonment" data-testid={`abandon-room-confirm-${data.room.id}`}>
                <p>{roomAbandonWarningCopy(data.room)}</p>
                <button
                  type="button"
                  class="vg-btn vg-btn-primary"
                  data-testid={`abandon-room-confirm-yes-${data.room.id}`}
                  onClick={confirmAbandon(data.room.id)}
                  onKeyDown={onActivateKey(confirmAbandon(data.room.id))}
                >
                  Confirm Abandon
                </button>
                <button
                  type="button"
                  class="vg-btn"
                  data-testid={`abandon-room-cancel-${data.room.id}`}
                  onClick={cancelAbandon}
                  onKeyDown={onActivateKey(cancelAbandon)}
                >
                  Cancel
                </button>
              </div>
            ))}
        </div>
      )}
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
                {/* Whole-branch review finding A2: surfaces ONLY the next
                    legal breaker level (topology.ts's strict-progression
                    guard) — absent entirely once a row is already at L1,
                    same "surface the next legal step only" convention as
                    AssetLedger's Buy Hardware section only listing unlocked
                    tiers. */}
                {(() => {
                  const next = nextBreakerUpgrade(row);
                  if (!next) return null;
                  const upgrade = handleUpgradeBreaker(row.id, next.level, next.costCents);
                  return (
                    <button
                      type="button"
                      class="vg-btn"
                      data-testid={`upgrade-breaker-${row.id}`}
                      disabled={data.cashCents < next.costCents}
                      onClick={upgrade}
                      onKeyDown={onActivateKey(upgrade)}
                    >
                      {rowBreakerUpgradeLabel(next.level, next.costCents)}
                    </button>
                  );
                })()}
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
    </div>
  );
}
