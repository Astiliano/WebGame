import { describe, expect, it, vi } from 'vitest';
import type { SceneEntity } from '../types';
import { drawFounderWalker, walkFrame } from './founderWalker';

describe('walkFrame', () => {
  it('alternates between 0 and 1 every 250ms', () => {
    expect(walkFrame(0)).toBe(0);
    expect(walkFrame(249)).toBe(0);
    expect(walkFrame(250)).toBe(1);
    expect(walkFrame(499)).toBe(1);
    expect(walkFrame(500)).toBe(0);
  });
});

describe('drawFounderWalker', () => {
  it('draws a single small arc (a dot), not a rounded rect', () => {
    const ctx = {
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      arc: vi.fn(),
      fill: vi.fn(),
      fillStyle: '',
    };
    const entity: SceneEntity = { id: 'staff-1', kind: 'staff', x: 10, y: 10, w: 4, h: 4, state: 'ok' };

    drawFounderWalker(ctx as unknown as CanvasRenderingContext2D, entity, 0);

    expect(ctx.arc).toHaveBeenCalledTimes(1);
    const [, , radius] = ctx.arc.mock.calls[0] as [number, number, number];
    expect(radius).toBe(2); // 4px diameter dot
  });

  it('offsets the x position between the two walk frames (cosmetic, not sim-state-driven)', () => {
    const ctx = { save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), arc: vi.fn(), fill: vi.fn(), fillStyle: '' };
    const entity: SceneEntity = { id: 'staff-1', kind: 'staff', x: 10, y: 10, w: 4, h: 4, state: 'ok' };

    drawFounderWalker(ctx as unknown as CanvasRenderingContext2D, entity, 0); // frame 0
    drawFounderWalker(ctx as unknown as CanvasRenderingContext2D, entity, 250); // frame 1

    const [frame0X] = ctx.arc.mock.calls[0] as [number, number, number];
    const [frame1X] = ctx.arc.mock.calls[1] as [number, number, number];
    expect(frame1X).not.toBe(frame0X);
  });
});
