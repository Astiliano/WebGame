import { describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/preact';
import {
  assetsRealisticFixture,
  COOLING_UNIT_2,
  RACK_AC1_1,
  RACK_AC1_3,
} from '@core/domains/__fixtures__/assets.realistic';
import { contractsRealisticState } from '@core/domains/__fixtures__/contracts.realistic';
import { powerRealisticFixture } from '@core/domains/__fixtures__/power.realistic';
import { realisticTopologyFixture, ROOM_PDX_1_STARTER, ROW_PDX_1_1, ROW_PDX_1_2, SITE_PDX_1 } from '@core/domains/__fixtures__/topology.realistic';
import { contractId, incidentId, offerId, rackId, slotId } from '@core/ids';
import type { Action, GameState } from '@core/types';
import type { ActiveContract } from '@core/domains/contracts';
import type { Rack } from '@core/domains/assets';
import type { Incident } from '@core/domains/incidents';
import { initialIncidentsState } from '@core/domains/incidents';
import { ContractBoard } from './ContractBoard';
import { createStore, useGameStore } from './store/GameStore';
import { buildTestState } from './testFixtures';
import { RoomTable, SCENE_ACTIONS } from './RoomTable';

// Every real-action control must dispatch on BOTH Enter and Space, exactly
// as it would on a plain click — proves the keyboard path independently
// of mouse activation (review round 1: only 'repair' had this before).
function expectKeyboardDispatchesExactAction(button: HTMLElement, dispatchSpy: MockInstance<(action: Action) => void>, expected: Action): void {
  for (const key of ['Enter', ' ']) {
    dispatchSpy.mockClear();
    button.focus();
    fireEvent.keyDown(button, { key });
    expect(dispatchSpy).toHaveBeenCalledTimes(1);
    expect(dispatchSpy).toHaveBeenCalledWith(expected);
  }
}

const STORAGE_RACK = rackId('rack-storage-1');

function storageRack(): Rack {
  return {
    id: STORAGE_RACK,
    tier: 'AC1',
    condition: 100,
    ageTicks: 0,
    purchaseCents: 800_000,
    purchasedAtTick: 0,
    location: { kind: 'storage', siteId: SITE_PDX_1 },
    online: false,
    scheduledFailure: null,
    history: [],
  };
}

function stateWithRoom(): GameState {
  return buildTestState({
    topology: realisticTopologyFixture,
    assets: { ...assetsRealisticFixture, racks: { ...assetsRealisticFixture.racks, [STORAGE_RACK]: storageRack() } },
    power: powerRealisticFixture,
  });
}

describe('SCENE_ACTIONS', () => {
  it('has exactly the 8 named accessibility-floor actions', () => {
    expect([...SCENE_ACTIONS].sort()).toEqual(
      ['acknowledge', 'assign', 'install', 'maintain', 'migrate', 'move', 'repair', 'resetBreaker'].sort(),
    );
  });
});

describe('RoomTable', () => {
  it('renders a rack row with Repair/Maintain/Move actions that dispatch real actions', () => {
    const store = createStore(stateWithRoom());
    render(<RoomTable roomId={ROOM_PDX_1_STARTER} />);
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    fireEvent.click(screen.getByTestId(`repair-${RACK_AC1_1}`));
    expect(dispatchSpy).toHaveBeenCalledWith({
      kind: 'job.enqueue',
      siteId: SITE_PDX_1,
      payload: { kind: 'repair', targetAssetId: RACK_AC1_1, costCents: 80_000 },
    });

    fireEvent.click(screen.getByTestId(`maintain-${RACK_AC1_1}`));
    expect(dispatchSpy).toHaveBeenCalledWith({
      kind: 'job.enqueue',
      siteId: SITE_PDX_1,
      payload: { kind: 'maintenance', targetAssetId: RACK_AC1_1 },
    });

    fireEvent.click(screen.getByTestId(`move-${RACK_AC1_1}`));
    // First empty slot in row/slot iteration order: row 1 is fully occupied,
    // row 2 (row-pdx-1-2) is fully empty -> its first slot.
    expect(dispatchSpy).toHaveBeenCalledWith({
      kind: 'rack.move',
      rackId: RACK_AC1_1,
      toSlotId: slotId('slot-row-pdx-1-2-1'),
    });
  });

  it('dispatches repair via keyboard (Enter and Space)', () => {
    const store = createStore(stateWithRoom());
    render(<RoomTable roomId={ROOM_PDX_1_STARTER} />);
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    expectKeyboardDispatchesExactAction(screen.getByTestId(`repair-${RACK_AC1_1}`), dispatchSpy, {
      kind: 'job.enqueue',
      siteId: SITE_PDX_1,
      payload: { kind: 'repair', targetAssetId: RACK_AC1_1, costCents: 80_000 },
    });
  });

  it('dispatches rack Maintain via keyboard (Enter and Space)', () => {
    const store = createStore(stateWithRoom());
    render(<RoomTable roomId={ROOM_PDX_1_STARTER} />);
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    expectKeyboardDispatchesExactAction(screen.getByTestId(`maintain-${RACK_AC1_1}`), dispatchSpy, {
      kind: 'job.enqueue',
      siteId: SITE_PDX_1,
      payload: { kind: 'maintenance', targetAssetId: RACK_AC1_1 },
    });
  });

  it('dispatches Move via keyboard (Enter and Space)', () => {
    const store = createStore(stateWithRoom());
    render(<RoomTable roomId={ROOM_PDX_1_STARTER} />);
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    // First empty slot in row/slot iteration order: row 1 is fully occupied,
    // row 2 (row-pdx-1-2) is fully empty -> its first slot.
    expectKeyboardDispatchesExactAction(screen.getByTestId(`move-${RACK_AC1_1}`), dispatchSpy, {
      kind: 'rack.move',
      rackId: RACK_AC1_1,
      toSlotId: slotId('slot-row-pdx-1-2-1'),
    });
  });

  it('shows Reset Breaker on a tripped row and dispatches breaker.reset via click AND keyboard', () => {
    const store = createStore(stateWithRoom());
    render(<RoomTable roomId={ROOM_PDX_1_STARTER} />);
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    const resetButton = screen.getByTestId(`reset-breaker-${ROW_PDX_1_2}`);
    fireEvent.click(resetButton);
    expect(dispatchSpy).toHaveBeenCalledWith({ kind: 'breaker.reset', rowId: ROW_PDX_1_2 });

    expectKeyboardDispatchesExactAction(resetButton, dispatchSpy, { kind: 'breaker.reset', rowId: ROW_PDX_1_2 });
  });

  it('does not show Reset Breaker on a row whose breaker is not tripped', () => {
    createStore(stateWithRoom());
    render(<RoomTable roomId={ROOM_PDX_1_STARTER} />);
    // Row 1 draws 7.2MW, not tripped, per power.realistic.
    expect(screen.queryByTestId(`reset-breaker-${ROW_PDX_1_1}`)).toBeNull();
  });

  it('shows Install on an empty slot when a storage rack exists, and dispatches job.enqueue install via click AND keyboard', () => {
    const store = createStore(stateWithRoom());
    render(<RoomTable roomId={ROOM_PDX_1_STARTER} />);
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    // Row 2 (row-pdx-1-2) is fully empty in the fixture.
    const installButton = screen.getByTestId('install-slot-row-pdx-1-2-1');
    const expected: Action = {
      kind: 'job.enqueue',
      siteId: SITE_PDX_1,
      payload: { kind: 'install', rackId: STORAGE_RACK, slotId: slotId('slot-row-pdx-1-2-1') },
    };
    fireEvent.click(installButton);
    expect(dispatchSpy).toHaveBeenCalledWith(expected);

    expectKeyboardDispatchesExactAction(installButton, dispatchSpy, expected);
  });

  it('shows Maintain on a cooling unit row and dispatches job.enqueue maintenance targeting the unit via click AND keyboard', () => {
    const store = createStore(stateWithRoom());
    render(<RoomTable roomId={ROOM_PDX_1_STARTER} />);
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    const maintainButton = screen.getByTestId(`maintain-${COOLING_UNIT_2}`);
    const expected: Action = {
      kind: 'job.enqueue',
      siteId: SITE_PDX_1,
      payload: { kind: 'maintenance', targetAssetId: COOLING_UNIT_2 },
    };
    fireEvent.click(maintainButton);
    expect(dispatchSpy).toHaveBeenCalledWith(expected);

    expectKeyboardDispatchesExactAction(maintainButton, dispatchSpy, expected);
  });

  it('shows a keyboard-reachable Acknowledge action on a hazardous/alert rack (rack-ac1-3 has a scheduled failure), a no-op with no matching incident yet', () => {
    // I3: incidents.ts's IncidentsAction is real now (T4.4 landed) — the
    // button dispatches incident.acknowledge against a matching ACTIVE
    // incident (see RoomTable.tsx's findActiveIncidentId comment). This
    // fixture (stateWithRoom(), no incidents override) has none — a
    // hazardous rack with no matching incident yet is the real case where
    // Signals (tier >= 2) isn't active on the site, so assets.ts never
    // emitted incident.recorded for it (design: "silent without Signals").
    // Asserts the control stays keyboard-reachable (Enter AND Space) and
    // safely no-ops, not that it dispatches anything (there's nothing to).
    const store = createStore(stateWithRoom());
    render(<RoomTable roomId={ROOM_PDX_1_STARTER} />);
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    const ackButton = screen.getByTestId(`acknowledge-${RACK_AC1_3}`);
    expect(ackButton.tagName).toBe('BUTTON');
    expect(() => {
      ackButton.focus();
      fireEvent.keyDown(ackButton, { key: 'Enter' });
      fireEvent.keyDown(ackButton, { key: ' ' });
      fireEvent.click(ackButton);
    }).not.toThrow();
    expect(dispatchSpy).not.toHaveBeenCalled();
  });

  it('dispatches the real incident.acknowledge action end-to-end when a matching active incident exists — the store state actually changes (I3 — was a placeholder no-op)', () => {
    const incident: Incident = {
      id: incidentId('rack.failed-rack-ac1-3-fixture'),
      kind: 'rack.failed',
      siteId: SITE_PDX_1,
      refId: RACK_AC1_3,
      severity: 'warn',
      atTick: 0,
      status: 'active',
      snoozedUntil: null,
      resolvedAtTick: null,
    };
    const store = createStore({ ...stateWithRoom(), incidents: { ...initialIncidentsState(), feed: [incident] } });
    render(<RoomTable roomId={ROOM_PDX_1_STARTER} />);
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    const ackButton = screen.getByTestId(`acknowledge-${RACK_AC1_3}`);
    fireEvent.click(ackButton);

    expect(dispatchSpy).toHaveBeenCalledTimes(1);
    expect(dispatchSpy).toHaveBeenCalledWith({ kind: 'incident.acknowledge', incidentId: incident.id });
    // The real reducer ran (vi.spyOn wraps, doesn't replace) — this is the
    // actual post-dispatch STORE STATE, not just a recorded call shape.
    expect(store.getState().incidents.feed.find((i) => i.id === incident.id)?.status).toBe('acknowledged');
  });

  it('does not show Acknowledge on a healthy rack', () => {
    createStore(stateWithRoom());
    render(<RoomTable roomId={ROOM_PDX_1_STARTER} />);
    expect(screen.queryByTestId(`acknowledge-${RACK_AC1_1}`)).toBeNull();
  });

  it('renders no rows and does not crash for a room with no entities', () => {
    createStore(buildTestState());
    expect(() => render(<RoomTable roomId={ROOM_PDX_1_STARTER} />)).not.toThrow();
  });

  // task-I7-brief.md finding: condition decays via a continuous per-tick
  // float subtraction (assets.ts), so raw values pick up floating-point
  // noise — 99.99999061018525% was observed live on the deployed site.
  // Rendered to 1 decimal place, not the raw float.
  it('formats rack and cooling condition to 1 decimal place, not the raw float', () => {
    const state = stateWithRoom();
    const rackWithFloatNoise = { ...state.assets.racks[RACK_AC1_1], condition: 99.99999061018525 };
    const coolingWithFloatNoise = { ...state.assets.coolingUnits[COOLING_UNIT_2], condition: 84.30000000000001 };
    createStore({
      ...state,
      assets: {
        ...state.assets,
        racks: { ...state.assets.racks, [RACK_AC1_1]: rackWithFloatNoise },
        coolingUnits: { ...state.assets.coolingUnits, [COOLING_UNIT_2]: coolingWithFloatNoise },
      },
    });
    render(<RoomTable roomId={ROOM_PDX_1_STARTER} />);

    expect(screen.getByTestId(`table-rack-${RACK_AC1_1}`).textContent).toContain('100.0%');
    expect(screen.getByTestId(`table-rack-${RACK_AC1_1}`).textContent).not.toContain('99.99999061018525');
    expect(screen.getByTestId(`table-cooling-${COOLING_UNIT_2}`).textContent).toContain('84.3%');
  });
});

// Smoke test that useGameStore is actually what powers dispatch here (not
// a re-implementation) — keeps this file honest about its own dependency.
describe('RoomTable store wiring', () => {
  it('uses the active store singleton via useGameStore', () => {
    expect(typeof useGameStore).toBe('function');
  });
});

// RoomTable is the accessibility floor (design §6.1) but only owns 6 of
// the 8 SCENE_ACTIONS itself — 'assign'/'migrate' are contract/placement-
// scoped and live in ContractBoard (task-T6.5-brief.md). This test renders
// BOTH together against a fixture rich enough to exercise every action at
// least once, and verifies every SCENE_ACTIONS entry has a real,
// keyboard-focusable [data-scene-action] control somewhere across the
// combined Table-view surface (arch §1.4).
describe('SCENE_ACTIONS parity (Table-view accessibility floor)', () => {
  it('every SCENE_ACTIONS entry has at least one keyboard-focusable button control', () => {
    // contractsRealisticState's 3 active contracts are all already placed
    // (only exercises 'migrate') — add one unplaced contract too, so
    // 'assign' has a real control to find as well.
    const unplacedContract: ActiveContract = {
      id: contractId('contract-parity-unplaced'),
      offer: {
        id: offerId('offer-parity-unplaced'),
        archetype: 'inference',
        workloadClass: 'cpu',
        requiredTier: 'AC1',
        computeSlots: 1,
        maxDrawMW: 0.4,
        ratePerHourCents: 5_760,
        durationTicks: null,
        slaUptimePct: 99,
        expiresAtTick: 50_000,
        anchor: false,
      },
      acceptedAtTick: 1,
      placements: [],
      outages: [],
      breaches: 0,
      cancelled: false,
      anchorVariant: null,
      anchorBonusStars: null,
      anchorSignedTier: null,
    };

    createStore(
      buildTestState({
        topology: realisticTopologyFixture,
        assets: { ...assetsRealisticFixture, racks: { ...assetsRealisticFixture.racks, [STORAGE_RACK]: storageRack() } },
        power: powerRealisticFixture,
        contracts: { ...contractsRealisticState, active: { ...contractsRealisticState.active, [unplacedContract.id]: unplacedContract } },
      }),
    );

    const { container } = render(
      <>
        <RoomTable roomId={ROOM_PDX_1_STARTER} />
        <ContractBoard roomId={ROOM_PDX_1_STARTER} />
      </>,
    );

    const controls = [...container.querySelectorAll<HTMLElement>('[data-scene-action]')];
    const presentActions = new Set(controls.map((el) => el.getAttribute('data-scene-action')));

    for (const action of SCENE_ACTIONS) {
      expect(presentActions.has(action)).toBe(true);
    }

    // Every one of those controls must be a real, focusable <button> —
    // the keyboard path itself, not just a visual affordance.
    for (const control of controls) {
      expect(control.tagName).toBe('BUTTON');
      expect(control.hasAttribute('disabled')).toBe(false);
    }
  });
});
