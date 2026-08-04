// Fixed-timestep accumulator, decoupled from requestAnimationFrame (design
// §3.1, task-T6.1-brief.md). Deliberately NOT rAF-driven: rAF stops firing
// while a tab is hidden/backgrounded, which would halt sim time in a game
// whose whole premise is that time keeps passing while backgrounded.
// setInterval is used purely as a *driver* that periodically asks "how much
// wall-clock time actually passed?" via the injected `now()` — the tick
// count is derived ONLY from that measured delta, never from how many times
// the driver itself fired (browsers throttle/coalesce background-tab
// intervals, so firings and elapsed time are not the same thing).
import type { GameStore } from './types';

// Real-world cadence the internal driver runs at. Exported so tests can
// advance fake timers by exactly this amount per simulated "call" — it is
// not part of startLoop's public contract and callers should not rely on
// tick delivery being synchronized to it.
export const DRIVE_INTERVAL_MS = 250;

export function startLoop(store: GameStore, now: () => number = () => performance.now()): { stop(): void } {
  let lastMs = now();
  // Accumulator is kept in whole milliseconds (integer deltas in, integer
  // ticks-worth subtracted out) rather than fractional seconds, so repeated
  // firings never compound floating-point drift into the carried remainder.
  let accumulatedMs = 0;

  const handle = setInterval(() => {
    const currentMs = now();
    accumulatedMs += currentMs - lastMs;
    lastMs = currentMs;

    const wholeTicks = Math.floor(accumulatedMs / 1000);
    if (wholeTicks > 0) {
      accumulatedMs -= wholeTicks * 1000;
      for (let i = 0; i < wholeTicks; i++) {
        store.tickOnce();
      }
    }
  }, DRIVE_INTERVAL_MS);

  return {
    stop(): void {
      clearInterval(handle);
    },
  };
}
