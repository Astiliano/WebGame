import { describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import type { Rack } from '@core/domains/assets';
import type { ActiveContract } from '@core/domains/contracts';
import { generateAnchorOffer } from '@core/domains/contracts';
import type { HardwareTier } from '@core/domain-types';
import { contractsRealisticState, CONTRACT_ID_CPU_INFERENCE_1 } from '@core/domains/__fixtures__/contracts.realistic';
import { assetsRealisticFixture, RACK_AC1_1, RACK_AC1_2, RACK_AC1_3, RACK_G1_2 } from '@core/domains/__fixtures__/assets.realistic';
import { realisticTopologyFixture, ROOM_PDX_1_STARTER, ROW_PDX_1_2, SITE_PDX_1 } from '@core/domains/__fixtures__/topology.realistic';
import { SITE_TRIAL, verdigrisRealisticFixture } from '@core/domains/__fixtures__/verdigris.realistic';
import type { RackId, SlotId } from '@core/ids';
import { contractId, offerId, placementId, rackId, roomId, rowId, siteId, slotId } from '@core/ids';
import { COOLING_LANE_WIDTH, SLOT_SIZE } from '@scene/renderer';
import { stubOnlyState } from '@core/fixtures/gameState.stubOnly';
import type { GameState } from '@core/types';
import { createStore } from './store/GameStore';
import { buildTestState } from './testFixtures';
import { rackLabel } from './format';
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

// Beta B6.4: adds one more free (0-used-compute-slot), online G1 rack at
// SITE_PDX_1 — 'rack-g1-3', in row 2's first (otherwise-empty) slot — so an
// anchor offer's requiredTier: 'G1' has 2 dedicated-capable racks available
// ('rack-g1-2', already unreferenced by contractsRealisticState's own
// placements, plus this new one). 'rack-g1-1' stays occupied (contract-gpu-
// inf-1's own placement), the fixture's one deliberately non-dedicated G1
// rack.
const RACK_G1_3 = rackId('rack-g1-3');
const SLOT_ROW2_1 = slotId('slot-row-pdx-1-2-1');

function stateWithAnchorSetup(): GameState {
  const base = stateWithBoard();
  const rackG1_3: Rack = {
    id: RACK_G1_3,
    tier: 'G1',
    condition: 100,
    ageTicks: 0,
    purchaseCents: 0,
    purchasedAtTick: 0,
    location: { kind: 'slot', slotId: SLOT_ROW2_1 },
    online: true,
    scheduledFailure: null,
    history: [],
  };
  return {
    ...base,
    topology: {
      ...base.topology,
      slots: { ...base.topology.slots, [SLOT_ROW2_1]: { id: SLOT_ROW2_1, rowId: ROW_PDX_1_2, rackId: RACK_G1_3 } },
    },
    assets: { ...base.assets, racks: { ...base.assets.racks, [RACK_G1_3]: rackG1_3 } },
  };
}

function withAnchorOffer(state: GameState, offeredAtTick: number): { state: GameState; offerId: string } {
  const offer = generateAnchorOffer(SITE_PDX_1, 'G1', offeredAtTick);
  return {
    state: {
      ...state,
      contracts: {
        ...state.contracts,
        board: { ...state.contracts.board, [offer.id]: offer },
        anchorOfferState: { ...state.contracts.anchorOfferState, [SITE_PDX_1]: { eligibleSinceTick: 0, offeredAtTick } },
      },
    },
    offerId: offer.id,
  };
}

// Beta B6.4: a fully self-contained anchor contract + its own dedicated
// 2-rack pair + site, isolated from the shared "realistic" fixtures so the
// renewal gate's two inputs (live rep stars, the pair's live tier) can be
// set precisely per test without disturbing anything else.
const ANCHOR_RENEW_SITE = siteId('site-anchor-renew-test');
const ANCHOR_RENEW_ROOM = roomId('room-anchor-renew-test');
const ANCHOR_RENEW_ROW = rowId('row-anchor-renew-test');
const ANCHOR_RENEW_SLOT_A = slotId('slot-anchor-renew-a');
const ANCHOR_RENEW_SLOT_B = slotId('slot-anchor-renew-b');
const ANCHOR_RENEW_RACK_A = rackId('rack-anchor-renew-a');
const ANCHOR_RENEW_RACK_B = rackId('rack-anchor-renew-b');
const ANCHOR_RENEW_CONTRACT_ID = contractId('contract-anchor-renew-test');
const ANCHOR_RENEW_PLACEMENT_A = placementId('placement-anchor-renew-a');
const ANCHOR_RENEW_PLACEMENT_B = placementId('placement-anchor-renew-b');

function anchorRenewalState(opts: { anchorBonusStars: 3 | 4 | 5; pairTier: HardwareTier; repPoints: number }): GameState {
  const rackAtTier = (id: RackId, slot: SlotId): Rack => ({
    id,
    tier: opts.pairTier,
    condition: 100,
    ageTicks: 0,
    purchaseCents: 0,
    purchasedAtTick: 0,
    location: { kind: 'slot', slotId: slot },
    online: true,
    scheduledFailure: null,
    history: [],
  });

  const offer = generateAnchorOffer(ANCHOR_RENEW_SITE, opts.pairTier, 0);
  const contract: ActiveContract = {
    id: ANCHOR_RENEW_CONTRACT_ID,
    offer: { ...offer, id: offerId('offer-anchor-renew-signed') },
    acceptedAtTick: 0,
    placements: [ANCHOR_RENEW_PLACEMENT_A, ANCHOR_RENEW_PLACEMENT_B],
    outages: [],
    breaches: 0,
    cancelled: false,
    anchorVariant: 'premium',
    anchorBonusStars: opts.anchorBonusStars,
    anchorSignedTier: opts.pairTier,
  };

  return buildTestState({
    topology: {
      ...stubOnlyState.topology,
      sites: { [ANCHOR_RENEW_SITE]: { id: ANCHOR_RENEW_SITE, name: 'Anchor Renew Site', feedCapacityMW: 30, feedUpgradesPurchased: 0 } },
      rooms: {
        [ANCHOR_RENEW_ROOM]: {
          id: ANCHOR_RENEW_ROOM,
          siteId: ANCHOR_RENEW_SITE,
          acquisition: 'leased',
          leasePerDayCents: 0,
          floorPositions: 10,
          status: 'active',
          openedAtTick: 0,
          isStarterRoom: true,
          facilityFeedCapacityMW: 6,
        },
      },
      rows: {
        [ANCHOR_RENEW_ROW]: { id: ANCHOR_RENEW_ROW, roomId: ANCHOR_RENEW_ROOM, floorPosition: 1, breakerLimitMW: 13, breakerUpgrade: 'none', energized: true },
      },
      slots: {
        [ANCHOR_RENEW_SLOT_A]: { id: ANCHOR_RENEW_SLOT_A, rowId: ANCHOR_RENEW_ROW, rackId: ANCHOR_RENEW_RACK_A },
        [ANCHOR_RENEW_SLOT_B]: { id: ANCHOR_RENEW_SLOT_B, rowId: ANCHOR_RENEW_ROW, rackId: ANCHOR_RENEW_RACK_B },
      },
    },
    assets: {
      ...stubOnlyState.assets,
      racks: {
        [ANCHOR_RENEW_RACK_A]: rackAtTier(ANCHOR_RENEW_RACK_A, ANCHOR_RENEW_SLOT_A),
        [ANCHOR_RENEW_RACK_B]: rackAtTier(ANCHOR_RENEW_RACK_B, ANCHOR_RENEW_SLOT_B),
      },
    },
    contracts: {
      ...stubOnlyState.contracts,
      active: { [contract.id]: contract },
      placements: {
        [ANCHOR_RENEW_PLACEMENT_A]: { id: ANCHOR_RENEW_PLACEMENT_A, contractId: contract.id, rackId: ANCHOR_RENEW_RACK_A, suspended: false, suspendedReason: null },
        [ANCHOR_RENEW_PLACEMENT_B]: { id: ANCHOR_RENEW_PLACEMENT_B, contractId: contract.id, rackId: ANCHOR_RENEW_RACK_B, suspended: false, suspendedReason: null },
      },
      repPoints: { [ANCHOR_RENEW_SITE]: opts.repPoints },
      anchorSlot: { [ANCHOR_RENEW_SITE]: contract.id },
    },
  });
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

// Zero-UI trio: contract.buyout — real + fully tested at the domain level
// (contracts.ts:1154) with zero UI dispatch surface. contractCpuInference1's
// fixture rate (11_520/hr) -> dailyRevenueCents 276_480 ->
// round(276_480 * 3) = 829_440 ($8,294.40).
describe('ContractBoard — contract buyout (whole-branch review fix wave, zero-UI trio)', () => {
  it('shows the real 3x-daily-revenue price on every active (non-cancelled) contract', () => {
    createStore(stateWithBoard());
    render(<ContractBoard roomId={ROOM_PDX_1_STARTER} />);

    expect(screen.getByTestId(`buyout-${CONTRACT_ID_CPU_INFERENCE_1}`).textContent).toBe('Buy Out — $8,294.40 (3x daily revenue)');
  });

  it('requires an explicit confirm step and dispatches contract.buyout only on Confirm', () => {
    const store = createStore(stateWithBoard());
    render(<ContractBoard roomId={ROOM_PDX_1_STARTER} />);
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    expect(screen.queryByRole('alertdialog')).toBeNull();
    fireEvent.click(screen.getByTestId(`buyout-${CONTRACT_ID_CPU_INFERENCE_1}`));

    const dialog = screen.getByRole('alertdialog', { name: 'Confirm contract buyout' });
    expect(dialog.textContent).toContain('$8,294.40');
    expect(dispatchSpy).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId(`buyout-confirm-yes-${CONTRACT_ID_CPU_INFERENCE_1}`));
    expect(dispatchSpy).toHaveBeenCalledWith({ kind: 'contract.buyout', contractId: CONTRACT_ID_CPU_INFERENCE_1 });
    // contracts.ts's closeContract removes a bought-out contract from
    // `active` entirely (moved to history), same as any other closure path
    // (completed/expired) — never left sitting in `active` with cancelled: true.
    expect(store.getState().contracts.active[CONTRACT_ID_CPU_INFERENCE_1]).toBeUndefined();
    expect(store.getState().contracts.history.some((entry) => entry.contractId === CONTRACT_ID_CPU_INFERENCE_1 && entry.outcome === 'boughtOut')).toBe(true);
  });

  it('is keyboard-activatable (Enter and Space) through to the confirm dialog', () => {
    createStore(stateWithBoard());
    render(<ContractBoard roomId={ROOM_PDX_1_STARTER} />);

    const button = screen.getByTestId(`buyout-${CONTRACT_ID_CPU_INFERENCE_1}`);
    button.focus();
    fireEvent.keyDown(button, { key: 'Enter' });
    expect(screen.getByRole('alertdialog', { name: 'Confirm contract buyout' })).toBeTruthy();
  });

  it('Cancel closes the confirm step without dispatching', () => {
    const store = createStore(stateWithBoard());
    render(<ContractBoard roomId={ROOM_PDX_1_STARTER} />);
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    fireEvent.click(screen.getByTestId(`buyout-${CONTRACT_ID_CPU_INFERENCE_1}`));
    fireEvent.click(screen.getByTestId(`buyout-cancel-${CONTRACT_ID_CPU_INFERENCE_1}`));

    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(dispatchSpy).not.toHaveBeenCalled();
  });

  it('disables the buyout control (and the confirm step, if somehow reached) when cash is short', () => {
    const store = createStore({ ...stateWithBoard(), economy: { ...stateWithBoard().economy, cashCents: 0 } });
    render(<ContractBoard roomId={ROOM_PDX_1_STARTER} />);
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    const button = screen.getByTestId(`buyout-${CONTRACT_ID_CPU_INFERENCE_1}`);
    expect(button.hasAttribute('disabled')).toBe(true);
    fireEvent.click(button);
    // A disabled button's own click is a no-op — no confirm dialog ever opens.
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(dispatchSpy).not.toHaveBeenCalled();
  });
});

describe('ContractBoard — anchor offer card (Beta B6.4)', () => {
  it('does not render the anchor card when no anchor offer is surfaced', () => {
    createStore(stateWithBoard());
    render(<ContractBoard roomId={ROOM_PDX_1_STARTER} />);
    expect(screen.queryByTestId(/^anchor-offer-/)).toBeNull();
  });

  it('renders the anchor card only for the anchor offer, and never lists it as a regular offer row', () => {
    const { state, offerId: anchorOfferIdValue } = withAnchorOffer(stateWithAnchorSetup(), 1_000);
    createStore(state);
    render(<ContractBoard roomId={ROOM_PDX_1_STARTER} />);

    expect(screen.getByTestId(`anchor-offer-${anchorOfferIdValue}`)).toBeTruthy();
    expect(screen.queryByTestId(`offer-row-${anchorOfferIdValue}`)).toBeNull();
    // The fixture's regular (non-anchor) offers still render normally.
    expect(screen.getByTestId(`offer-row-${OFFER_CPU_INFERENCE_1}`)).toBeTruthy();
  });

  // A fresh store per press (not one store reused across click + both key
  // presses) — same precedent as MonitoringPanel.test.tsx's own "dispatches
  // on both Enter and Space" test: vi.spyOn wraps dispatch rather than
  // replacing it, so a successful anchor.sign actually signs (the store is
  // real), which occupies the 2 dedicated racks and disables both variant
  // buttons on the next render — a second press on the SAME store would be
  // a legitimate no-op, not evidence the handler is broken.
  it('Premium dispatches anchor.sign {siteId, variant: premium, rackIds} via click, and via Enter/Space', () => {
    const expected = { kind: 'anchor.sign' as const, siteId: SITE_PDX_1, variant: 'premium' as const, rackIds: [RACK_G1_2, RACK_G1_3] as [RackId, RackId] };

    const { state: clickState } = withAnchorOffer(stateWithAnchorSetup(), 1_000);
    const clickStore = createStore(clickState);
    render(<ContractBoard roomId={ROOM_PDX_1_STARTER} />);
    const clickDispatchSpy = vi.spyOn(clickStore, 'dispatch');
    const clickButton = screen.getByTestId('anchor-sign-premium');
    expect(clickButton.hasAttribute('disabled')).toBe(false);
    fireEvent.click(clickButton);
    expect(clickDispatchSpy).toHaveBeenCalledWith(expected);

    for (const key of ['Enter', ' ']) {
      cleanup();
      const { state: keyState } = withAnchorOffer(stateWithAnchorSetup(), 1_000);
      const store = createStore(keyState);
      render(<ContractBoard roomId={ROOM_PDX_1_STARTER} />);
      const dispatchSpy = vi.spyOn(store, 'dispatch');
      const button = screen.getByTestId('anchor-sign-premium');

      button.focus();
      fireEvent.keyDown(button, { key });
      expect(dispatchSpy).toHaveBeenCalledTimes(1);
      expect(dispatchSpy).toHaveBeenCalledWith(expected);
    }
  });

  it('Standard dispatches anchor.sign {siteId, variant: standard, rackIds} via click, and via Enter/Space', () => {
    const expected = { kind: 'anchor.sign' as const, siteId: SITE_PDX_1, variant: 'standard' as const, rackIds: [RACK_G1_2, RACK_G1_3] as [RackId, RackId] };

    const { state: clickState } = withAnchorOffer(stateWithAnchorSetup(), 1_000);
    const clickStore = createStore(clickState);
    render(<ContractBoard roomId={ROOM_PDX_1_STARTER} />);
    const clickDispatchSpy = vi.spyOn(clickStore, 'dispatch');
    const clickButton = screen.getByTestId('anchor-sign-standard');
    fireEvent.click(clickButton);
    expect(clickDispatchSpy).toHaveBeenCalledWith(expected);

    for (const key of ['Enter', ' ']) {
      cleanup();
      const { state: keyState } = withAnchorOffer(stateWithAnchorSetup(), 1_000);
      const store = createStore(keyState);
      render(<ContractBoard roomId={ROOM_PDX_1_STARTER} />);
      const dispatchSpy = vi.spyOn(store, 'dispatch');
      const button = screen.getByTestId('anchor-sign-standard');

      button.focus();
      fireEvent.keyDown(button, { key });
      expect(dispatchSpy).toHaveBeenCalledTimes(1);
      expect(dispatchSpy).toHaveBeenCalledWith(expected);
    }
  });

  it('disables both variant buttons when fewer than 2 dedicated racks are available, and a click/synthetic dispatch is a no-op', () => {
    let { state } = withAnchorOffer(stateWithAnchorSetup(), 1_000);
    // Occupy rack-g1-2 (the fixture's other free G1 rack) so only the newly
    // added rack-g1-3 remains dedicated-capable — fewer than 2.
    const occupyingContract: ActiveContract = {
      ...unplacedContract(),
      id: contractId('contract-occupies-g1-2'),
      offer: { ...unplacedContract().offer, id: offerId('offer-occupies-g1-2'), requiredTier: 'G1', workloadClass: 'gpu' },
      placements: [placementId('placement-occupies-g1-2')],
    };
    state = {
      ...state,
      contracts: {
        ...state.contracts,
        active: { ...state.contracts.active, [occupyingContract.id]: occupyingContract },
        placements: {
          ...state.contracts.placements,
          [placementId('placement-occupies-g1-2')]: {
            id: placementId('placement-occupies-g1-2'),
            contractId: occupyingContract.id,
            rackId: RACK_G1_2,
            suspended: false,
            suspendedReason: null,
          },
        },
      },
    };
    const store = createStore(state);
    render(<ContractBoard roomId={ROOM_PDX_1_STARTER} />);
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    const premium = screen.getByTestId('anchor-sign-premium');
    const standard = screen.getByTestId('anchor-sign-standard');
    expect(premium.hasAttribute('disabled')).toBe(true);
    expect(standard.hasAttribute('disabled')).toBe(true);

    fireEvent.click(premium);
    fireEvent.click(standard);
    expect(dispatchSpy).not.toHaveBeenCalled();
  });
});

describe('ContractBoard — anchor renewal (Beta B6.4)', () => {
  it('shows Renew and dispatches anchor.renew when live rep exceeds the stored bonus stars AND the pair tier qualifies for a higher step', () => {
    // anchorBonusStars 3, pair G2 (eligible up to 4★), rep at 130 pts (4★ live).
    const state = anchorRenewalState({ anchorBonusStars: 3, pairTier: 'G2', repPoints: 130 });
    const store = createStore(state);
    render(<ContractBoard roomId={ANCHOR_RENEW_ROOM} />);
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    const button = screen.getByTestId(`anchor-renew-${ANCHOR_RENEW_CONTRACT_ID}`);
    fireEvent.click(button);
    expect(dispatchSpy).toHaveBeenCalledWith({ kind: 'anchor.renew', contractId: ANCHOR_RENEW_CONTRACT_ID });
  });

  it('hides Renew when live rep has not exceeded the stored bonus stars, even though the pair tier would qualify', () => {
    // anchorBonusStars 3, pair G2 (eligible up to 4★), rep only at 55 pts (3★ live — not > 3).
    const state = anchorRenewalState({ anchorBonusStars: 3, pairTier: 'G2', repPoints: 55 });
    createStore(state);
    render(<ContractBoard roomId={ANCHOR_RENEW_ROOM} />);
    expect(screen.queryByTestId(`anchor-renew-${ANCHOR_RENEW_CONTRACT_ID}`)).toBeNull();
  });

  it('hides Renew when the pair tier does not qualify for a higher step, even though live rep is high enough', () => {
    // anchorBonusStars 3, pair still G1 (eligible only up to 3★, not > 3), rep at 130 pts (4★ live).
    const state = anchorRenewalState({ anchorBonusStars: 3, pairTier: 'G1', repPoints: 130 });
    createStore(state);
    render(<ContractBoard roomId={ANCHOR_RENEW_ROOM} />);
    expect(screen.queryByTestId(`anchor-renew-${ANCHOR_RENEW_CONTRACT_ID}`)).toBeNull();
  });
});

describe('ContractBoard — assignment-suggestion chip (Beta B6.4)', () => {
  it('shows the suggested rack (selectAssignmentSuggestion) for an unplaced, eligible contract', () => {
    const contract = unplacedContract();
    const state = stateWithBoard();
    const withContract: GameState = { ...state, contracts: { ...state.contracts, active: { ...state.contracts.active, [contract.id]: contract } } };
    createStore(withContract);
    render(<ContractBoard roomId={ROOM_PDX_1_STARTER} />);

    const chip = screen.getByTestId(`assignment-suggestion-${contract.id}`);
    expect(chip.textContent).toBe(`Suggested: ${rackLabel(withContract, RACK_AC1_3)}`);
  });

  it('shows no suggestion chip for an already-placed active contract', () => {
    createStore(stateWithBoard());
    render(<ContractBoard roomId={ROOM_PDX_1_STARTER} />);
    expect(screen.queryByTestId(`assignment-suggestion-${CONTRACT_ID_CPU_INFERENCE_1}`)).toBeNull();
  });
});
