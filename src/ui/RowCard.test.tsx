import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/preact';
import type { Row } from '@core/domains/topology';
import { roomId, rowId } from '@core/ids';
import { RowCard } from './RowCard';

function makeRow(overrides: Partial<Row> = {}): Row {
  return {
    id: rowId('row-1'),
    roomId: roomId('room-1'),
    floorPosition: 1,
    breakerLimitMW: 13,
    breakerUpgrade: 'none',
    energized: true,
    ...overrides,
  };
}

describe('RowCard', () => {
  it('renders an energized row with an un-tripped breaker as ok', () => {
    render(<RowCard row={makeRow()} itDrawMW={7.2} breakerTripped={false} />);

    expect(screen.getByTestId('row-card-state').className).toContain('vg-state-ok');
    expect(screen.getByTestId('row-card-draw').textContent).toBe('7.20 / 13 MW');
    expect(screen.getByTestId('row-card-draw').className).toContain('vg-mono');
  });

  it('renders a tripped breaker as alert', () => {
    render(<RowCard row={makeRow()} itDrawMW={0} breakerTripped={true} />);
    expect(screen.getByTestId('row-card-state').className).toContain('vg-state-alert');
    expect(screen.getByText('Tripped')).toBeTruthy();
  });

  it('renders an un-energized row as offline, regardless of breaker state', () => {
    render(<RowCard row={makeRow({ energized: false })} itDrawMW={0} breakerTripped={false} />);
    expect(screen.getByTestId('row-card-state').className).toContain('vg-state-offline');
    expect(screen.getByText('Not energized')).toBeTruthy();
  });
});
