// Tiny WebAudio SFX manager (design §8.2 module layout: "mutable, off by
// default until first gesture"; task-T6.8-brief.md). 8 synthesized cues —
// oscillator + gain-envelope synthesis only, no audio asset files (stays
// out of the 200KB JS gzip bundle budget entirely). No AudioContext is
// ever constructed until a real user gesture fires (browsers refuse to
// start one before a gesture anyway, and design explicitly calls this
// out) — armOnFirstGesture() attaches a one-time document-level
// pointerdown/keydown listener; every cue function is a silent no-op
// until that fires.
//
// subscribeSfx(store) wires every state-detectable cue trigger:
// milestone.reached (T6.8), plus breaker-trip (via the incident feed) and
// repair-complete (via assets' lifetime repair counter), both added by
// I3 (contract-deltas.md's SFX WIRING obligation). ui-click is wired
// directly at its call sites (SitePanel/ScreenRouter/RightRail's own
// onClick handlers — no state transition to diff, it's a direct user
// action) and error at SettingsPanel's import-failure catch — neither
// needs a subscription. Actual mounting (calling armOnFirstGesture() and
// subscribeSfx(store) during boot) is main.tsx's boot()'s job — this
// module only builds the mechanisms, tested in isolation against a
// mocked AudioContext (jsdom has no real Web Audio API).
import type { MilestoneKind } from '@core/domain-types';
import type { GameState } from '@core/types';
import type { GameStore } from '@ui/store/GameStore';

// --- Arming --------------------------------------------------------------

let audioContext: AudioContext | null = null;

export function isArmed(): boolean {
  return audioContext !== null;
}

function arm(): void {
  audioContext ??= new AudioContext();
}

export function armOnFirstGesture(target: Document = document): () => void {
  const onGesture = (): void => {
    arm();
    detach();
  };
  const detach = (): void => {
    target.removeEventListener('pointerdown', onGesture);
    target.removeEventListener('keydown', onGesture);
  };
  target.addEventListener('pointerdown', onGesture, { once: true });
  target.addEventListener('keydown', onGesture, { once: true });
  return detach;
}

// --- Synthesis -------------------------------------------------------------

interface ToneStep {
  freq: number;
  startOffsetSec: number;
  durationSec: number;
  type?: OscillatorType;
  peakGain?: number;
}

// Short attack/decay envelope per tone step — exponential ramps (the
// standard WebAudio anti-click technique; a linear ramp to/through 0 can
// pop). Silent no-op before arming.
function playTones(steps: readonly ToneStep[]): void {
  if (audioContext === null) return;
  const ctx = audioContext;
  const now = ctx.currentTime;

  for (const step of steps) {
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();
    oscillator.type = step.type ?? 'sine';
    oscillator.frequency.value = step.freq;

    const startAt = now + step.startOffsetSec;
    const endAt = startAt + step.durationSec;
    const peak = step.peakGain ?? 0.2;
    const attackEnd = startAt + Math.min(0.02, step.durationSec / 4);

    gain.gain.setValueAtTime(0.0001, startAt);
    gain.gain.exponentialRampToValueAtTime(peak, attackEnd);
    gain.gain.exponentialRampToValueAtTime(0.0001, endAt);

    oscillator.connect(gain);
    gain.connect(ctx.destination);
    oscillator.start(startAt);
    oscillator.stop(endAt + 0.02);
  }
}

// --- The 6-8 cue budget (design §2/§8.2) ------------------------------------

export function playRackPost(): void {
  playTones([
    { freq: 440, startOffsetSec: 0, durationSec: 0.08, type: 'sine' },
    { freq: 880, startOffsetSec: 0.08, durationSec: 0.12, type: 'sine' },
  ]);
}

export function playMilestoneFanfare(): void {
  playTones([
    { freq: 523.25, startOffsetSec: 0, durationSec: 0.1, type: 'triangle' },
    { freq: 659.25, startOffsetSec: 0.1, durationSec: 0.1, type: 'triangle' },
    { freq: 783.99, startOffsetSec: 0.2, durationSec: 0.25, type: 'triangle' },
  ]);
}

export function playBreakerTrip(): void {
  playTones([{ freq: 110, startOffsetSec: 0, durationSec: 0.2, type: 'square', peakGain: 0.25 }]);
}

export function playWarningPing(): void {
  playTones([{ freq: 660, startOffsetSec: 0, durationSec: 0.1, type: 'sine', peakGain: 0.15 }]);
}

export function playRepairComplete(): void {
  playTones([
    { freq: 523.25, startOffsetSec: 0, durationSec: 0.08, type: 'sine' },
    { freq: 659.25, startOffsetSec: 0.08, durationSec: 0.12, type: 'sine' },
  ]);
}

export function playCashMilestone(): void {
  playTones([
    { freq: 1046.5, startOffsetSec: 0, durationSec: 0.06, type: 'sine' },
    { freq: 1318.5, startOffsetSec: 0.06, durationSec: 0.1, type: 'sine' },
  ]);
}

// Subtle — short duration, low peak gain (design's own "ui-click
// (subtle)" naming).
export function playUiClick(): void {
  playTones([{ freq: 1000, startOffsetSec: 0, durationSec: 0.02, type: 'sine', peakGain: 0.05 }]);
}

export function playError(): void {
  playTones([{ freq: 220, startOffsetSec: 0, durationSec: 0.25, type: 'sawtooth', peakGain: 0.2 }]);
}

// --- milestone.reached wiring ------------------------------------------------

function selectMilestones(s: GameState): GameState['progression']['milestones'] {
  return s.progression.milestones;
}

function cueForMilestone(kind: MilestoneKind): () => void {
  if (kind === 'firstRackPost') return playRackPost;
  if (kind === 'firstMillionMonth') return playCashMilestone;
  return playMilestoneFanfare; // every other milestone shares the generic fanfare (design's "milestone fanfare" cue)
}

// Subscribes to progression.milestones and plays a cue for every kind
// that transitions null -> non-null (a "just reached" edge), never
// re-firing for one already reached as of the subscribe() call. Returns
// an unsubscribe function (leak-free, same contract as GameStore's own
// subscribe()).
function subscribeMilestoneSfx(store: GameStore): () => void {
  let previous = selectMilestones(store.getState());

  return store.subscribe(selectMilestones, (milestones) => {
    for (const kind of Object.keys(milestones) as MilestoneKind[]) {
      if (previous[kind] === null && milestones[kind] !== null) {
        cueForMilestone(kind)();
      }
    }
    previous = milestones;
  });
}

// --- breaker-trip wiring (I3, contract-deltas.md "SFX WIRING") -------------

// Every 'breaker.tripped' incident id ever recorded (any status) — not
// selectActiveIncidents, deliberately: the cue is "a trip JUST happened",
// a discrete moment, not a level condition — an already-reset breaker
// (status resolved/acknowledged) must not be excluded from "already seen"
// bookkeeping, or resetting and re-tripping the SAME row would look like
// nothing had ever tripped there before.
function selectBreakerTrippedIncidentIds(s: GameState): string[] {
  return s.incidents.feed
    .filter((incident) => incident.kind === 'breaker.tripped')
    .map((incident) => incident.id)
    .sort();
}

// Plays the cue whenever a breaker.tripped incident id appears that wasn't
// present in the previous snapshot — same "diff against last-seen" shape
// subscribeMilestoneSfx uses, generalized to a SET (ids) rather than a
// per-key null/non-null record, since incidents accumulate rather than
// having one slot per kind.
function subscribeBreakerTripSfx(store: GameStore): () => void {
  let previousIds = new Set(selectBreakerTrippedIncidentIds(store.getState()));

  return store.subscribe(selectBreakerTrippedIncidentIds, (ids) => {
    const hasNewTrip = ids.some((id) => !previousIds.has(id));
    if (hasNewTrip) playBreakerTrip();
    previousIds = new Set(ids);
  });
}

// --- repair-complete wiring (I3, contract-deltas.md "SFX WIRING") ----------

// assets.ts increments lifetimeAggregates.repairs by exactly 1 on both
// assets.rackRepaired and assets.coolingUnitRepaired (the only two writers
// of this field) — a monotonically-increasing counter is a simpler, more
// robust "did a repair just complete" signal than trying to diff
// individual rack/cooling condition or online-state transitions (which
// also change for other reasons — decay, hazard, maintenance).
function selectRepairCount(s: GameState): number {
  return s.assets.lifetimeAggregates.repairs;
}

function subscribeRepairCompleteSfx(store: GameStore): () => void {
  let previousCount = selectRepairCount(store.getState());

  return store.subscribe(selectRepairCount, (count) => {
    if (count > previousCount) playRepairComplete();
    previousCount = count;
  });
}

// The one function main.tsx's boot() calls — wires every state-detectable
// cue trigger in one subscription bundle. Returns a single unsubscribe
// function that tears down all of them (leak-free).
export function subscribeSfx(store: GameStore): () => void {
  const unsubscribers = [subscribeMilestoneSfx(store), subscribeBreakerTripSfx(store), subscribeRepairCompleteSfx(store)];
  return () => {
    for (const unsubscribe of unsubscribers) unsubscribe();
  };
}
