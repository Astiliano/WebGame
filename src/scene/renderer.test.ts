import { describe, expect, it, vi } from 'vitest';
import { BALANCE } from '@core/balance';
import { buildId, jobId, roomId, staffId } from '@core/ids';
import { selectorBag } from '@core/selectors';
import { stubOnlyState } from '@core/fixtures/gameState.stubOnly';
import type { GameState } from '@core/types';
import type { Build } from '@core/domains/construction';
import type { Rack } from '@core/domains/assets';
import type { Room } from '@core/domains/topology';
import type { StaffMember, WorkOrder } from '@core/domains/workforce';
import {
  assetsRealisticFixture,
  COOLING_UNIT_1,
  COOLING_UNIT_2,
  RACK_AC1_1,
  RACK_AC1_2,
  RACK_AC1_3,
  RACK_G1_1,
  RACK_G1_2,
  rackAc1_1,
} from '@core/domains/__fixtures__/assets.realistic';
import { realisticTopologyFixture, ROOM_PDX_1_STARTER, SITE_PDX_1 } from '@core/domains/__fixtures__/topology.realistic';
import { buildScene, COOLING_LANE_WIDTH, render, ROW_HEIGHT, SLOT_GAP, SLOT_SIZE } from './renderer';
import type { SceneEntity } from './types';

function realisticState(): GameState {
  return { ...stubOnlyState, topology: realisticTopologyFixture, assets: assetsRealisticFixture };
}

describe('buildScene', () => {
  it('returns exactly one entity per rack, cooling unit, and slot in the room', () => {
    const entities = buildScene(realisticState(), ROOM_PDX_1_STARTER, selectorBag);

    // realisticTopologyFixture: 3 rows x 5 slots = 15 slots (5 occupied by
    // racks, 10 empty). assetsRealisticFixture: 2 cooling units in this room.
    const racks = entities.filter((e) => e.kind === 'rack');
    const slots = entities.filter((e) => e.kind === 'slot');
    const cooling = entities.filter((e) => e.kind === 'coolingUnit');

    expect(racks).toHaveLength(5);
    expect(slots).toHaveLength(10);
    expect(cooling).toHaveLength(2);
    expect(entities).toHaveLength(17);
  });

  it('maps each rack/cooling unit to the correct visual state', () => {
    const entities = buildScene(realisticState(), ROOM_PDX_1_STARTER, selectorBag);
    const byId = new Map(entities.map((e) => [e.id, e]));

    expect(byId.get(RACK_AC1_1)?.state).toBe('ok'); // condition 92, online, no scheduled failure
    expect(byId.get(RACK_AC1_2)?.state).toBe('ok'); // condition 88
    expect(byId.get(RACK_AC1_3)?.state).toBe('alert'); // has a scheduledFailure -> alert, regardless of condition
    expect(byId.get(RACK_G1_1)?.state).toBe('ok');
    expect(byId.get(RACK_G1_2)?.state).toBe('ok');
    expect(byId.get(COOLING_UNIT_1)?.state).toBe('ok'); // condition 90, online
    expect(byId.get(COOLING_UNIT_2)?.state).toBe('offline'); // online: false
  });

  it("maps an empty slot's state from its row's energized flag", () => {
    const entities = buildScene(realisticState(), ROOM_PDX_1_STARTER, selectorBag);
    const emptySlots = entities.filter((e) => e.kind === 'slot');

    // Row 2 (energized) has 5 empty slots -> 'ok'; row 3 (NOT energized) has
    // 5 empty slots -> 'offline'.
    const okSlots = emptySlots.filter((e) => e.state === 'ok');
    const offlineSlots = emptySlots.filter((e) => e.state === 'offline');
    expect(okSlots).toHaveLength(5);
    expect(offlineSlots).toHaveLength(5);
  });

  it("maps a rack below the hazard condition knee (and no scheduled failure) to 'warn'", () => {
    const hazardRack: Rack = { ...rackAc1_1, condition: 40, scheduledFailure: null };
    const state: GameState = {
      ...realisticState(),
      assets: { ...assetsRealisticFixture, racks: { ...assetsRealisticFixture.racks, [RACK_AC1_1]: hazardRack } },
    };

    const entities = buildScene(state, ROOM_PDX_1_STARTER, selectorBag);
    const entity = entities.find((e) => e.id === RACK_AC1_1);
    expect(entity?.state).toBe('warn');
  });

  it('lays out slots within a row left-to-right and rows top-to-bottom, deterministically', () => {
    const entities = buildScene(realisticState(), ROOM_PDX_1_STARTER, selectorBag);
    const rack1 = entities.find((e) => e.id === RACK_AC1_1); // row 1, slot index 0
    const rack2 = entities.find((e) => e.id === RACK_AC1_2); // row 1, slot index 1

    expect(rack1).toMatchObject({ x: COOLING_LANE_WIDTH, y: 0, w: SLOT_SIZE, h: SLOT_SIZE });
    expect(rack2).toMatchObject({ x: COOLING_LANE_WIDTH + SLOT_SIZE + SLOT_GAP, y: 0 });

    const row2Slot = entities.find((e) => e.kind === 'slot' && e.y === ROW_HEIGHT);
    expect(row2Slot).toBeDefined();
  });

  it('returns no entities for a room with no rows/slots/cooling units (e.g. stubOnly)', () => {
    const entities = buildScene(stubOnlyState, roomId('nonexistent-room'), selectorBag);
    expect(entities).toEqual([]);
  });
});

// task-B6.2-brief.md: an underConstruction room has no rows/slots yet
// (row.leaseOpen requires an 'active' room) — buildScene emits a single
// placeholder 'construction' entity instead, carrying selectBuildProgress's
// live value as entity.progress.
describe('buildScene — underConstruction room (task-B6.2-brief.md)', () => {
  const UNDER_CONSTRUCTION_ROOM = roomId('room-under-construction');
  const CONSTRUCTION_BUILD = buildId(`build-${UNDER_CONSTRUCTION_ROOM}`);
  const CREW_STAFF_ID = staffId('staff-construction-crew-1');

  function underConstructionRoom(): Room {
    return {
      id: UNDER_CONSTRUCTION_ROOM,
      siteId: SITE_PDX_1,
      acquisition: 'built',
      leasePerDayCents: 0,
      floorPositions: 10,
      status: 'underConstruction',
      openedAtTick: 0,
      isStarterRoom: false,
      facilityFeedCapacityMW: 6,
    };
  }

  function stateWithRoomOnly(): GameState {
    const base = realisticState();
    return {
      ...base,
      topology: { ...base.topology, rooms: { ...base.topology.rooms, [UNDER_CONSTRUCTION_ROOM]: underConstructionRoom() } },
    };
  }

  function stateWithBuild(laborTicksContributed: number): GameState {
    const build: Build = {
      id: CONSTRUCTION_BUILD,
      targetKind: 'room',
      targetId: UNDER_CONSTRUCTION_ROOM,
      laborTicksContributed,
      baselineTicks: BALANCE.roomBuildBaselineTicks,
      startedAtTick: 0,
      status: 'inProgress',
      dueAtTick: null,
    };
    return { ...stateWithRoomOnly(), construction: { builds: { [CONSTRUCTION_BUILD]: build } } };
  }

  it('emits no entity at all when the Build has not been created yet (next-tick poll not yet run)', () => {
    const entities = buildScene(stateWithRoomOnly(), UNDER_CONSTRUCTION_ROOM, selectorBag);
    expect(entities).toEqual([]);
  });

  it('emits exactly one construction-progress entity once the Build exists, with no rack/slot/cooling entities', () => {
    const entities = buildScene(stateWithBuild(7_200), UNDER_CONSTRUCTION_ROOM, selectorBag);
    expect(entities).toHaveLength(1);
    expect(entities[0]).toMatchObject({ id: UNDER_CONSTRUCTION_ROOM, kind: 'construction' });
  });

  it('progress is 0 with no crew claimed (computeRequiredEffectiveTicks(_, 0) === Infinity)', () => {
    const entities = buildScene(stateWithBuild(7_200), UNDER_CONSTRUCTION_ROOM, selectorBag);
    expect(entities[0]?.progress).toBe(0);
  });

  it("carries selectBuildProgress's live, crew-adjusted value once a crew is claimed", () => {
    const crewMember: StaffMember = {
      id: CREW_STAFF_ID,
      name: 'Technician',
      role: 'technician',
      skill: 1,
      siteId: SITE_PDX_1,
      salaryPerDayCents: 40_000,
      jobsCompleted: 0,
    };
    const order: WorkOrder = {
      id: jobId('job-does-not-matter'),
      siteId: SITE_PDX_1,
      payload: { kind: 'construction', targetKind: 'room', targetId: UNDER_CONSTRUCTION_ROOM },
      priorityBand: 1,
      claimedBy: CREW_STAFF_ID,
      progressTicks: 0,
      requiredTicks: 0,
      spendAuth: 'notRequired',
      dueAtTick: null,
      spendRequestedAtTick: null,
      contractor: false,
      partsBlocked: false,
    };
    const base = stateWithBuild(BALANCE.roomBuildBaselineTicks / 4); // crew=1 -> requiredEffectiveTicks == baselineTicks (exponent leaves 1^x == 1)
    const state: GameState = {
      ...base,
      workforce: { ...base.workforce, staff: { [CREW_STAFF_ID]: crewMember }, queue: [order] },
    };

    const entities = buildScene(state, UNDER_CONSTRUCTION_ROOM, selectorBag);
    expect(entities[0]?.progress).toBeCloseTo(0.25, 5);
  });
});

// --- render() -----------------------------------------------------------

interface MockCtx2D {
  canvas: { width: number; height: number };
  save: ReturnType<typeof vi.fn>;
  restore: ReturnType<typeof vi.fn>;
  clearRect: ReturnType<typeof vi.fn>;
  scale: ReturnType<typeof vi.fn>;
  beginPath: ReturnType<typeof vi.fn>;
  fill: ReturnType<typeof vi.fn>;
  stroke: ReturnType<typeof vi.fn>;
  roundRect: ReturnType<typeof vi.fn>;
  arc: ReturnType<typeof vi.fn>;
  fillRect: ReturnType<typeof vi.fn>;
  strokeRect: ReturnType<typeof vi.fn>;
  setLineDash: ReturnType<typeof vi.fn>;
  fillStyle: string;
  strokeStyle: string;
  lineWidth: number;
}

function createMockCtx(width = 800, height = 600): MockCtx2D {
  return {
    canvas: { width, height },
    save: vi.fn(),
    restore: vi.fn(),
    clearRect: vi.fn(),
    scale: vi.fn(),
    beginPath: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    roundRect: vi.fn(),
    arc: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    setLineDash: vi.fn(),
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 0,
  };
}

function asCtx(mock: MockCtx2D): CanvasRenderingContext2D {
  return mock as unknown as CanvasRenderingContext2D;
}

function pick<T>(arr: readonly T[], index: number): T {
  const value = arr[index % arr.length];
  if (value === undefined) throw new Error('pick: index out of bounds');
  return value;
}

function syntheticEntities(count: number): SceneEntity[] {
  const kinds = ['rack', 'slot', 'coolingUnit'] as const;
  const states = ['ok', 'warn', 'alert', 'offline'] as const;
  const entities: SceneEntity[] = [];
  for (let i = 0; i < count; i++) {
    const base = {
      id: `entity-${String(i)}`,
      kind: pick(kinds, i),
      x: (i % 10) * 40,
      y: Math.floor(i / 10) * 40,
      w: 32,
      h: 32,
      state: pick(states, i),
    };
    entities.push(i % 5 === 0 ? { ...base, progress: 0.5 } : base);
  }
  return entities;
}

describe('render (smoke, 90-sprite fixture)', () => {
  it('clears the canvas, scales by dpr, and draws every entity exactly once', () => {
    const entities = syntheticEntities(90);
    const mock = createMockCtx();

    render(asCtx(mock), entities, 2);

    expect(mock.clearRect).toHaveBeenCalledWith(0, 0, 800, 600);
    expect(mock.scale).toHaveBeenCalledWith(2, 2);

    const rackSlotCount = entities.filter((e) => e.kind === 'rack' || e.kind === 'slot').length;
    const coolingCount = entities.filter((e) => e.kind === 'coolingUnit').length;
    const progressCount = entities.filter((e) => e.progress !== undefined).length;

    // Each rack/slot draws exactly one roundRect; each cooling unit draws
    // exactly one arc; each entity with a defined progress draws exactly
    // one additional fillRect for its progress bar.
    expect(mock.roundRect).toHaveBeenCalledTimes(rackSlotCount);
    expect(mock.arc).toHaveBeenCalledTimes(coolingCount);
    expect(mock.fillRect).toHaveBeenCalledTimes(progressCount);

    // Every entity's shape draw wraps in its own save/restore, plus one
    // more pair around the whole render() call.
    expect(mock.save).toHaveBeenCalledTimes(entities.length + 1);
    expect(mock.restore).toHaveBeenCalledTimes(entities.length + 1);
  });

  it('draws nothing (no shape calls) for an empty entity list, but still clears/scales', () => {
    const mock = createMockCtx();
    render(asCtx(mock), [], 1);

    expect(mock.clearRect).toHaveBeenCalledTimes(1);
    expect(mock.scale).toHaveBeenCalledWith(1, 1);
    expect(mock.roundRect).not.toHaveBeenCalled();
    expect(mock.arc).not.toHaveBeenCalled();
  });

  it('does not draw a progress bar for an entity with progress left undefined', () => {
    const mock = createMockCtx();
    const entity: SceneEntity = { id: 'r1', kind: 'rack', x: 0, y: 0, w: 40, h: 40, state: 'ok' };

    render(asCtx(mock), [entity], 1);

    expect(mock.fillRect).not.toHaveBeenCalled();
  });

  it('draws a founder walker (arc, not roundRect) for a staff entity', () => {
    const mock = createMockCtx();
    const entity: SceneEntity = { id: 'staff-1', kind: 'staff', x: 0, y: 0, w: 4, h: 4, state: 'ok' };

    render(asCtx(mock), [entity], 1);

    expect(mock.arc).toHaveBeenCalledTimes(1);
    expect(mock.roundRect).not.toHaveBeenCalled();
  });

  // Regression (task-B6.0-brief.md item 1): the scene used to have no room
  // boundary at all — racks/slots floated as unbounded boxes. A single
  // strokeRect, tightly bounding every entity's box plus a small margin,
  // gives the schematic a visible room outline.
  it('draws a room-outline strokeRect bounding all entities, with a margin, when entities exist', () => {
    const mock = createMockCtx();
    const entities: SceneEntity[] = [
      { id: 'a', kind: 'rack', x: 0, y: 0, w: 40, h: 40, state: 'ok' },
      { id: 'b', kind: 'rack', x: 100, y: 60, w: 40, h: 40, state: 'ok' },
    ];

    render(asCtx(mock), entities, 1);

    expect(mock.strokeRect).toHaveBeenCalledTimes(1);
    // Bounds: x in [0, 140], y in [0, 100] -> outlined with an 8px margin.
    expect(mock.strokeRect).toHaveBeenCalledWith(-8, -8, 156, 116);
  });

  it('draws no room-outline strokeRect for an empty entity list', () => {
    const mock = createMockCtx();
    render(asCtx(mock), [], 1);
    expect(mock.strokeRect).not.toHaveBeenCalled();
  });
});
