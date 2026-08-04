// Cooling unit placeholder art (design §6.2): a flat circle, styled by the
// same state palette as rack.ts's rounded rects.
import type { SceneEntity } from '../types';
import { styleForState } from './rack';

export function drawCoolingUnit(ctx: CanvasRenderingContext2D, entity: SceneEntity): void {
  const style = styleForState(entity.state);
  const radius = Math.min(entity.w, entity.h) / 2;
  const cx = entity.x + entity.w / 2;
  const cy = entity.y + entity.h / 2;

  ctx.save();
  ctx.fillStyle = style.fill;
  ctx.strokeStyle = style.stroke;
  ctx.lineWidth = style.lineWidth;
  ctx.setLineDash(style.dashed ? [4, 3] : []);
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}
