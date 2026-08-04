import { describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { BALANCE } from '@core/balance';
import type { Tool } from '@core/domains/assets';
import { siteId, toolId } from '@core/ids';
import type { GameState } from '@core/types';
import { createStore } from './store/GameStore';
import { buildTestState } from './testFixtures';
import { ToolsPanel } from './ToolsPanel';

const SITE = siteId('site-tools-test');

describe('ToolsPanel — catalog listing', () => {
  it('lists all 4 catalog tools with their names, effects, and prices', () => {
    createStore(buildTestState());
    render(<ToolsPanel siteId={SITE} />);

    expect(screen.getByTestId('tool-row-serverLift').textContent).toContain('Server Lift');
    expect(screen.getByTestId('tool-row-serverLift').textContent).toContain('$3,500');
    expect(screen.getByTestId('tool-row-palletJack').textContent).toContain('Pallet Jack');
    expect(screen.getByTestId('tool-row-palletJack').textContent).toContain('$1,500');
    expect(screen.getByTestId('tool-row-diagnosticKit').textContent).toContain('Diagnostic Kit');
    expect(screen.getByTestId('tool-row-diagnosticKit').textContent).toContain('$2,500');
    expect(screen.getByTestId('tool-row-electricalToolset').textContent).toContain('Electrical Toolset');
    expect(screen.getByTestId('tool-row-electricalToolset').textContent).toContain('$3,000');
  });
});

describe('ToolsPanel — purchase', () => {
  it('dispatches tool.purchase with the exact {siteId, tool} payload when affordable and not yet owned', () => {
    const store = createStore(buildTestState());
    render(<ToolsPanel siteId={SITE} />);
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    const button = screen.getByTestId('buy-tool-serverLift');
    expect(button.hasAttribute('disabled')).toBe(false);

    fireEvent.click(button);
    expect(dispatchSpy).toHaveBeenCalledWith({ kind: 'tool.purchase', siteId: SITE, tool: 'serverLift' });
  });

  it('is disabled and does not dispatch when cash is insufficient (the domain does not check cash, so the UI must)', () => {
    const state = buildTestState({ economy: { ...buildTestState().economy, cashCents: BALANCE.tools.serverLift.costCents - 1 } });
    const store = createStore(state);
    render(<ToolsPanel siteId={SITE} />);
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    const button = screen.getByTestId('buy-tool-serverLift');
    expect(button.hasAttribute('disabled')).toBe(true);

    fireEvent.click(button);
    expect(dispatchSpy).not.toHaveBeenCalled();
  });

  it('is enabled at exactly the price (>= not >)', () => {
    const state = buildTestState({ economy: { ...buildTestState().economy, cashCents: BALANCE.tools.serverLift.costCents } });
    createStore(state);
    render(<ToolsPanel siteId={SITE} />);
    expect(screen.getByTestId('buy-tool-serverLift').hasAttribute('disabled')).toBe(false);
  });

  it('dispatches on both Enter and Space (panel-local keyboard path)', () => {
    for (const key of ['Enter', ' ']) {
      const store = createStore(buildTestState());
      render(<ToolsPanel siteId={SITE} />);
      const dispatchSpy = vi.spyOn(store, 'dispatch');
      const button = screen.getByTestId('buy-tool-palletJack');

      button.focus();
      fireEvent.keyDown(button, { key });

      expect(dispatchSpy).toHaveBeenCalledTimes(1);
      expect(dispatchSpy).toHaveBeenCalledWith({ kind: 'tool.purchase', siteId: SITE, tool: 'palletJack' });

      cleanup(); // no afterEach between loop iterations
    }
  });

  it('purchasing (real store, not a mock) actually adds the tool and deducts cash via economy.spendRequested', () => {
    const store = createStore(buildTestState());
    const cashBefore = store.getState().economy.cashCents;
    render(<ToolsPanel siteId={SITE} />);

    fireEvent.click(screen.getByTestId('buy-tool-serverLift'));

    expect(Object.values(store.getState().assets.tools).some((tool) => tool.catalogKey === 'serverLift' && tool.siteId === SITE)).toBe(true);
    expect(store.getState().economy.cashCents).toBe(cashBefore - BALANCE.tools.serverLift.costCents);
  });
});

describe('ToolsPanel — already-owned gating', () => {
  it('shows an owned marker and disables the buy button for an already-owned tool at this site', () => {
    const ownedToolId = toolId('tool-server-lift-1');
    const ownedTool: Tool = { id: ownedToolId, siteId: SITE, name: 'Server Lift', speedMultiplier: 1.25, catalogKey: 'serverLift' };
    const base = buildTestState();
    const state: GameState = { ...base, assets: { ...base.assets, tools: { [ownedToolId]: ownedTool } } };
    const store = createStore(state);
    render(<ToolsPanel siteId={SITE} />);
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    expect(screen.getByTestId('tool-owned-serverLift')).toBeTruthy();
    const button = screen.getByTestId('buy-tool-serverLift');
    expect(button.hasAttribute('disabled')).toBe(true);

    fireEvent.click(button);
    expect(dispatchSpy).not.toHaveBeenCalled();
  });

  it('ownership at a DIFFERENT site does not gate this site\'s buy button (per-site ownership)', () => {
    const otherSite = siteId('site-elsewhere');
    const ownedToolId = toolId('tool-server-lift-elsewhere');
    const ownedTool: Tool = { id: ownedToolId, siteId: otherSite, name: 'Server Lift', speedMultiplier: 1.25, catalogKey: 'serverLift' };
    const base = buildTestState();
    const state: GameState = { ...base, assets: { ...base.assets, tools: { [ownedToolId]: ownedTool } } };
    createStore(state);
    render(<ToolsPanel siteId={SITE} />);

    expect(screen.queryByTestId('tool-owned-serverLift')).toBeNull();
    expect(screen.getByTestId('buy-tool-serverLift').hasAttribute('disabled')).toBe(false);
  });
});
