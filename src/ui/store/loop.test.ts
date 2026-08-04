import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DRIVE_INTERVAL_MS, startLoop } from './loop';
import type { GameStore } from './types';

// A minimal double satisfying the GameStore contract — the loop must only
// ever call tickOnce(); every other member fail-loud-throws so a mistaken
// call is caught immediately instead of silently succeeding.
function makeStoreDouble(): { store: GameStore; tickOnce: ReturnType<typeof vi.fn> } {
  const tickOnce = vi.fn();
  const unused = (): never => {
    throw new Error('startLoop must only call tickOnce()');
  };
  const store: GameStore = {
    getState: unused,
    dispatch: unused,
    tickOnce,
    subscribe: unused,
    replaceState: unused,
    enableActionLog: unused,
    disableActionLog: unused,
    getActionLog: unused,
    getDroppedActionCount: unused,
  };
  return { store, tickOnce };
}

describe('startLoop', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('fires exactly 1 tick across 3 driver firings at +0.4s (400ms) wall-clock each', () => {
    const { store, tickOnce } = makeStoreDouble();
    let current = 0;
    const loop = startLoop(store, () => current);

    current += 400;
    vi.advanceTimersByTime(DRIVE_INTERVAL_MS);
    current += 400;
    vi.advanceTimersByTime(DRIVE_INTERVAL_MS);
    current += 400;
    vi.advanceTimersByTime(DRIVE_INTERVAL_MS);

    expect(tickOnce).toHaveBeenCalledTimes(1);
    loop.stop();
  });

  it('fires exactly 5 ticks for a single +5s wall-clock jump across one driver firing', () => {
    const { store, tickOnce } = makeStoreDouble();
    let current = 0;
    const loop = startLoop(store, () => current);

    current += 5000;
    vi.advanceTimersByTime(DRIVE_INTERVAL_MS);

    expect(tickOnce).toHaveBeenCalledTimes(5);
    loop.stop();
  });

  it('carries a fractional-second remainder across firings instead of dropping it', () => {
    const { store, tickOnce } = makeStoreDouble();
    let current = 0;
    const loop = startLoop(store, () => current);

    current += 900; // 0.9s accumulated -> 0 ticks, 0.9s carried
    vi.advanceTimersByTime(DRIVE_INTERVAL_MS);
    current += 900; // 1.8s accumulated -> 1 tick, 0.8s carried
    vi.advanceTimersByTime(DRIVE_INTERVAL_MS);
    current += 900; // 1.7s accumulated -> 1 more tick, 0.7s carried
    vi.advanceTimersByTime(DRIVE_INTERVAL_MS);

    expect(tickOnce).toHaveBeenCalledTimes(2);
    loop.stop();
  });

  it('never uses the driver fire-count as the tick count: ten small firings and one big firing over equal elapsed wall-clock time agree', () => {
    const { store: storeA, tickOnce: tickOnceA } = makeStoreDouble();
    let currentA = 0;
    const loopA = startLoop(storeA, () => currentA);
    // 10 driver firings, +300ms wall-clock each = 3.0s total elapsed.
    for (let i = 0; i < 10; i++) {
      currentA += 300;
      vi.advanceTimersByTime(DRIVE_INTERVAL_MS);
    }
    loopA.stop();

    const { store: storeB, tickOnce: tickOnceB } = makeStoreDouble();
    let currentB = 0;
    const loopB = startLoop(storeB, () => currentB);
    // 1 driver firing, +3.0s wall-clock jump — same total elapsed time.
    currentB += 3000;
    vi.advanceTimersByTime(DRIVE_INTERVAL_MS);
    loopB.stop();

    expect(tickOnceA).toHaveBeenCalledTimes(3);
    expect(tickOnceB).toHaveBeenCalledTimes(3);
  });

  it('stop() clears the underlying interval — no pending timer, no further ticks even if wall-clock keeps advancing', () => {
    const { store, tickOnce } = makeStoreDouble();
    let current = 0;
    const loop = startLoop(store, () => current);

    current += 1000;
    vi.advanceTimersByTime(DRIVE_INTERVAL_MS);
    expect(tickOnce).toHaveBeenCalledTimes(1);

    loop.stop();
    expect(vi.getTimerCount()).toBe(0);

    current += 5000;
    vi.advanceTimersByTime(DRIVE_INTERVAL_MS * 3);
    expect(tickOnce).toHaveBeenCalledTimes(1); // unchanged — nothing left to fire
  });

  it('defaults `now` to performance.now when not provided', () => {
    const { store, tickOnce } = makeStoreDouble();
    const nowSpy = vi.spyOn(performance, 'now').mockReturnValue(0);
    const loop = startLoop(store);

    nowSpy.mockReturnValue(2500);
    vi.advanceTimersByTime(DRIVE_INTERVAL_MS);

    expect(tickOnce).toHaveBeenCalledTimes(2);
    loop.stop();
    nowSpy.mockRestore();
  });
});
