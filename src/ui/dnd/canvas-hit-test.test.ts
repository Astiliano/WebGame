import { describe, expect, it } from 'vitest';
import type { SceneEntity } from '@scene/renderer';
import { hitTest, toCanvasCoords } from './canvas-hit-test';

function box(id: string, x: number, y: number, w: number, h: number): SceneEntity {
  return { id, kind: 'rack', x, y, w, h, state: 'ok' };
}

describe('hitTest', () => {
  it('returns the entity whose box contains the point', () => {
    const entities = [box('a', 0, 0, 40, 40), box('b', 100, 100, 40, 40)];
    expect(hitTest(entities, 20, 20)?.id).toBe('a');
    expect(hitTest(entities, 120, 120)?.id).toBe('b');
  });

  it('returns null when the point is outside every box', () => {
    const entities = [box('a', 0, 0, 40, 40)];
    expect(hitTest(entities, 50, 50)).toBeNull();
  });

  it('treats the box edges as inclusive', () => {
    const entities = [box('a', 10, 10, 40, 40)];
    expect(hitTest(entities, 10, 10)?.id).toBe('a'); // top-left corner
    expect(hitTest(entities, 50, 50)?.id).toBe('a'); // bottom-right corner
    expect(hitTest(entities, 9, 10)).toBeNull(); // just outside the left edge
    expect(hitTest(entities, 51, 50)).toBeNull(); // just outside the right edge
  });

  it('resolves overlapping boxes to the LATER entity in the array (top of z-order)', () => {
    const entities = [box('under', 0, 0, 50, 50), box('over', 0, 0, 50, 50)];
    expect(hitTest(entities, 25, 25)?.id).toBe('over');

    // Same two boxes, draw order reversed -> the winner flips too, proving
    // it's array position (z-order) deciding, not id or insertion history.
    const reversed = [box('over', 0, 0, 50, 50), box('under', 0, 0, 50, 50)];
    expect(hitTest(reversed, 25, 25)?.id).toBe('under');
  });

  it('returns null for an empty entity list', () => {
    expect(hitTest([], 0, 0)).toBeNull();
  });
});

describe('toCanvasCoords', () => {
  it('converts client coordinates to element-local coordinates using getBoundingClientRect', () => {
    const el = document.createElement('div');
    el.getBoundingClientRect = () => ({ left: 100, top: 50, right: 300, bottom: 250, width: 200, height: 200, x: 100, y: 50, toJSON: () => '' });

    expect(toCanvasCoords(el, 150, 80)).toEqual({ x: 50, y: 30 });
    expect(toCanvasCoords(el, 100, 50)).toEqual({ x: 0, y: 0 });
  });
});
