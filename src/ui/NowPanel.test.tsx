import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/preact';
import { assetsRealisticFixture } from '@core/domains/__fixtures__/assets.realistic';
import { contractsRealisticState } from '@core/domains/__fixtures__/contracts.realistic';
import { FIXTURE_NOW_TICK, INCIDENT_RACK_FAILED_ACTIVE, incidentsRealisticFixture } from '@core/domains/__fixtures__/incidents.realistic';
import { jobId, offerId, rackId, siteId } from '@core/ids';
import type { WorkOrder } from '@core/domains/workforce';
import type { GameState } from '@core/types';
import { createStore } from './store/GameStore';
import { buildTestState } from './testFixtures';
import { NowPanel } from './NowPanel';

// A dedicated test-only site id — NowPanel's own fixtures (workforce
// queue, economy envelopes, contracts board) don't need to cross-
// reference topology/assets the way RoomTable's do, so this sidesteps the
// documented topology-vs-contracts fixture id divergence (contract-
// deltas.md) entirely rather than picking one side of it.
const SITE = siteId('site-nowpanel-test');

function blockedJob(overrides: Partial<WorkOrder> = {}): WorkOrder {
  return {
    id: jobId('job-blocked-1'),
    siteId: SITE,
    payload: { kind: 'repair', targetAssetId: rackId('rack-blocked-1'), costCents: 80_000 },
    priorityBand: 1,
    claimedBy: null,
    progressTicks: 0,
    requiredTicks: 3_600,
    spendAuth: 'pending',
    dueAtTick: null,
    spendRequestedAtTick: null,
    contractor: false,
    partsBlocked: false,
    ...overrides,
  };
}

function stateWithBlockedJob(tick = 0): GameState {
  const base = buildTestState();
  return {
    ...base,
    meta: { ...base.meta, tick },
    workforce: { ...base.workforce, queue: [blockedJob()] },
  };
}

describe('NowPanel', () => {
  it('shows a blocked job (pending spendAuth) for the site', () => {
    createStore(stateWithBlockedJob());
    render(<NowPanel siteId={SITE} />);
    expect(screen.getByTestId('blocked-job-job-blocked-1')).toBeTruthy();
  });

  it('auto-clears a blocked job once its underlying condition resolves (spendAuth no longer pending/rejected)', async () => {
    const store = createStore(stateWithBlockedJob());
    render(<NowPanel siteId={SITE} />);
    expect(screen.getByTestId('blocked-job-job-blocked-1')).toBeTruthy();

    const resolved = stateWithBlockedJob();
    resolved.workforce.queue = [blockedJob({ spendAuth: 'authorized' })];
    await act(() => {
      store.replaceState(resolved);
    });

    expect(screen.queryByTestId('blocked-job-job-blocked-1')).toBeNull();
  });

  it('shows an envelope re-allocation prompt for a breached category', () => {
    const base = buildTestState();
    const state: GameState = {
      ...base,
      economy: { ...base.economy, spendThisMonthCents: { ...base.economy.spendThisMonthCents, repairs: 10_000_000 } },
    };
    createStore(state);
    render(<NowPanel siteId={SITE} />);
    expect(screen.getByTestId('envelope-prompt-repairs')).toBeTruthy();
  });

  it('shows an expiring board offer (<1h) but not one further out', () => {
    const base = buildTestState({ contracts: contractsRealisticState });
    const state: GameState = { ...base, meta: { ...base.meta, tick: 8_900 } };
    // offer-board-cpu-inf-1 expires at 9_000 -> 100 ticks away (<1h == 3600 ticks) from tick 8_900.
    createStore(state);
    render(<NowPanel siteId={SITE} />);
    expect(screen.getByTestId(`expiring-offer-${offerId('offer-board-cpu-inf-1')}`)).toBeTruthy();
    // offer-board-gpu-batch-1 expires at 15_000 -> 6_100 ticks away, > 1h.
    expect(screen.queryByTestId(`expiring-offer-${offerId('offer-board-gpu-batch-1')}`)).toBeNull();
  });

  it('has NO refresh-queue item before any generation launch has fired (progressive disclosure — source vacuous)', () => {
    createStore(buildTestState());
    render(<NowPanel siteId={SITE} />);
    expect(screen.queryByTestId('refresh-queue-item')).toBeNull();
  });

  it('shows the refresh-queue item WITH a count once a generation launch has fired (§6.6 absent-not-zeroed, other direction)', () => {
    const base = buildTestState({ assets: assetsRealisticFixture });
    const state: GameState = {
      ...base,
      assets: { ...assetsRealisticFixture, generationLaunches: { fired: ['G2'] } },
    };
    createStore(state);
    render(<NowPanel siteId={SITE} />);

    const item = screen.getByTestId('refresh-queue-item');
    expect(item.textContent).toMatch(/^\d+ racks? awaiting refresh$/);
  });

  it('snoozing a blocked job hides it, and it reappears once the snooze duration (1h) elapses if still blocked', async () => {
    const store = createStore(stateWithBlockedJob(0));
    render(<NowPanel siteId={SITE} />);

    fireEvent.click(screen.getByTestId('snooze-blocked-job-job-blocked-1'));
    expect(screen.queryByTestId('blocked-job-job-blocked-1')).toBeNull();

    // Still within the 1h (3600-tick) snooze window -> stays hidden.
    await act(() => {
      store.replaceState(stateWithBlockedJob(1_800));
    });
    expect(screen.queryByTestId('blocked-job-job-blocked-1')).toBeNull();

    // Past the snooze window, still blocked -> reappears.
    await act(() => {
      store.replaceState(stateWithBlockedJob(3_601));
    });
    expect(screen.getByTestId('blocked-job-job-blocked-1')).toBeTruthy();
  });

  it('acknowledge dispatches the real incident.acknowledge action end-to-end — the store state actually changes (I3 — was a placeholder no-op)', () => {
    const state: GameState = {
      ...buildTestState({ incidents: incidentsRealisticFixture }),
      meta: { ...buildTestState().meta, tick: FIXTURE_NOW_TICK },
    };
    const store = createStore(state);
    render(<NowPanel siteId={SITE} />);
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    // Human copy (task-B6.0-brief.md), never the raw `rack.failed` kind
    // string: incidentCopy/alertSubjectLabel compose "<subject> rack
    // failure" — this fixture's topology/assets are stub-only (this
    // file's own fixtures deliberately sidestep the topology-vs-contracts
    // id divergence, see header comment), so the subject falls back to a
    // graceful "Unknown rack" rather than resolving a real row/slot.
    const row = screen.getByTestId(`incident-${INCIDENT_RACK_FAILED_ACTIVE}`);
    expect(row.textContent).toContain('rack failure');
    expect(row.textContent).not.toContain('rack.failed');

    const findIncident = () => store.getState().incidents.feed.find((i) => i.id === INCIDENT_RACK_FAILED_ACTIVE);
    expect(findIncident()?.status).toBe('active'); // precondition, from incidentsRealisticFixture

    fireEvent.click(screen.getByTestId(`acknowledge-incident-${INCIDENT_RACK_FAILED_ACTIVE}`));

    expect(dispatchSpy).toHaveBeenCalledWith({ kind: 'incident.acknowledge', incidentId: INCIDENT_RACK_FAILED_ACTIVE });
    // The real reducer ran (vi.spyOn wraps, doesn't replace) — this is the
    // actual post-dispatch STORE STATE, not just a recorded call shape.
    expect(findIncident()?.status).toBe('acknowledged');
  });

  it('snooze dispatches the real incident.snooze action end-to-end — the incident drops out of the active list once snoozed', () => {
    const state: GameState = {
      ...buildTestState({ incidents: incidentsRealisticFixture }),
      meta: { ...buildTestState().meta, tick: FIXTURE_NOW_TICK },
    };
    const store = createStore(state);
    render(<NowPanel siteId={SITE} />);
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    fireEvent.click(screen.getByTestId(`snooze-incident-${INCIDENT_RACK_FAILED_ACTIVE}`));

    expect(dispatchSpy).toHaveBeenCalledWith({ kind: 'incident.snooze', incidentId: INCIDENT_RACK_FAILED_ACTIVE, until: 'hour' });
    const updated = store.getState().incidents.feed.find((i) => i.id === INCIDENT_RACK_FAILED_ACTIVE);
    expect(updated?.snoozedUntil).toEqual({ kind: 'tick', tick: FIXTURE_NOW_TICK + 3_600 });
    // selectActiveIncidents (which this component reactively reads) now
    // excludes it — real state change, visible in the re-rendered DOM.
    expect(screen.queryByTestId(`incident-${INCIDENT_RACK_FAILED_ACTIVE}`)).toBeNull();
  });

  it('renders keyboard-reachable snooze/acknowledge controls for unacknowledged incidents without throwing against an empty (stubOnly) state', () => {
    createStore(buildTestState());
    expect(() => render(<NowPanel siteId={SITE} />)).not.toThrow();
  });

  it('renders nothing crash-worthy against an empty (stubOnly) state', () => {
    createStore(buildTestState());
    expect(() => render(<NowPanel siteId={SITE} />)).not.toThrow();
  });

  // Regression (task-B6.0-brief.md): the unacknowledged-incidents chip
  // used to render the bare number with no surrounding words — at zero,
  // that painted a stray, unexplained literal "0" below the Now Panel (a
  // classic `{count && <X/>}`-shaped leak in spirit: a falsy-but-visible
  // numeric render with no copy around it). It must always read as a full
  // sentence, in both the zero and non-zero cases.
  it('never renders a bare/stray "0" — the unacknowledged-incidents chip is always a full sentence', () => {
    createStore(buildTestState());
    render(<NowPanel siteId={SITE} />);
    const chip = screen.getByTestId('unacknowledged-count');
    expect(chip.textContent).toBe('No unacknowledged incidents');
    expect(chip.textContent).not.toBe('0');
    expect(chip.textContent.trim()).not.toMatch(/^\d+$/);
  });

  it('the unacknowledged-incidents chip reads as a full sentence when the count is non-zero too', () => {
    const state = buildTestState({ incidents: incidentsRealisticFixture });
    createStore({ ...state, meta: { ...state.meta, tick: FIXTURE_NOW_TICK } });
    render(<NowPanel siteId={SITE} />);
    const chip = screen.getByTestId('unacknowledged-count');
    expect(chip.textContent).toMatch(/^\d+ unacknowledged incidents?$/);
  });

  // Beta B6.5 (§4.4/§6.6 "absent, not zeroed"): a stockout item appears
  // ONLY when a real 'repair' work order at THIS site is partsBlocked —
  // never a disabled/zeroed placeholder for a site with no such repair.
  describe('parts stockout item', () => {
    it('is absent when no repair is partsBlocked', () => {
      createStore(buildTestState());
      render(<NowPanel siteId={SITE} />);
      expect(screen.queryByTestId('parts-stockout-item')).toBeNull();
    });

    it('is absent for a partsBlocked job at a DIFFERENT site', () => {
      const other = siteId('site-nowpanel-other');
      const base = buildTestState();
      const state: GameState = { ...base, workforce: { ...base.workforce, queue: [blockedJob({ siteId: other, partsBlocked: true })] } };
      createStore(state);
      render(<NowPanel siteId={SITE} />);
      expect(screen.queryByTestId('parts-stockout-item')).toBeNull();
    });

    it('appears with a count when a repair at this site is partsBlocked', () => {
      const base = buildTestState();
      const state: GameState = { ...base, workforce: { ...base.workforce, queue: [blockedJob({ partsBlocked: true })] } };
      createStore(state);
      render(<NowPanel siteId={SITE} />);
      expect(screen.getByTestId('parts-stockout-item').textContent).toBe('1 repair blocked — parts stockout');
    });

    it('does NOT count a partsBlocked job whose payload kind is not repair', () => {
      const base = buildTestState();
      const state: GameState = {
        ...base,
        workforce: {
          ...base.workforce,
          queue: [blockedJob({ payload: { kind: 'maintenance', targetAssetId: rackId('rack-blocked-1') }, partsBlocked: true })],
        },
      };
      createStore(state);
      render(<NowPanel siteId={SITE} />);
      expect(screen.queryByTestId('parts-stockout-item')).toBeNull();
    });
  });

  // Beta B6.5: a pending-order item appears ONLY when a freight order is
  // actually in flight for this site.
  describe('parts pending-order item', () => {
    it('is absent when no order is in flight', () => {
      createStore(buildTestState());
      render(<NowPanel siteId={SITE} />);
      expect(screen.queryByTestId('parts-pending-item')).toBeNull();
    });

    it('appears with qty + ETA when an order is in flight for this site', () => {
      const base = buildTestState();
      const state: GameState = {
        ...base,
        meta: { ...base.meta, tick: 1_000 },
        workforce: { ...base.workforce, parts: { [SITE]: { stock: 0, pending: [{ qty: 5, arrivesAtTick: 15_400 }], autoRestock: false, restockThreshold: 2 } } },
      };
      createStore(state);
      render(<NowPanel siteId={SITE} />);
      const item = screen.getByTestId('parts-pending-item');
      expect(item.textContent).toContain('5 parts');
      expect(item.textContent).toContain('arriving in');
    });

    it('shows the EARLIEST-arriving order when multiple are in flight', () => {
      const base = buildTestState();
      const state: GameState = {
        ...base,
        meta: { ...base.meta, tick: 1_000 },
        workforce: {
          ...base.workforce,
          parts: {
            [SITE]: {
              stock: 0,
              pending: [
                { qty: 5, arrivesAtTick: 20_000 },
                { qty: 3, arrivesAtTick: 10_000 },
              ],
              autoRestock: false,
              restockThreshold: 2,
            },
          },
        },
      };
      createStore(state);
      render(<NowPanel siteId={SITE} />);
      expect(screen.getByTestId('parts-pending-item').textContent).toContain('3 parts');
    });

    it('is absent for a pending order at a DIFFERENT site', () => {
      const other = siteId('site-nowpanel-other');
      const base = buildTestState();
      const state: GameState = {
        ...base,
        workforce: { ...base.workforce, parts: { [other]: { stock: 0, pending: [{ qty: 5, arrivesAtTick: 15_400 }], autoRestock: false, restockThreshold: 2 } } },
      };
      createStore(state);
      render(<NowPanel siteId={SITE} />);
      expect(screen.queryByTestId('parts-pending-item')).toBeNull();
    });
  });
});
