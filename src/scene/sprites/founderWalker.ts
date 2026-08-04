// Founder/staff placeholder art (design §6.2): a 4px dot with a 2-frame
// walk offset. Staff avatar animation is explicitly COSMETIC per design
// §6.2 ("the scene is strictly a *view* of sim state... animation is
// cosmetic interpolation") — there is no x/y-over-time field anywhere in
// GameState for staff (StaffMember, task-T3.1-brief.md, carries no
// position at all), so the walk frame is derived from wall-clock time
// here, not from sim state. buildScene() does not emit 'staff' entities
// yet (no positional data exists to source them from); this sprite exists
// so render()'s dispatch is complete for the full SceneEntity.kind union
// and ready for whichever task adds staff positioning.
import type { SceneEntity } from '../types';
import { SCENE_COLORS } from '../palette';

const DOT_DIAMETER = 4;
const WALK_FRAME_PERIOD_MS = 250;
const WALK_FRAME_OFFSET_PX = 1;

export function walkFrame(nowMs: number): 0 | 1 {
  return Math.floor(nowMs / WALK_FRAME_PERIOD_MS) % 2 === 0 ? 0 : 1;
}

export function drawFounderWalker(ctx: CanvasRenderingContext2D, entity: SceneEntity, nowMs: number): void {
  const frame = walkFrame(nowMs);
  const cx = entity.x + entity.w / 2 + (frame === 1 ? WALK_FRAME_OFFSET_PX : 0);
  const cy = entity.y + entity.h / 2;

  ctx.save();
  ctx.fillStyle = SCENE_COLORS.teal;
  ctx.beginPath();
  ctx.arc(cx, cy, DOT_DIAMETER / 2, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}
