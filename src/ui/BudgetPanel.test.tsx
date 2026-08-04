import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/preact';
import { economyRealisticFixture } from '@core/domains/__fixtures__/economy.realistic';
import type { GameState } from '@core/types';
import { createStore } from './store/GameStore';
import { buildTestState } from './testFixtures';
import { BudgetPanel } from './BudgetPanel';

function stateWithEconomy(): GameState {
  return buildTestState({ economy: economyRealisticFixture });
}

describe('BudgetPanel envelope editor', () => {
  it('renders an input per envelope category, pre-filled from current shares', () => {
    createStore(stateWithEconomy());
    render(<BudgetPanel />);

    const repairsInput = screen.getByTestId<HTMLInputElement>('share-input-repairs');
    expect(Number(repairsInput.value)).toBeCloseTo(15); // economy.realistic: repairs share 0.15 -> 15%
  });

  it('disables Apply while shares do not sum to 100%, and enables it once they do', () => {
    createStore(stateWithEconomy());
    render(<BudgetPanel />);

    fireEvent.input(screen.getByTestId('share-input-repairs'), { target: { value: '50' } });
    expect(screen.getByTestId('apply-envelopes').hasAttribute('disabled')).toBe(true);

    // economy.realistic's shares: repairs .15 maintenance .10 freight .05 contractors .10 capex .35 salaries .25 (sum 1.0).
    // Push repairs to .50 and reduce capex by the same delta (.35 -> 0) keeps the sum at 1.0.
    fireEvent.input(screen.getByTestId('share-input-capex'), { target: { value: '0' } });
    expect(screen.getByTestId('apply-envelopes').hasAttribute('disabled')).toBe(false);
  });

  it('accepts a fraction-scale drift of 1e-10 (comfortably within economy.ts\'s own 1e-9 tolerance)', () => {
    createStore(stateWithEconomy());
    render(<BudgetPanel />);

    // economy.realistic's percents sum to exactly 100 (15+10+5+10+35+25).
    // A percent-scale nudge of 1e-8 is a fraction-scale drift of 1e-10 —
    // the same margin economy.test.ts itself uses for its "within 1e-9"
    // case (avoids asserting exactly at the float-precision-sensitive
    // 1e-9 edge, same rationale as that test).
    fireEvent.input(screen.getByTestId('share-input-repairs'), { target: { value: String(15 + 1e-8) } });

    expect(screen.getByTestId('apply-envelopes').hasAttribute('disabled')).toBe(false);
  });

  it('rejects a fraction-scale drift of 1e-8 — regression guard for the tolerance-scale bug (T6.7-review-fix-1)', () => {
    createStore(stateWithEconomy());
    render(<BudgetPanel />);

    // A percent-scale nudge of 1e-6 is a fraction-scale drift of 1e-8:
    // ABOVE economy.ts's real 1e-9 tolerance (must be rejected), but
    // BELOW the bugged `SUM_TOLERANCE * 100` (1e-7) this component used
    // to compare against — a diff this size would have wrongly passed
    // Apply before the fix.
    fireEvent.input(screen.getByTestId('share-input-repairs'), { target: { value: String(15 + 1e-6) } });

    expect(screen.getByTestId('apply-envelopes').hasAttribute('disabled')).toBe(true);
  });

  it('dispatches budget.setEnvelope with fractional shares on Apply', () => {
    const store = createStore(stateWithEconomy());
    render(<BudgetPanel />);
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    fireEvent.input(screen.getByTestId('share-input-repairs'), { target: { value: '50' } });
    fireEvent.input(screen.getByTestId('share-input-capex'), { target: { value: '0' } });
    fireEvent.click(screen.getByTestId('apply-envelopes'));

    expect(dispatchSpy).toHaveBeenCalledWith({
      kind: 'budget.setEnvelope',
      shares: { repairs: 0.5, maintenance: 0.1, freight: 0.05, contractors: 0.1, capex: 0, salaries: 0.25 },
    });
  });

  it('shows the effective cap and the floor for each category, in mono', () => {
    createStore(stateWithEconomy());
    render(<BudgetPanel />);

    const cap = screen.getByTestId('effective-cap-repairs');
    expect(cap.className).toContain('vg-mono');
    // cap = max(0.15 * 2_000_000, 300_000) = 300_000c = $3,000.00 (economy.realistic's own worked comment).
    expect(cap.textContent).toBe('$3,000.00');
    expect(screen.getByTestId('floor-repairs').textContent).toBe('$3,000.00');
  });

  it('shows a forecast-vs-envelope warning for a breached category', () => {
    createStore(stateWithEconomy()); // economy.realistic deliberately breaches 'repairs' (350_000 > 300_000 cap)
    render(<BudgetPanel />);
    expect(screen.getByTestId('forecast-warning-repairs')).toBeTruthy();
    expect(screen.queryByTestId('forecast-warning-maintenance')).toBeNull();
  });
});

describe('BudgetPanel monthly re-allocation prompt', () => {
  it('appears once a new month closes (plHistory grows) and can be dismissed', async () => {
    const store = createStore(stateWithEconomy());
    render(<BudgetPanel />);
    expect(screen.queryByTestId('reallocation-prompt')).toBeNull();

    const newMonth: GameState['economy']['plHistory'][number] = {
      monthIndex: 2,
      revenueCents: 0,
      powerCents: 0,
      leasesCents: 0,
      salariesCents: 0,
      maintenanceCents: 0,
      repairsCents: 0,
      freightCents: 0,
      contractorCents: 0,
      depreciationCents: 0,
      drPaymentsCents: 0,
    };
    const grown: GameState = {
      ...stateWithEconomy(),
      economy: { ...economyRealisticFixture, plHistory: [...economyRealisticFixture.plHistory, newMonth] },
    };
    await act(() => {
      store.replaceState(grown);
    });

    expect(screen.getByTestId('reallocation-prompt')).toBeTruthy();

    fireEvent.click(screen.getByTestId('dismiss-reallocation-prompt'));
    expect(screen.queryByTestId('reallocation-prompt')).toBeNull();
  });
});
