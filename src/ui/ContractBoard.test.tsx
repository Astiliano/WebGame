import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/preact';
import type { ActiveContract } from '@core/domains/contracts';
import { contractsRealisticState, CONTRACT_ID_CPU_INFERENCE_1 } from '@core/domains/__fixtures__/contracts.realistic';
import { assetsRealisticFixture, RACK_AC1_1, RACK_AC1_2 } from '@core/domains/__fixtures__/assets.realistic';
import { realisticTopologyFixture, ROOM_PDX_1_STARTER } from '@core/domains/__fixtures__/topology.realistic';
import { SITE_TRIAL, verdigrisRealisticFixture } from '@core/domains/__fixtures__/verdigris.realistic';
import { contractId, offerId } from '@core/ids';
import { COOLING_LANE_WIDTH, SLOT_SIZE } from '@scene/renderer';
import type { GameState } from '@core/types';
import { createStore } from './store/GameStore';
import { buildTestState } from './testFixtures';
import { ContractBoard } from './ContractBoard';

// contracts.realistic.ts's board offers aren't individually exported (only
// contractsRealisticState as a whole) — this id is a literal transcription
// of that fixture's first cpu-inference board offer.
const OFFER_CPU_INFERENCE_1 = offerId('offer-board-cpu-inf-1');

function stateWithBoard(): GameState {
  return buildTestState({
    topology: realisticTopologyFixture,
    assets: assetsRealisticFixture,
    contracts: contractsRealisticState,
    verdigris: verdigrisRealisticFixture,
  });
}

function unplacedContract(): ActiveContract {
  return {
    id: contractId('contract-unplaced-1'),
    offer: {
      id: offerId('offer-unplaced-1'),
      archetype: 'inference',
      workloadClass: 'cpu',
      requiredTier: 'AC1',
      computeSlots: 1,
      maxDrawMW: 0.5,
      ratePerHourCents: 7_200,
      durationTicks: null,
      slaUptimePct: 99,
      expiresAtTick: 50_000,
      anchor: false,
    },
    acceptedAtTick: 10,
    placements: [],
    outages: [],
    breaches: 0,
    cancelled: false,
    anchorVariant: null,
    anchorBonusStars: null,
    anchorSignedTier: null,
  };
}

function mountCanvasStub(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.setAttribute('data-testid', 'room-scene-canvas');
  canvas.getBoundingClientRect = () => ({
    left: 0,
    top: 0,
    right: 400,
    bottom: 400,
    width: 400,
    height: 400,
    x: 0,
    y: 0,
    toJSON: () => '',
  });
  document.body.appendChild(canvas);
  return canvas;
}

describe('ContractBoard', () => {
  it('renders board offers with an expiry countdown and Accept dispatches contract.accept', () => {
    const store = createStore(stateWithBoard());
    render(<ContractBoard roomId={ROOM_PDX_1_STARTER} />);
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    // Assert the countdown BEFORE accepting: contracts' real reducer (T4.2)
    // consumes the offer on contract.accept (board → active), so the row —
    // and its expiry span — legitimately disappear after the click. The
    // original stub-era ordering asserted expiry after accept and broke the
    // moment the domain went real.
    expect(screen.getByTestId(`offer-expiry-${OFFER_CPU_INFERENCE_1}`).textContent).toMatch(/\d+d \d+h|Expired/);

    const acceptButton = screen.getByTestId(`accept-${OFFER_CPU_INFERENCE_1}`);
    fireEvent.click(acceptButton);

    expect(dispatchSpy).toHaveBeenCalledWith({ kind: 'contract.accept', offerId: OFFER_CPU_INFERENCE_1 });
    // Real-reducer behavior: the accepted offer leaves the board.
    expect(screen.queryByTestId(`offer-row-${OFFER_CPU_INFERENCE_1}`)).toBeNull();
  });

  it('shows Migrate (not Assign) for an already-placed active contract, and dispatches contract.assign on the selected rack via click AND keyboard', () => {
    const store = createStore(stateWithBoard());
    render(<ContractBoard roomId={ROOM_PDX_1_STARTER} />);
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    const button = screen.getByTestId(`assign-${CONTRACT_ID_CPU_INFERENCE_1}`);
    expect(button.textContent).toBe('Migrate');
    expect(button.getAttribute('data-scene-action')).toBe('migrate');

    const select = screen.getByTestId(`assign-target-${CONTRACT_ID_CPU_INFERENCE_1}`);
    fireEvent.change(select, { target: { value: RACK_AC1_2 } });
    const expected = { kind: 'contract.assign' as const, contractId: CONTRACT_ID_CPU_INFERENCE_1, rackId: RACK_AC1_2 };

    fireEvent.click(button);
    expect(dispatchSpy).toHaveBeenCalledWith(expected);

    for (const key of ['Enter', ' ']) {
      dispatchSpy.mockClear();
      button.focus();
      fireEvent.keyDown(button, { key });
      expect(dispatchSpy).toHaveBeenCalledTimes(1);
      expect(dispatchSpy).toHaveBeenCalledWith(expected);
    }
  });

  it('shows Assign (not Migrate) for an unplaced active contract, and dispatches contract.assign via click AND keyboard', () => {
    const contract = unplacedContract();
    const state = stateWithBoard();
    const store = createStore({
      ...state,
      contracts: { ...state.contracts, active: { ...state.contracts.active, [contract.id]: contract } },
    });
    render(<ContractBoard roomId={ROOM_PDX_1_STARTER} />);
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    const button = screen.getByTestId(`assign-${contract.id}`);
    expect(button.textContent).toBe('Assign');
    expect(button.getAttribute('data-scene-action')).toBe('assign');

    const select = screen.getByTestId(`assign-target-${contract.id}`);
    fireEvent.change(select, { target: { value: RACK_AC1_1 } });
    const expected = { kind: 'contract.assign' as const, contractId: contract.id, rackId: RACK_AC1_1 };

    fireEvent.click(button);
    expect(dispatchSpy).toHaveBeenCalledWith(expected);

    for (const key of ['Enter', ' ']) {
      dispatchSpy.mockClear();
      button.focus();
      fireEvent.keyDown(button, { key });
      expect(dispatchSpy).toHaveBeenCalledTimes(1);
      expect(dispatchSpy).toHaveBeenCalledWith(expected);
    }
  });

  it('shows the numeric pattern-peek preview on hover once power is visible (post-EV2/trial)', () => {
    const state = stateWithBoard();
    // verdigrisRealisticFixture's SITE_TRIAL has an active trial grant ->
    // selectPowerVisible true — retarget topology's one site to that same
    // id so the gate reads it.
    createStore({
      ...state,
      topology: { ...realisticTopologyFixture, sites: { [SITE_TRIAL]: { id: SITE_TRIAL, name: 'PDX-1', feedCapacityMW: 30, feedUpgradesPurchased: 0 } } },
    });

    render(<ContractBoard roomId={ROOM_PDX_1_STARTER} />);

    expect(screen.queryByTestId(`offer-pattern-${OFFER_CPU_INFERENCE_1}`)).toBeNull();
    fireEvent.mouseEnter(screen.getByTestId(`offer-row-${OFFER_CPU_INFERENCE_1}`));
    expect(screen.getByTestId(`offer-pattern-${OFFER_CPU_INFERENCE_1}`)).toBeTruthy();
  });

  it('does not show the pattern-peek preview when power is not visible (no EV2/trial)', () => {
    createStore(buildTestState({ topology: realisticTopologyFixture, contracts: contractsRealisticState }));
    render(<ContractBoard roomId={ROOM_PDX_1_STARTER} />);

    fireEvent.mouseEnter(screen.getByTestId(`offer-row-${OFFER_CPU_INFERENCE_1}`));
    expect(screen.queryByTestId(`offer-pattern-${OFFER_CPU_INFERENCE_1}`)).toBeNull();
  });

  it('wires a drag source that dispatches contract.assign when dropped over a rack entity (RoomScene hit-test)', () => {
    const contract = unplacedContract();
    const state = stateWithBoard();
    const store = createStore({
      ...state,
      contracts: { ...state.contracts, active: { ...state.contracts.active, [contract.id]: contract } },
    });
    const dispatchSpy = vi.spyOn(store, 'dispatch');
    const canvas = mountCanvasStub();

    render(<ContractBoard roomId={ROOM_PDX_1_STARTER} />);

    // RACK_AC1_1 is row 1, slot index 0 (renderer.test.ts asserts the same
    // layout math against this fixture) -> its box center in canvas-local
    // (== client, since the mocked rect is at 0,0) coordinates.
    const targetX = COOLING_LANE_WIDTH + SLOT_SIZE / 2;
    const targetY = SLOT_SIZE / 2;
    const dragHandle = screen.getByTestId(`drag-source-${contract.id}`);

    dragHandle.dispatchEvent(new PointerEvent('pointerdown', { clientX: 0, clientY: 0, pointerId: 1, bubbles: true }));
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: targetX, clientY: targetY, pointerId: 1, bubbles: true }));
    window.dispatchEvent(new PointerEvent('pointerup', { clientX: targetX, clientY: targetY, pointerId: 1, bubbles: true }));

    expect(dispatchSpy).toHaveBeenCalledWith({ kind: 'contract.assign', contractId: contract.id, rackId: RACK_AC1_1 });
    document.body.removeChild(canvas);
  });

  it('does not dispatch on drop when nothing is under the drop point', () => {
    const contract = unplacedContract();
    const state = stateWithBoard();
    const store = createStore({
      ...state,
      contracts: { ...state.contracts, active: { ...state.contracts.active, [contract.id]: contract } },
    });
    const dispatchSpy = vi.spyOn(store, 'dispatch');
    const canvas = mountCanvasStub();

    render(<ContractBoard roomId={ROOM_PDX_1_STARTER} />);
    const dragHandle = screen.getByTestId(`drag-source-${contract.id}`);

    dragHandle.dispatchEvent(new PointerEvent('pointerdown', { clientX: 0, clientY: 0, pointerId: 1, bubbles: true }));
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: 9_999, clientY: 9_999, pointerId: 1, bubbles: true }));
    window.dispatchEvent(new PointerEvent('pointerup', { clientX: 9_999, clientY: 9_999, pointerId: 1, bubbles: true }));

    expect(dispatchSpy).not.toHaveBeenCalled();
    document.body.removeChild(canvas);
  });

  it('does not throw on drop when there is no room-scene-canvas in the DOM', () => {
    const contract = unplacedContract();
    const state = stateWithBoard();
    createStore({ ...state, contracts: { ...state.contracts, active: { ...state.contracts.active, [contract.id]: contract } } });

    render(<ContractBoard roomId={ROOM_PDX_1_STARTER} />);
    const dragHandle = screen.getByTestId(`drag-source-${contract.id}`);

    expect(() => {
      dragHandle.dispatchEvent(new PointerEvent('pointerdown', { clientX: 0, clientY: 0, pointerId: 1, bubbles: true }));
      window.dispatchEvent(new PointerEvent('pointermove', { clientX: 50, clientY: 50, pointerId: 1, bubbles: true }));
      window.dispatchEvent(new PointerEvent('pointerup', { clientX: 50, clientY: 50, pointerId: 1, bubbles: true }));
    }).not.toThrow();
  });
});
