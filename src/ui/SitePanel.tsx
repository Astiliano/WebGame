// Left rail (design §6.1): fleet nav — sites/rooms tree, plus the named
// finance/settings destinations BudgetPanel/AssetLedger/SettingsPanel (not
// a generic "finances" bucket). Clicking a site swaps the active site,
// which in turn swaps StatsBar's power/PUE/reputation chips (reputation is
// tracked per-site, design §3.7). Clicking a room swaps App's center-stage
// room. Clicking a destination link swaps App's center-stage content away
// from Scene/Table entirely (I3 — these were dead `aria-disabled` links
// through task T6.7, since App had nowhere to route them to yet).
import { useCallback, useState } from 'preact/hooks';
import { BALANCE } from '@core/balance';
import type { RoomId, SiteId } from '@core/ids';
import type { Room } from '@core/domains/topology';
import { selectAllSiteIds, selectFeedUpgradeState } from '@core/selectors/topology';
import { selectCashCents } from '@core/selectors/economy';
import type { GameState } from '@core/types';
import { playUiClick } from '@audio/sfx';
import { roomLabel, siteFeedUpgradeLabel } from './format';
import { onActivateKey } from './keyboardActivation';
import { RoomAcquisitionDialog } from './RoomAcquisitionDialog';
import { useGameSelector, useGameStore } from './store/GameStore';
import type { CenterDestination } from './App';

function selectSites(s: GameState): GameState['topology']['sites'] {
  return s.topology.sites;
}

// Whole-branch review finding A2 (CRITICAL): site.upgradeFeed had zero UI
// dispatch surface alongside row.upgradeBreaker — G2/L1 racks can't run at
// density without headroom on the site's own utility feed (design §3.5.1).
// selectFeedUpgradeState already existed (Beta B1.2) and was itself unused
// by any UI — "verify each real action shape before wiring" turned up a
// pre-built selector, not just a bare BALANCE constant.
interface SiteFeedData {
  cashCents: number;
  upgrades: Record<SiteId, { addMW: number; costCents: number } | null>; // null once maxed (feedUpgradesPurchased === 2)
}

function selectSiteFeedData(s: GameState, siteIds: SiteId[]): SiteFeedData {
  const upgrades: SiteFeedData['upgrades'] = {};
  for (const id of siteIds) {
    const { purchased, nextCostCents } = selectFeedUpgradeState(s, id);
    upgrades[id] =
      nextCostCents === null
        ? null
        : { addMW: (purchased === 0 ? BALANCE.site1.feedUpgrade1 : BALANCE.site1.feedUpgrade2).addMW, costCents: nextCostCents };
  }
  return { cashCents: selectCashCents(s), upgrades };
}

function selectRooms(s: GameState): GameState['topology']['rooms'] {
  return s.topology.rooms;
}

function roomsForSite(rooms: GameState['topology']['rooms'], siteId: SiteId): Room[] {
  return Object.values(rooms)
    .filter((room) => room.siteId === siteId)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export function SitePanel({
  activeSiteId,
  onSelectSite,
  activeRoomId,
  onSelectRoom,
  activeDestination,
  onSelectDestination,
}: {
  activeSiteId: SiteId | null;
  onSelectSite: (siteId: SiteId) => void;
  activeRoomId: RoomId | null;
  onSelectRoom: (roomId: RoomId) => void;
  activeDestination: CenterDestination;
  onSelectDestination: (destination: CenterDestination) => void;
}) {
  const siteIds = useGameSelector(selectAllSiteIds);
  const sites = useGameSelector(selectSites);
  const rooms = useGameSelector(selectRooms);
  const feedData = useGameSelector(useCallback((s: GameState) => selectSiteFeedData(s, siteIds), [siteIds]));
  const store = useGameStore();
  // The room-acquisition dialog (task-B6.2-brief.md) — which site it's open
  // for, or null when closed. Local to SitePanel rather than lifted to App:
  // it's the one component that already owns the site list this dialog's
  // entry point lives against, and no other component needs to know it's open.
  const [acquiringSiteId, setAcquiringSiteId] = useState<SiteId | null>(null);

  // Re-checks affordability itself (economy never checks cash before
  // authorizing a spend, same pattern as every other purchase control in
  // this app) — selectFeedUpgradeState's own null already gates the "maxed
  // out" case (the button doesn't render at all once feedUpgradesPurchased
  // === 2), so no separate legality re-check is needed here.
  const upgradeFeed = (siteId: SiteId, costCents: number) => (): void => {
    if (feedData.cashCents < costCents) return;
    playUiClick();
    store.dispatch({ kind: 'site.upgradeFeed', siteId });
  };

  const selectSite = (siteId: SiteId) => () => {
    playUiClick();
    onSelectSite(siteId);
  };
  const selectRoom = (roomId: RoomId) => () => {
    playUiClick();
    onSelectRoom(roomId);
  };
  const selectDestination = (destination: CenterDestination) => () => {
    playUiClick();
    onSelectDestination(destination);
  };
  const openAddRoom = (siteId: SiteId) => () => {
    playUiClick();
    setAcquiringSiteId(siteId);
  };
  const closeAddRoom = (): void => {
    setAcquiringSiteId(null);
  };

  return (
    <nav class="vg-site-panel" aria-label="Site navigation">
      <h2>Sites</h2>
      <ul class="vg-site-tree" data-testid="site-tree">
        {siteIds.map((siteId) => {
          const site = sites[siteId];
          if (!site) return null;
          return (
            <li key={siteId}>
              <button
                type="button"
                class="vg-site-row"
                data-testid={`site-${siteId}`}
                aria-current={siteId === activeSiteId ? 'true' : undefined}
                onClick={selectSite(siteId)}
                onKeyDown={onActivateKey(selectSite(siteId))}
              >
                {site.name}
              </button>
              <button
                type="button"
                class="vg-btn"
                data-testid={`add-room-${siteId}`}
                onClick={openAddRoom(siteId)}
                onKeyDown={onActivateKey(openAddRoom(siteId))}
              >
                Add Room
              </button>
              {/* Whole-branch review finding A2 (CRITICAL): site.upgradeFeed
                  had zero UI dispatch surface — absent entirely once both
                  upgrades are purchased (feedUpgradesPurchased === 2), same
                  "surface the next legal step only" convention as
                  RoomTable's row-breaker-upgrade control. */}
              {feedData.upgrades[siteId] && (
                <button
                  type="button"
                  class="vg-btn"
                  data-testid={`upgrade-feed-${siteId}`}
                  disabled={feedData.cashCents < feedData.upgrades[siteId].costCents}
                  onClick={upgradeFeed(siteId, feedData.upgrades[siteId].costCents)}
                  onKeyDown={onActivateKey(upgradeFeed(siteId, feedData.upgrades[siteId].costCents))}
                >
                  {siteFeedUpgradeLabel(feedData.upgrades[siteId].addMW, feedData.upgrades[siteId].costCents)}
                </button>
              )}
              <ul class="vg-room-tree">
                {roomsForSite(rooms, siteId).map((room) => (
                  <li key={room.id} class="vg-room-row">
                    <button
                      type="button"
                      data-testid={`room-${room.id}`}
                      aria-current={room.id === activeRoomId ? 'true' : undefined}
                      onClick={selectRoom(room.id)}
                      onKeyDown={onActivateKey(selectRoom(room.id))}
                    >
                      {roomLabel(room)}
                    </button>
                  </li>
                ))}
              </ul>
            </li>
          );
        })}
      </ul>
      <div class="vg-site-panel-nav">
        <button
          type="button"
          data-testid="nav-budget-panel"
          aria-current={activeDestination === 'budget' ? 'true' : undefined}
          onClick={selectDestination('budget')}
          onKeyDown={onActivateKey(selectDestination('budget'))}
        >
          Budget Panel
        </button>
        <button
          type="button"
          data-testid="nav-asset-ledger"
          aria-current={activeDestination === 'assets' ? 'true' : undefined}
          onClick={selectDestination('assets')}
          onKeyDown={onActivateKey(selectDestination('assets'))}
        >
          Asset Ledger
        </button>
        <button
          type="button"
          data-testid="nav-settings-panel"
          aria-current={activeDestination === 'settings' ? 'true' : undefined}
          onClick={selectDestination('settings')}
          onKeyDown={onActivateKey(selectDestination('settings'))}
        >
          Settings
        </button>
      </div>
      {acquiringSiteId !== null && <RoomAcquisitionDialog siteId={acquiringSiteId} onClose={closeAddRoom} />}
    </nav>
  );
}
