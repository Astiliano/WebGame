import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Incident } from '@core/domains/incidents';
import { incidentId, siteId } from '@core/ids';
import type { GameState } from '@core/types';
import { createStore } from '@ui/store/GameStore';
import { buildTestState } from '@ui/testFixtures';

function fakeIncident(overrides: Partial<Incident> = {}): Incident {
  return {
    id: incidentId('incident-sfx-fixture-1'),
    kind: 'breaker.tripped',
    siteId: siteId('site-sfx-test'),
    refId: 'row-sfx-test-1',
    severity: 'warn',
    atTick: 0,
    status: 'active',
    snoozedUntil: null,
    resolvedAtTick: null,
    ...overrides,
  };
}

function makeMockAudioParam(): { value: number; setValueAtTime: ReturnType<typeof vi.fn>; linearRampToValueAtTime: ReturnType<typeof vi.fn>; exponentialRampToValueAtTime: ReturnType<typeof vi.fn> } {
  return {
    value: 0,
    setValueAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn(),
    exponentialRampToValueAtTime: vi.fn(),
  };
}

interface MockOscillatorNode {
  type: string;
  frequency: ReturnType<typeof makeMockAudioParam>;
  connect: ReturnType<typeof vi.fn>;
  start: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
}

function makeMockAudioContext(): {
  MockAudioContext: new () => unknown;
  createOscillatorSpy: ReturnType<typeof vi.fn>;
  createGainSpy: ReturnType<typeof vi.fn>;
  createdOscillators: MockOscillatorNode[];
} {
  // Tracked in a plainly-typed array (rather than read back off
  // `createOscillatorSpy.mock.results`) — vitest's MockResult union
  // includes a `MockResultThrow` branch typed `value: any`, which widens
  // `.mock.results[i].value` to `any` on access even though every call in
  // these tests actually returns (never throws); tracking our own array
  // inside the mock implementation sidesteps that entirely.
  const createdOscillators: MockOscillatorNode[] = [];
  const createOscillatorSpy = vi.fn(() => {
    const oscillator: MockOscillatorNode = {
      type: 'sine',
      frequency: makeMockAudioParam(),
      connect: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
    };
    createdOscillators.push(oscillator);
    return oscillator;
  });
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
  return { MockAudioContext, createOscillatorSpy, createGainSpy, createdOscillators };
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
  const { MockAudioContext, createOscillatorSpy, createGainSpy, createdOscillators } = makeMockAudioContext();
  vi.stubGlobal('AudioContext', MockAudioContext);
  const sfx = await import('./sfx');
  return { sfx, createOscillatorSpy, createGainSpy, createdOscillators };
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

    // A tick with nothing NEW reached — no cue. `progression` itself is
    // NOT respread here (only `meta` is), which is deliberate: it's the
    // no-op case where GameStore's shallow-equal-gated subscribe correctly
    // never even invokes the callback (progression.milestones is the exact
    // same reference as before) — the case below is what actually proves
    // the null->non-null diffing logic inside the callback.
    store.replaceState({ ...store.getState(), meta: { ...store.getState().meta, tick: 1 } });

    expect(createOscillatorSpy).not.toHaveBeenCalled();
  });

  // T6.8 review round 1, Minor: the test above only respreads `meta`, so
  // `progression` (and therefore `progression.milestones`) keeps the same
  // object reference — GameStore's subscribe() shallow-equal-gates on
  // that reference, so the callback never runs at all, and the assertion
  // passes vacuously (it would pass even if the null->non-null diffing
  // logic inside subscribeSfx's callback were broken or absent). This
  // test forces a REAL milestones change — a genuinely new `milestones`
  // object with a DIFFERENT milestone (firstMegawatt) newly reached,
  // while firstRackPost stays at its already-reached value — and asserts
  // by cue identity (oscillator count + exact frequencies) that only
  // firstMegawatt's cue (the generic 3-tone fanfare) fires, not a re-fire
  // of firstRackPost's cue (a 2-tone chime at a different frequency set).
  it('does not re-trigger the already-reached milestone\'s cue when a DIFFERENT milestone newly reaches', async () => {
    const { sfx, createOscillatorSpy, createdOscillators } = await freshSfx();
    sfx.armOnFirstGesture();
    document.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));

    const state = freshState();
    const alreadyReached: GameState = {
      ...state,
      progression: { ...state.progression, milestones: { ...state.progression.milestones, firstRackPost: 10 } },
    };
    const store = createStore(alreadyReached);
    sfx.subscribeSfx(store);

    const newMilestones = { ...store.getState().progression.milestones, firstMegawatt: 20 };
    store.replaceState({
      ...store.getState(),
      progression: { ...store.getState().progression, milestones: newMilestones },
    });

    // playMilestoneFanfare is exactly 3 tones (523.25/659.25/783.99Hz). If
    // firstRackPost's 2-tone chime (440/880Hz) had ALSO refired, this
    // would be 5 oscillators, not 3, and the frequency set below would
    // include 440/880.
    expect(createOscillatorSpy).toHaveBeenCalledTimes(3);
    const frequencies = createdOscillators.map((oscillator) => oscillator.frequency.value);
    expect(frequencies).toEqual([523.25, 659.25, 783.99]);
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

// I3 (contract-deltas.md SFX WIRING obligation): breaker trip via the
// incident feed — plays whenever a NEW 'breaker.tripped' incident id
// appears (not selectActiveIncidents: a reset-then-retripped row must
// sound again, and an already-resolved trip must still count as "seen"
// bookkeeping so it doesn't look unseen later).
describe('subscribeSfx (breaker-trip wiring)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('plays the breaker-trip cue when a NEW breaker.tripped incident appears in the feed', async () => {
    const { sfx, createOscillatorSpy, createdOscillators } = await freshSfx();
    sfx.armOnFirstGesture();
    document.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));

    const store = createStore(freshState());
    sfx.subscribeSfx(store);

    const tripped = fakeIncident({ id: incidentId('breaker.tripped-row-1-100') });
    store.replaceState({ ...store.getState(), incidents: { ...store.getState().incidents, feed: [tripped, ...store.getState().incidents.feed] } });

    // playBreakerTrip is a single 110Hz tone — distinguishes it from every
    // other cue (all multi-tone or a different frequency).
    expect(createOscillatorSpy).toHaveBeenCalledTimes(1);
    expect(createdOscillators[0]?.frequency.value).toBe(110);
  });

  it('does NOT play a cue when a breaker.tripped incident is already present before subscribeSfx() runs', async () => {
    const { sfx, createOscillatorSpy } = await freshSfx();
    sfx.armOnFirstGesture();
    document.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));

    const tripped = fakeIncident({ id: incidentId('breaker.tripped-row-1-100') });
    const state = freshState();
    const store = createStore({ ...state, incidents: { ...state.incidents, feed: [tripped] } });
    sfx.subscribeSfx(store);

    store.replaceState({ ...store.getState(), meta: { ...store.getState().meta, tick: 1 } });

    expect(createOscillatorSpy).not.toHaveBeenCalled();
  });

  it('does not re-trigger for an id already seen, even when the underlying feed array reference changes', async () => {
    const { sfx, createOscillatorSpy } = await freshSfx();
    sfx.armOnFirstGesture();
    document.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));

    const tripped = fakeIncident({ id: incidentId('breaker.tripped-row-1-100') });
    const store = createStore(freshState());
    sfx.subscribeSfx(store);
    store.replaceState({ ...store.getState(), incidents: { ...store.getState().incidents, feed: [tripped] } });
    expect(createOscillatorSpy).toHaveBeenCalledTimes(1); // the one real trip above

    // A genuinely different feed array (a new, unrelated incident kind
    // appended) — the breaker.tripped id SET is unchanged content-wise.
    const other = fakeIncident({ id: incidentId('rack.failed-rack-1-200'), kind: 'rack.failed', refId: 'rack-1' });
    store.replaceState({ ...store.getState(), incidents: { ...store.getState().incidents, feed: [other, tripped] } });

    expect(createOscillatorSpy).toHaveBeenCalledTimes(1); // still just the one — no re-trigger
  });

  it('the returned unsubscribe function stops future breaker-trip triggers', async () => {
    const { sfx, createOscillatorSpy } = await freshSfx();
    sfx.armOnFirstGesture();
    document.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));

    const store = createStore(freshState());
    const unsubscribe = sfx.subscribeSfx(store);
    unsubscribe();

    const tripped = fakeIncident({ id: incidentId('breaker.tripped-row-1-100') });
    store.replaceState({ ...store.getState(), incidents: { ...store.getState().incidents, feed: [tripped] } });

    expect(createOscillatorSpy).not.toHaveBeenCalled();
  });
});

// I3 (contract-deltas.md SFX WIRING obligation): repair-complete via
// assets.lifetimeAggregates.repairs — the only field both
// assets.rackRepaired and assets.coolingUnitRepaired increment (by
// exactly 1 each), so an increase is an unambiguous "a repair just
// completed" signal regardless of which asset kind it was.
describe('subscribeSfx (repair-complete wiring)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('plays the repair-complete cue when assets.lifetimeAggregates.repairs increases', async () => {
    const { sfx, createOscillatorSpy, createdOscillators } = await freshSfx();
    sfx.armOnFirstGesture();
    document.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));

    const store = createStore(freshState());
    sfx.subscribeSfx(store);

    const assets = store.getState().assets;
    store.replaceState({ ...store.getState(), assets: { ...assets, lifetimeAggregates: { ...assets.lifetimeAggregates, repairs: assets.lifetimeAggregates.repairs + 1 } } });

    // playRepairComplete is exactly 2 tones (523.25/659.25Hz).
    expect(createOscillatorSpy).toHaveBeenCalledTimes(2);
    expect(createdOscillators.map((o) => o.frequency.value)).toEqual([523.25, 659.25]);
  });

  it('does NOT play a cue when a different lifetimeAggregates field changes (maintenances, not repairs)', async () => {
    const { sfx, createOscillatorSpy } = await freshSfx();
    sfx.armOnFirstGesture();
    document.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));

    const store = createStore(freshState());
    sfx.subscribeSfx(store);

    const assets = store.getState().assets;
    store.replaceState({
      ...store.getState(),
      assets: { ...assets, lifetimeAggregates: { ...assets.lifetimeAggregates, maintenances: assets.lifetimeAggregates.maintenances + 1 } },
    });

    expect(createOscillatorSpy).not.toHaveBeenCalled();
  });

  it('the returned unsubscribe function stops future repair-complete triggers', async () => {
    const { sfx, createOscillatorSpy } = await freshSfx();
    sfx.armOnFirstGesture();
    document.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));

    const store = createStore(freshState());
    const unsubscribe = sfx.subscribeSfx(store);
    unsubscribe();

    const assets = store.getState().assets;
    store.replaceState({ ...store.getState(), assets: { ...assets, lifetimeAggregates: { ...assets.lifetimeAggregates, repairs: assets.lifetimeAggregates.repairs + 1 } } });

    expect(createOscillatorSpy).not.toHaveBeenCalled();
  });
});
