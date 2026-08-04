// Scene renderer (task-T6.4-brief.md, design §6.2): a pure view. buildScene
// derives a flat list of drawable entities from GameState — zero DOM, zero
// text, reads only via the SelectorBag/GameState (no store dependency,
// testable without a GameStore). render() draws SHAPES/MOTION ONLY onto a
// 2D canvas context; every text/numeric readout is a DOM overlay synced to
// canvas coordinates elsewhere (RoomScene.tsx), never drawn here.
import { BALANCE } from '@core/balance';
import type { RoomId } from '@core/ids';
import type { SelectorBag } from '@core/selectors';
import type { GameState } from '@core/types';
import { drawCoolingUnit } from './sprites/coolingUnit';
import { drawFounderWalker } from './sprites/founderWalker';
import { drawRackSlot } from './sprites/rack';
import { SCENE_COLORS } from './palette';
import type { SceneEntity } from './types';

export type { SceneEntity } from './types';

// Layout constants (design §6.2: schematic/vector top-down, no isometric).
// Exported for test determinism assertions, not part of the frozen
// interface — callers should treat exact pixel values as an
// implementation detail.
export const SLOT_SIZE = 40;
export const SLOT_GAP = 8;
export const ROW_HEIGHT = SLOT_SIZE + 32;
export const COOLING_SIZE = 32;
export const COOLING_GAP = 16;
export const COOLING_LANE_WIDTH = COOLING_SIZE + 24;

export interface AssetHealth {
  online: boolean;
  condition: number;
  scheduledFailure: unknown;
}

// ok/warn/alert/offline derivation shared by racks and cooling units — both
// carry the same online/condition/scheduledFailure shape (assets.ts).
// 'selected'/'dropTarget' are UI-interaction states layered on top by the
// caller (RoomScene), never derived from sim state here. Exported (task-
// T6.5-brief.md) so RackCard.tsx/RoomTable.tsx reuse the IDENTICAL
// condition/hazard -> visual-state mapping Scene view uses — the same
// rack must read the same color state in both views.
export function assetVisualState(asset: AssetHealth): SceneEntity['state'] {
  if (!asset.online) return 'offline';
  if (asset.scheduledFailure !== null) return 'alert';
  if (asset.condition < BALANCE.hazard.conditionKnee) return 'warn';
  return 'ok';
}

function byId<T extends { id: string }>(a: T, b: T): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

// task-B6.2-brief.md: an underConstruction room has no rows/slots yet
// (row.leaseOpen requires an 'active' room, topology.ts) — this single
// placeholder entity is what buildScene emits instead, sized to roughly one
// row's footprint, carrying its live build progress (selectBuildProgress)
// so the generic progress-bar draw (drawProgressBar, below) renders it the
// same way a repair/install work order's progress would, if one ever
// populated `progress` on a rack/slot entity. selectBuildForTarget can
// legitimately return null for a tick or two right after room.build (Build
// creation is itself a next-tick poll, construction.ts) — no entity is
// emitted for that brief window rather than fabricating a 0% one with no
// real Build behind it.
function buildConstructionEntity(s: GameState, targetRoomId: RoomId, bag: SelectorBag): SceneEntity | null {
  const build = bag.construction.selectBuildForTarget(s, targetRoomId);
  if (!build) return null;
  return {
    id: String(targetRoomId),
    kind: 'construction',
    x: 0,
    y: 0,
    w: COOLING_LANE_WIDTH + BALANCE.rowSlots * (SLOT_SIZE + SLOT_GAP),
    h: ROW_HEIGHT,
    state: 'ok',
    progress: bag.construction.selectBuildProgress(s, build.id),
  };
}

export function buildScene(s: GameState, roomId: RoomId, bag: SelectorBag): SceneEntity[] {
  const entities: SceneEntity[] = [];

  const room = s.topology.rooms[roomId];
  if (room?.status === 'underConstruction') {
    const constructionEntity = buildConstructionEntity(s, roomId, bag);
    if (constructionEntity) entities.push(constructionEntity);
    return entities; // no rows/slots/cooling units can exist yet — nothing else to build
  }

  const coolingUnits = Object.values(s.assets.coolingUnits)
    .filter((unit) => unit.roomId === roomId)
    .sort(byId);
  for (const unit of coolingUnits) {
    entities.push({
      id: unit.id,
      kind: 'coolingUnit',
      x: 0,
      y: (unit.floorPosition - 1) * (COOLING_SIZE + COOLING_GAP),
      w: COOLING_SIZE,
      h: COOLING_SIZE,
      state: assetVisualState(unit),
    });
  }

  const rows = bag.topology.selectRowsInRoom(s, roomId);
  for (const row of rows) {
    const y = (row.floorPosition - 1) * ROW_HEIGHT;
    const slots = bag.topology.selectSlotsForRow(s, row.id);
    slots.forEach((slot, index) => {
      const x = COOLING_LANE_WIDTH + index * (SLOT_SIZE + SLOT_GAP);

      if (slot.rackId === null) {
        entities.push({
          id: slot.id,
          kind: 'slot',
          x,
          y,
          w: SLOT_SIZE,
          h: SLOT_SIZE,
          // An empty slot in an un-energized row isn't usable yet (row
          // created un-energized until electricalFitOut completes,
          // design §6.1's topology model) — reflected here so the
          // schematic communicates it, not just the row's own chrome.
          state: row.energized ? 'ok' : 'offline',
        });
        return;
      }

      const rack = bag.assets.selectRack(s, slot.rackId);
      if (!rack) return; // dangling slot->rack reference: never expected in a valid state, skip defensively

      entities.push({
        id: rack.id,
        kind: 'rack',
        x,
        y,
        w: SLOT_SIZE,
        h: SLOT_SIZE,
        state: assetVisualState(rack),
      });
    });
  }

  return entities;
}

// No save/restore here deliberately: this always runs immediately after
// the shape draw's own restore() (drawEntity below), so there is no prior
// state to preserve/restore around a single fillStyle + fillRect pair.
function drawProgressBar(ctx: CanvasRenderingContext2D, entity: SceneEntity): void {
  if (entity.progress === undefined) return;
  const clamped = Math.max(0, Math.min(1, entity.progress));
  const barHeight = Math.max(2, entity.h * 0.15);

  ctx.fillStyle = SCENE_COLORS.teal;
  ctx.fillRect(entity.x, entity.y + entity.h - barHeight, entity.w * clamped, barHeight);
}

function drawEntity(ctx: CanvasRenderingContext2D, entity: SceneEntity): void {
  switch (entity.kind) {
    case 'coolingUnit':
      drawCoolingUnit(ctx, entity);
      break;
    case 'staff':
      // Cosmetic-only animation (see sprites/founderWalker.ts) — real time,
      // not sim time, since there is no sim-state source for this yet.
      drawFounderWalker(ctx, entity, performance.now());
      break;
    case 'rack':
    case 'slot':
    case 'row':
    case 'construction':
      drawRackSlot(ctx, entity);
      break;
  }
  drawProgressBar(ctx, entity);
}

const ROOM_OUTLINE_MARGIN = 8;

// The "digital twin" schematic (design §6.2) needs a visible room boundary
// — without one, racks/slots read as unlabeled boxes floating in a black
// void (exactly the owner's "no art at all" complaint, task-B6.0-brief.md
// item 1). A tight bounding rect around every entity's box, inset by a
// small margin, drawn once before the entity loop below — no separate
// save/restore pair needed (each entity draw already wraps its own).
function drawRoomOutline(ctx: CanvasRenderingContext2D, entities: SceneEntity[]): void {
  if (entities.length === 0) return;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const entity of entities) {
    minX = Math.min(minX, entity.x);
    minY = Math.min(minY, entity.y);
    maxX = Math.max(maxX, entity.x + entity.w);
    maxY = Math.max(maxY, entity.y + entity.h);
  }

  ctx.strokeStyle = SCENE_COLORS.border;
  ctx.lineWidth = 1;
  ctx.setLineDash([]);
  ctx.strokeRect(
    minX - ROOM_OUTLINE_MARGIN,
    minY - ROOM_OUTLINE_MARGIN,
    maxX - minX + ROOM_OUTLINE_MARGIN * 2,
    maxY - minY + ROOM_OUTLINE_MARGIN * 2,
  );
}

export function render(ctx2d: CanvasRenderingContext2D, entities: SceneEntity[], dpr: number): void {
  const canvas = ctx2d.canvas;
  ctx2d.save();
  ctx2d.clearRect(0, 0, canvas.width, canvas.height);
  ctx2d.scale(dpr, dpr);
  drawRoomOutline(ctx2d, entities);
  for (const entity of entities) {
    drawEntity(ctx2d, entity);
  }
  ctx2d.restore();
}
