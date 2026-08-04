import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GameState } from '@core/types';
import { createStore } from '@ui/store/GameStore';
import { buildTestState } from '@ui/testFixtures';

function makeMockAudioParam() {
  return {
    value: 0,
    setValueAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn(),
    exponentialRampToValueAtTime: vi.fn(),
  };
}

function makeMockAudioContext() {
  const createOscillatorSpy = vi.fn(() => ({
    type: 'sine',
    frequency: makeMockAudioParam(),
    connect: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
  }));
  const createGainSpy = vi.fn(() => ({
    gain: makeMockAudioParam(),
    connect: vi.fn(),
  }));
  class MockAudioContext {
    destination = {};
    currentTime = 0;
    createOscillator = createOscillatorSpy;
    createGain = createGainSpy;
    close = vi.fn();
  }
  return { MockAudioContext, createOscillatorSpy, createGainSpy };
}

// sfx.ts's armed/AudioContext state is a module-level singleton (by
// design — one audio context per app lifetime, same rationale as
// GameStore.ts's activeStore). vi.resetModules() + a dynamic re-import
// gives every test a genuinely fresh module instance instead of fighting
// test-execution order for "not yet armed" observability (same problem
// GameStore.noStore.test.ts solved by splitting into its own file — a
// fresh module instance per test is the more scalable fix here since
// EVERY test in this file needs "not yet armed" as its starting point).
async function freshSfx() {
  vi.resetModules();
  const { MockAudioContext, createOscillatorSpy, createGainSpy } = makeMockAudioContext();
  vi.stubGlobal('AudioContext', MockAudioContext);
  const sfx = await import('./sfx');
  return { sfx, createOscillatorSpy, createGainSpy };
}

function freshState(): GameState {
  return buildTestState();
}

describe('sfx arming', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('does not create an AudioContext just from armOnFirstGesture() — only after a real gesture', async () => {
    const { sfx } = await freshSfx();
    sfx.armOnFirstGesture();
    expect(sfx.isArmed()).toBe(false);
  });

  it('arms on the first pointerdown', async () => {
    const { sfx } = await freshSfx();
    sfx.armOnFirstGesture();

    document.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));

    expect(sfx.isArmed()).toBe(true);
  });

  it('arms on the first keydown', async () => {
    const { sfx } = await freshSfx();
    sfx.armOnFirstGesture();

    document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true }));

    expect(sfx.isArmed()).toBe(true);
  });

  it('only arms once — a second gesture does not construct a second AudioContext', async () => {
    const { sfx } = await freshSfx();
    sfx.armOnFirstGesture();

    document.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    document.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true }));

    expect(sfx.isArmed()).toBe(true); // still just armed, not re-armed/re-constructed (armOnFirstGesture's own listeners are {once:true})
  });

  it('the returned detach function removes the gesture listeners (leak-free)', async () => {
    const { sfx } = await freshSfx();
    const detach = sfx.armOnFirstGesture();

    detach();
    document.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));

    expect(sfx.isArmed()).toBe(false);
  });
});

describe('sfx cue playback gating', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('every cue is a silent no-op before arming (no oscillator created)', async () => {
    const { sfx, createOscillatorSpy } = await freshSfx();

    sfx.playRackPost();
    sfx.playMilestoneFanfare();
    sfx.playBreakerTrip();
    sfx.playWarningPing();
    sfx.playRepairComplete();
    sfx.playCashMilestone();
    sfx.playUiClick();
    sfx.playError();

    expect(createOscillatorSpy).not.toHaveBeenCalled();
  });

  it('plays a real cue (creates an oscillator) once armed', async () => {
    const { sfx, createOscillatorSpy } = await freshSfx();
    sfx.armOnFirstGesture();
    document.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));

    sfx.playUiClick();

    expect(createOscillatorSpy).toHaveBeenCalled();
  });
});

describe('subscribeSfx (milestone.reached wiring)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('does NOT play a cue when a milestone is reached before the first gesture', async () => {
    const { sfx, createOscillatorSpy } = await freshSfx();
    const store = createStore(freshState());
    sfx.subscribeSfx(store);

    const withMilestone: GameState = {
      ...store.getState(),
      progression: { ...store.getState().progression, milestones: { ...store.getState().progression.milestones, firstRackPost: 42 } },
    };
    store.replaceState(withMilestone);

    expect(sfx.isArmed()).toBe(false);
    expect(createOscillatorSpy).not.toHaveBeenCalled();
  });

  it('plays a cue when a milestone is reached AFTER the first gesture', async () => {
    const { sfx, createOscillatorSpy } = await freshSfx();
    sfx.armOnFirstGesture();
    document.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));

    const store = createStore(freshState());
    sfx.subscribeSfx(store);

    const withMilestone: GameState = {
      ...store.getState(),
      progression: { ...store.getState().progression, milestones: { ...store.getState().progression.milestones, firstRackPost: 42 } },
    };
    store.replaceState(withMilestone);

    expect(createOscillatorSpy).toHaveBeenCalled();
  });

  it('does not re-trigger a cue for a milestone that was already reached before subscribeSfx() ran', async () => {
    const { sfx, createOscillatorSpy } = await freshSfx();
    sfx.armOnFirstGesture();
    document.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));

    const state = freshState();
    const alreadyReached: GameState = {
      ...state,
      progression: { ...state.progression, milestones: { ...state.progression.milestones, firstRackPost: 10 } },
    };
    const store = createStore(alreadyReached);
    sfx.subscribeSfx(store);

    // A tick with nothing NEW reached — no cue.
    store.replaceState({ ...store.getState(), meta: { ...store.getState().meta, tick: 1 } });

    expect(createOscillatorSpy).not.toHaveBeenCalled();
  });

  it('the returned unsubscribe function stops future cue triggers', async () => {
    const { sfx, createOscillatorSpy } = await freshSfx();
    sfx.armOnFirstGesture();
    document.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));

    const store = createStore(freshState());
    const unsubscribe = sfx.subscribeSfx(store);
    unsubscribe();

    const withMilestone: GameState = {
      ...store.getState(),
      progression: { ...store.getState().progression, milestones: { ...store.getState().progression.milestones, firstRackPost: 42 } },
    };
    store.replaceState(withMilestone);

    expect(createOscillatorSpy).not.toHaveBeenCalled();
  });
});
