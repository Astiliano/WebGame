import { afterEach, describe, expect, it, vi } from 'vitest';
import { attachDrag } from './pointer-drag';

let cleanup: (() => void) | null = null;

afterEach(() => {
  cleanup?.();
  cleanup = null;
});

function pointerEvent(type: string, x: number, y: number, opts: { button?: number; pointerId?: number } = {}): PointerEvent {
  return new PointerEvent(type, {
    clientX: x,
    clientY: y,
    button: opts.button ?? 0,
    pointerId: opts.pointerId ?? 1,
    bubbles: true,
    cancelable: true,
  });
}

function makeHandlers() {
  return { onStart: vi.fn(), onMove: vi.fn(), onDrop: vi.fn(), onCancel: vi.fn() };
}

describe('attachDrag', () => {
  it('never starts for movement below the threshold', () => {
    const el = document.createElement('div');
    const handlers = makeHandlers();
    cleanup = attachDrag(el, { threshold: 8, ...handlers });

    el.dispatchEvent(pointerEvent('pointerdown', 0, 0));
    window.dispatchEvent(pointerEvent('pointermove', 3, 4)); // distance 5 < 8
    window.dispatchEvent(pointerEvent('pointerup', 3, 4));

    expect(handlers.onStart).not.toHaveBeenCalled();
    expect(handlers.onMove).not.toHaveBeenCalled();
    expect(handlers.onDrop).not.toHaveBeenCalled();
  });

  it('starts once movement reaches the threshold, then reports subsequent moves', () => {
    const el = document.createElement('div');
    const handlers = makeHandlers();
    cleanup = attachDrag(el, { threshold: 8, ...handlers });

    el.dispatchEvent(pointerEvent('pointerdown', 0, 0));
    window.dispatchEvent(pointerEvent('pointermove', 10, 0)); // distance 10 >= 8 -> starts
    expect(handlers.onStart).toHaveBeenCalledTimes(1);
    expect(handlers.onStart).toHaveBeenCalledWith({ clientX: 10, clientY: 0 });

    window.dispatchEvent(pointerEvent('pointermove', 20, 0));
    expect(handlers.onMove).toHaveBeenCalledTimes(1);
    expect(handlers.onMove).toHaveBeenCalledWith({ clientX: 20, clientY: 0 });
  });

  it('defaults the threshold to 8px', () => {
    const el = document.createElement('div');
    const handlers = makeHandlers();
    cleanup = attachDrag(el, handlers); // no threshold passed

    el.dispatchEvent(pointerEvent('pointerdown', 0, 0));
    window.dispatchEvent(pointerEvent('pointermove', 7, 0));
    expect(handlers.onStart).not.toHaveBeenCalled();

    window.dispatchEvent(pointerEvent('pointermove', 8, 0));
    expect(handlers.onStart).toHaveBeenCalledTimes(1);
  });

  it('fires onDrop with the release point once a drag was started', () => {
    const el = document.createElement('div');
    const handlers = makeHandlers();
    cleanup = attachDrag(el, { threshold: 8, ...handlers });

    el.dispatchEvent(pointerEvent('pointerdown', 0, 0));
    window.dispatchEvent(pointerEvent('pointermove', 10, 0));
    window.dispatchEvent(pointerEvent('pointerup', 15, 5));

    expect(handlers.onDrop).toHaveBeenCalledTimes(1);
    expect(handlers.onDrop).toHaveBeenCalledWith({ clientX: 15, clientY: 5 });
  });

  it('does not fire onDrop for a release that never crossed the threshold (a plain click)', () => {
    const el = document.createElement('div');
    const handlers = makeHandlers();
    cleanup = attachDrag(el, { threshold: 8, ...handlers });

    el.dispatchEvent(pointerEvent('pointerdown', 0, 0));
    window.dispatchEvent(pointerEvent('pointerup', 1, 1));

    expect(handlers.onDrop).not.toHaveBeenCalled();
    expect(handlers.onCancel).not.toHaveBeenCalled();
  });

  it('ESC cancels an in-progress drag and stops further moves from firing', () => {
    const el = document.createElement('div');
    const handlers = makeHandlers();
    cleanup = attachDrag(el, { threshold: 8, ...handlers });

    el.dispatchEvent(pointerEvent('pointerdown', 0, 0));
    window.dispatchEvent(pointerEvent('pointermove', 10, 0));
    expect(handlers.onStart).toHaveBeenCalledTimes(1);

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(handlers.onCancel).toHaveBeenCalledTimes(1);

    window.dispatchEvent(pointerEvent('pointermove', 20, 0));
    window.dispatchEvent(pointerEvent('pointerup', 20, 0));
    expect(handlers.onMove).not.toHaveBeenCalled();
    expect(handlers.onDrop).not.toHaveBeenCalled();
  });

  it('right-click (contextmenu) cancels an in-progress drag', () => {
    const el = document.createElement('div');
    const handlers = makeHandlers();
    cleanup = attachDrag(el, { threshold: 8, ...handlers });

    el.dispatchEvent(pointerEvent('pointerdown', 0, 0));
    window.dispatchEvent(pointerEvent('pointermove', 10, 0));
    expect(handlers.onStart).toHaveBeenCalledTimes(1);

    window.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    expect(handlers.onCancel).toHaveBeenCalledTimes(1);

    window.dispatchEvent(pointerEvent('pointerup', 20, 0));
    expect(handlers.onDrop).not.toHaveBeenCalled();
  });

  it('ESC before the threshold is crossed is a no-op (nothing to cancel)', () => {
    const el = document.createElement('div');
    const handlers = makeHandlers();
    cleanup = attachDrag(el, { threshold: 8, ...handlers });

    el.dispatchEvent(pointerEvent('pointerdown', 0, 0));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

    expect(handlers.onCancel).not.toHaveBeenCalled();
  });

  it('ignores non-primary buttons on pointerdown (no gesture starts)', () => {
    const el = document.createElement('div');
    const handlers = makeHandlers();
    cleanup = attachDrag(el, { threshold: 8, ...handlers });

    el.dispatchEvent(pointerEvent('pointerdown', 0, 0, { button: 2 }));
    window.dispatchEvent(pointerEvent('pointermove', 20, 0));

    expect(handlers.onStart).not.toHaveBeenCalled();
  });

  it('the returned teardown function removes all listeners (leak-free)', () => {
    const el = document.createElement('div');
    const handlers = makeHandlers();
    const teardown = attachDrag(el, { threshold: 8, ...handlers });

    el.dispatchEvent(pointerEvent('pointerdown', 0, 0));
    window.dispatchEvent(pointerEvent('pointermove', 10, 0));
    expect(handlers.onStart).toHaveBeenCalledTimes(1);

    teardown();

    // Further events on window (mid-drag) and a fresh pointerdown on el must
    // both be no-ops post-teardown.
    window.dispatchEvent(pointerEvent('pointermove', 20, 0));
    window.dispatchEvent(pointerEvent('pointerup', 20, 0));
    el.dispatchEvent(pointerEvent('pointerdown', 0, 0));
    window.dispatchEvent(pointerEvent('pointermove', 30, 0));

    expect(handlers.onMove).not.toHaveBeenCalled();
    expect(handlers.onDrop).not.toHaveBeenCalled();
  });
});
