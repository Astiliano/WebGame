import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/preact';
import type { AwayReport } from '@core/catchup';
import type { Incident } from '@core/domains/incidents';
import { assetsRealisticFixture, RACK_AC1_1, rackAc1_1 } from '@core/domains/__fixtures__/assets.realistic';
import { powerRealisticFixture } from '@core/domains/__fixtures__/power.realistic';
import { realisticTopologyFixture, ROW_PDX_1_2, SITE_PDX_1 } from '@core/domains/__fixtures__/topology.realistic';
import { incidentId, rackId } from '@core/ids';
import type { GameState } from '@core/types';
import { createStore } from './store/GameStore';
import { buildTestState } from './testFixtures';
import { AwayReportModal } from './AwayReportModal';

function fakeIncident(overrides: Partial<Incident>): Incident {
  return {
    id: incidentId('incident-fake-1'),
    kind: 'rack.failed',
    siteId: SITE_PDX_1,
    refId: 'rack-fake-1',
    severity: 'breach',
    atTick: 0,
    status: 'active',
    snoozedUntil: null,
    resolvedAtTick: null,
    ...overrides,
  };
}

const cleanReport: AwayReport = {
  awaySeconds: 3_600,
  simulatedSeconds: 3_600,
  netCashDeltaCents: 50_000,
  contractsCompleted: 1,
  contractsExpired: 0,
  incidents: [],
  savesAndMisses: [],
  severity: 'clean',
};

// refId RACK_AC1_1 (a real rack in realisticTopologyFixture/
// assetsRealisticFixture, imported below) — the whole-branch review's fix
// (item B.1) resolves this through rackLabel/alertSubjectLabel, so a real,
// resolvable id is what actually red-proofs the fix (a fake, unresolvable
// id would pass either way via rackLabel's "Unknown rack" fallback, which
// proves nothing about the leak).
const worstReport: AwayReport = {
  awaySeconds: 259_200, // 72h cap
  simulatedSeconds: 259_200,
  netCashDeltaCents: -1_200_000,
  contractsCompleted: 2,
  contractsExpired: 3,
  incidents: [
    fakeIncident({ id: incidentId('incident-fake-rack-failed'), kind: 'rack.failed', severity: 'breach', atTick: 500, refId: RACK_AC1_1 }),
    fakeIncident({ id: incidentId('incident-fake-brownout'), kind: 'power.brownout', severity: 'warn', atTick: 1_500, refId: 'site-fake-1' }),
  ],
  savesAndMisses: [
    { rackId: RACK_AC1_1, outcome: 'saved', responder: 'Founder' },
    { rackId: rackId('rack-missed-1'), outcome: 'missed', responder: 'Founder' },
  ],
  severity: 'breach',
};

// The state worstReport's own ids resolve against — real topology/assets so
// rackLabel/alertSubjectLabel resolve RACK_AC1_1 to actual human copy
// ("Rack ..."), not the "Unknown rack" fallback a synthetic/empty state
// would silently paper over.
const worstReportState: GameState = buildTestState({ topology: realisticTopologyFixture, assets: assetsRealisticFixture, power: powerRealisticFixture });

function stateWithFailedRackAndTrippedRow(): GameState {
  return buildTestState({
    topology: realisticTopologyFixture,
    assets: { ...assetsRealisticFixture, racks: { ...assetsRealisticFixture.racks, [RACK_AC1_1]: { ...rackAc1_1, online: false } } },
    power: powerRealisticFixture,
  });
}

describe('AwayReportModal', () => {
  it('matches the clean-run snapshot', () => {
    createStore(buildTestState());
    const { container } = render(<AwayReportModal report={cleanReport} awayState={buildTestState()} onClose={vi.fn()} />);
    expect(container.innerHTML).toMatchSnapshot();
  });

  it('matches the worst-incident snapshot', () => {
    createStore(buildTestState());
    const { container } = render(<AwayReportModal report={worstReport} awayState={worstReportState} onClose={vi.fn()} />);
    expect(container.innerHTML).toMatchSnapshot();
  });

  it('styles the severity headline distinctly per severity (breach uses the alert/purple-magenta token)', () => {
    createStore(buildTestState());
    const { unmount } = render(<AwayReportModal report={cleanReport} awayState={buildTestState()} onClose={vi.fn()} />);
    expect(screen.getByTestId('severity-headline').className).toContain('vg-state-ok');
    unmount();

    render(<AwayReportModal report={worstReport} awayState={worstReportState} onClose={vi.fn()} />);
    expect(screen.getByTestId('severity-headline').className).toContain('vg-state-alert');
  });

  it('shows net cash delta in mono with an explicit sign', () => {
    createStore(buildTestState());
    const { unmount } = render(<AwayReportModal report={cleanReport} awayState={buildTestState()} onClose={vi.fn()} />);
    expect(screen.getByTestId('net-cash-delta').textContent).toBe('+$500.00');
    expect(screen.getByTestId('net-cash-delta').className).toContain('vg-mono');
    unmount();

    render(<AwayReportModal report={worstReport} awayState={worstReportState} onClose={vi.fn()} />);
    expect(screen.getByTestId('net-cash-delta').textContent).toBe('-$12,000.00');
  });

  it('shows away duration and contracts completed/expired counts', () => {
    createStore(buildTestState());
    render(<AwayReportModal report={worstReport} awayState={worstReportState} onClose={vi.fn()} />);
    expect(screen.getByTestId('away-duration').textContent).toBe('3d 0h');
    expect(screen.getByTestId('contracts-completed').textContent).toBe('2');
    expect(screen.getByTestId('contracts-expired').textContent).toBe('3');
  });

  // Whole-branch review finding (item B.1, AwayReportModal machine-id leak):
  // was `<span>{kind}</span>` — a raw incident-kind string (`rack.failed`)
  // rendered directly into visible copy. Now routed through the SAME
  // (kind, refId) -> subject resolution AlertFeed's own debounced condition
  // strings use, so the incident reads as a real sentence, never the raw
  // event-kind string.
  it('lists incidents with timestamps, as resolved human copy (never the raw event-kind string)', () => {
    createStore(buildTestState());
    render(<AwayReportModal report={worstReport} awayState={worstReportState} onClose={vi.fn()} />);
    const rows = screen.getAllByTestId(/^away-incident-/);
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toContain('rack failure'); // eventCopy's phrase for 'rack.failed'
    expect(rows[0]?.textContent).not.toContain('rack.failed'); // the raw event-kind string itself
    expect(rows[0]?.textContent).toContain('500');
  });

  // Whole-branch review finding (item B.1): was raw `entry.rackId`
  // interpolated directly. Now routed through rackLabel — the same "Rack
  // A1"-style human copy every other panel in this app renders for a rack.
  it('lists saves/misses attribution as resolved human copy (never the raw rack id)', () => {
    createStore(buildTestState());
    render(<AwayReportModal report={worstReport} awayState={worstReportState} onClose={vi.fn()} />);
    const savedRow = screen.getByTestId(`away-save-${RACK_AC1_1}`);
    expect(savedRow.textContent).toMatch(/saved/i);
    expect(savedRow.textContent).not.toContain(RACK_AC1_1); // the raw rack id itself
    expect(screen.getByTestId('away-save-rack-missed-1').textContent).toMatch(/missed/i);
  });

  it('Repair All dispatches one job.enqueue repair per currently-failed rack, with the summed cost shown', () => {
    const store = createStore(stateWithFailedRackAndTrippedRow());
    render(<AwayReportModal report={cleanReport} awayState={buildTestState()} onClose={vi.fn()} />);
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    // rack-ac1-1 (AC1, repairCostCents 80_000) is the only failed rack here.
    const button = screen.getByTestId('repair-all');
    expect(button.textContent).toContain('$800.00');

    fireEvent.click(button);
    expect(dispatchSpy).toHaveBeenCalledTimes(1);
    expect(dispatchSpy).toHaveBeenCalledWith({
      kind: 'job.enqueue',
      siteId: SITE_PDX_1,
      payload: { kind: 'repair', targetAssetId: RACK_AC1_1, costCents: 80_000 },
    });
  });

  it('Reset All dispatches one breaker.reset per currently-tripped row', () => {
    const store = createStore(stateWithFailedRackAndTrippedRow());
    render(<AwayReportModal report={cleanReport} awayState={buildTestState()} onClose={vi.fn()} />);
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    fireEvent.click(screen.getByTestId('reset-all'));
    expect(dispatchSpy).toHaveBeenCalledTimes(1);
    expect(dispatchSpy).toHaveBeenCalledWith({ kind: 'breaker.reset', rowId: ROW_PDX_1_2 });
  });

  it('disables Repair All / Reset All when there is nothing to repair/reset (rack-ac1-3\'s hazard/scheduledFailure does not count — it is still online)', () => {
    // Deliberately no power.realistic override: its one tripped row would
    // make this scenario NOT vacuous for Reset All. assetsRealisticFixture
    // alone has every rack online (rack-ac1-3 is merely hazardous), so
    // Repair All's `!online` predicate — not condition/hazard — finds none.
    createStore(buildTestState({ topology: realisticTopologyFixture, assets: assetsRealisticFixture }));
    render(<AwayReportModal report={cleanReport} awayState={buildTestState()} onClose={vi.fn()} />);

    expect(screen.getByTestId('repair-all').hasAttribute('disabled')).toBe(true);
    expect(screen.getByTestId('reset-all').hasAttribute('disabled')).toBe(true);
  });

  it('calls onClose when the close button is activated', () => {
    createStore(buildTestState());
    const onClose = vi.fn();
    render(<AwayReportModal report={cleanReport} awayState={buildTestState()} onClose={onClose} />);

    fireEvent.click(screen.getByTestId('away-report-close'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

// I7 addendum: verified LIVE on the deployed site that the modal renders
// with correct content but NO overlay treatment at all — position static,
// in normal document flow, below the fold, so a real player would never
// see it despite it "working." jsdom cannot compute real layout/CSS
// cascade (no rendering engine), so a DOM-level "is it visible" assertion
// can't catch this class of bug at all — the honest test here is a
// SOURCE SCAN of the actual stylesheet, not a jsdom layout assertion this
// environment cannot make meaningful.
describe('AwayReportModal overlay styling (source scan — jsdom cannot compute real layout/CSS cascade)', () => {
  it('App.css gives .vg-away-report-modal position: fixed, so it renders as a real viewport overlay instead of in-flow content', () => {
    // process.cwd() is the project root — vitest.config.ts / package.json's
    // own scripts always run from there, same assumption
    // scripts/check-owner-regions.mjs's own tests make.
    const cssPath = join(process.cwd(), 'src/ui/App.css');
    const css = readFileSync(cssPath, 'utf8');

    const ruleMatch = /\.vg-away-report-modal\s*\{([^}]*)}/.exec(css);
    expect(ruleMatch).not.toBeNull();

    const ruleBody = ruleMatch?.[1] ?? '';
    expect(ruleBody).toMatch(/position:\s*fixed/);
  });
});
