import { describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { BALANCE } from '@core/balance';
import { siteId } from '@core/ids';
import type { GameState } from '@core/types';
import { createStore } from './store/GameStore';
import { buildTestState } from './testFixtures';
import { MonitoringPanel } from './MonitoringPanel';

const SITE = siteId('site-monitoring-test');

function stateWithTier(tier: 0 | 1 | 2 | 3, overrides: Partial<GameState> = {}): GameState {
  const base = buildTestState(overrides);
  return {
    ...base,
    verdigris: { perSite: { [SITE]: { tier, trial: null } } },
  };
}

describe('MonitoringPanel — tier status display', () => {
  it('shows "None" at tier 0 with no trial', () => {
    createStore(stateWithTier(0));
    render(<MonitoringPanel activeSiteId={SITE} />);
    expect(screen.getByTestId('verdigris-tier-status').textContent).toBe('None');
  });

  it('shows "Trial EV2 active — M:SS" (via selectTrialRemainingTicks) at tier 0 with a running trial', () => {
    const base = buildTestState();
    const state: GameState = { ...base, verdigris: { perSite: { [SITE]: { tier: 0, trial: { remainingTicks: 125 } } } } };
    createStore(state);
    render(<MonitoringPanel activeSiteId={SITE} />);
    // 125 ticks = 125 sim-seconds = 2m 5s.
    expect(screen.getByTestId('verdigris-tier-status').textContent).toBe('Trial EV2 active — 2:05');
  });

  it('formats sub-10-second remainders with a leading zero (0:09, not 0:9)', () => {
    const base = buildTestState();
    const state: GameState = { ...base, verdigris: { perSite: { [SITE]: { tier: 0, trial: { remainingTicks: 9 } } } } };
    createStore(state);
    render(<MonitoringPanel activeSiteId={SITE} />);
    expect(screen.getByTestId('verdigris-tier-status').textContent).toBe('Trial EV2 active — 0:09');
  });

  it('shows "EV2" at tier 1', () => {
    createStore(stateWithTier(1));
    render(<MonitoringPanel activeSiteId={SITE} />);
    expect(screen.getByTestId('verdigris-tier-status').textContent).toBe('EV2');
  });

  it('shows "Signals" at tier 2', () => {
    createStore(stateWithTier(2));
    render(<MonitoringPanel activeSiteId={SITE} />);
    expect(screen.getByTestId('verdigris-tier-status').textContent).toBe('Signals');
  });

  it('shows "Orchestration" at tier 3', () => {
    createStore(stateWithTier(3));
    render(<MonitoringPanel activeSiteId={SITE} />);
    expect(screen.getByTestId('verdigris-tier-status').textContent).toBe('Orchestration');
  });
});

describe('MonitoringPanel — purchase buttons', () => {
  it('labels the two buttons with the exact BALANCE prices, and renders no Orchestration button (alpha-unreachable, arch §6)', () => {
    createStore(stateWithTier(0));
    render(<MonitoringPanel activeSiteId={SITE} />);
    expect(screen.getByTestId('buy-ev2').textContent).toContain('$6,000');
    expect(screen.getByTestId('buy-signals').textContent).toContain('$18,000');
    expect(screen.queryByTestId('buy-orchestration')).toBeNull();
  });

  it('Buy EV2 is enabled at tier 0 with enough cash, and dispatches verdigris.purchaseTier {siteId, tier: 1}', () => {
    const store = createStore(stateWithTier(0));
    render(<MonitoringPanel activeSiteId={SITE} />);
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    const button = screen.getByTestId('buy-ev2');
    expect(button.hasAttribute('disabled')).toBe(false);

    fireEvent.click(button);
    expect(dispatchSpy).toHaveBeenCalledWith({ kind: 'verdigris.purchaseTier', siteId: SITE, tier: 1 });
  });

  // A fresh store PER key, not one store re-used across both key presses
  // (unlike a repeatable action like "Repair," a purchase is a genuine
  // one-time state change against the REAL store — vi.spyOn wraps
  // dispatch rather than replacing it, so the first successful press
  // would actually buy EV2, correctly flip the button to disabled via
  // canBuyEv2 (tier is no longer 0), and make a second press on the SAME
  // store a legitimate no-op. Caught by this exact confusion during
  // development — re-tested independently per key instead.
  it('Buy EV2 dispatches on both Enter and Space (keyboard-reachable, not just clickable)', () => {
    for (const key of ['Enter', ' ']) {
      const store = createStore(stateWithTier(0));
      render(<MonitoringPanel activeSiteId={SITE} />);
      const dispatchSpy = vi.spyOn(store, 'dispatch');
      const button = screen.getByTestId('buy-ev2');

      button.focus();
      fireEvent.keyDown(button, { key });

      expect(dispatchSpy).toHaveBeenCalledTimes(1);
      expect(dispatchSpy).toHaveBeenCalledWith({ kind: 'verdigris.purchaseTier', siteId: SITE, tier: 1 });

      // No afterEach between loop iterations (only between `it` blocks) —
      // clean up explicitly so the next iteration's render() doesn't
      // collide with this one's still-mounted tree.
      cleanup();
    }
  });

  it('Buy EV2 is disabled when cash < BALANCE.verdigrisTierCents.ev2 — the domain does not check cash, so the UI must', () => {
    const state = stateWithTier(0, { economy: { ...buildTestState().economy, cashCents: BALANCE.verdigrisTierCents.ev2 - 1 } });
    const store = createStore(state);
    render(<MonitoringPanel activeSiteId={SITE} />);
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    const button = screen.getByTestId('buy-ev2');
    expect(button.hasAttribute('disabled')).toBe(true);

    fireEvent.click(button);
    expect(dispatchSpy).not.toHaveBeenCalled();
  });

  it('Buy EV2 is enabled at exactly the price (>= not >)', () => {
    const state = stateWithTier(0, { economy: { ...buildTestState().economy, cashCents: BALANCE.verdigrisTierCents.ev2 } });
    createStore(state);
    render(<MonitoringPanel activeSiteId={SITE} />);
    expect(screen.getByTestId('buy-ev2').hasAttribute('disabled')).toBe(false);
  });

  it('Buy EV2 is disabled once tier is already >= 1 (already purchased)', () => {
    createStore(stateWithTier(1));
    render(<MonitoringPanel activeSiteId={SITE} />);
    expect(screen.getByTestId('buy-ev2').hasAttribute('disabled')).toBe(true);
  });

  it('Buy Signals is disabled at tier 0 — the prerequisite (EV2) has not been bought yet, even with enough cash', () => {
    createStore(stateWithTier(0)); // stubOnly's default cash easily covers Signals too
    render(<MonitoringPanel activeSiteId={SITE} />);
    expect(screen.getByTestId('buy-signals').hasAttribute('disabled')).toBe(true);
  });

  it('Buy Signals is enabled at tier 1 with enough cash, and dispatches verdigris.purchaseTier {siteId, tier: 2}', () => {
    const store = createStore(stateWithTier(1));
    render(<MonitoringPanel activeSiteId={SITE} />);
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    const button = screen.getByTestId('buy-signals');
    expect(button.hasAttribute('disabled')).toBe(false);

    fireEvent.click(button);
    expect(dispatchSpy).toHaveBeenCalledWith({ kind: 'verdigris.purchaseTier', siteId: SITE, tier: 2 });
  });

  it('Buy Signals is disabled when cash < BALANCE.verdigrisTierCents.signals', () => {
    const state = stateWithTier(1, { economy: { ...buildTestState().economy, cashCents: BALANCE.verdigrisTierCents.signals - 1 } });
    createStore(state);
    render(<MonitoringPanel activeSiteId={SITE} />);
    expect(screen.getByTestId('buy-signals').hasAttribute('disabled')).toBe(true);
  });

  it('Buy Signals is disabled once tier is already >= 2 (already purchased)', () => {
    createStore(stateWithTier(2));
    render(<MonitoringPanel activeSiteId={SITE} />);
    expect(screen.getByTestId('buy-signals').hasAttribute('disabled')).toBe(true);
  });

  it('purchasing tier 1 end-to-end (real store, not a mock) actually deducts cash via economy.spendRequested', () => {
    const state = stateWithTier(0);
    const store = createStore(state);
    const cashBefore = store.getState().economy.cashCents;
    render(<MonitoringPanel activeSiteId={SITE} />);

    fireEvent.click(screen.getByTestId('buy-ev2'));

    expect(store.getState().verdigris.perSite[SITE]?.tier).toBe(1);
    expect(store.getState().economy.cashCents).toBe(cashBefore - BALANCE.verdigrisTierCents.ev2);
  });
});

describe('MonitoringPanel — no active site', () => {
  it('renders sane defaults and never crashes when activeSiteId is null', () => {
    createStore(buildTestState());
    expect(() => render(<MonitoringPanel activeSiteId={null} />)).not.toThrow();
    expect(screen.getByTestId('verdigris-tier-status').textContent).toBe('None');
    expect(screen.getByTestId('buy-ev2').hasAttribute('disabled')).toBe(true);
    expect(screen.getByTestId('buy-signals').hasAttribute('disabled')).toBe(true);
  });

  it('clicking a disabled-by-null-site button is a no-op (defensive — buttons are also visually disabled)', () => {
    const store = createStore(buildTestState());
    render(<MonitoringPanel activeSiteId={null} />);
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    fireEvent.click(screen.getByTestId('buy-ev2'));

    expect(dispatchSpy).not.toHaveBeenCalled();
  });
});
