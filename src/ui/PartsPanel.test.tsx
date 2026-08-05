import { describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { BALANCE } from '@core/balance';
import { siteId } from '@core/ids';
import type { GameState } from '@core/types';
import { createStore } from './store/GameStore';
import { buildTestState } from './testFixtures';
import { PartsPanel } from './PartsPanel';

const SITE = siteId('site-parts-test');

describe('PartsPanel — stock', () => {
  it("shows the site's stock count (lazy default when no explicit depot exists)", () => {
    createStore(buildTestState());
    render(<PartsPanel siteId={SITE} />);
    expect(screen.getByTestId('parts-stock-value').textContent).toBe(`${String(BALANCE.parts.orderBatch)} parts in stock`);
  });

  it('shows an explicit depot stock value', () => {
    const base = buildTestState();
    const state: GameState = { ...base, workforce: { ...base.workforce, parts: { [SITE]: { stock: 2, pending: [], autoRestock: false, restockThreshold: 2 } } } };
    createStore(state);
    render(<PartsPanel siteId={SITE} />);
    expect(screen.getByTestId('parts-stock-value').textContent).toBe('2 parts in stock');
  });
});

describe('PartsPanel — order', () => {
  it('dispatches parts.order with {siteId, qty: BALANCE.parts.orderBatch} on click', () => {
    const store = createStore(buildTestState());
    render(<PartsPanel siteId={SITE} />);
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    fireEvent.click(screen.getByTestId('parts-order-button'));

    expect(dispatchSpy).toHaveBeenCalledWith({ kind: 'parts.order', siteId: SITE, qty: BALANCE.parts.orderBatch });
  });

  it('dispatches on both Enter and Space (keyboard activation)', () => {
    for (const key of ['Enter', ' ']) {
      const store = createStore(buildTestState());
      render(<PartsPanel siteId={SITE} />);
      const dispatchSpy = vi.spyOn(store, 'dispatch');
      const button = screen.getByTestId('parts-order-button');

      button.focus();
      fireEvent.keyDown(button, { key });

      expect(dispatchSpy).toHaveBeenCalledWith({ kind: 'parts.order', siteId: SITE, qty: BALANCE.parts.orderBatch });

      cleanup(); // no afterEach between loop iterations
    }
  });

  it('a real dispatch (not a mock) creates an in-flight order, deducting cash for both halves', () => {
    const store = createStore(buildTestState());
    const cashBefore = store.getState().economy.cashCents;
    render(<PartsPanel siteId={SITE} />);

    fireEvent.click(screen.getByTestId('parts-order-button'));

    const expectedRepairsCents = BALANCE.parts.orderBatch * BALANCE.parts.unitCostCents;
    const expectedFreightCents = Math.round(BALANCE.parts.orderBatch * BALANCE.parts.unitCostCents * BALANCE.parts.freightFeeFraction);
    expect(store.getState().economy.cashCents).toBe(cashBefore - expectedRepairsCents - expectedFreightCents);
  });
});

describe('PartsPanel — pending orders', () => {
  it('shows "No pending orders." when nothing is in flight', () => {
    createStore(buildTestState());
    render(<PartsPanel siteId={SITE} />);
    expect(screen.getByText('No pending orders.')).toBeTruthy();
  });

  it('renders each pending order with its ETA (durationFmt of arrivesAtTick - now)', () => {
    const base = buildTestState();
    const state: GameState = {
      ...base,
      meta: { ...base.meta, tick: 1_000 },
      workforce: {
        ...base.workforce,
        parts: { [SITE]: { stock: 0, pending: [{ qty: 5, arrivesAtTick: 15_400 }], autoRestock: false, restockThreshold: 2 } },
      },
    };
    createStore(state);
    render(<PartsPanel siteId={SITE} />);

    expect(screen.getByTestId('parts-pending-0').textContent).toContain('5 parts');
    expect(screen.getByTestId('parts-pending-0').textContent).toContain('arriving in');
  });
});

describe('PartsPanel — auto-restock toggle + threshold', () => {
  it('reflects the current autoRestock/threshold state', () => {
    const base = buildTestState();
    const state: GameState = { ...base, workforce: { ...base.workforce, parts: { [SITE]: { stock: 5, pending: [], autoRestock: true, restockThreshold: 3 } } } };
    createStore(state);
    render(<PartsPanel siteId={SITE} />);

    expect(screen.getByTestId<HTMLInputElement>('parts-auto-restock-toggle').checked).toBe(true);
    expect(screen.getByTestId<HTMLInputElement>('parts-auto-restock-threshold').value).toBe('3');
  });

  it('dispatches parts.setAutoRestock with the flipped enabled flag and the current threshold when the toggle is clicked', () => {
    const store = createStore(buildTestState());
    render(<PartsPanel siteId={SITE} />);
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    fireEvent.click(screen.getByTestId('parts-auto-restock-toggle'));

    expect(dispatchSpy).toHaveBeenCalledWith({ kind: 'parts.setAutoRestock', siteId: SITE, enabled: true, threshold: BALANCE.parts.defaultRestockThreshold });
  });

  it('dispatches parts.setAutoRestock with the new threshold and the current enabled flag when the threshold input changes', () => {
    const base = buildTestState();
    const state: GameState = { ...base, workforce: { ...base.workforce, parts: { [SITE]: { stock: 5, pending: [], autoRestock: true, restockThreshold: 2 } } } };
    const store = createStore(state);
    render(<PartsPanel siteId={SITE} />);
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    fireEvent.change(screen.getByTestId('parts-auto-restock-threshold'), { target: { value: '7' } });

    expect(dispatchSpy).toHaveBeenCalledWith({ kind: 'parts.setAutoRestock', siteId: SITE, enabled: true, threshold: 7 });
  });
});
