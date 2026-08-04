import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/preact';
import { assetsRealisticFixture, RACK_AC1_1, RACK_AC1_2 } from '@core/domains/__fixtures__/assets.realistic';
import { realisticTopologyFixture, ROOM_PDX_1_STARTER } from '@core/domains/__fixtures__/topology.realistic';
import { COOLING_LANE_WIDTH, SLOT_GAP, SLOT_SIZE } from '@scene/renderer';
import { createStore } from './store/GameStore';
import { buildTestState } from './testFixtures';
import { RoomScene } from './RoomScene';

function stateWithRoom() {
  return buildTestState({ topology: realisticTopologyFixture, assets: assetsRealisticFixture });
}

describe('RoomScene', () => {
  it('mounts a canvas and a DOM overlay', () => {
    createStore(stateWithRoom());

    render(<RoomScene roomId={ROOM_PDX_1_STARTER} />);

    expect(screen.getByTestId('room-scene-canvas').tagName).toBe('CANVAS');
    expect(screen.getByTestId('room-scene-overlay')).toBeTruthy();
  });

  it('renders one positioned overlay label per entity, synced to its scene box (style.left/top)', () => {
    createStore(stateWithRoom());

    render(<RoomScene roomId={ROOM_PDX_1_STARTER} />);

    // rack-ac1-1 is row 1, slot index 0; rack-ac1-2 is row 1, slot index 1
    // (renderer.test.ts asserts the same layout math against this fixture).
    const label1 = screen.getByTestId(`overlay-${RACK_AC1_1}`);
    expect(label1.style.left).toBe(`${String(COOLING_LANE_WIDTH)}px`);
    expect(label1.style.top).toBe('0px');

    const label2 = screen.getByTestId(`overlay-${RACK_AC1_2}`);
    expect(label2.style.left).toBe(`${String(COOLING_LANE_WIDTH + SLOT_SIZE + SLOT_GAP)}px`);
    expect(label2.style.top).toBe('0px');
  });

  it('renders no overlay labels for a room with no entities, without crashing', () => {
    createStore(buildTestState());

    expect(() => render(<RoomScene roomId={ROOM_PDX_1_STARTER} />)).not.toThrow();
    expect(screen.getByTestId('room-scene-overlay').children.length).toBe(0);
  });

  it('a full pointer drag sequence over the canvas does not throw', () => {
    createStore(stateWithRoom());
    render(<RoomScene roomId={ROOM_PDX_1_STARTER} />);
    const canvas = screen.getByTestId('room-scene-canvas');

    expect(() => {
      canvas.dispatchEvent(new PointerEvent('pointerdown', { clientX: 5, clientY: 5, pointerId: 1, bubbles: true }));
      window.dispatchEvent(new PointerEvent('pointermove', { clientX: 20, clientY: 20, pointerId: 1, bubbles: true }));
      window.dispatchEvent(new PointerEvent('pointerup', { clientX: 20, clientY: 20, pointerId: 1, bubbles: true }));
    }).not.toThrow();
  });
});
