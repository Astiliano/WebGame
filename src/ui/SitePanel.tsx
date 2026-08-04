// Left rail (design §6.1): fleet nav — sites/rooms tree, plus the named
// finance/settings destinations BudgetPanel/AssetLedger/SettingsPanel (not
// a generic "finances" bucket). Clicking a site swaps the active site,
// which in turn swaps StatsBar's power/PUE/reputation chips (reputation is
// tracked per-site, design §3.7). Clicking a room swaps App's center-stage
// room. Clicking a destination link swaps App's center-stage content away
// from Scene/Table entirely (I3 — these were dead `aria-disabled` links
// through task T6.7, since App had nowhere to route them to yet).
import type { RoomId, SiteId } from '@core/ids';
import type { Room } from '@core/domains/topology';
import { selectAllSiteIds } from '@core/selectors/topology';
import type { GameState } from '@core/types';
import { playUiClick } from '@audio/sfx';
import { onActivateKey } from './keyboardActivation';
import { useGameSelector } from './store/GameStore';
import type { CenterDestination } from './App';

function selectSites(s: GameState): GameState['topology']['sites'] {
  return s.topology.sites;
}

function selectRooms(s: GameState): GameState['topology']['rooms'] {
  return s.topology.rooms;
}

function roomsForSite(rooms: GameState['topology']['rooms'], siteId: SiteId): Room[] {
  return Object.values(rooms)
    .filter((room) => room.siteId === siteId)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

function roomLabel(room: Room): string {
  const kind = room.isStarterRoom ? 'Starter room' : room.acquisition;
  return `${kind} — ${room.status}`;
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
    </nav>
  );
}
