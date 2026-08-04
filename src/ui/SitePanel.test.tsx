import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/preact';
import { realisticTopologyFixture, ROOM_PDX_1_STARTER, SITE_PDX_1 } from '@core/domains/__fixtures__/topology.realistic';
import { createStore } from './store/GameStore';
import { buildTestState } from './testFixtures';
import { SitePanel } from './SitePanel';

describe('SitePanel', () => {
  it('renders a site -> room tree from a real topology fixture', () => {
    createStore(buildTestState({ topology: realisticTopologyFixture }));

    render(<SitePanel activeSiteId={SITE_PDX_1} onSelectSite={vi.fn()} />);

    expect(screen.getByText('PDX-1')).toBeTruthy();
    expect(screen.getByTestId(`room-${ROOM_PDX_1_STARTER}`)).toBeTruthy();
  });

  it('marks the active site and calls onSelectSite when a (different) site is clicked', () => {
    createStore(buildTestState({ topology: realisticTopologyFixture }));
    const onSelectSite = vi.fn();

    render(<SitePanel activeSiteId={SITE_PDX_1} onSelectSite={onSelectSite} />);

    const siteButton = screen.getByTestId(`site-${SITE_PDX_1}`);
    expect(siteButton.getAttribute('aria-current')).toBe('true');

    fireEvent.click(siteButton);
    expect(onSelectSite).toHaveBeenCalledWith(SITE_PDX_1);
  });

  it('renders no site tree entries against an empty (stubOnly) topology, without crashing', () => {
    createStore(buildTestState());

    expect(() => render(<SitePanel activeSiteId={null} onSelectSite={vi.fn()} />)).not.toThrow();
    expect(screen.getByTestId('site-tree').children.length).toBe(0);
  });

  it('renders dead-link nav entries for BudgetPanel and AssetLedger', () => {
    createStore(buildTestState());

    render(<SitePanel activeSiteId={null} onSelectSite={vi.fn()} />);

    expect(screen.getByTestId('nav-budget-panel')).toBeTruthy();
    expect(screen.getByTestId('nav-asset-ledger')).toBeTruthy();
  });
});
