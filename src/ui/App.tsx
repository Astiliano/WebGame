// App shell (design §6.1, task-T6.2-brief.md): three-column layout —
// SitePanel (left), center stage via ScreenRouter, right rail (NowPanel
// slot + a ContractBoard/WorkOrderPanel tab set). AlertFeed's slot is a
// standalone persistent strip, a sibling of (not nested inside) the right
// rail's tab set, so it is never hidden behind a tab selection and stays
// visible across every stage view. StatsBar sits above all of it,
// progressive-disclosure exempt.
import { useCallback, useState } from 'preact/hooks';
import type { SiteId } from '@core/ids';
import { selectAllSiteIds } from '@core/selectors/topology';
import { useGameSelector } from './store/GameStore';
import { ScreenRouter } from './ScreenRouter';
import { SitePanel } from './SitePanel';
import { StatsBar } from './StatsBar';
import './App.css';

type RightRailTab = 'contracts' | 'workOrders';

function RightRail() {
  const [tab, setTab] = useState<RightRailTab>('contracts');

  return (
    <aside class="vg-right-rail" aria-label="Operations">
      <div class="vg-now-panel-slot" data-testid="now-panel-slot">
        {/* NowPanel (task T6.6): blocked jobs, envelope prompts, expiring
            offers, unacked incidents — always visible, top of right rail. */}
      </div>
      <div class="vg-right-rail-tabs" role="tablist" aria-label="Operations tabs">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'contracts'}
          onClick={() => {
            setTab('contracts');
          }}
        >
          Contracts
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'workOrders'}
          onClick={() => {
            setTab('workOrders');
          }}
        >
          Work Orders
        </button>
      </div>
      {tab === 'contracts' ? (
        <div class="vg-tab-pane" data-testid="contract-board-slot">
          {/* ContractBoard (task T6.5) */}
        </div>
      ) : (
        <div class="vg-tab-pane" data-testid="work-order-panel-slot">
          {/* WorkOrderPanel (task T6.6) */}
        </div>
      )}
    </aside>
  );
}

export function App() {
  const siteIds = useGameSelector(selectAllSiteIds);
  const [selectedSiteId, setSelectedSiteId] = useState<SiteId | null>(null);
  const activeSiteId = selectedSiteId ?? siteIds[0] ?? null;
  const handleSelectSite = useCallback((siteId: SiteId) => {
    setSelectedSiteId(siteId);
  }, []);

  return (
    <div class="vg-app">
      <StatsBar activeSiteId={activeSiteId} />
      <div class="vg-alert-feed-slot" data-testid="alert-feed-slot" aria-label="Alerts">
        {/* AlertFeed (task T6.6): standalone persistent strip, visible in
            every view, outside the right rail's tab set — reserved here so
            the shell layout never has to shift when it lands. */}
      </div>
      <div class="vg-shell">
        <SitePanel activeSiteId={activeSiteId} onSelectSite={handleSelectSite} />
        <ScreenRouter />
        <RightRail />
      </div>
    </div>
  );
}
