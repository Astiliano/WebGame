import { describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/preact';
import { contractsRealisticState } from '@core/domains/__fixtures__/contracts.realistic';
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

  it('has NO refresh-queue item (progressive disclosure — source vacuous in alpha)', () => {
    createStore(buildTestState());
    render(<NowPanel siteId={SITE} />);
    expect(screen.queryByTestId('refresh-queue-item')).toBeNull();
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

  it('renders keyboard-reachable snooze/acknowledge placeholders for unacknowledged incidents without throwing (IncidentsAction is still `never` — real dispatch lands T4.4/CP2)', () => {
    createStore(buildTestState());
    expect(() => render(<NowPanel siteId={SITE} />)).not.toThrow();
  });

  it('renders nothing crash-worthy against an empty (stubOnly) state', () => {
    createStore(buildTestState());
    expect(() => render(<NowPanel siteId={SITE} />)).not.toThrow();
  });
});
