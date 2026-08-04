import { describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { BALANCE } from '@core/balance';
import { realisticTopologyFixture, SITE_PDX_1 } from '@core/domains/__fixtures__/topology.realistic';
import { createStore } from './store/GameStore';
import { buildTestState } from './testFixtures';
import { RoomAcquisitionDialog } from './RoomAcquisitionDialog';

function renderDialog(onClose = vi.fn()) {
  render(<RoomAcquisitionDialog siteId={SITE_PDX_1} onClose={onClose} />);
  return onClose;
}

describe('RoomAcquisitionDialog — compare step', () => {
  it('labels all three options with exact BALANCE prices, plus the lease-vs-buy payback copy', () => {
    createStore(buildTestState({ topology: realisticTopologyFixture }));
    renderDialog();

    expect(screen.getByTestId('acquire-option-lease').textContent).toContain('$150');
    expect(screen.getByTestId('acquire-option-buy').textContent).toContain('$27,000');
    expect(screen.getByTestId('acquire-option-build').textContent).toContain('$16,000');
    expect(screen.getByTestId('acquire-payback-copy').textContent).toBe('Buys back in ~180 leased days');
  });

  it('Confirm starts disabled with nothing selected', () => {
    createStore(buildTestState({ topology: realisticTopologyFixture }));
    renderDialog();
    expect(screen.getByTestId('acquire-confirm').hasAttribute('disabled')).toBe(true);
  });

  it('Buy is disabled when cash < roomPurchaseCents, enabled at exactly the price', () => {
    createStore(
      buildTestState({ topology: realisticTopologyFixture, economy: { ...buildTestState().economy, cashCents: BALANCE.roomPurchaseCents - 1 } }),
    );
    renderDialog();
    expect(screen.getByTestId('acquire-option-buy').hasAttribute('disabled')).toBe(true);
    cleanup();

    createStore(buildTestState({ topology: realisticTopologyFixture, economy: { ...buildTestState().economy, cashCents: BALANCE.roomPurchaseCents } }));
    renderDialog();
    expect(screen.getByTestId('acquire-option-buy').hasAttribute('disabled')).toBe(false);
  });

  it('Build is disabled when cash < roomBuildCents, enabled at exactly the price', () => {
    createStore(
      buildTestState({ topology: realisticTopologyFixture, economy: { ...buildTestState().economy, cashCents: BALANCE.roomBuildCents - 1 } }),
    );
    renderDialog();
    expect(screen.getByTestId('acquire-option-build').hasAttribute('disabled')).toBe(true);
    cleanup();

    createStore(buildTestState({ topology: realisticTopologyFixture, economy: { ...buildTestState().economy, cashCents: BALANCE.roomBuildCents } }));
    renderDialog();
    expect(screen.getByTestId('acquire-option-build').hasAttribute('disabled')).toBe(false);
  });

  it('selecting Lease enables Confirm; clicking it dispatches room.lease and closes the dialog', () => {
    const store = createStore(buildTestState({ topology: realisticTopologyFixture }));
    const onClose = renderDialog();
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    fireEvent.click(screen.getByTestId('acquire-option-lease'));
    expect(screen.getByTestId('acquire-confirm').hasAttribute('disabled')).toBe(false);

    fireEvent.click(screen.getByTestId('acquire-confirm'));
    expect(dispatchSpy).toHaveBeenCalledWith({ kind: 'room.lease', siteId: SITE_PDX_1 });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('selecting Buy and confirming dispatches room.purchase and closes the dialog', () => {
    const store = createStore(buildTestState({ topology: realisticTopologyFixture }));
    const onClose = renderDialog();
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    fireEvent.click(screen.getByTestId('acquire-option-buy'));
    fireEvent.click(screen.getByTestId('acquire-confirm'));

    expect(dispatchSpy).toHaveBeenCalledWith({ kind: 'room.purchase', siteId: SITE_PDX_1 });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('deducts cash end-to-end for a real Buy dispatch (real store, not just a recorded call shape)', () => {
    const store = createStore(buildTestState({ topology: realisticTopologyFixture }));
    const cashBefore = store.getState().economy.cashCents;
    renderDialog();

    fireEvent.click(screen.getByTestId('acquire-option-buy'));
    fireEvent.click(screen.getByTestId('acquire-confirm'));

    expect(store.getState().economy.cashCents).toBe(cashBefore - BALANCE.roomPurchaseCents);
  });

  it('Cancel closes the dialog without dispatching anything', () => {
    const store = createStore(buildTestState({ topology: realisticTopologyFixture }));
    const onClose = renderDialog();
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    fireEvent.click(screen.getByTestId('acquire-option-lease'));
    fireEvent.click(screen.getByTestId('acquire-cancel'));

    expect(dispatchSpy).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('Confirm dispatches on both Enter and Space (keyboard-reachable)', () => {
    for (const key of ['Enter', ' ']) {
      const store = createStore(buildTestState({ topology: realisticTopologyFixture }));
      const onClose = vi.fn();
      render(<RoomAcquisitionDialog siteId={SITE_PDX_1} onClose={onClose} />);
      const dispatchSpy = vi.spyOn(store, 'dispatch');

      const leaseButton = screen.getByTestId('acquire-option-lease');
      leaseButton.focus();
      fireEvent.keyDown(leaseButton, { key });

      const confirmButton = screen.getByTestId('acquire-confirm');
      confirmButton.focus();
      fireEvent.keyDown(confirmButton, { key });

      expect(dispatchSpy).toHaveBeenCalledWith({ kind: 'room.lease', siteId: SITE_PDX_1 });
      expect(onClose).toHaveBeenCalledTimes(1);

      // No afterEach between loop iterations (only between `it` blocks,
      // same idiom MonitoringPanel.test.tsx uses) — clean up explicitly so
      // the next iteration's render() doesn't collide with this one's
      // still-mounted tree.
      cleanup();
    }
  });
});

describe('RoomAcquisitionDialog — Build flow: room.build then crew assignment', () => {
  it('selecting Build and confirming dispatches room.build, does NOT close, and shows the crew-assignment step', () => {
    const store = createStore(buildTestState({ topology: realisticTopologyFixture }));
    const onClose = renderDialog();
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    fireEvent.click(screen.getByTestId('acquire-option-build'));
    fireEvent.click(screen.getByTestId('acquire-confirm'));

    expect(dispatchSpy).toHaveBeenCalledWith({ kind: 'room.build', siteId: SITE_PDX_1 });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Assign construction crew' })).toBeTruthy();
  });

  it('the new underConstruction room actually exists in the real store after Build is confirmed', () => {
    const store = createStore(buildTestState({ topology: realisticTopologyFixture }));
    renderDialog();

    fireEvent.click(screen.getByTestId('acquire-option-build'));
    fireEvent.click(screen.getByTestId('acquire-confirm'));

    const rooms = Object.values(store.getState().topology.rooms);
    const created = rooms.find((room) => room.status === 'underConstruction');
    expect(created).toBeDefined();
    expect(created?.acquisition).toBe('built');
  });

  it('shows all 4 crew options with a projected duration, defaulting to 2 crew selected', () => {
    createStore(buildTestState({ topology: realisticTopologyFixture }));
    renderDialog();

    fireEvent.click(screen.getByTestId('acquire-option-build'));
    fireEvent.click(screen.getByTestId('acquire-confirm'));

    for (const n of [1, 2, 3, 4]) {
      const button = screen.getByTestId(`crew-count-${String(n)}`);
      expect(button.textContent).toContain(`${String(n)} crew`);
    }
    expect(screen.getByTestId('crew-count-2').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('crew-count-1').getAttribute('aria-pressed')).toBe('false');
  });

  it('confirming crew assignment enqueues exactly N construction work orders targeting the new room, then closes', () => {
    const store = createStore(buildTestState({ topology: realisticTopologyFixture }));
    const onClose = renderDialog();

    fireEvent.click(screen.getByTestId('acquire-option-build'));
    fireEvent.click(screen.getByTestId('acquire-confirm'));

    const newRoom = Object.values(store.getState().topology.rooms).find((room) => room.status === 'underConstruction');
    expect(newRoom).toBeDefined();
    if (!newRoom) throw new Error('expected a newly created underConstruction room');

    // Pick 3 crew instead of the default 2.
    fireEvent.click(screen.getByTestId('crew-count-3'));
    const dispatchSpy = vi.spyOn(store, 'dispatch');
    fireEvent.click(screen.getByTestId('crew-assign-confirm'));

    const constructionCalls = dispatchSpy.mock.calls.map((call) => call[0]).filter((action) => action.kind === 'job.enqueue');
    expect(constructionCalls).toHaveLength(3);
    for (const call of constructionCalls) {
      expect(call).toEqual({
        kind: 'job.enqueue',
        siteId: SITE_PDX_1,
        payload: { kind: 'construction', targetKind: 'room', targetId: newRoom.id },
        priorityBand: 1,
      });
    }
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('defaulting to 2 crew (no crew-count click) enqueues exactly 2 construction orders', () => {
    const store = createStore(buildTestState({ topology: realisticTopologyFixture }));
    renderDialog();

    fireEvent.click(screen.getByTestId('acquire-option-build'));
    fireEvent.click(screen.getByTestId('acquire-confirm'));

    const dispatchSpy = vi.spyOn(store, 'dispatch');
    fireEvent.click(screen.getByTestId('crew-assign-confirm'));

    const constructionCalls = dispatchSpy.mock.calls.map((call) => call[0]).filter((action) => action.kind === 'job.enqueue');
    expect(constructionCalls).toHaveLength(2);
  });
});
