// App shell (design §6.1, task-T6.2-brief.md + task-I3-brief.md CP2 live
// wiring): three-column layout — SitePanel (left), center stage via
// ScreenRouter (or a full-width destination panel), right rail (NowPanel
// slot + a ContractBoard/WorkOrderPanel/Staff tab set). AlertFeed's slot is
// a standalone persistent strip, a sibling of (not nested inside) the
// right rail's tab set, so it is never hidden behind a tab selection and
// stays visible across every stage view. StatsBar sits above all of it,
// progressive-disclosure exempt. DebugPanel self-gates on ?debug=1 and is
// mounted unconditionally here (its own early-return makes an ungated
// mount a no-op).
//
// Room/site selection: `activeSiteId` (T6.2) plus a NEW `activeRoomId`
// concept (I3) — SitePanel's room rows select it directly; switching site
// resets the explicit room choice, and `selectEffectiveRoomId` falls back
// to that site's first room (by id, same sort SitePanel's own tree uses)
// whenever no explicit choice has been made yet, or the prior choice
// belonged to a different site.
//
// Center destinations (I3): SitePanel's Budget/Asset/Settings nav entries
// were dead `aria-disabled` links through T6.7 (App had nowhere to route
// them to). They now swap the center stage away from Scene/Table entirely
// via `CenterDestination` — a design call this task makes since neither
// T6.2 nor T6.7's briefs specified where these panels mount; a "Back to
// facility" control returns to the Scene/Table stage.
import { useCallback, useLayoutEffect, useState } from 'preact/hooks';
import type { AwayReport } from '@core/catchup';
import type { RoomId, SiteId } from '@core/ids';
import { selectAllSiteIds, selectRoomsForSite } from '@core/selectors/topology';
import type { GameState } from '@core/types';
import { playUiClick } from '@audio/sfx';
import { AlertFeed } from './AlertFeed';
import { AssetLedger } from './AssetLedger';
import { AwayReportModal } from './AwayReportModal';
import { BudgetPanel } from './BudgetPanel';
import { ContractBoard } from './ContractBoard';
import { DebugPanel } from './DebugPanel';
import { showStaffPanel } from './disclosure';
import { onActivateKey } from './keyboardActivation';
import { MonitoringPanel } from './MonitoringPanel';
import { NowPanel } from './NowPanel';
import { PartsPanel } from './PartsPanel';
import { ScreenRouter } from './ScreenRouter';
import { SettingsPanel } from './SettingsPanel';
import { SitePanel } from './SitePanel';
import { StaffPanel } from './StaffPanel';
import { StatsBar } from './StatsBar';
import { useGameSelector } from './store/GameStore';
import { ToolsPanel } from './ToolsPanel';
import { WorkOrderPanel } from './WorkOrderPanel';
import './App.css';

export type CenterDestination = 'stage' | 'budget' | 'assets' | 'settings';

type RightRailTab = 'contracts' | 'workOrders' | 'staff';

function selectEffectiveRoomId(s: GameState, siteId: SiteId | null, selectedRoomId: RoomId | null): RoomId | null {
  if (siteId === null) return null;
  const rooms = selectRoomsForSite(s, siteId);
  if (selectedRoomId !== null && rooms.some((room) => room.id === selectedRoomId)) return selectedRoomId;
  return rooms[0]?.id ?? null;
}

function RightRail({ activeSiteId, activeRoomId }: { activeSiteId: SiteId | null; activeRoomId: RoomId | null }) {
  const showStaff = useGameSelector(showStaffPanel);
  const [tab, setTab] = useState<RightRailTab>('contracts');

  const selectTab = (next: RightRailTab) => () => {
    playUiClick();
    setTab(next);
  };

  return (
    <aside class="vg-right-rail" aria-label="Operations">
      <div class="vg-now-panel-slot" data-testid="now-panel-slot">
        {/* NowPanel (task T6.6): blocked jobs, envelope prompts, expiring
            offers, unacked incidents — always visible, top of right rail. */}
        {activeSiteId !== null && <NowPanel siteId={activeSiteId} />}
      </div>
      <div class="vg-right-rail-tabs" role="tablist" aria-label="Operations tabs">
        <button type="button" role="tab" aria-selected={tab === 'contracts'} onClick={selectTab('contracts')} onKeyDown={onActivateKey(selectTab('contracts'))}>
          Contracts
        </button>
        <button type="button" role="tab" aria-selected={tab === 'workOrders'} onClick={selectTab('workOrders')} onKeyDown={onActivateKey(selectTab('workOrders'))}>
          Work Orders
        </button>
        {/* Staff tab (task-B6.1-brief.md): visible from game start in Beta
            — hiring is now a day-1 capability, so showStaffPanel
            (disclosure.ts) reads true from the founder-seeded fresh-game
            state onward, not just once a non-founder hire lands (that was
            the alpha-era founder-only-labor gating). */}
        {showStaff && (
          <button type="button" role="tab" aria-selected={tab === 'staff'} onClick={selectTab('staff')} onKeyDown={onActivateKey(selectTab('staff'))}>
            Staff
          </button>
        )}
      </div>
      {tab === 'contracts' && (
        <div class="vg-tab-pane" data-testid="contract-board-slot">
          {activeRoomId !== null && <ContractBoard roomId={activeRoomId} />}
        </div>
      )}
      {tab === 'workOrders' && (
        <div class="vg-tab-pane" data-testid="work-order-panel-slot">
          {activeSiteId !== null && <WorkOrderPanel siteId={activeSiteId} />}
        </div>
      )}
      {tab === 'staff' && showStaff && (
        <div class="vg-tab-pane" data-testid="staff-panel-slot">
          {activeSiteId !== null && <StaffPanel siteId={activeSiteId} />}
        </div>
      )}
    </aside>
  );
}

function DestinationBackButton({ onBack }: { onBack: () => void }) {
  const handleBack = (): void => {
    playUiClick();
    onBack();
  };
  return (
    <button type="button" data-testid="center-destination-back" onClick={handleBack} onKeyDown={onActivateKey(handleBack)}>
      Back to facility
    </button>
  );
}

function CenterStage({
  destination,
  roomId,
  activeSiteId,
  onBack,
}: {
  destination: CenterDestination;
  roomId: RoomId | null;
  activeSiteId: SiteId | null;
  onBack: () => void;
}) {
  if (destination === 'stage') return <ScreenRouter roomId={roomId} />;

  return (
    <section class="vg-stage vg-stage-destination" aria-label="Center stage">
      <DestinationBackButton onBack={onBack} />
      {destination === 'budget' && <BudgetPanel />}
      {/* AssetLedger's Buy Hardware section (verification-finding fix:
          rack.purchase had zero UI call sites) dispatches into whichever
          site is currently active — same site-scoped purchase-target
          convention as ToolsPanel/PartsPanel/MonitoringPanel below, just
          passed through as a nullable prop (like MonitoringPanel's own
          activeSiteId) since the ledger itself stays mounted/meaningful
          fleet-wide even with no site selected. */}
      {destination === 'assets' && <AssetLedger activeSiteId={activeSiteId} />}
      {destination === 'settings' && <SettingsPanel />}
    </section>
  );
}

export function App() {
  const siteIds = useGameSelector(selectAllSiteIds);
  const [selectedSiteId, setSelectedSiteId] = useState<SiteId | null>(null);
  const activeSiteId = selectedSiteId ?? siteIds[0] ?? null;

  const [selectedRoomId, setSelectedRoomId] = useState<RoomId | null>(null);
  const activeRoomId = useGameSelector(
    useCallback((s: GameState) => selectEffectiveRoomId(s, activeSiteId, selectedRoomId), [activeSiteId, selectedRoomId]),
  );

  const [destination, setDestination] = useState<CenterDestination>('stage');

  const handleSelectSite = useCallback((siteId: SiteId) => {
    setSelectedSiteId(siteId);
    setSelectedRoomId(null); // switching site resets the room choice to that site's first room
  }, []);
  const handleSelectRoom = useCallback((roomId: RoomId) => {
    setSelectedRoomId(roomId);
  }, []);
  const handleSelectDestination = useCallback((next: CenterDestination) => {
    setDestination(next);
  }, []);
  const backToStage = useCallback(() => {
    setDestination('stage');
  }, []);

  return (
    <div class="vg-app">
      <StatsBar activeSiteId={activeSiteId} />
      <div class="vg-alert-feed-slot" data-testid="alert-feed-slot" aria-label="Alerts">
        <AlertFeed />
      </div>
      <div class="vg-shell">
        <div class="vg-left-rail">
          <SitePanel
            activeSiteId={activeSiteId}
            onSelectSite={handleSelectSite}
            activeRoomId={activeRoomId}
            onSelectRoom={handleSelectRoom}
            activeDestination={destination}
            onSelectDestination={handleSelectDestination}
          />
          {/* MonitoringPanel (task-I7-brief.md): the Verdigris tier
              status + purchase surface — under SitePanel's own nav, in
              the same left-rail column. */}
          <MonitoringPanel activeSiteId={activeSiteId} />
          {/* ToolsPanel (task-B6.1-brief.md): the tools shop — same
              site-scoped purchase-surface shape as MonitoringPanel, so it
              mounts as its sibling rather than claiming a right-rail tab. */}
          {activeSiteId !== null && <ToolsPanel siteId={activeSiteId} />}
          {/* PartsPanel (task-B6.5-brief.md): the spare-parts depot — same
              site-scoped, no-room-needed left-rail shape as ToolsPanel/
              MonitoringPanel, so it mounts as their sibling too. */}
          {activeSiteId !== null && <PartsPanel siteId={activeSiteId} />}
        </div>
        <CenterStage destination={destination} roomId={activeRoomId} activeSiteId={activeSiteId} onBack={backToStage} />
        <RightRail activeSiteId={activeSiteId} activeRoomId={activeRoomId} />
      </div>
      {/* DebugPanel (task-T6.7-brief.md): mounts only at ?debug=1 — its own
          early return makes this a no-op otherwise. */}
      <DebugPanel />
    </div>
  );
}

// Whole-branch review fix wave (item B.1, AwayReportModal machine-id leak):
// the report's id-resolution copy (rackLabel/incidentCopy/alertSubjectLabel)
// needs the exact GameState @core/catchup's buildAwayReport resolved
// `report` against — bundled together so main.tsx's two call sites (boot's
// `caughtUpState`, handleVisibilityChange's `next`) can never pass one
// without the other.
export interface AwayReportBundle {
  report: AwayReport;
  state: GameState;
}

// Module-level registration slot (whole-branch review fix-wave item): lets
// main.tsx's handleVisibilityChange surface a tab-return away report into
// the SAME mounted AppRoot instance, without prop-drilling from outside a
// one-shot `render()` call or reaching for a context provider neither
// boot() nor AppRoot otherwise need. AppRoot registers/deregisters its own
// setState in the effect below, so this is dependency-free and leak-free —
// exactly one live registration at a time (there's only ever one AppRoot
// mounted in production; each remount, e.g. across tests, overwrites the
// prior registration before deregistering on its own unmount).
let awayReportSetter: ((bundle: AwayReportBundle) => void) | null = null;

// Called by main.tsx's handleVisibilityChange when a >60s tab-return gap
// produces a report — the modal must show exactly as it does on boot, not
// only on a full reload. A no-op if no AppRoot is currently mounted.
export function showAwayReport(bundle: AwayReportBundle): void {
  awayReportSetter?.(bundle);
}

// Boot root (task-I3-brief.md): wraps <App/> with the AwayReportModal shown
// once at boot when the computed offline delta exceeded 60s
// (main.tsx/boot()'s job to decide that and pass the report in) — dismissed
// locally (onClose) rather than re-derived from live state, since the
// report is a static snapshot of what happened while away. Also shown
// again later in the same session via showAwayReport() above, when
// handleVisibilityChange's own >60s catch-up runs on tab-return.
export function AppRoot({ initialAwayReport }: { initialAwayReport: AwayReportBundle | null }) {
  const [awayReport, setAwayReport] = useState<AwayReportBundle | null>(initialAwayReport);

  // useLayoutEffect, not useEffect: registration must be synchronous with
  // mount (flushed before render() returns to boot()'s caller), since
  // main.tsx's own visibilitychange listener is attached moments later in
  // the same synchronous boot() call — a deferred (post-paint) useEffect
  // registration risks the listener firing (e.g. in a fast test with no
  // paint/microtask flush between mount and the first visibilitychange
  // event) before the setter is registered.
  useLayoutEffect(() => {
    awayReportSetter = setAwayReport;
    return () => {
      awayReportSetter = null;
    };
  }, []);

  return (
    <>
      <App />
      {awayReport !== null && (
        <AwayReportModal
          report={awayReport.report}
          awayState={awayReport.state}
          onClose={() => {
            setAwayReport(null);
          }}
        />
      )}
    </>
  );
}
