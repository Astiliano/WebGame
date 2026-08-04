// Beta B1.1 (design §3.6) — hardware-generation launches are scheduled
// EXACTLY like assets' own scheduledFailure due-ticks, but far enough out
// (BALANCE.generations.launches, days not minutes) that they can ONLY ever
// be reached via catchup.ts's event-jump loop, never the fine-resolution
// per-tick loop (economy-catchup.test.ts's own precedent for why this needs
// a REAL catchUp() rather than a hand-built tick() sequence: the event-jump
// loop calls tick() with ctx.tick = toTick − 1, which is exactly the
// off-by-one nextScheduledEventTick's own "+1" convention exists to dodge —
// proving it against a hand-rolled tick() loop would never exercise that
// boundary at all).
import { describe, expect, test } from 'vitest';
import { BALANCE } from '@core/balance';
import { catchUp } from '@core/catchup';
import { gameStateMinimal, MINIMAL_RACK_ID } from '@core/fixtures/gameState.minimal';
import { selectBookValueCents, selectSuperseded, selectTierSuperseded } from '@core/selectors/assets';
import type { GameState } from '@core/types';

const G2_LAUNCH = BALANCE.generations.launches[0];

describe('assets x catchup pairwise — a real catchUp() spanning a generation-launch boundary fires it (Beta B1.1, design §3.6)', () => {
  test('G2 launch fires during offline catch-up (event-jump loop, not fine-resolution), superseding the AC1 fleet', () => {
    // 10,000 ticks shy of the launch — comfortably past
    // BALANCE.catchup.fineResolutionSeconds (3600), so the event-jump loop
    // (not the per-tick fine-resolution loop) is what has to detect and
    // fire the crossing.
    const departureTick = G2_LAUNCH.atTick - 10_000;
    const state: GameState = { ...gameStateMinimal, meta: { ...gameStateMinimal.meta, tick: departureTick } };

    expect(state.assets.generationLaunches.fired).toEqual([]);
    expect(selectTierSuperseded(state, 'AC1')).toBe(false);
    const bookValueBefore = selectBookValueCents(state, MINIMAL_RACK_ID);

    // 12,000s offline: past the 10,000-tick gap to the launch tick, nowhere
    // near the 72h (259,200s) offline cap.
    const { state: after } = catchUp(state, 12_000);

    expect(after.assets.generationLaunches.fired).toEqual([G2_LAUNCH.tier]);
    expect(selectTierSuperseded(after, 'AC1')).toBe(true);
    expect(selectSuperseded(after)).toContain(MINIMAL_RACK_ID);

    // Book value follows the same supersession flip (§5.5: 50% -> 25%).
    expect(selectBookValueCents(after, MINIMAL_RACK_ID)).toBeCloseTo(bookValueBefore / 2, 6);
  });

  test('a catch-up span that stays strictly before the launch tick never fires it', () => {
    const departureTick = G2_LAUNCH.atTick - 10_000;
    const state: GameState = { ...gameStateMinimal, meta: { ...gameStateMinimal.meta, tick: departureTick } };

    // 5,000s offline — lands well short of the 10,000-tick gap to the launch.
    const { state: after } = catchUp(state, 5_000);

    expect(after.meta.tick).toBeLessThan(G2_LAUNCH.atTick);
    expect(after.assets.generationLaunches.fired).toEqual([]);
  });

  // Fix round 1 (review escalation, confirmed hard bug): a v1 save migrated
  // via migrations[1] (which fills generationLaunches: { fired: [] }
  // unconditionally, with no tick-aware backfill) can resume at a
  // meta.tick already PAST a launch's atTick. A strict `ctx.tick ===
  // launch.atTick` fire guard could never match again going forward (ticks
  // only increase), and catchup.ts's event-jump loop discards any
  // nextScheduledEventTick candidate that isn't strictly after `from` from
  // jump-target selection by design — so it couldn't rescue the miss
  // either. The `>=` fix (assets.ts's processGenerationLaunches) makes this
  // self-healing: the very first tick() catchUp() runs (here, inside its
  // own fine-resolution loop) fires anything already due.
  test('a migrated-late state (tick already past G2\'s atTick, fired: []) self-heals: G2 fires on the very first resumed tick, L1 stays unfired', () => {
    const departureTick = G2_LAUNCH.atTick + 5_000; // already past G2's launch
    const state: GameState = {
      ...gameStateMinimal,
      meta: { ...gameStateMinimal.meta, tick: departureTick },
      assets: { ...gameStateMinimal.assets, generationLaunches: { fired: [] } },
    };
    expect(selectTierSuperseded(state, 'AC1')).toBe(false); // pre-condition: not yet superseded

    // A modest 100s offline span — comfortably inside the fine-resolution
    // loop (BALANCE.catchup.fineResolutionSeconds === 3600), proving this
    // isn't an event-jump-loop-specific fix; ANY resumed tick fires it.
    const { state: after } = catchUp(state, 100);

    expect(after.assets.generationLaunches.fired).toEqual([G2_LAUNCH.tier]); // only G2 — L1 is still far in the future
    expect(selectTierSuperseded(after, 'AC1')).toBe(true);
    expect(selectTierSuperseded(after, 'G1')).toBe(true);
    expect(selectTierSuperseded(after, 'G2')).toBe(false);
  });
});
