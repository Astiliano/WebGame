import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/preact';
import { realisticTopologyFixture, ROOM_PDX_1_STARTER, SITE_PDX_1 } from '@core/domains/__fixtures__/topology.realistic';
import { createStore } from './store/GameStore';
import { buildTestState } from './testFixtures';
import { SitePanel } from './SitePanel';

function renderSitePanel(overrides: Partial<Parameters<typeof SitePanel>[0]> = {}) {
  const props = {
    activeSiteId: null,
    onSelectSite: vi.fn(),
    activeRoomId: null,
    onSelectRoom: vi.fn(),
    activeDestination: 'stage' as const,
    onSelectDestination: vi.fn(),
    ...overrides,
  };
  render(<SitePanel {...props} />);
  return props;
}

describe('SitePanel', () => {
  it('renders a site -> room tree from a real topology fixture', () => {
    createStore(buildTestState({ topology: realisticTopologyFixture }));

    renderSitePanel({ activeSiteId: SITE_PDX_1 });

    expect(screen.getByText('PDX-1')).toBeTruthy();
    expect(screen.getByTestId(`room-${ROOM_PDX_1_STARTER}`)).toBeTruthy();
  });

  it('marks the active site and calls onSelectSite when a (different) site is clicked', () => {
    createStore(buildTestState({ topology: realisticTopologyFixture }));
    const { onSelectSite } = renderSitePanel({ activeSiteId: SITE_PDX_1 });

    const siteButton = screen.getByTestId(`site-${SITE_PDX_1}`);
    expect(siteButton.getAttribute('aria-current')).toBe('true');

    fireEvent.click(siteButton);
    expect(onSelectSite).toHaveBeenCalledWith(SITE_PDX_1);
  });

  it('marks the active room and calls onSelectRoom when a room is clicked', () => {
    createStore(buildTestState({ topology: realisticTopologyFixture }));
    const { onSelectRoom } = renderSitePanel({ activeSiteId: SITE_PDX_1, activeRoomId: ROOM_PDX_1_STARTER });

    const roomButton = screen.getByTestId(`room-${ROOM_PDX_1_STARTER}`);
    expect(roomButton.tagName).toBe('BUTTON');
    expect(roomButton.getAttribute('aria-current')).toBe('true');

    fireEvent.click(roomButton);
    expect(onSelectRoom).toHaveBeenCalledWith(ROOM_PDX_1_STARTER);
  });

  it('renders no site tree entries against an empty (stubOnly) topology, without crashing', () => {
    createStore(buildTestState());

    expect(() => renderSitePanel()).not.toThrow();
    expect(screen.getByTestId('site-tree').children.length).toBe(0);
  });

  it('routes to BudgetPanel/AssetLedger/Settings via onSelectDestination — real navigation (I3), not dead links', () => {
    createStore(buildTestState());
    const { onSelectDestination } = renderSitePanel();

    fireEvent.click(screen.getByTestId('nav-budget-panel'));
    expect(onSelectDestination).toHaveBeenCalledWith('budget');

    fireEvent.click(screen.getByTestId('nav-asset-ledger'));
    expect(onSelectDestination).toHaveBeenCalledWith('assets');

    fireEvent.click(screen.getByTestId('nav-settings-panel'));
    expect(onSelectDestination).toHaveBeenCalledWith('settings');
  });

  it('marks the active destination nav entry', () => {
    createStore(buildTestState());
    renderSitePanel({ activeDestination: 'budget' });

    expect(screen.getByTestId('nav-budget-panel').getAttribute('aria-current')).toBe('true');
    expect(screen.getByTestId('nav-asset-ledger').getAttribute('aria-current')).toBeNull();
  });

  // task-B6.2-brief.md: SitePanel's add-room entry point opens the
  // RoomAcquisitionDialog for that site.
  describe('add-room entry point (task-B6.2-brief.md)', () => {
    it('opens the RoomAcquisitionDialog for the clicked site, closed by default', () => {
      createStore(buildTestState({ topology: realisticTopologyFixture }));
      renderSitePanel({ activeSiteId: SITE_PDX_1 });

      expect(screen.queryByRole('dialog')).toBeNull();

      fireEvent.click(screen.getByTestId(`add-room-${SITE_PDX_1}`));
      expect(screen.getByRole('dialog', { name: 'Acquire a room' })).toBeTruthy();
    });

    it('closes the dialog via its own Cancel control', () => {
      createStore(buildTestState({ topology: realisticTopologyFixture }));
      renderSitePanel({ activeSiteId: SITE_PDX_1 });

      fireEvent.click(screen.getByTestId(`add-room-${SITE_PDX_1}`));
      expect(screen.getByRole('dialog')).toBeTruthy();

      fireEvent.click(screen.getByTestId('acquire-cancel'));
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });
});
