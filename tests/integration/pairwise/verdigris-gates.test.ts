// I1 pairwise (arch §4: workforce->verdigris, assets->verdigris,
// thermal->verdigris, contracts->verdigris — the Verdigris tier-gating
// contract, one file per the coordinator's own grouping) — three distinct
// gates, all read through real verdigris state via ctx.selectors.verdigris/
// selectors/verdigris.ts, never a domain's own reducer file:
//   1. assets' Signals (tier >= 2) failure-warning incident is gated in the
//      REDUCER itself — below tier 2, the warn-severity incident never fires.
//   2. thermal's diagnostic selectors (selectStrandedCapacity/
//      selectHeatLoadMW) are "Signals-gated at the UI, computed always"
//      (task-T2.3-brief.md's own framing) — real numbers regardless of
//      tier; gating is a UI-only concern, not the reducer's.
//   3. workforce's blueprint.stamp requires Orchestration (tier >= 3) —
//      below it, a real dispatched action is a silent no-op.
import { describe, expect, test } from 'vitest';
import type { Rack } from '@core/domains/assets';
import type { BlueprintTemplate } from '@core/domains/workforce';
import type { VerdigrisState } from '@core/domains/verdigris';
import {
  MINIMAL_RACK_ID,
  MINIMAL_ROOM_ID,
  MINIMAL_SITE_ID,
  gameStateMinimal,
} from '@core/fixtures/gameState.minimal';
import { apply, tick } from '@core/reducer';
import { selectHeatLoadMW, selectStrandedCapacity } from '@core/selectors/thermal';
import type { GameState } from '@core/types';
import { must } from './testUtil';

function withTier(tier: 0 | 1 | 2 | 3): GameState {
  const verdigris: VerdigrisState = { perSite: { [MINIMAL_SITE_ID]: { tier, trial: null } } };
  return { ...gameStateMinimal, verdigris };
}

describe('verdigris gates: Signals (assets warnings), diagnostics-always (thermal), Orchestration (blueprint.stamp) — arch §4 pairwise', () => {
  test('below Signals (tier < 2): a rack’s failure-warning incident never fires, even though the schedule itself is created identically', () => {
    const rack: Rack = { ...must(gameStateMinimal.assets.racks[MINIMAL_RACK_ID], 'MINIMAL_RACK_ID'), scheduledFailure: { dueTick: 900, warnAtTick: 0 } };
    const state: GameState = { ...withTier(1), assets: { ...gameStateMinimal.assets, racks: { ...gameStateMinimal.assets.racks, [MINIMAL_RACK_ID]: rack } } };

    const next = tick(state);

    expect(next.incidents.feed.some((i) => i.kind === 'rack.failed' && i.severity === 'warn')).toBe(false);
    // The schedule itself isn't gated — only the incident visibility is.
    expect(next.assets.racks[MINIMAL_RACK_ID]?.scheduledFailure).toEqual({ dueTick: 900, warnAtTick: 0 });
  });

  test('at Signals (tier >= 2): the identical scenario DOES fire the warning incident', () => {
    const rack: Rack = { ...must(gameStateMinimal.assets.racks[MINIMAL_RACK_ID], 'MINIMAL_RACK_ID'), scheduledFailure: { dueTick: 900, warnAtTick: 0 } };
    const state: GameState = { ...withTier(2), assets: { ...gameStateMinimal.assets, racks: { ...gameStateMinimal.assets.racks, [MINIMAL_RACK_ID]: rack } } };

    const next = tick(state);

    const incident = next.incidents.feed.find((i) => i.kind === 'rack.failed' && i.severity === 'warn');
    expect(incident?.refId).toBe(MINIMAL_RACK_ID);
    expect(incident?.siteId).toBe(MINIMAL_SITE_ID);
  });

  test('thermal’s diagnostic selectors are computed for real at tier 0 — gating is a UI concern, never the reducer’s', () => {
    const tier0 = withTier(0);
    const next = tick(tier0);

    // Not zeros-because-gated — genuinely computed from the real draw/room state.
    expect(selectHeatLoadMW(next, MINIMAL_ROOM_ID)).toBeGreaterThan(0);
    const stranded = selectStrandedCapacity(next, MINIMAL_ROOM_ID);
    expect(typeof stranded.strandedMW).toBe('number');
    expect(['power', 'cooling']).toContain(stranded.bindingConstraint);
  });

  test('below Orchestration (tier < 3): blueprint.stamp is a real, silent no-op — no work orders enqueued', () => {
    const template: BlueprintTemplate = { id: 'template-1', name: 'Standard Row', rowSpec: { rackTier: 'AC1', coolingUnitSpec: { ratingMW: 8, costCents: 1_200_000 } } };
    const state: GameState = { ...withTier(2), workforce: { ...gameStateMinimal.workforce, blueprints: [template] } };

    const next = apply(state, { kind: 'blueprint.stamp', templateId: 'template-1', targetRoomId: MINIMAL_ROOM_ID });

    expect(next.workforce.queue).toHaveLength(0);
    // apply() always spreads a fresh top-level GameState (reducer.ts's
    // withDomain), but the workforce SLICE itself is untouched — the real
    // no-op signal.
    expect(next.workforce).toBe(state.workforce);
  });

  test('at Orchestration (tier >= 3): the identical blueprint.stamp actually enqueues its real work-order set', () => {
    const template: BlueprintTemplate = { id: 'template-1', name: 'Standard Row', rowSpec: { rackTier: 'AC1', coolingUnitSpec: { ratingMW: 8, costCents: 1_200_000 } } };
    const state: GameState = { ...withTier(3), workforce: { ...gameStateMinimal.workforce, blueprints: [template] } };

    const next = apply(state, { kind: 'blueprint.stamp', templateId: 'template-1', targetRoomId: MINIMAL_ROOM_ID });

    // electricalFitOut + BALANCE.rowSlots installs + coolingInstall.
    expect(next.workforce.queue.length).toBeGreaterThan(0);
    expect(next.workforce.queue.some((o) => o.payload.kind === 'electricalFitOut')).toBe(true);
    expect(next.workforce.queue.some((o) => o.payload.kind === 'coolingInstall')).toBe(true);
  });
});
