import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/preact';
import { realisticTopologyFixture, ROOM_PDX_1_STARTER } from '@core/domains/__fixtures__/topology.realistic';
import { createStore } from './store/GameStore';
import { buildTestState } from './testFixtures';
import { ScreenRouter } from './ScreenRouter';

describe('ScreenRouter', () => {
  it('defaults to the Scene view, mounting RoomScene for the given room', () => {
    createStore(buildTestState({ topology: realisticTopologyFixture }));
    render(<ScreenRouter roomId={ROOM_PDX_1_STARTER} />);

    expect(screen.getByTestId('scene-view')).toBeTruthy();
    expect(screen.getByTestId('room-scene-canvas')).toBeTruthy();
    expect(screen.queryByTestId('table-view')).toBeNull();
  });

  it('switches Scene -> Table and back when the toggle is used, mounting RoomTable in the Table pane', () => {
    createStore(buildTestState({ topology: realisticTopologyFixture }));
    render(<ScreenRouter roomId={ROOM_PDX_1_STARTER} />);

    fireEvent.click(screen.getByRole('tab', { name: 'Table' }));
    expect(screen.getByTestId('table-view')).toBeTruthy();
    expect(screen.getByRole('table', { name: 'Room entities' })).toBeTruthy();
    expect(screen.queryByTestId('scene-view')).toBeNull();

    fireEvent.click(screen.getByRole('tab', { name: 'Scene' }));
    expect(screen.getByTestId('scene-view')).toBeTruthy();
    expect(screen.queryByTestId('table-view')).toBeNull();
  });

  it('renders neither pane when roomId is null (no room selected/exists yet)', () => {
    createStore(buildTestState());
    render(<ScreenRouter roomId={null} />);

    expect(screen.queryByTestId('scene-view')).toBeNull();
    expect(screen.queryByTestId('table-view')).toBeNull();
    // The view toggle itself stays present/keyboard-reachable regardless.
    expect(screen.getByRole('tab', { name: 'Scene' })).toBeTruthy();
  });
});
