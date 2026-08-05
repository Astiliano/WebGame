import { describe, expect, it } from 'vitest';
import { act, render, screen } from '@testing-library/preact';
import { assetsRealisticFixture, RACK_AC1_1 } from '@core/domains/__fixtures__/assets.realistic';
import { realisticTopologyFixture, ROOM_PDX_1_STARTER, ROW_PDX_1_1 } from '@core/domains/__fixtures__/topology.realistic';
import { FIXTURE_NOW_TICK, incidentsRealisticFixture } from '@core/domains/__fixtures__/incidents.realistic';
import { siteId } from '@core/ids';
import type { DrInterval } from '@core/domains/power';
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

  // Beta B6.3 (design §3.6/§6.4): generation-launch notice, reusing this
  // file's (kind, refId) debounce pattern — refId is the launched tier.
  describe('generation-launch notice', () => {
    function stateWithLaunch(fired: ('G2' | 'L1')[]): GameState {
      const base = buildTestState({ assets: assetsRealisticFixture });
      return { ...base, assets: { ...assetsRealisticFixture, generationLaunches: { fired } } };
    }

    it('renders no launch notice before any generation launch has fired', () => {
      createStore(buildTestState({ assets: assetsRealisticFixture }));
      render(<AlertFeed />);
      expect(screen.queryByTestId(/^alert-entry-assets\.generationLaunched/)).toBeNull();
    });

    it('fires exactly once (one entry, no count badge) for a fired launch, with human copy naming the tier and superseded count', () => {
      createStore(stateWithLaunch(['G2']));
      render(<AlertFeed />);

      const entry = screen.getByTestId('alert-entry-assets.generationLaunched:G2');
      expect(entry).toBeTruthy();
      expect(entry.textContent).toContain('New hardware generation: G2 launched');
      expect(entry.textContent).toMatch(/\d+ racks? now previous-gen/);
      // Never a raw rack id leaking into the notice (task-B6.0-brief.md).
      expect(entry.textContent).not.toMatch(new RegExp(RACK_AC1_1));
      expect(screen.queryByTestId('alert-count-assets.generationLaunched:G2')).toBeNull();
    });

    it('a second, later launch (L1) adds its OWN separate entry alongside the first, keyed by its own tier', async () => {
      const store = createStore(stateWithLaunch(['G2']));
      render(<AlertFeed />);
      expect(screen.getByTestId('alert-entry-assets.generationLaunched:G2')).toBeTruthy();

      await act(() => {
        store.replaceState(stateWithLaunch(['G2', 'L1']));
      });

      expect(screen.getByTestId('alert-entry-assets.generationLaunched:G2')).toBeTruthy();
      expect(screen.getByTestId('alert-entry-assets.generationLaunched:L1')).toBeTruthy();
    });

    it('stays debounced across re-renders — re-rendering with the same fired tier does not duplicate or re-count the entry', async () => {
      const store = createStore(stateWithLaunch(['G2']));
      render(<AlertFeed />);

      await act(() => {
        store.replaceState(stateWithLaunch(['G2']));
      });

      expect(screen.getAllByTestId('alert-entry-assets.generationLaunched:G2')).toHaveLength(1);
      expect(screen.queryByTestId('alert-count-assets.generationLaunched:G2')).toBeNull();
    });
  });

  // Beta B6.5 (design §3.4/§6.4, task-B6.5-brief.md): the upcoming/active
  // demand-response warning. A DrInterval only ever exists already
  // telegraphed (domains/power.ts's scheduleNextDrInterval sets startTick
  // >= schedulingTick + minLeadTicks at creation), so "present in
  // s.power.drCurtailment" IS "telegraphed" — the warning is present the
  // whole time an interval is in the array, with 'active' (vg-state-alert)
  // styling only once the interval has actually started, 'warn'
  // (vg-state-warn) styling before that.
  describe('upcoming/active DR warning', () => {
    const SITE = siteId('site-dr-test');
    const INTERVAL: DrInterval = {
      id: 'dr-interval-1',
      siteId: SITE,
      startTick: 10_000,
      durationTicks: 3_600,
      curtailFraction: 0.5,
      paymentCentsPerMWhAvoided: 12_000,
    };

    function stateWithDr(tick: number, intervals: DrInterval[] = [INTERVAL]): GameState {
      const base = buildTestState();
      return { ...base, meta: { ...base.meta, tick }, power: { ...base.power, drCurtailment: intervals } };
    }

    it('renders no DR warning when no interval is scheduled', () => {
      createStore(stateWithDr(0, []));
      render(<AlertFeed />);
      expect(screen.queryByTestId(/^alert-entry-power\.drScheduled/)).toBeNull();
    });

    it('appears (telegraphed) well before the interval starts, with "warn" styling', () => {
      createStore(stateWithDr(5_000)); // 5000 ticks before startTick 10_000
      render(<AlertFeed />);
      const entry = screen.getByTestId(`alert-entry-power.drScheduled:${INTERVAL.id}`);
      expect(entry).toBeTruthy();
      expect(entry.className).toContain('vg-state-warn');
      expect(entry.textContent).toContain('50% curtailment');
      expect(entry.textContent).toContain('$120/MWh avoided');
    });

    it('switches to "active" (vg-state-alert) styling once the interval has started', async () => {
      const store = createStore(stateWithDr(9_999));
      render(<AlertFeed />);
      expect(screen.getByTestId(`alert-entry-power.drScheduled:${INTERVAL.id}`).className).toContain('vg-state-warn');

      await act(() => {
        store.replaceState(stateWithDr(10_000)); // exactly startTick
      });

      const entry = screen.getByTestId(`alert-entry-power.drScheduled:${INTERVAL.id}`);
      expect(entry.className).toContain('vg-state-alert');
      expect(entry.className).not.toContain('vg-state-warn');
      expect(entry.textContent).toContain('curtailing power');
    });

    it('clears the moment the interval ends (auto-clear, no acknowledgement needed)', async () => {
      const store = createStore(stateWithDr(13_500)); // still inside [10_000, 13_600)
      render(<AlertFeed />);
      expect(screen.getByTestId(`alert-entry-power.drScheduled:${INTERVAL.id}`)).toBeTruthy();

      await act(() => {
        store.replaceState(stateWithDr(13_600, [])); // interval retired, no replacement yet
      });

      expect(screen.queryByTestId(`alert-entry-power.drScheduled:${INTERVAL.id}`)).toBeNull();
    });

    it('never leaks the raw interval id or site id into visible copy', () => {
      createStore(stateWithDr(5_000));
      render(<AlertFeed />);
      const entry = screen.getByTestId(`alert-entry-power.drScheduled:${INTERVAL.id}`);
      expect(entry.textContent).not.toMatch(/dr-interval-1|site-dr-test/);
    });
  });
});
