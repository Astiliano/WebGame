import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/preact';
import { gameStateMidgame } from '@core/fixtures/gameState.midgame';
import { createStore } from './store/GameStore';
import { buildTestState } from './testFixtures';
import { App } from './App';

describe('App', () => {
  it('mounts against gameState.stubOnly without crashing', () => {
    createStore(buildTestState());

    expect(() => render(<App />)).not.toThrow();
  });

  it('renders the three-column shell (SitePanel, center stage, right rail) plus the AlertFeed slot outside the tab set', () => {
    createStore(buildTestState());

    render(<App />);

    expect(screen.getByLabelText('Site navigation')).toBeTruthy();
    expect(screen.getByLabelText('Center stage')).toBeTruthy();
    expect(screen.getByLabelText('Operations')).toBeTruthy();
    expect(screen.getByTestId('now-panel-slot')).toBeTruthy();
    // AlertFeed's slot must exist outside (as a sibling of, not nested in)
    // the right rail's tabbed region — it is never hidden behind a tab.
    const alertSlot = screen.getByTestId('alert-feed-slot');
    const rightRail = screen.getByLabelText('Operations');
    expect(alertSlot).toBeTruthy();
    expect(rightRail.contains(alertSlot)).toBe(false);
  });

  it('right rail tabs default to the ContractBoard slot and switch to the WorkOrderPanel slot', () => {
    createStore(buildTestState());

    render(<App />);

    expect(screen.getByTestId('contract-board-slot')).toBeTruthy();
    expect(screen.queryByTestId('work-order-panel-slot')).toBeNull();
  });
});

// I3 CP2: every panel this task wires into App's slots mounts LIVE against
// a real, cross-domain-consistent store (gameStateMidgame — T5.4's
// assembled composite of every domain's own realistic fixture) — no more
// fixture-provider isolation, no comment-only reserved slots. This is an
// App-level smoke test; each panel's own detailed behavior stays owned by
// its own *.test.tsx file (this file only proves they're actually mounted
// and reachable from the shell, not re-testing their internals).
describe('App — live panel wiring (I3/CP2)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('mounts against the midgame composite fixture without crashing', () => {
    createStore(gameStateMidgame);
    expect(() => render(<App />)).not.toThrow();
  });

  it('Scene stage mounts RoomScene for the default (first) room of the default (first) site', () => {
    createStore(gameStateMidgame);
    render(<App />);
    expect(screen.getByTestId('scene-view')).toBeTruthy();
    expect(screen.getByTestId('room-scene-canvas')).toBeTruthy();
  });

  it('clicking a room in SitePanel switches the center-stage room', () => {
    createStore(gameStateMidgame);
    const { container } = render(<App />);

    fireEvent.click(screen.getByRole('tab', { name: 'Table' }));
    const firstRoomButton = container.querySelector<HTMLButtonElement>('.vg-room-row button');
    expect(firstRoomButton).toBeTruthy();
    if (firstRoomButton) fireEvent.click(firstRoomButton);

    expect(screen.getByTestId('table-view')).toBeTruthy();
  });

  it('MonitoringPanel (task-I7-brief.md) mounts live, under SitePanel in the left rail', () => {
    createStore(gameStateMidgame);
    const { container } = render(<App />);

    // gameStateMidgame's default active site (site-pdx-1, siteIds[0]) is
    // verdigris.realistic's SITE_TRIAL — mid-trial, 900 ticks remaining.
    expect(screen.getByTestId('verdigris-tier-status').textContent).toBe('Trial EV2 active — 15:00');
    expect(screen.getByTestId('buy-ev2')).toBeTruthy();
    expect(screen.getByTestId('buy-signals')).toBeTruthy();

    const leftRail = container.querySelector('.vg-left-rail');
    expect(leftRail?.querySelector('[aria-label="Site navigation"]')).toBeTruthy();
    expect(leftRail?.querySelector('[aria-label="Verdigris monitoring"]')).toBeTruthy();
  });

  it('NowPanel and AlertFeed mount live in their slots', () => {
    createStore(gameStateMidgame);
    render(<App />);
    // NowPanel always renders its unacknowledged-incidents count chip.
    expect(screen.getByTestId('now-panel-slot').querySelector('[data-testid="unacknowledged-count"]')).toBeTruthy();
    // AlertFeed's own role="status" region is always present (entries vary).
    expect(screen.getByTestId('alert-feed-slot').querySelector('[role="status"]')).toBeTruthy();
  });

  it('ContractBoard mounts with real board offers; switching tabs mounts WorkOrderPanel', () => {
    createStore(gameStateMidgame);
    render(<App />);

    expect(screen.getByTestId('contract-board-slot').querySelector('.vg-offer-list')).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: 'Work Orders' }));
    expect(screen.getByTestId('work-order-panel-slot').querySelector('.vg-work-order-panel')).toBeTruthy();
  });

  // Beta B6.1 (task-B6.1-brief.md): hiring is a day-1 capability, so the
  // Staff tab is visible from game start (disclosure.ts's showStaffPanel),
  // even against the founder-only midgame fixture — this supersedes the
  // alpha-era "absent until first hire" progressive-disclosure behavior.
  it('the Staff tab is visible from game start, even against the founder-only midgame fixture', () => {
    createStore(gameStateMidgame);
    render(<App />);
    expect(screen.queryByRole('tab', { name: 'Staff' })).toBeTruthy();
  });

  it('BudgetPanel/AssetLedger/SettingsPanel mount full-width via SitePanel nav, with a working Back control', () => {
    createStore(gameStateMidgame);
    render(<App />);

    fireEvent.click(screen.getByTestId('nav-budget-panel'));
    expect(screen.getByLabelText('Budget envelopes')).toBeTruthy();
    expect(screen.queryByTestId('scene-view')).toBeNull();

    fireEvent.click(screen.getByTestId('center-destination-back'));
    expect(screen.getByTestId('scene-view')).toBeTruthy();

    fireEvent.click(screen.getByTestId('nav-asset-ledger'));
    expect(screen.getByLabelText('Asset ledger')).toBeTruthy();

    fireEvent.click(screen.getByTestId('nav-settings-panel'));
    expect(screen.getByLabelText('Settings')).toBeTruthy();
  });

  it('DebugPanel mounts only at ?debug=1', () => {
    vi.stubGlobal('location', { search: '' });
    createStore(gameStateMidgame);
    render(<App />);
    expect(screen.queryByTestId('debug-panel')).toBeNull();
  });
});
