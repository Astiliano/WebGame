import { describe, expect, it } from 'vitest';
import { act, render, screen } from '@testing-library/preact';
import { realisticTopologyFixture, ROOM_PDX_1_STARTER, ROW_PDX_1_1 } from '@core/domains/__fixtures__/topology.realistic';
import { FIXTURE_NOW_TICK, incidentsRealisticFixture } from '@core/domains/__fixtures__/incidents.realistic';
import type { GameState } from '@core/types';
import { createStore } from './store/GameStore';
import { buildTestState } from './testFixtures';
import { AlertFeed } from './AlertFeed';

function stateWithOverTemp(tick: number, overTemp: boolean): GameState {
  const base = buildTestState({ topology: realisticTopologyFixture });
  return {
    ...base,
    meta: { ...base.meta, tick },
    thermal: { ...base.thermal, overTemp: { [ROOM_PDX_1_STARTER]: overTemp } },
  };
}

describe('AlertFeed', () => {
  it('renders no entries against a clean state', () => {
    createStore(stateWithOverTemp(0, false));
    render(<AlertFeed />);
    expect(screen.queryAllByTestId(/^alert-entry-/)).toHaveLength(0);
  });

  it('renders one entry for an active over-temp room, with no count badge on the first trigger', () => {
    createStore(stateWithOverTemp(0, true));
    render(<AlertFeed />);

    const entries = screen.getAllByTestId(/^alert-entry-/);
    expect(entries).toHaveLength(1);
    expect(screen.queryByTestId(`alert-count-thermal.overTemp:${ROOM_PDX_1_STARTER}`)).toBeNull();
  });

  it('collapses repeat triggers of the SAME (kind, refId) within the debounce window into ONE entry with a count badge', async () => {
    const store = createStore(stateWithOverTemp(0, true));
    render(<AlertFeed />);

    // Flap: active(t0) -> cleared(t10) -> active again within the debounce
    // window(t20) -> cleared(t30) -> active again(t40). 3 rising edges total.
    await act(() => {
      store.replaceState(stateWithOverTemp(10, false));
    });
    await act(() => {
      store.replaceState(stateWithOverTemp(20, true));
    });
    await act(() => {
      store.replaceState(stateWithOverTemp(30, false));
    });
    await act(() => {
      store.replaceState(stateWithOverTemp(40, true));
    });

    // Still exactly one entry for this (kind, refId) — not 3 separate ones.
    const entries = screen.getAllByTestId(/^alert-entry-/);
    expect(entries).toHaveLength(1);
    expect(screen.getByTestId(`alert-count-thermal.overTemp:${ROOM_PDX_1_STARTER}`).textContent).toBe('×3');
  });

  it('starts a fresh (uncounted) entry when the next trigger falls OUTSIDE the debounce window', async () => {
    const store = createStore(stateWithOverTemp(0, true));
    render(<AlertFeed />);

    await act(() => {
      store.replaceState(stateWithOverTemp(10, false));
    });
    // Re-trigger far beyond the debounce window.
    await act(() => {
      store.replaceState(stateWithOverTemp(100_000, true));
    });

    expect(screen.queryByTestId(`alert-count-thermal.overTemp:${ROOM_PDX_1_STARTER}`)).toBeNull();
  });

  it('sources tripped breakers via the power selector', () => {
    const base = buildTestState({ topology: realisticTopologyFixture });
    const tripped: GameState = {
      ...base,
      power: { ...base.power, rowDraw: { [ROW_PDX_1_1]: { instantaneousMW: 0, breakerTripped: true } } },
    };
    createStore(tripped);
    render(<AlertFeed />);

    expect(screen.getByTestId(`alert-entry-power.breakerTripped:${ROW_PDX_1_1}`)).toBeTruthy();
  });

  it('renders nothing crash-worthy against an empty (stubOnly) state', () => {
    createStore(buildTestState());
    expect(() => render(<AlertFeed />)).not.toThrow();
  });

  // I3: incidents.ts's real Incident shape landed (T4.4) — keyed by its
  // real `kind`/`refId` fields (was a defensive `as unknown` read against
  // F6/F9's placeholder shape, task-T6.6-brief.md). Uses `refId` (the
  // affected rack/row/etc — 'rack-ac1-1' in this fixture entry), NOT the
  // incident's own `id` (which bakes in atTick and would defeat this
  // file's flapping/debounce keying).
  it('sources active incidents via selectActiveIncidents, keyed by kind + the affected entity (refId, not the incident id)', () => {
    const base = buildTestState({ incidents: incidentsRealisticFixture });
    const state: GameState = { ...base, meta: { ...base.meta, tick: FIXTURE_NOW_TICK } };
    createStore(state);
    render(<AlertFeed />);

    // incidentsRealisticFixture's rackFailedActive: kind 'rack.failed', refId 'rack-ac1-1', status active, not snoozed.
    expect(screen.getByTestId('alert-entry-rack.failed:rack-ac1-1')).toBeTruthy();
  });
});
