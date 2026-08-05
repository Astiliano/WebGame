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

  // Whole-branch review finding A2 (CRITICAL): site.upgradeFeed had zero UI
  // dispatch surface — G2/L1 racks can't run at density without headroom on
  // the site's own utility feed. selectFeedUpgradeState (Beta B1.2) already
  // existed and was itself unused by any UI.
  describe('site feed upgrade (whole-branch review finding A2)', () => {
    it('shows the 1st upgrade with its real price and MW gain, and dispatches site.upgradeFeed via click AND keyboard', () => {
      // Separate store/render per activation mode (not a shared one): the
      // 1st upgrade's own cost (2.5M) plus the 2nd's escalated cost (3.5M)
      // together exceed the fixture's starting cash (4.5M), so dispatching
      // it once for real would legitimately leave the button re-rendered
      // disabled (correctly re-checked affordability) before a second
      // activation could be observed.
      const clickStore = createStore(buildTestState({ topology: realisticTopologyFixture }));
      renderSitePanel({ activeSiteId: SITE_PDX_1 });
      const clickDispatchSpy = vi.spyOn(clickStore, 'dispatch');

      const button = screen.getByTestId(`upgrade-feed-${SITE_PDX_1}`);
      expect(button.textContent).toBe('Upgrade Site Feed +10MW — $25,000');
      expect(button.hasAttribute('disabled')).toBe(false);
      fireEvent.click(button);
      expect(clickDispatchSpy).toHaveBeenCalledWith({ kind: 'site.upgradeFeed', siteId: SITE_PDX_1 });

      const kbStore = createStore(buildTestState({ topology: realisticTopologyFixture }));
      renderSitePanel({ activeSiteId: SITE_PDX_1 });
      const kbDispatchSpy = vi.spyOn(kbStore, 'dispatch');
      const kbButtons = screen.getAllByTestId(`upgrade-feed-${SITE_PDX_1}`);
      const kbButton = kbButtons.at(-1);
      if (!kbButton) throw new Error('upgrade-feed button not found');
      kbButton.focus();
      fireEvent.keyDown(kbButton, { key: 'Enter' });
      expect(kbDispatchSpy).toHaveBeenCalledWith({ kind: 'site.upgradeFeed', siteId: SITE_PDX_1 });
    });

    it('shows the 2nd (escalated-price) upgrade once the 1st has been purchased', () => {
      createStore(
        buildTestState({
          topology: { ...realisticTopologyFixture, sites: { ...realisticTopologyFixture.sites, [SITE_PDX_1]: { ...realisticTopologyFixture.sites[SITE_PDX_1], feedUpgradesPurchased: 1, feedCapacityMW: 40 } } },
        }),
      );
      renderSitePanel({ activeSiteId: SITE_PDX_1 });

      expect(screen.getByTestId(`upgrade-feed-${SITE_PDX_1}`).textContent).toBe('Upgrade Site Feed +10MW — $35,000');
    });

    it('hides the upgrade control entirely once both upgrades are purchased (maxed out)', () => {
      createStore(
        buildTestState({
          topology: { ...realisticTopologyFixture, sites: { ...realisticTopologyFixture.sites, [SITE_PDX_1]: { ...realisticTopologyFixture.sites[SITE_PDX_1], feedUpgradesPurchased: 2, feedCapacityMW: 50 } } },
        }),
      );
      renderSitePanel({ activeSiteId: SITE_PDX_1 });

      expect(screen.queryByTestId(`upgrade-feed-${SITE_PDX_1}`)).toBeNull();
    });

    it('disables the upgrade button when cash is short', () => {
      createStore(buildTestState({ topology: realisticTopologyFixture, economy: { ...(buildTestState().economy), cashCents: 0 } }));
      renderSitePanel({ activeSiteId: SITE_PDX_1 });

      expect(screen.getByTestId(`upgrade-feed-${SITE_PDX_1}`).hasAttribute('disabled')).toBe(true);
    });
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
