// Canvas hit-testing + client->element coordinate sync (design §6.3).
// Drop targets are computed from sim state (SceneEntity boxes), never from
// canvas geometry — this module only answers "which entity is at this
// point" and "where is this pointer event relative to an element",
// nothing more.
import type { SceneEntity } from '@scene/renderer';

// Later entities win on overlap: entities are drawn in array order
// (renderer.ts), so the last one drawn is visually on top — same order
// this walks backward through to resolve ties.
export function hitTest(entities: SceneEntity[], x: number, y: number): SceneEntity | null {
  for (let i = entities.length - 1; i >= 0; i--) {
    const entity = entities[i];
    if (!entity) continue;
    if (x >= entity.x && x <= entity.x + entity.w && y >= entity.y && y <= entity.y + entity.h) {
      return entity;
    }
  }
  return null;
}

export function toCanvasCoords(el: HTMLElement, clientX: number, clientY: number): { x: number; y: number } {
  const rect = el.getBoundingClientRect();
  return { x: clientX - rect.left, y: clientY - rect.top };
}
