import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/preact';
import { createStore } from './store/GameStore';
import { buildTestState } from './testFixtures';
import { StatsBar } from './StatsBar';

describe('StatsBar', () => {
  it('renders all 5 stat chips, fully populated, against a minimal fixture (progressive-disclosure exempt)', () => {
    createStore(buildTestState());

    render(<StatsBar activeSiteId={null} />);

    expect(screen.getByTestId('stat-cash')).toBeTruthy();
    expect(screen.getByTestId('stat-power')).toBeTruthy();
    expect(screen.getByTestId('stat-pue')).toBeTruthy();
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
    expect(screen.getByTestId('stat-rep-value').textContent).toBe('☆☆☆☆☆');
    expect(screen.getByTestId('stat-clock-value').textContent).toBe('Day 0, 00:00');
  });

  it('renders every numeric readout in the mono token class (JetBrains Mono)', () => {
    createStore(buildTestState());

    render(<StatsBar activeSiteId={null} />);

    for (const id of ['stat-cash-value', 'stat-power-value', 'stat-pue-value', 'stat-rep-value', 'stat-clock-value']) {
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
