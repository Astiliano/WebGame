// Away report modal (design §6.5, task-T6.6-brief.md): severity headline
// first, then duration, net cash Δ, contracts completed/expired,
// incidents with timestamps, Signals save/miss attribution, and one-click
// COSTED repair-all/reset-all actions. `report` is the static AwayReport
// snapshot computed once at catch-up time (@core/catchup, real, merged);
// repair-all/reset-all instead read LIVE state (useGameSelector) since
// they act on whatever is failed/tripped RIGHT NOW, not at departure time.
//
// `awayState` (whole-branch review finding, item B.1/E.7 — the
// AwayReportModal machine-id leak): the id-resolution copy below
// (rackLabel/incidentCopy/alertSubjectLabel) needs a GameState to join
// against, same as every other format.ts caller. Deliberately threaded as
// an explicit PROP — the exact snapshot @core/catchup's buildAwayReport
// resolved `report` against (main.tsx passes it alongside `report` at both
// call sites: boot()'s `caughtUpState`, handleVisibilityChange's `next`) —
// rather than read via useGameSelector against the LIVE store the way
// repair-all/reset-all's targets are. A historical report's own facts must
// resolve against the state they were true of, not whatever the live game
// has since ticked forward to; reaching into the live store here would be
// correct today (nothing currently reachable renames/removes a
// rack/row/room the report can reference) but wrong in spirit and a latent
// bug the moment that stops being true.
import { useCallback } from 'preact/hooks';
import { BALANCE } from '@core/balance';
import type { AwayReport } from '@core/catchup';
import type { RackId, RowId, SiteId } from '@core/ids';
import { selectBreakerTripped } from '@core/selectors/power';
import { selectSiteOfRack } from '@core/selectors/topology';
import { TICKS_PER_DAY, TICKS_PER_HOUR } from '@core/sim-time';
import type { GameState } from '@core/types';
import { alertSubjectLabel, incidentCopy, rackLabel } from './format';
import { onActivateKey } from './keyboardActivation';
import { useGameSelector, useGameStore } from './store/GameStore';

interface RepairTarget {
  rackId: RackId;
  siteId: SiteId;
  costCents: number;
}

function selectFleetRepairTargets(s: GameState): RepairTarget[] {
  const targets: RepairTarget[] = [];
  for (const rack of Object.values(s.assets.racks)) {
    if (rack.online) continue; // "failed" == !online, not condition/hazard (Signals warns BEFORE this)
    const siteId = selectSiteOfRack(s, rack.id);
    if (siteId === null) continue; // no site to bill against (e.g. in storage) — never expected for a failed rack, defensive only
    targets.push({ rackId: rack.id, siteId, costCents: BALANCE.tiers[rack.tier].repairCostCents });
  }
  return targets.sort((a, b) => (a.rackId < b.rackId ? -1 : 1));
}

function selectFleetTrippedRowIds(s: GameState): RowId[] {
  return Object.values(s.topology.rows)
    .filter((row) => selectBreakerTripped(s, row.id))
    .map((row) => row.id)
    .sort();
}

function formatSignedCents(cents: number): string {
  const sign = cents < 0 ? '-' : '+';
  return `${sign}$${(Math.abs(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatCents(cents: number): string {
  return `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatDurationTicks(ticks: number): string {
  const days = Math.floor(ticks / TICKS_PER_DAY);
  const hours = Math.floor((ticks % TICKS_PER_DAY) / TICKS_PER_HOUR);
  return `${String(days)}d ${String(hours)}h`;
}

// I3: incidents.ts's real Incident shape landed (T4.4) — read its real
// `kind`/`atTick` fields directly (was a defensive `as unknown` read
// against F6/F9's placeholder shape, task-T6.6-brief.md).
function readIncidentFields(incident: AwayReport['incidents'][number]): { kind: string; atTick: string } {
  return { kind: incident.kind, atTick: String(incident.atTick) };
}

export function AwayReportModal({ report, awayState, onClose }: { report: AwayReport; awayState: GameState; onClose: () => void }) {
  const repairTargets = useGameSelector(useCallback((s: GameState) => selectFleetRepairTargets(s), []));
  const trippedRowIds = useGameSelector(useCallback((s: GameState) => selectFleetTrippedRowIds(s), []));
  const store = useGameStore();

  const totalRepairCostCents = repairTargets.reduce((sum, t) => sum + t.costCents, 0);

  const repairAll = (): void => {
    for (const target of repairTargets) {
      store.dispatch({
        kind: 'job.enqueue',
        siteId: target.siteId,
        payload: { kind: 'repair', targetAssetId: target.rackId, costCents: target.costCents },
      });
    }
  };

  const resetAll = (): void => {
    for (const rowId of trippedRowIds) {
      store.dispatch({ kind: 'breaker.reset', rowId });
    }
  };

  return (
    <div class="vg-away-report-modal" role="dialog" aria-modal="true" aria-label="Away report">
      <h2 class={`vg-state-${report.severity === 'breach' ? 'alert' : report.severity === 'warn' ? 'warn' : 'ok'}`} data-testid="severity-headline">
        {report.severity === 'clean' ? 'All clear' : report.severity === 'warn' ? 'Needs attention' : 'Incidents while away'}
      </h2>

      <dl class="vg-away-report-facts">
        <dt>Away</dt>
        <dd class="vg-mono" data-testid="away-duration">
          {formatDurationTicks(report.awaySeconds)}
        </dd>
        <dt>Net cash</dt>
        <dd class="vg-mono" data-testid="net-cash-delta">
          {formatSignedCents(report.netCashDeltaCents)}
        </dd>
        <dt>Contracts completed</dt>
        <dd class="vg-mono" data-testid="contracts-completed">
          {report.contractsCompleted}
        </dd>
        <dt>Contracts expired</dt>
        <dd class="vg-mono" data-testid="contracts-expired">
          {report.contractsExpired}
        </dd>
      </dl>

      <h3>Incidents</h3>
      <ul class="vg-away-report-incidents">
        {report.incidents.map((incident, index) => {
          const { atTick } = readIncidentFields(incident);
          // Whole-branch review finding (item B.1): was `<span>{kind}</span>`
          // — a raw incident-kind string (`rack.failed`) rendered directly
          // into visible copy, one of the most-seen screens in an idle
          // game. Routed through the SAME (kind, refId) -> subject
          // resolution AlertFeed's own debounced condition strings already
          // use, then eventCopy/incidentCopy's shared "<subject> <phrase>"
          // template — never a raw event-kind string or machine id.
          const subjectLabel = alertSubjectLabel(awayState, incident.kind, incident.refId);
          return (
            <li key={index} data-testid={`away-incident-${String(index)}`}>
              <span>{incidentCopy(incident, subjectLabel)}</span>
              <span class="vg-mono">{atTick}</span>
            </li>
          );
        })}
      </ul>

      <h3>Signals attribution</h3>
      <ul class="vg-away-report-saves">
        {report.savesAndMisses.map((entry) => (
          // Whole-branch review finding (item B.1): was raw `entry.rackId`
          // interpolated directly (`rack-ac1-1 — saved by Josh`) — routed
          // through rackLabel, the same "Rack A1" copy every other panel in
          // this app already renders for a rack identity.
          <li key={entry.rackId} data-testid={`away-save-${entry.rackId}`}>
            {rackLabel(awayState, entry.rackId)} — {entry.outcome} by {entry.responder}
          </li>
        ))}
      </ul>

      <div class="vg-away-report-actions">
        <button type="button" class="vg-btn vg-btn-primary" data-testid="repair-all" disabled={repairTargets.length === 0} onClick={repairAll} onKeyDown={onActivateKey(repairAll)}>
          Repair All ({repairTargets.length} racks, {formatCents(totalRepairCostCents)})
        </button>
        <button type="button" class="vg-btn vg-btn-primary" data-testid="reset-all" disabled={trippedRowIds.length === 0} onClick={resetAll} onKeyDown={onActivateKey(resetAll)}>
          Reset All ({trippedRowIds.length} breakers)
        </button>
        <button type="button" class="vg-btn" data-testid="away-report-close" onClick={onClose} onKeyDown={onActivateKey(onClose)}>
          Close
        </button>
      </div>
    </div>
  );
}
