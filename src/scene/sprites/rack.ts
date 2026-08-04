// Rack/slot placeholder art (design §6.2): a flat rounded rect. Used for
// both 'rack' (occupied slot) and 'slot' (empty, available bay) scene
// entities — same primitive shape, styled by state (ok/warn/alert/
// offline/selected/dropTarget, see palette.ts + renderer.ts's styleFor).
import type { SceneEntity } from '../types';
import { SCENE_COLORS } from '../palette';

const CORNER_RADIUS = 4;

export interface EntityStyle {
  fill: string;
  stroke: string;
  lineWidth: number;
  dashed: boolean;
}

export function styleForState(state: SceneEntity['state']): EntityStyle {
  switch (state) {
    case 'ok':
      return { fill: SCENE_COLORS.surface2, stroke: SCENE_COLORS.teal, lineWidth: 1, dashed: false };
    case 'warn':
      return { fill: SCENE_COLORS.surface2, stroke: SCENE_COLORS.financial, lineWidth: 2, dashed: false };
    case 'alert':
      return { fill: SCENE_COLORS.surface2, stroke: SCENE_COLORS.alert, lineWidth: 2, dashed: false };
    case 'offline':
      return { fill: SCENE_COLORS.surface1, stroke: SCENE_COLORS.border, lineWidth: 1, dashed: false };
    case 'selected':
      return { fill: SCENE_COLORS.surface2, stroke: SCENE_COLORS.teal, lineWidth: 3, dashed: false };
    case 'dropTarget':
      return { fill: SCENE_COLORS.surface2, stroke: SCENE_COLORS.teal, lineWidth: 2, dashed: true };
  }
}

export function drawRackSlot(ctx: CanvasRenderingContext2D, entity: SceneEntity): void {
  const style = styleForState(entity.state);
  ctx.save();
  ctx.fillStyle = style.fill;
  ctx.strokeStyle = style.stroke;
  ctx.lineWidth = style.lineWidth;
  ctx.setLineDash(style.dashed ? [4, 3] : []);
  ctx.beginPath();
  ctx.roundRect(entity.x, entity.y, entity.w, entity.h, CORNER_RADIUS);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}
