// Left rail (design §6.1): fleet nav — sites/rooms tree, plus the named
// finance destinations BudgetPanel and AssetLedger (not a generic
// "finances" bucket). Clicking a site swaps the active site, which in turn
// swaps StatsBar's power/PUE/reputation chips (reputation is tracked
// per-site, design §3.7). BudgetPanel/AssetLedger are dead links until
// task T6.7 builds their real panels.
import type { SiteId } from '@core/ids';
import type { Room } from '@core/domains/topology';
import { selectAllSiteIds } from '@core/selectors/topology';
import type { GameState } from '@core/types';
import { useGameSelector } from './store/GameStore';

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
}: {
  activeSiteId: SiteId | null;
  onSelectSite: (siteId: SiteId) => void;
}) {
  const siteIds = useGameSelector(selectAllSiteIds);
  const sites = useGameSelector(selectSites);
  const rooms = useGameSelector(selectRooms);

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
                onClick={() => {
                  onSelectSite(siteId);
                }}
              >
                {site.name}
              </button>
              <ul class="vg-room-tree">
                {roomsForSite(rooms, siteId).map((room) => (
                  <li key={room.id} class="vg-room-row" data-testid={`room-${room.id}`}>
                    {roomLabel(room)}
                  </li>
                ))}
              </ul>
            </li>
          );
        })}
      </ul>
      <div class="vg-site-panel-nav">
        <a
          href="#budget"
          data-testid="nav-budget-panel"
          aria-disabled="true"
          onClick={(event) => {
            event.preventDefault();
          }}
        >
          Budget Panel
        </a>
        <a
          href="#assets"
          data-testid="nav-asset-ledger"
          aria-disabled="true"
          onClick={(event) => {
            event.preventDefault();
          }}
        >
          Asset Ledger
        </a>
      </div>
    </nav>
  );
}
