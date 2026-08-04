// The no-machine-IDs gate (task-B6.0-brief.md): the owner rejected the
// live alpha UI specifically because it rendered raw machine ids
// (`site-pdx-1-room-1-row-1-slot-2`, `contract-offer-...`), raw event-kind
// strings (`thermal.overTempsite-pdx-1-room-1`), and other debug-harness
// text directly into the DOM. This test is the regression gate: it mounts
// every primary panel against the midgame fixture (real, cross-referenced
// topology/assets/contracts/incidents — not a bare-bones stub) and asserts
// the rendered document TEXT never matches the machine-id vocabulary.
//
// data-testid/key attributes are exempt by construction — container/
// screen.getByText reads visible text nodes, not HTML attributes — so
// components may (and do) keep raw ids in their testids for other tests
// to target; only visible copy is graded here.
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/preact';
import { gameStateMidgame } from '@core/fixtures/gameState.midgame';
import { createStore } from './store/GameStore';
import { App } from './App';

// design spec's own cited examples plus the general shape of every id
// scheme in play (@core/ids.ts): site/room/row/slot composites, contract/
// offer ids, and a raw dotted event-kind + "Entered" suffix pattern.
const MACHINE_ID_PATTERN = /site-pdx|contract-offer|rack-ac1|-row-\d|-slot-\d|\w+\.\w+Entered/;

describe('no-machine-IDs gate', () => {
  it('Scene view (default stage) shows no machine ids', () => {
    createStore(gameStateMidgame);
    const { container } = render(<App />);
    expect(container.textContent).not.toMatch(MACHINE_ID_PATTERN);
  });

  it('Table view shows no machine ids', () => {
    createStore(gameStateMidgame);
    const { container } = render(<App />);
    fireEvent.click(screen.getByRole('tab', { name: 'Table' }));
    expect(container.textContent).not.toMatch(MACHINE_ID_PATTERN);
  });

  it('the Contract Board (default right-rail tab) shows no machine ids', () => {
    createStore(gameStateMidgame);
    const { container } = render(<App />);
    expect(container.querySelector('.vg-contract-board')).toBeTruthy();
    expect(container.textContent).not.toMatch(MACHINE_ID_PATTERN);
  });

  it('the Work Orders tab shows no machine ids', () => {
    createStore(gameStateMidgame);
    const { container } = render(<App />);
    fireEvent.click(screen.getByRole('tab', { name: 'Work Orders' }));
    expect(container.textContent).not.toMatch(MACHINE_ID_PATTERN);
  });

  it('the Asset Ledger destination shows no machine ids', () => {
    createStore(gameStateMidgame);
    const { container } = render(<App />);
    fireEvent.click(screen.getByTestId('nav-asset-ledger'));
    expect(container.textContent).not.toMatch(MACHINE_ID_PATTERN);
  });

  it('the Budget Panel destination shows no machine ids', () => {
    createStore(gameStateMidgame);
    const { container } = render(<App />);
    fireEvent.click(screen.getByTestId('nav-budget-panel'));
    expect(container.textContent).not.toMatch(MACHINE_ID_PATTERN);
  });

  it('the NowPanel + AlertFeed strip show no machine ids', () => {
    createStore(gameStateMidgame);
    render(<App />);
    const nowPanel = screen.getByTestId('now-panel-slot');
    const alertFeed = screen.getByTestId('alert-feed-slot');
    expect(nowPanel.textContent).not.toMatch(MACHINE_ID_PATTERN);
    expect(alertFeed.textContent).not.toMatch(MACHINE_ID_PATTERN);
  });
});
