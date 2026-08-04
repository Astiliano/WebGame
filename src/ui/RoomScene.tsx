// Scene-view host (design §6.1/§6.2/§6.3, task-T6.4-brief.md): mounts the
// canvas2d renderer plus a DOM overlay for text/labels (canvas draws
// shapes only — every readable label is DOM, coordinate-synced to the
// entity boxes buildScene produces). Also wires the drag primitives
// (attachDrag + hitTest/toCanvasCoords) to the canvas so picking up and
// hovering an entity is visually reflected (selected/dropTarget) —
// dispatching a real action on drop (validity checks, cost/downtime
// confirmation, design §6.3) is a later task's job once a concrete drop
// target's semantics (contract->rack, rack->slot, ...) are defined; this
// host only proves the hit-test + drag + visual-feedback loop end to end.
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { RoomId } from '@core/ids';
import { selectorBag } from '@core/selectors';
import type { GameState } from '@core/types';
import { buildScene, render as renderScene } from '@scene/renderer';
import type { SceneEntity } from '@scene/renderer';
import { hitTest, toCanvasCoords } from './dnd/canvas-hit-test';
import { attachDrag } from './dnd/pointer-drag';
import { useGameSelector } from './store/GameStore';

const SCENE_PADDING = 16;

export function computeBounds(entities: SceneEntity[]): { width: number; height: number } {
  let maxX = 0;
  let maxY = 0;
  for (const entity of entities) {
    maxX = Math.max(maxX, entity.x + entity.w);
    maxY = Math.max(maxY, entity.y + entity.h);
  }
  return { width: maxX + SCENE_PADDING, height: maxY + SCENE_PADDING };
}

interface DragState {
  draggedId: string;
  hoverId: string | null;
}

export function RoomScene({ roomId }: { roomId: RoomId }) {
  const selectEntities = useCallback((s: GameState) => buildScene(s, roomId, selectorBag), [roomId]);
  const entities = useGameSelector(selectEntities);

  const entitiesRef = useRef(entities);
  entitiesRef.current = entities;

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [dragState, setDragState] = useState<DragState | null>(null);

  const visualEntities = useMemo(() => {
    if (!dragState) return entities;
    return entities.map((entity) => {
      if (entity.id === dragState.draggedId) return { ...entity, state: 'selected' as const };
      if (entity.id === dragState.hoverId) return { ...entity, state: 'dropTarget' as const };
      return entity;
    });
  }, [entities, dragState]);

  const bounds = computeBounds(entities);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = typeof window !== 'undefined' && window.devicePixelRatio ? window.devicePixelRatio : 1;

    // CSS/logical size stays at `bounds` regardless of dpr — only the
    // backing-store resolution scales. Sizing runs BEFORE the getContext
    // guard below so it still applies when there's no real 2D context
    // (jsdom, older browsers): the DOM overlay's labels are positioned in
    // this same logical/CSS coordinate space (buildScene's entity x/y/w/h),
    // so without this the canvas element would render dpr× too large and
    // misalign with them. This also makes toCanvasCoords() correct as-is
    // (no dpr handling needed there): getBoundingClientRect() reports the
    // CSS size, which now equals `bounds` — the same logical space entities
    // live in — not the dpr-scaled backing-store size.
    canvas.style.width = `${String(bounds.width)}px`;
    canvas.style.height = `${String(bounds.height)}px`;
    canvas.width = bounds.width * dpr;
    canvas.height = bounds.height * dpr;

    const ctx = canvas.getContext('2d');
    if (!ctx) return; // jsdom/older browsers: no real 2D context — sizing above still applies; DOM overlay still renders regardless
    renderScene(ctx, visualEntities, dpr);
  }, [visualEntities, bounds]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;

    return attachDrag(canvas, {
      onStart: (point) => {
        const { x, y } = toCanvasCoords(canvas, point.clientX, point.clientY);
        const hit = hitTest(entitiesRef.current, x, y);
        if (!hit) return;
        setDragState({ draggedId: hit.id, hoverId: null });
      },
      onMove: (point) => {
        const { x, y } = toCanvasCoords(canvas, point.clientX, point.clientY);
        const hit = hitTest(entitiesRef.current, x, y);
        setDragState((prev) => (prev ? { ...prev, hoverId: hit && hit.id !== prev.draggedId ? hit.id : null } : prev));
      },
      onDrop: () => {
        setDragState(null);
      },
      onCancel: () => {
        setDragState(null);
      },
    });
  }, []);

  return (
    <div class="vg-room-scene" style={{ position: 'relative', width: `${String(bounds.width)}px`, height: `${String(bounds.height)}px` }}>
      <canvas ref={canvasRef} data-testid="room-scene-canvas" />
      <div class="vg-room-scene-overlay" data-testid="room-scene-overlay" style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
        {entities.map((entity) => (
          <div
            key={entity.id}
            data-testid={`overlay-${entity.id}`}
            class="vg-mono vg-room-scene-label"
            style={{
              position: 'absolute',
              left: `${String(entity.x)}px`,
              top: `${String(entity.y)}px`,
              width: `${String(entity.w)}px`,
              height: `${String(entity.h)}px`,
            }}
          >
            {entity.id}
          </div>
        ))}
      </div>
    </div>
  );
}
