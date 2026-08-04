// Boot sequence tests (task-I3-brief.md) — exercises `boot()` from
// ../main.tsx end-to-end against a fake localStorage + injectable
// clock/seed, asserting on the returned store's real state and the
// rendered DOM. Each panel's own detailed behavior stays owned by its own
// *.test.tsx file; this file only proves the boot ORCHESTRATION (storage
// load/fresh-state branch, catch-up wiring, away-report gating, autosave,
// visibilitychange) is wired correctly end to end.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'preact/test-utils';
import { BALANCE } from '@core/balance';
import { initialGameState } from '@core/new-game';
import * as saveModule from '@core/save';
import { recordLastSeen, saveToStorage } from '@core/save';
import { boot } from '../main';

function fakeStorage(): { getItem: (k: string) => string | null; setItem: (k: string, v: string) => void; removeItem: (k: string) => void } {
  const store = new Map<string, string>();
  return {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => {
      store.set(k, v);
    },
    removeItem: (k) => {
      store.delete(k);
    },
  };
}

function setVisibility(state: DocumentVisibilityState): void {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
}

describe('boot()', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
    setVisibility('visible');
  });

  it('a fresh boot (no stored save, no prior lastSeen) creates the design §2 tutorial state at tick 0', () => {
    vi.stubGlobal('localStorage', fakeStorage());
    const root = document.createElement('div');

    const handle = boot(root, { nowMs: () => 1_000_000, loopNow: () => 0, newGameSeed: () => 'fresh-boot-seed' });

    const state = handle.store.getState();
    expect(state.meta.seed).toBe('fresh-boot-seed');
    expect(state.meta.tick).toBe(0); // no elapsed time to catch up on a genuinely first-ever boot
    expect(Object.keys(state.assets.racks)).toHaveLength(1); // exactly 1 free starter AC1 rack
    expect(Object.keys(state.contracts.board)).toHaveLength(1); // starter CPU-inference offer, unaccepted
    expect(state.contracts.active).toEqual({});
    const trial = Object.values(state.verdigris.perSite)[0]?.trial;
    expect(trial).toEqual({ remainingTicks: BALANCE.trialEv2DurationTicks });
    expect(state.economy.cashCents).toBe(BALANCE.startingCashCents);

    // No away report on a brand new game.
    expect(root.querySelector('[data-testid="severity-headline"]')).toBeNull();
    // The shell itself mounted.
    expect(root.querySelector('[aria-label="Site navigation"]')).toBeTruthy();

    handle.stop();
  });

  it('persists the fresh state + a lastSeen marker immediately on boot', () => {
    vi.stubGlobal('localStorage', fakeStorage());
    const root = document.createElement('div');

    const handle = boot(root, { nowMs: () => 5_000, loopNow: () => 0 });

    expect(saveModule.loadFromStorage()).toEqual(handle.store.getState());
    expect(saveModule.readLastSeenMs()).toBe(5_000);

    handle.stop();
  });

  it('a stored save with a 2h elapsed wall-clock delta shows the away report modal', () => {
    vi.stubGlobal('localStorage', fakeStorage());
    const savedState = initialGameState('preexisting-save');
    saveToStorage(savedState);
    const bootMs = 2_000_000_000;
    const twoHoursMs = 2 * 60 * 60 * 1000;
    recordLastSeen(bootMs - twoHoursMs);

    const root = document.createElement('div');
    const handle = boot(root, { nowMs: () => bootMs, loopNow: () => 0 });

    expect(handle.store.getState().meta.tick).toBeGreaterThan(0); // caught up
    expect(root.querySelector('[data-testid="severity-headline"]')).toBeTruthy();
    expect(root.querySelector('[data-testid="away-duration"]')).toBeTruthy();

    handle.stop();
  });

  it('a stored save with a small (<60s) elapsed delta does NOT show the away report modal', () => {
    vi.stubGlobal('localStorage', fakeStorage());
    saveToStorage(initialGameState('preexisting-save-2'));
    const bootMs = 1_000_000;
    recordLastSeen(bootMs - 30_000); // 30s ago

    const root = document.createElement('div');
    const handle = boot(root, { nowMs: () => bootMs, loopNow: () => 0 });

    expect(root.querySelector('[data-testid="severity-headline"]')).toBeNull();

    handle.stop();
  });

  it('visibilitychange hidden -> visible routes through the same catch-up path as boot (design §3.2)', () => {
    vi.stubGlobal('localStorage', fakeStorage());
    const root = document.createElement('div');
    let currentMs = 1_000_000;
    const handle = boot(root, { nowMs: () => currentMs, loopNow: () => 0 });

    const tickBefore = handle.store.getState().meta.tick;

    setVisibility('hidden');
    document.dispatchEvent(new Event('visibilitychange'));

    currentMs += 2 * 60 * 60 * 1000; // +2h while backgrounded
    setVisibility('visible');
    // act(): showAwayReport() (App.tsx) calls a Preact setState from inside
    // a plain DOM event listener, outside Preact's own event dispatch — its
    // resulting re-render is batched (debounceRendering), so it must be
    // flushed before the DOM assertions below see it. The callback here is
    // synchronous, so act() flushes before returning — void, not await.
    void act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    const tickAfter = handle.store.getState().meta.tick;
    // A real catch-up ran — thousands of ticks' worth for a 2h gap, not a
    // handful (the exact count depends on the offline-accrual rate curve,
    // not this test's concern; a big unmistakable jump is what proves the
    // wiring, not new-game.test.ts's job of proving catchUp's own math).
    expect(tickAfter - tickBefore).toBeGreaterThan(1_000);

    // Regression (whole-branch review fix-wave item): an already-open tab
    // returning from a >60s background gap must show the SAME away report
    // modal a fresh reload would — not just fast-forward state silently.
    // Previously handleVisibilityChange discarded catchUp()'s `report`.
    expect(root.querySelector('[data-testid="severity-headline"]')).toBeTruthy();
    expect(root.querySelector('[data-testid="away-duration"]')).toBeTruthy();

    // Dismissing the tab-return modal works exactly like the boot-time one.
    const closeButton = root.querySelector<HTMLButtonElement>('[data-testid="away-report-close"]');
    expect(closeButton).toBeTruthy();
    if (closeButton) {
      void act(() => {
        closeButton.click();
      });
    }
    expect(root.querySelector('[data-testid="severity-headline"]')).toBeNull();

    handle.stop();
  });

  it('visibilitychange hidden -> visible with a <60s gap does NOT show the away report modal', () => {
    vi.stubGlobal('localStorage', fakeStorage());
    const root = document.createElement('div');
    let currentMs = 1_000_000;
    const handle = boot(root, { nowMs: () => currentMs, loopNow: () => 0 });

    setVisibility('hidden');
    document.dispatchEvent(new Event('visibilitychange'));

    currentMs += 30_000; // +30s while backgrounded — under the 60s threshold
    setVisibility('visible');
    // act(): same reasoning as the positive test above — flush the
    // Preact setState the 'visible' handler may trigger before asserting.
    void act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    expect(root.querySelector('[data-testid="severity-headline"]')).toBeNull();

    handle.stop();
  });

  it('visibilitychange -> hidden saves and stamps lastSeen (in case the tab never comes back)', () => {
    vi.stubGlobal('localStorage', fakeStorage());
    const root = document.createElement('div');
    let currentMs = 1_000_000;
    const handle = boot(root, { nowMs: () => currentMs, loopNow: () => 0 });

    currentMs = 1_500_000;
    setVisibility('hidden');
    document.dispatchEvent(new Event('visibilitychange'));

    expect(saveModule.readLastSeenMs()).toBe(1_500_000);
    expect(saveModule.loadFromStorage()).toEqual(handle.store.getState());

    handle.stop();
  });

  it('pagehide saves and stamps lastSeen', () => {
    vi.stubGlobal('localStorage', fakeStorage());
    const root = document.createElement('div');
    let currentMs = 1_000_000;
    const handle = boot(root, { nowMs: () => currentMs, loopNow: () => 0 });

    currentMs = 1_900_000;
    window.dispatchEvent(new Event('pagehide'));

    expect(saveModule.readLastSeenMs()).toBe(1_900_000);
    expect(saveModule.loadFromStorage()).toEqual(handle.store.getState());

    handle.stop();
  });

  it('autosaves on the configured interval (fake timers)', () => {
    vi.useFakeTimers();
    vi.stubGlobal('localStorage', fakeStorage());
    const saveSpy = vi.spyOn(saveModule, 'saveToStorage');
    const root = document.createElement('div');

    const handle = boot(root, { nowMs: () => 0, loopNow: () => 0, autosaveIntervalMs: 5_000 });
    const callsAfterBoot = saveSpy.mock.calls.length; // boot() itself autosaves once immediately

    vi.advanceTimersByTime(5_000);
    expect(saveSpy.mock.calls.length).toBe(callsAfterBoot + 1);

    vi.advanceTimersByTime(5_000);
    expect(saveSpy.mock.calls.length).toBe(callsAfterBoot + 2);

    handle.stop();
  });

  it('stop() clears the autosave interval — no further autosaves after stopping', () => {
    vi.useFakeTimers();
    vi.stubGlobal('localStorage', fakeStorage());
    const saveSpy = vi.spyOn(saveModule, 'saveToStorage');
    const root = document.createElement('div');

    const handle = boot(root, { nowMs: () => 0, loopNow: () => 0, autosaveIntervalMs: 5_000 });
    handle.stop();
    const callsAfterStop = saveSpy.mock.calls.length;

    vi.advanceTimersByTime(20_000);

    expect(saveSpy.mock.calls.length).toBe(callsAfterStop);
  });

  it('stop() removes the visibilitychange/pagehide listeners — no catch-up or save fires afterward', () => {
    vi.stubGlobal('localStorage', fakeStorage());
    const root = document.createElement('div');
    let currentMs = 1_000_000;
    const handle = boot(root, { nowMs: () => currentMs, loopNow: () => 0 });
    const tickAtStop = handle.store.getState().meta.tick;

    handle.stop();

    currentMs = 10_000_000;
    setVisibility('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    setVisibility('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('pagehide'));

    expect(handle.store.getState().meta.tick).toBe(tickAtStop);
  });
});
