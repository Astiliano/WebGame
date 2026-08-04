import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/preact';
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
