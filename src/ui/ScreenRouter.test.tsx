import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/preact';
import { ScreenRouter } from './ScreenRouter';

describe('ScreenRouter', () => {
  it('defaults to the Scene view', () => {
    render(<ScreenRouter />);

    expect(screen.getByTestId('scene-view')).toBeTruthy();
    expect(screen.queryByTestId('table-view')).toBeNull();
  });

  it('switches Scene -> Table and back when the toggle is used', () => {
    render(<ScreenRouter />);

    fireEvent.click(screen.getByRole('tab', { name: 'Table' }));
    expect(screen.getByTestId('table-view')).toBeTruthy();
    expect(screen.queryByTestId('scene-view')).toBeNull();

    fireEvent.click(screen.getByRole('tab', { name: 'Scene' }));
    expect(screen.getByTestId('scene-view')).toBeTruthy();
    expect(screen.queryByTestId('table-view')).toBeNull();
  });
});
