import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/preact';
import { BALANCE } from '@core/balance';
import { TICKS_PER_HOUR } from '@core/sim-time';
import type { GameState } from '@core/types';
import { createStore } from './store/GameStore';
import { buildTestState } from './testFixtures';
import { StatsBar } from './StatsBar';

describe('StatsBar', () => {
  it('renders all 6 stat chips, fully populated, against a minimal fixture (progressive-disclosure exempt)', () => {
    createStore(buildTestState());

    render(<StatsBar activeSiteId={null} />);

    expect(screen.getByTestId('stat-cash')).toBeTruthy();
    expect(screen.getByTestId('stat-power')).toBeTruthy();
    expect(screen.getByTestId('stat-pue')).toBeTruthy();
    expect(screen.getByTestId('stat-rate')).toBeTruthy();
    expect(screen.getByTestId('stat-rep')).toBeTruthy();
    expect(screen.getByTestId('stat-clock')).toBeTruthy();

    // Chips must render populated text against this minimal state, never
    // blank or absent (arch §1.4 progressive-disclosure exemption). Cash
    // asserts "some dollar amount" rather than a literal: the stub-era $0
    // became $45,000 when T4.3's real economy (initial cash =
    // BALANCE.startingCashCents) went live — the exemption is about
    // presence, not a specific value.
    expect(screen.getByTestId('stat-cash-value').textContent).toMatch(/^\$[\d,]+$/);
    expect(screen.getByTestId('stat-power-value').textContent).toBe('0.00 MW');
    expect(screen.getByTestId('stat-pue-value').textContent).toBe('1.00');
    // meta.tick 0 falls in BALANCE.tod's off-peak band (hours 0-6, 0.8x).
    expect(screen.getByTestId('stat-rate-value').textContent).toBe(`$${String((BALANCE.powerRateCentsPerMWh * BALANCE.tod.offPeakMultiplier) / 100)}/MWh`);
    expect(screen.getByTestId('stat-rep-value').textContent).toBe('☆☆☆☆☆');
    expect(screen.getByTestId('stat-clock-value').textContent).toBe('Day 0, 00:00');
  });

  it('renders every numeric readout in the mono token class (JetBrains Mono)', () => {
    createStore(buildTestState());

    render(<StatsBar activeSiteId={null} />);

    for (const id of ['stat-cash-value', 'stat-power-value', 'stat-pue-value', 'stat-rate-value', 'stat-rep-value', 'stat-clock-value']) {
      expect(screen.getByTestId(id).className).toContain('vg-mono');
    }
  });

  it('formats the sim clock from meta.tick as Day N, HH:MM', () => {
    const state = buildTestState();
    state.meta.tick = 90_061; // 1 day, 1 hour, 1 minute, 1 second in
    createStore(state);

    render(<StatsBar activeSiteId={null} />);

    expect(screen.getByTestId('stat-clock-value').textContent).toBe('Day 1, 01:01');
  });
});

describe('StatsBar — rate chip (task-B6.5-brief.md, §3.4 time-of-day pricing)', () => {
  function stateAtTick(tick: number): GameState {
    const base = buildTestState();
    return { ...base, meta: { ...base.meta, tick } };
  }

  it('shows the baseline rate (1.0x) at hour 10, between the off-peak and peak bands', () => {
    createStore(stateAtTick(10 * TICKS_PER_HOUR));
    render(<StatsBar activeSiteId={null} />);
    expect(screen.getByTestId('stat-rate-value').textContent).toBe(`$${String(BALANCE.powerRateCentsPerMWh / 100)}/MWh`);
  });

  it('band-boundary: reads baseline at 13:59:59 (one tick before peak) and the peak rate at exactly 14:00:00', () => {
    const beforePeak = 14 * TICKS_PER_HOUR - 1;
    const atPeak = 14 * TICKS_PER_HOUR;

    createStore(stateAtTick(beforePeak));
    const { unmount } = render(<StatsBar activeSiteId={null} />);
    expect(screen.getByTestId('stat-rate-value').textContent).toBe(`$${String(BALANCE.powerRateCentsPerMWh / 100)}/MWh`);
    unmount();

    createStore(stateAtTick(atPeak));
    render(<StatsBar activeSiteId={null} />);
    const expectedPeak = BALANCE.powerRateCentsPerMWh * BALANCE.tod.peakMultiplier;
    expect(screen.getByTestId('stat-rate-value').textContent).toBe(`$${String(expectedPeak / 100)}/MWh`);
  });

  it('renders the rate chip even with no active site (progressive-disclosure exempt, §6.6 — global, not site-scoped)', () => {
    createStore(stateAtTick(0));
    render(<StatsBar activeSiteId={null} />);
    expect(screen.getByTestId('stat-rate')).toBeTruthy();
  });
});
