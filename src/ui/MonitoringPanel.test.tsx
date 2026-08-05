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
  it('labels all three buttons with the exact BALANCE prices (Beta B6.4: Orchestration is now real, not alpha-unreachable)', () => {
    createStore(stateWithTier(0));
    render(<MonitoringPanel activeSiteId={SITE} />);
    expect(screen.getByTestId('buy-ev2').textContent).toContain('$6,000');
    expect(screen.getByTestId('buy-signals').textContent).toContain('$18,000');
    expect(screen.getByTestId('buy-orchestration').textContent).toContain('$45,000');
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

describe('MonitoringPanel — Buy Orchestration (Beta B6.4)', () => {
  it('is disabled at tier 0 and tier 1, even with enough cash for tier 2', () => {
    createStore(stateWithTier(0));
    render(<MonitoringPanel activeSiteId={SITE} />);
    expect(screen.getByTestId('buy-orchestration').hasAttribute('disabled')).toBe(true);

    cleanup();
    createStore(stateWithTier(1));
    render(<MonitoringPanel activeSiteId={SITE} />);
    expect(screen.getByTestId('buy-orchestration').hasAttribute('disabled')).toBe(true);
  });

  it('is enabled at tier 2 with enough cash, and dispatches verdigris.purchaseTier {siteId, tier: 3}', () => {
    const store = createStore(stateWithTier(2));
    render(<MonitoringPanel activeSiteId={SITE} />);
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    const button = screen.getByTestId('buy-orchestration');
    expect(button.hasAttribute('disabled')).toBe(false);

    fireEvent.click(button);
    expect(dispatchSpy).toHaveBeenCalledWith({ kind: 'verdigris.purchaseTier', siteId: SITE, tier: 3 });
  });

  it('dispatches on both Enter and Space (keyboard-reachable)', () => {
    for (const key of ['Enter', ' ']) {
      const store = createStore(stateWithTier(2));
      render(<MonitoringPanel activeSiteId={SITE} />);
      const dispatchSpy = vi.spyOn(store, 'dispatch');
      const button = screen.getByTestId('buy-orchestration');

      button.focus();
      fireEvent.keyDown(button, { key });

      expect(dispatchSpy).toHaveBeenCalledTimes(1);
      expect(dispatchSpy).toHaveBeenCalledWith({ kind: 'verdigris.purchaseTier', siteId: SITE, tier: 3 });
      cleanup();
    }
  });

  it('is disabled when cash < BALANCE.verdigrisTierCents.orchestration', () => {
    const state = stateWithTier(2, { economy: { ...buildTestState().economy, cashCents: BALANCE.verdigrisTierCents.orchestration - 1 } });
    const store = createStore(state);
    render(<MonitoringPanel activeSiteId={SITE} />);
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    const button = screen.getByTestId('buy-orchestration');
    expect(button.hasAttribute('disabled')).toBe(true);

    fireEvent.click(button);
    expect(dispatchSpy).not.toHaveBeenCalled();
  });

  it('is enabled at exactly the price (>= not >)', () => {
    const state = stateWithTier(2, { economy: { ...buildTestState().economy, cashCents: BALANCE.verdigrisTierCents.orchestration } });
    createStore(state);
    render(<MonitoringPanel activeSiteId={SITE} />);
    expect(screen.getByTestId('buy-orchestration').hasAttribute('disabled')).toBe(false);
  });

  it('is disabled once tier is already 3 (already purchased)', () => {
    createStore(stateWithTier(3));
    render(<MonitoringPanel activeSiteId={SITE} />);
    expect(screen.getByTestId('buy-orchestration').hasAttribute('disabled')).toBe(true);
  });
});

describe('MonitoringPanel — tier-3 automation toggles (Beta B6.4)', () => {
  it('renders no automation section below tier 3', () => {
    createStore(stateWithTier(2));
    render(<MonitoringPanel activeSiteId={SITE} />);
    expect(screen.queryByTestId('toggle-parts-auto-restock')).toBeNull();
    expect(screen.queryByTestId('toggle-contractor-escalate-repairs')).toBeNull();
  });

  it('at tier 3, reflects current parts auto-restock state and dispatches parts.setAutoRestock on toggle', () => {
    const base = buildTestState();
    const store = createStore({
      ...stateWithTier(3),
      workforce: { ...base.workforce, parts: { [SITE]: { stock: 10, pending: [], autoRestock: false, restockThreshold: 5 } } },
    });
    render(<MonitoringPanel activeSiteId={SITE} />);
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    const toggle = screen.getByTestId('toggle-parts-auto-restock');
    expect(toggle.getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(toggle);
    expect(dispatchSpy).toHaveBeenCalledWith({ kind: 'parts.setAutoRestock', siteId: SITE, enabled: true });
  });

  it('reflects an already-enabled parts auto-restock, and dispatches enabled:false on toggle', () => {
    const base = buildTestState();
    const store = createStore({
      ...stateWithTier(3),
      workforce: { ...base.workforce, parts: { [SITE]: { stock: 10, pending: [], autoRestock: true, restockThreshold: 5 } } },
    });
    render(<MonitoringPanel activeSiteId={SITE} />);
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    const toggle = screen.getByTestId('toggle-parts-auto-restock');
    expect(toggle.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(toggle);
    expect(dispatchSpy).toHaveBeenCalledWith({ kind: 'parts.setAutoRestock', siteId: SITE, enabled: false });
  });

  it('at tier 3, reflects current contractor auto-escalate state per category and dispatches contractor.setAutoEscalate on toggle', () => {
    const base = buildTestState();
    const store = createStore({
      ...stateWithTier(3),
      workforce: {
        ...base.workforce,
        contractorAutoEscalate: { ...base.workforce.contractorAutoEscalate, repairs: true },
      },
    });
    render(<MonitoringPanel activeSiteId={SITE} />);
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    const repairsToggle = screen.getByTestId('toggle-contractor-escalate-repairs');
    expect(repairsToggle.getAttribute('aria-pressed')).toBe('true');
    const maintenanceToggle = screen.getByTestId('toggle-contractor-escalate-maintenance');
    expect(maintenanceToggle.getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(repairsToggle);
    expect(dispatchSpy).toHaveBeenCalledWith({ kind: 'contractor.setAutoEscalate', category: 'repairs', enabled: false });

    fireEvent.click(maintenanceToggle);
    expect(dispatchSpy).toHaveBeenCalledWith({ kind: 'contractor.setAutoEscalate', category: 'maintenance', enabled: true });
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
