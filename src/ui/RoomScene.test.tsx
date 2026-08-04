import { afterEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/preact';
import { selectorBag } from '@core/selectors';
import { assetsRealisticFixture, RACK_AC1_1, RACK_AC1_2 } from '@core/domains/__fixtures__/assets.realistic';
import { realisticTopologyFixture, ROOM_PDX_1_STARTER } from '@core/domains/__fixtures__/topology.realistic';
import { buildScene, COOLING_LANE_WIDTH, SLOT_GAP, SLOT_SIZE } from '@scene/renderer';
import { createStore } from './store/GameStore';
import { buildTestState } from './testFixtures';
import { computeBounds, RoomScene } from './RoomScene';

function stateWithRoom() {
  return buildTestState({ topology: realisticTopologyFixture, assets: assetsRealisticFixture });
}

const originalDevicePixelRatio = window.devicePixelRatio;

afterEach(() => {
  Object.defineProperty(window, 'devicePixelRatio', { value: originalDevicePixelRatio, configurable: true });
});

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

  // Regression (T6.4 review round 1, Critical): canvas.width/height were
  // being set to bounds*dpr with no matching canvas.style.width/height, so
  // at devicePixelRatio !== 1 the canvas rendered dpr times too large in
  // CSS pixels — overflowing its parent and misaligning with the DOM
  // overlay's labels, which are positioned in unscaled/logical coords.
  // This must run even when canvas.getContext('2d') is null (jsdom always,
  // per this project's environment) — the sizing effect runs before the
  // ctx guard specifically so this is observable without a real canvas.
  it('sizes the canvas to logical (CSS) bounds while scaling only the backing store by devicePixelRatio', () => {
    Object.defineProperty(window, 'devicePixelRatio', { value: 2, configurable: true });
    const state = stateWithRoom();
    const bounds = computeBounds(buildScene(state, ROOM_PDX_1_STARTER, selectorBag));
    createStore(state);

    render(<RoomScene roomId={ROOM_PDX_1_STARTER} />);
    const canvas = screen.getByTestId<HTMLCanvasElement>('room-scene-canvas');
    canvas.getBoundingClientRect = () => ({
      left: 0,
      top: 0,
      right: bounds.width,
      bottom: bounds.height,
      width: bounds.width,
      height: bounds.height,
      x: 0,
      y: 0,
      toJSON: () => '',
    });

    // Logical/CSS size matches buildScene's layout bounds exactly...
    expect(canvas.style.width).toBe(`${String(bounds.width)}px`);
    expect(canvas.style.height).toBe(`${String(bounds.height)}px`);
    // ...while the backing-store resolution (width/height attributes) is
    // scaled by devicePixelRatio, per render()'s ctx.scale(dpr) contract.
    expect(canvas.width).toBe(bounds.width * 2);
    expect(canvas.height).toBe(bounds.height * 2);
    // getBoundingClientRect (real-browser CSS size) now agrees with the
    // logical coordinate space buildScene's entities are authored in, so
    // toCanvasCoords needs no dpr adjustment of its own.
    expect(canvas.getBoundingClientRect().width).toBe(bounds.width);
  });
});
