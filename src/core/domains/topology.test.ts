// T1.2 named tests (task-T1.2-brief.md, design §3.3/§3.5.1) — the real
// room/row/slot lifecycle reducer: room.lease/purchase/build/abandon,
// row.leaseOpen, and the 4 consumed events (topology.slotOccupancyChanged,
// topology.rowEnergized, topology.roomAbandonForced, construction.completed).
import { describe, expect, expectTypeOf, test } from 'vitest';
import { BALANCE } from '../balance';
import type { TickContext } from '../domain-module';
import { stubOnlyState } from '../fixtures/gameState.stubOnly';
import { buildId, rackId, roomId, rowId, siteId, slotId } from '../ids';
import { makeRng } from '../prng';
import { selectorBag } from '../selectors';
import { tickToSeconds } from '../sim-time';
import type { GameState } from '../types';
import { ROOM_PDX_1_STARTER, ROW_PDX_1_1, ROW_PDX_1_2, ROW_PDX_1_3, SITE_PDX_1, realisticTopologyFixture } from './__fixtures__/topology.realistic';
import { initialTopologyState, topologyRealModule, type TopologyState } from './topology';

// Hand-assembled rather than reducer.ts's makeTickContext — a domain file
// (and its test) only gets the allow-listed imports (global-constraints.md);
// @core/reducer is not one of them (same approach as verdigris.test.ts, T1.5).
function makeCtx(tick: number): TickContext {
  return {
    tick,
    simTimeSeconds: tickToSeconds(tick),
    rng: makeRng(stubOnlyState.meta.seed, tick),
    balance: BALANCE,
    prevState: stubOnlyState,
    selectors: selectorBag,
    offlineRateMultiplier: 1.0,
    isCatchUp: false,
  };
}

const FIXTURE_STATE = realisticTopologyFixture; // 1 site, 1 active leased starter room (10 positions, 4 open: 10 - 2*3), 3 rows, 15 slots

// Narrows T | undefined -> T via a runtime check + throw, never a type
// assertion (`as T`/`!`) — this project bans `!` outright, and the
// non-null-`as`-cast this replaces trips
// @typescript-eslint/non-nullable-type-assertion-style (which itself only
// ever suggests switching to `!`, the thing that's banned).
function expectDefined<T>(value: T | undefined): T {
  expect(value).toBeDefined();
  if (value === undefined) throw new Error('expected a defined value');
  return value;
}

describe('TopologyState / initialTopologyState', () => {
  test('composes into GameState (type-level)', () => {
    expectTypeOf<GameState>().toHaveProperty('topology').toEqualTypeOf<TopologyState>();
  });

  test('initialTopologyState starts empty', () => {
    expect(initialTopologyState()).toEqual({ sites: {}, rooms: {}, rows: {}, slots: {} });
  });
});

describe('applyAction room.lease (design §3.3)', () => {
  test('adds an active leased room instantly', () => {
    const { state: next, events } = topologyRealModule.applyAction(
      FIXTURE_STATE,
      { kind: 'room.lease', siteId: SITE_PDX_1 },
      makeCtx(100),
    );
    expect(events).toEqual([]);
    const room = expectDefined(Object.values(next.rooms).find((room) => !(room.id in FIXTURE_STATE.rooms)));
    expect(room.acquisition).toBe('leased');
    expect(room.leasePerDayCents).toBe(BALANCE.roomLeasePerDayCents);
    expect(room.status).toBe('active');
    expect(room.floorPositions).toBe(BALANCE.site1.floorPositions);
    expect(room.openedAtTick).toBe(100);
    expect(room.isStarterRoom).toBe(false);
  });

  test('is a no-op when the site does not exist', () => {
    const { state: next, events } = topologyRealModule.applyAction(
      FIXTURE_STATE,
      { kind: 'room.lease', siteId: siteId('site-does-not-exist') },
      makeCtx(0),
    );
    expect(next).toBe(FIXTURE_STATE);
    expect(events).toEqual([]);
  });
});

describe('applyAction room.purchase (design §3.3)', () => {
  test('adds an active purchased room instantly with leasePerDayCents: 0', () => {
    const { state: next } = topologyRealModule.applyAction(
      FIXTURE_STATE,
      { kind: 'room.purchase', siteId: SITE_PDX_1 },
      makeCtx(0),
    );
    const added = expectDefined(Object.values(next.rooms).find((room) => !(room.id in FIXTURE_STATE.rooms)));
    expect(added.acquisition).toBe('purchased');
    expect(added.leasePerDayCents).toBe(0);
    expect(added.status).toBe('active');
  });

  // task-B6.2 fix: room.purchase is a real one-time $27k capex spend
  // (BALANCE.roomPurchaseCents) — never wired until now, since nothing
  // dispatched this action in alpha (UI-unreachable). Same
  // economy.spendRequested precedent as verdigris.ts's purchaseTier fix
  // (task-I7-brief.md) and assets.ts's rack.purchase.
  test('emits economy.spendRequested for BALANCE.roomPurchaseCents, refId the new room', () => {
    const { state: next, events } = topologyRealModule.applyAction(
      FIXTURE_STATE,
      { kind: 'room.purchase', siteId: SITE_PDX_1 },
      makeCtx(0),
    );
    const added = expectDefined(Object.values(next.rooms).find((room) => !(room.id in FIXTURE_STATE.rooms)));
    expect(events).toEqual([{ kind: 'economy.spendRequested', category: 'capex', amountCents: BALANCE.roomPurchaseCents, refId: added.id }]);
  });
});

describe('applyAction room.build (design §3.3)', () => {
  test('creates a room with status: underConstruction, leasePerDayCents: 0', () => {
    const { state: next } = topologyRealModule.applyAction(
      FIXTURE_STATE,
      { kind: 'room.build', siteId: SITE_PDX_1 },
      makeCtx(0),
    );
    const added = expectDefined(Object.values(next.rooms).find((room) => !(room.id in FIXTURE_STATE.rooms)));
    expect(added.acquisition).toBe('built');
    expect(added.leasePerDayCents).toBe(0);
    expect(added.status).toBe('underConstruction');
  });

  // task-B6.2 fix: room.build is a real one-time $16k capex spend
  // (BALANCE.roomBuildCents), distinct from the labor cost (construction
  // crew salaries, tallied separately by workforce's own daily salary pass).
  test('emits economy.spendRequested for BALANCE.roomBuildCents, refId the new room', () => {
    const { state: next, events } = topologyRealModule.applyAction(
      FIXTURE_STATE,
      { kind: 'room.build', siteId: SITE_PDX_1 },
      makeCtx(0),
    );
    const added = expectDefined(Object.values(next.rooms).find((room) => !(room.id in FIXTURE_STATE.rooms)));
    expect(events).toEqual([{ kind: 'economy.spendRequested', category: 'capex', amountCents: BALANCE.roomBuildCents, refId: added.id }]);
  });

  test('flips active only on applyEvent(construction.completed), never on its own', () => {
    const { state: afterBuild } = topologyRealModule.applyAction(
      FIXTURE_STATE,
      { kind: 'room.build', siteId: SITE_PDX_1 },
      makeCtx(0),
    );
    const builtRoom = expectDefined(Object.values(afterBuild.rooms).find((room) => room.status === 'underConstruction'));
    expect(builtRoom.status).toBe('underConstruction');

    const { state: afterCompletion, events } = topologyRealModule.applyEvent(
      afterBuild,
      { kind: 'construction.completed', buildId: buildId('build-1'), targetKind: 'room', targetId: builtRoom.id },
      makeCtx(0),
    );
    expect(afterCompletion.rooms[builtRoom.id]?.status).toBe('active');
    expect(events).toEqual([]);
  });
});

describe('applyAction room.abandon (v2.0 rule: leased only)', () => {
  test('on a leased, active room: status -> abandoned', () => {
    const { state: next } = topologyRealModule.applyAction(
      FIXTURE_STATE,
      { kind: 'room.abandon', roomId: ROOM_PDX_1_STARTER },
      makeCtx(0),
    );
    expect(next.rooms[ROOM_PDX_1_STARTER]?.status).toBe('abandoned');
  });

  test('on a purchased room: rejected, unchanged', () => {
    const purchasedRoomId = roomId('room-purchased');
    const state: TopologyState = {
      ...FIXTURE_STATE,
      rooms: {
        ...FIXTURE_STATE.rooms,
        [purchasedRoomId]: {
          id: purchasedRoomId,
          siteId: SITE_PDX_1,
          acquisition: 'purchased',
          leasePerDayCents: 0,
          floorPositions: 10,
          status: 'active',
          openedAtTick: 0,
          isStarterRoom: false,
        },
      },
    };
    const { state: next } = topologyRealModule.applyAction(state, { kind: 'room.abandon', roomId: purchasedRoomId }, makeCtx(0));
    expect(next).toBe(state);
    expect(next.rooms[purchasedRoomId]?.status).toBe('active');
  });

  test('on a built room: rejected, unchanged', () => {
    const builtRoomId = roomId('room-built');
    const state: TopologyState = {
      ...FIXTURE_STATE,
      rooms: {
        ...FIXTURE_STATE.rooms,
        [builtRoomId]: {
          id: builtRoomId,
          siteId: SITE_PDX_1,
          acquisition: 'built',
          leasePerDayCents: 0,
          floorPositions: 10,
          status: 'active',
          openedAtTick: 0,
          isStarterRoom: false,
        },
      },
    };
    const { state: next } = topologyRealModule.applyAction(state, { kind: 'room.abandon', roomId: builtRoomId }, makeCtx(0));
    expect(next).toBe(state);
  });

  test('is a no-op when the room does not exist', () => {
    const { state: next } = topologyRealModule.applyAction(
      FIXTURE_STATE,
      { kind: 'room.abandon', roomId: roomId('room-does-not-exist') },
      makeCtx(0),
    );
    expect(next).toBe(FIXTURE_STATE);
  });

  test('is a no-op on an already-abandoned room', () => {
    const { state: onceAbandoned } = topologyRealModule.applyAction(
      FIXTURE_STATE,
      { kind: 'room.abandon', roomId: ROOM_PDX_1_STARTER },
      makeCtx(0),
    );
    const { state: twiceAbandoned } = topologyRealModule.applyAction(
      onceAbandoned,
      { kind: 'room.abandon', roomId: ROOM_PDX_1_STARTER },
      makeCtx(0),
    );
    expect(twiceAbandoned).toBe(onceAbandoned);
  });
});

describe('applyAction row.leaseOpen (design §3.5.1)', () => {
  test('creates a row: energized false, breakerLimitMW = balance.site1.rowBreakerMW, 5 slots', () => {
    const { state: next, events } = topologyRealModule.applyAction(
      FIXTURE_STATE,
      { kind: 'row.leaseOpen', roomId: ROOM_PDX_1_STARTER },
      makeCtx(0),
    );
    const addedRow = Object.values(next.rows).find((row) => !(row.id in FIXTURE_STATE.rows));
    expect(addedRow).toBeDefined();
    expect(addedRow?.energized).toBe(false);
    expect(addedRow?.breakerLimitMW).toBe(BALANCE.site1.rowBreakerMW);
    expect(addedRow?.breakerUpgrade).toBe('none');

    const addedSlots = Object.values(next.slots).filter((slot) => slot.rowId === addedRow?.id);
    expect(addedSlots).toHaveLength(BALANCE.rowSlots);
    expect(addedSlots.every((slot) => slot.rackId === null)).toBe(true);

    // Fix-now follow-on (whole-branch review adjudication): row.leaseOpen
    // was wired with zero cash cost even though design §3.5.1/BI2's lever
    // list intend row opening ("rows (fit-out)") to be a real capex spend —
    // BALANCE.rowFitOutCents existed and was tested for its literal value
    // but was never wired to a spend anywhere until now. Same
    // room.purchase/room.build/verdigris.purchaseTier precedent: the
    // owning domain's applyAction emits economy.spendRequested itself on
    // success, refId the newly created row (not the room) — mirrors
    // row.upgradeBreaker/site.upgradeFeed's own refId convention (the
    // entity actually being charged for).
    expect(events).toEqual([{ kind: 'economy.spendRequested', category: 'capex', amountCents: BALANCE.rowFitOutCents, refId: addedRow?.id }]);
  });

  test('is rejected when the room has fewer than 2 open floor positions (row + paired cooling unit, §3.5.1)', () => {
    // 10 floor positions, 4 rows already opened -> 10 - 2*4 = 2 open: exactly
    // enough for one more row. A 5th row would need 2 more, leaving 0 — still
    // legal. Construct a room at exactly 1 open position (illegal) instead.
    const tightRoomId = roomId('room-tight');
    const tightRowId = rowId('row-tight-1');
    const state: TopologyState = {
      ...FIXTURE_STATE,
      rooms: {
        ...FIXTURE_STATE.rooms,
        [tightRoomId]: {
          id: tightRoomId,
          siteId: SITE_PDX_1,
          acquisition: 'leased',
          leasePerDayCents: BALANCE.roomLeasePerDayCents,
          floorPositions: 3, // 1 row already opened (2 positions) leaves exactly 1 open
          status: 'active',
          openedAtTick: 0,
          isStarterRoom: false,
        },
      },
      rows: {
        ...FIXTURE_STATE.rows,
        [tightRowId]: {
          id: tightRowId,
          roomId: tightRoomId,
          floorPosition: 1,
          breakerLimitMW: BALANCE.site1.rowBreakerMW,
          breakerUpgrade: 'none',
          energized: false,
        },
      },
    };
    const { state: next, events } = topologyRealModule.applyAction(state, { kind: 'row.leaseOpen', roomId: tightRoomId }, makeCtx(0));
    expect(next).toBe(state);
    expect(events).toEqual([]);
  });

  test('is rejected when the room does not exist', () => {
    const { state: next, events } = topologyRealModule.applyAction(
      FIXTURE_STATE,
      { kind: 'row.leaseOpen', roomId: roomId('room-does-not-exist') },
      makeCtx(0),
    );
    expect(next).toBe(FIXTURE_STATE);
    // Fix-now follow-on: no row was created to charge for — a reject path
    // must never emit the spend, or cash would be deducted for a row that
    // doesn't exist.
    expect(events).toEqual([]);
  });

  test('is rejected when the room is not active (abandoned/underConstruction)', () => {
    const { state: abandonedState } = topologyRealModule.applyAction(
      FIXTURE_STATE,
      { kind: 'room.abandon', roomId: ROOM_PDX_1_STARTER },
      makeCtx(0),
    );
    const { state: next, events } = topologyRealModule.applyAction(
      abandonedState,
      { kind: 'row.leaseOpen', roomId: ROOM_PDX_1_STARTER },
      makeCtx(0),
    );
    expect(next).toBe(abandonedState);
    expect(events).toEqual([]);
  });
});

describe('applyAction row.upgradeBreaker (Beta B1.2, design §3.5.1)', () => {
  test('g2 on a 13MW row raises breakerLimitMW to site1.g2RowBreakerMW (20) and requests site1.rowBreakerUpgradeCents', () => {
    const { state: next, events } = topologyRealModule.applyAction(
      FIXTURE_STATE,
      { kind: 'row.upgradeBreaker', rowId: ROW_PDX_1_1, level: 'g2' },
      makeCtx(0),
    );
    expect(next.rows[ROW_PDX_1_1]?.breakerLimitMW).toBe(BALANCE.site1.g2RowBreakerMW);
    expect(next.rows[ROW_PDX_1_1]?.breakerUpgrade).toBe('g2');
    expect(events).toEqual([
      { kind: 'economy.spendRequested', category: 'capex', amountCents: BALANCE.site1.rowBreakerUpgradeCents, refId: ROW_PDX_1_1 },
    ]);
  });

  // Fix round 1 (review adjudication): l1 is legal only from 'g2' — a 13MW
  // (breakerUpgrade: 'none') row requesting 'l1' directly is a skip-ahead
  // that used to reach 30MW for the g2-tier $15k price instead of the
  // intended staged $10k (g2) + $15k (l1) = $25k path. Now rejected.
  test('l1 directly on a "none" (13MW) row is rejected as an illegal skip-ahead: unchanged state, zero events', () => {
    const { state: next, events } = topologyRealModule.applyAction(
      FIXTURE_STATE,
      { kind: 'row.upgradeBreaker', rowId: ROW_PDX_1_2, level: 'l1' },
      makeCtx(0),
    );
    expect(next).toBe(FIXTURE_STATE);
    expect(next.rows[ROW_PDX_1_2]?.breakerLimitMW).toBe(BALANCE.site1.rowBreakerMW);
    expect(next.rows[ROW_PDX_1_2]?.breakerUpgrade).toBe('none');
    expect(events).toEqual([]);
  });

  // Fix round 1: 'g2' is legal only from 'none' — requesting 'g2' on an
  // already-l1 row is a downgrade (would cut breaker capacity, potentially
  // below live draw) and is rejected the same way as skip-ahead/same-level.
  test('g2 on an already-l1 row is rejected as an illegal downgrade: unchanged state, zero events', () => {
    const { state: atL1 } = topologyRealModule.applyAction(
      FIXTURE_STATE,
      { kind: 'row.upgradeBreaker', rowId: ROW_PDX_1_1, level: 'g2' },
      makeCtx(0),
    );
    const { state: atL1Final } = topologyRealModule.applyAction(
      atL1,
      { kind: 'row.upgradeBreaker', rowId: ROW_PDX_1_1, level: 'l1' },
      makeCtx(0),
    );
    expect(atL1Final.rows[ROW_PDX_1_1]?.breakerUpgrade).toBe('l1');

    const { state: downgradeAttempt, events } = topologyRealModule.applyAction(
      atL1Final,
      { kind: 'row.upgradeBreaker', rowId: ROW_PDX_1_1, level: 'g2' },
      makeCtx(0),
    );
    expect(downgradeAttempt).toBe(atL1Final);
    expect(downgradeAttempt.rows[ROW_PDX_1_1]?.breakerUpgrade).toBe('l1');
    expect(downgradeAttempt.rows[ROW_PDX_1_1]?.breakerLimitMW).toBe(BALANCE.site1.l1RowBreakerMW);
    expect(events).toEqual([]);
  });

  test('same-level re-upgrade is rejected: unchanged state, zero events', () => {
    const { state: onceUpgraded } = topologyRealModule.applyAction(
      FIXTURE_STATE,
      { kind: 'row.upgradeBreaker', rowId: ROW_PDX_1_1, level: 'g2' },
      makeCtx(0),
    );
    const { state: twiceUpgraded, events } = topologyRealModule.applyAction(
      onceUpgraded,
      { kind: 'row.upgradeBreaker', rowId: ROW_PDX_1_1, level: 'g2' },
      makeCtx(0),
    );
    expect(twiceUpgraded).toBe(onceUpgraded);
    expect(events).toEqual([]);
  });

  // Fix round 1: re-verifies the only legal path (none -> g2 -> l1) still
  // works end to end and charges the two costs cumulatively ($10k then $15k).
  test('the staged none -> g2 -> l1 path is legal and charges site1.rowBreakerUpgradeCents then site1.l1RowBreakerUpgradeCents', () => {
    const { state: atG2, events: g2Events } = topologyRealModule.applyAction(
      FIXTURE_STATE,
      { kind: 'row.upgradeBreaker', rowId: ROW_PDX_1_3, level: 'g2' },
      makeCtx(0),
    );
    expect(atG2.rows[ROW_PDX_1_3]?.breakerUpgrade).toBe('g2');
    expect(atG2.rows[ROW_PDX_1_3]?.breakerLimitMW).toBe(BALANCE.site1.g2RowBreakerMW);
    expect(g2Events).toEqual([
      { kind: 'economy.spendRequested', category: 'capex', amountCents: BALANCE.site1.rowBreakerUpgradeCents, refId: ROW_PDX_1_3 },
    ]);

    const { state: atL1, events: l1Events } = topologyRealModule.applyAction(
      atG2,
      { kind: 'row.upgradeBreaker', rowId: ROW_PDX_1_3, level: 'l1' },
      makeCtx(0),
    );
    expect(atL1.rows[ROW_PDX_1_3]?.breakerUpgrade).toBe('l1');
    expect(atL1.rows[ROW_PDX_1_3]?.breakerLimitMW).toBe(BALANCE.site1.l1RowBreakerMW);
    expect(l1Events).toEqual([
      { kind: 'economy.spendRequested', category: 'capex', amountCents: BALANCE.site1.l1RowBreakerUpgradeCents, refId: ROW_PDX_1_3 },
    ]);
  });

  test('is a no-op when the row does not exist', () => {
    const { state: next, events } = topologyRealModule.applyAction(
      FIXTURE_STATE,
      { kind: 'row.upgradeBreaker', rowId: rowId('row-does-not-exist'), level: 'g2' },
      makeCtx(0),
    );
    expect(next).toBe(FIXTURE_STATE);
    expect(events).toEqual([]);
  });
});

describe('applyAction site.upgradeFeed (Beta B1.2, design §3.5.1)', () => {
  test('1st upgrade: +10MW (30 -> 40) and requests site1.feedUpgrade1.costCents ($25k)', () => {
    const { state: next, events } = topologyRealModule.applyAction(
      FIXTURE_STATE,
      { kind: 'site.upgradeFeed', siteId: SITE_PDX_1 },
      makeCtx(0),
    );
    expect(next.sites[SITE_PDX_1]?.feedCapacityMW).toBe(40);
    expect(next.sites[SITE_PDX_1]?.feedUpgradesPurchased).toBe(1);
    expect(events).toEqual([
      { kind: 'economy.spendRequested', category: 'capex', amountCents: BALANCE.site1.feedUpgrade1.costCents, refId: SITE_PDX_1 },
    ]);
    expect(BALANCE.site1.feedUpgrade1.costCents).toBe(2_500_000); // $25k, in cents
  });

  test('2nd upgrade: +10MW (40 -> 50) and requests site1.feedUpgrade2.costCents ($35k)', () => {
    const { state: onceUpgraded } = topologyRealModule.applyAction(
      FIXTURE_STATE,
      { kind: 'site.upgradeFeed', siteId: SITE_PDX_1 },
      makeCtx(0),
    );
    const { state: twiceUpgraded, events } = topologyRealModule.applyAction(
      onceUpgraded,
      { kind: 'site.upgradeFeed', siteId: SITE_PDX_1 },
      makeCtx(0),
    );
    expect(twiceUpgraded.sites[SITE_PDX_1]?.feedCapacityMW).toBe(50);
    expect(twiceUpgraded.sites[SITE_PDX_1]?.feedUpgradesPurchased).toBe(2);
    expect(events).toEqual([
      { kind: 'economy.spendRequested', category: 'capex', amountCents: BALANCE.site1.feedUpgrade2.costCents, refId: SITE_PDX_1 },
    ]);
    expect(BALANCE.site1.feedUpgrade2.costCents).toBe(3_500_000); // $35k, in cents
  });

  test('3rd upgrade is rejected: unchanged state, zero events', () => {
    const { state: onceUpgraded } = topologyRealModule.applyAction(
      FIXTURE_STATE,
      { kind: 'site.upgradeFeed', siteId: SITE_PDX_1 },
      makeCtx(0),
    );
    const { state: twiceUpgraded } = topologyRealModule.applyAction(
      onceUpgraded,
      { kind: 'site.upgradeFeed', siteId: SITE_PDX_1 },
      makeCtx(0),
    );
    const { state: thriceUpgraded, events } = topologyRealModule.applyAction(
      twiceUpgraded,
      { kind: 'site.upgradeFeed', siteId: SITE_PDX_1 },
      makeCtx(0),
    );
    expect(thriceUpgraded).toBe(twiceUpgraded);
    expect(events).toEqual([]);
  });

  test('is a no-op when the site does not exist', () => {
    const { state: next, events } = topologyRealModule.applyAction(
      FIXTURE_STATE,
      { kind: 'site.upgradeFeed', siteId: siteId('site-does-not-exist') },
      makeCtx(0),
    );
    expect(next).toBe(FIXTURE_STATE);
    expect(events).toEqual([]);
  });
});

describe('applyAction: non-topology action kinds are a no-op (routing exhaustiveness default)', () => {
  test('an action owned by another domain leaves state untouched', () => {
    const { state: next, events } = topologyRealModule.applyAction(
      FIXTURE_STATE,
      { kind: 'verdigris.purchaseTier', siteId: SITE_PDX_1, tier: 1 },
      makeCtx(0),
    );
    expect(next).toBe(FIXTURE_STATE);
    expect(events).toEqual([]);
  });
});

describe('applyEvent topology.slotOccupancyChanged', () => {
  test('vacates fromSlotId and occupies toSlotId', () => {
    const occupiedSlotId = slotId('slot-row-pdx-1-1-1'); // rack-ac1-1
    const emptySlotId = slotId('slot-row-pdx-1-2-1');
    const movedRackId = rackId('rack-ac1-1');

    const { state: next, events } = topologyRealModule.applyEvent(
      FIXTURE_STATE,
      { kind: 'topology.slotOccupancyChanged', rackId: movedRackId, fromSlotId: occupiedSlotId, toSlotId: emptySlotId },
      makeCtx(0),
    );
    expect(next.slots[occupiedSlotId]?.rackId).toBeNull();
    expect(next.slots[emptySlotId]?.rackId).toBe(movedRackId);
    expect(events).toEqual([]);
  });

  test('fromSlotId: null means a fresh install (only toSlotId is occupied)', () => {
    const emptySlotId = slotId('slot-row-pdx-1-2-2');
    const newRackId = rackId('rack-new-1');
    const { state: next } = topologyRealModule.applyEvent(
      FIXTURE_STATE,
      { kind: 'topology.slotOccupancyChanged', rackId: newRackId, fromSlotId: null, toSlotId: emptySlotId },
      makeCtx(0),
    );
    expect(next.slots[emptySlotId]?.rackId).toBe(newRackId);
  });

  test('toSlotId: null means removal (only fromSlotId is vacated)', () => {
    const occupiedSlotId = slotId('slot-row-pdx-1-1-2'); // rack-ac1-2
    const { state: next } = topologyRealModule.applyEvent(
      FIXTURE_STATE,
      { kind: 'topology.slotOccupancyChanged', rackId: rackId('rack-ac1-2'), fromSlotId: occupiedSlotId, toSlotId: null },
      makeCtx(0),
    );
    expect(next.slots[occupiedSlotId]?.rackId).toBeNull();
  });

  test('is a no-op when both slot ids are unknown', () => {
    const { state: next } = topologyRealModule.applyEvent(
      FIXTURE_STATE,
      {
        kind: 'topology.slotOccupancyChanged',
        rackId: rackId('rack-x'),
        fromSlotId: slotId('slot-does-not-exist'),
        toSlotId: null,
      },
      makeCtx(0),
    );
    expect(next).toBe(FIXTURE_STATE);
  });

  test('property: random scripted fill/vacate/move sequences never violate the one-slot-per-rack invariant', () => {
    const ctx = makeCtx(0);
    let state: TopologyState = structuredClone(FIXTURE_STATE);
    const allSlotIds = Object.keys(state.slots).map((id) => slotId(id));
    const rng = makeRng('topology-occupancy-property', 0);
    let syntheticRackSeq = 0;

    for (let step = 0; step < 200; step++) {
      const occupied = allSlotIds.filter((id) => state.slots[id]?.rackId !== null);
      const empty = allSlotIds.filter((id) => state.slots[id]?.rackId === null);
      const roll = rng('choice', String(step));

      let event:
        | { kind: 'topology.slotOccupancyChanged'; rackId: ReturnType<typeof rackId>; fromSlotId: ReturnType<typeof slotId> | null; toSlotId: ReturnType<typeof slotId> | null }
        | null = null;

      if (roll < 0.4 && occupied.length > 0 && empty.length > 0) {
        const from = occupied[Math.floor(rng('from', String(step)) * occupied.length)];
        const to = empty[Math.floor(rng('to', String(step)) * empty.length)];
        const fromSlot = from ? state.slots[from] : undefined;
        if (from && to && fromSlot && fromSlot.rackId !== null) {
          event = { kind: 'topology.slotOccupancyChanged', rackId: fromSlot.rackId, fromSlotId: from, toSlotId: to };
        }
      } else if (roll < 0.7 && occupied.length > 0) {
        const from = occupied[Math.floor(rng('from2', String(step)) * occupied.length)];
        const fromSlot = from ? state.slots[from] : undefined;
        if (from && fromSlot && fromSlot.rackId !== null) {
          event = { kind: 'topology.slotOccupancyChanged', rackId: fromSlot.rackId, fromSlotId: from, toSlotId: null };
        }
      } else if (empty.length > 0) {
        const to = empty[Math.floor(rng('to2', String(step)) * empty.length)];
        if (to) {
          event = { kind: 'topology.slotOccupancyChanged', rackId: rackId(`rack-prop-${String(syntheticRackSeq)}`), fromSlotId: null, toSlotId: to };
          syntheticRackSeq += 1;
        }
      }

      if (event === null) continue;

      const result = topologyRealModule.applyEvent(state, event, ctx);
      state = result.state;
      expect(result.events).toEqual([]);

      // Invariant 1: the from-slot (if any) no longer references this rack.
      if (event.fromSlotId !== null) {
        expect(state.slots[event.fromSlotId]?.rackId).not.toBe(event.rackId);
      }
      // Invariant 2: the to-slot (if any) references exactly this rack.
      if (event.toSlotId !== null) {
        expect(state.slots[event.toSlotId]?.rackId).toBe(event.rackId);
      }
      // Invariant 3: no rack ever occupies more than one slot at once.
      const owners = new Map<string, number>();
      for (const id of allSlotIds) {
        const occupant = state.slots[id]?.rackId;
        if (occupant === null || occupant === undefined) continue;
        owners.set(occupant, (owners.get(occupant) ?? 0) + 1);
      }
      for (const count of owners.values()) {
        expect(count).toBe(1);
      }
    }
  });
});

describe('applyEvent topology.rowEnergized', () => {
  test('flips energized on the target row', () => {
    const unenergizedRowId = rowId('row-pdx-1-3');
    expect(FIXTURE_STATE.rows[unenergizedRowId]?.energized).toBe(false);
    const { state: next, events } = topologyRealModule.applyEvent(
      FIXTURE_STATE,
      { kind: 'topology.rowEnergized', rowId: unenergizedRowId },
      makeCtx(0),
    );
    expect(next.rows[unenergizedRowId]?.energized).toBe(true);
    expect(events).toEqual([]);
  });

  test('is a no-op when the row does not exist', () => {
    const { state: next } = topologyRealModule.applyEvent(
      FIXTURE_STATE,
      { kind: 'topology.rowEnergized', rowId: rowId('row-does-not-exist') },
      makeCtx(0),
    );
    expect(next).toBe(FIXTURE_STATE);
  });
});

describe('applyEvent topology.roomAbandonForced (same transition as room.abandon, leased-only)', () => {
  test('abandons a leased room', () => {
    const { state: next } = topologyRealModule.applyEvent(
      FIXTURE_STATE,
      { kind: 'topology.roomAbandonForced', roomId: ROOM_PDX_1_STARTER },
      makeCtx(0),
    );
    expect(next.rooms[ROOM_PDX_1_STARTER]?.status).toBe('abandoned');
  });

  test('is a no-op on a purchased room', () => {
    const purchasedRoomId = roomId('room-purchased-2');
    const state: TopologyState = {
      ...FIXTURE_STATE,
      rooms: {
        ...FIXTURE_STATE.rooms,
        [purchasedRoomId]: {
          id: purchasedRoomId,
          siteId: SITE_PDX_1,
          acquisition: 'purchased',
          leasePerDayCents: 0,
          floorPositions: 10,
          status: 'active',
          openedAtTick: 0,
          isStarterRoom: false,
        },
      },
    };
    const { state: next } = topologyRealModule.applyEvent(
      state,
      { kind: 'topology.roomAbandonForced', roomId: purchasedRoomId },
      makeCtx(0),
    );
    expect(next).toBe(state);
  });
});

describe('applyEvent construction.completed', () => {
  test('is a no-op for targetKind: site (no topology-owned pending record in alpha)', () => {
    const { state: next } = topologyRealModule.applyEvent(
      FIXTURE_STATE,
      { kind: 'construction.completed', buildId: buildId('build-2'), targetKind: 'site', targetId: SITE_PDX_1 },
      makeCtx(0),
    );
    expect(next).toBe(FIXTURE_STATE);
  });

  test('is a no-op when the targeted room does not exist', () => {
    const { state: next } = topologyRealModule.applyEvent(
      FIXTURE_STATE,
      { kind: 'construction.completed', buildId: buildId('build-3'), targetKind: 'room', targetId: roomId('room-does-not-exist') },
      makeCtx(0),
    );
    expect(next).toBe(FIXTURE_STATE);
  });

  test('is a no-op when the targeted room is not underConstruction', () => {
    // ROOM_PDX_1_STARTER is already 'active'.
    const { state: next } = topologyRealModule.applyEvent(
      FIXTURE_STATE,
      { kind: 'construction.completed', buildId: buildId('build-4'), targetKind: 'room', targetId: ROOM_PDX_1_STARTER },
      makeCtx(0),
    );
    expect(next).toBe(FIXTURE_STATE);
  });
});

describe('scripted lease -> row.leaseOpen -> abandon sequence keeps rows/slots consistent', () => {
  test('abandoning a room does not delete or corrupt its rows/slots', () => {
    const { state: leased } = topologyRealModule.applyAction(
      { ...FIXTURE_STATE, sites: FIXTURE_STATE.sites },
      { kind: 'room.lease', siteId: SITE_PDX_1 },
      makeCtx(0),
    );
    const newRoom = expectDefined(Object.values(leased.rooms).find((room) => !(room.id in FIXTURE_STATE.rooms)));

    const { state: withRow } = topologyRealModule.applyAction(leased, { kind: 'row.leaseOpen', roomId: newRoom.id }, makeCtx(0));
    const newRow = Object.values(withRow.rows).find((row) => row.roomId === newRoom.id);
    expect(newRow).toBeDefined();
    const rowSlots = Object.values(withRow.slots).filter((slot) => slot.rowId === newRow?.id);
    expect(rowSlots).toHaveLength(BALANCE.rowSlots);

    const { state: abandoned } = topologyRealModule.applyAction(withRow, { kind: 'room.abandon', roomId: newRoom.id }, makeCtx(0));
    expect(abandoned.rooms[newRoom.id]?.status).toBe('abandoned');
    // The row and its slots are untouched data — topology emits no events in
    // alpha and doesn't own moving racks to storage (assets' concern).
    expect(abandoned.rows[newRow?.id ?? rowId('n/a')]).toEqual(newRow);
    const rowSlotsAfter = Object.values(abandoned.slots).filter((slot) => slot.rowId === newRow?.id);
    expect(rowSlotsAfter).toEqual(rowSlots);
  });
});

describe('topologyRealModule.tick / nextScheduledEventTick / advanceContinuous', () => {
  test('tick is identity — rooms/rows have no per-tick behavior in alpha', () => {
    const ctx = makeCtx(0);
    const { state: next, events } = topologyRealModule.tick(FIXTURE_STATE, ctx);
    expect(next).toBe(FIXTURE_STATE);
    expect(events).toEqual([]);
  });

  test('nextScheduledEventTick is always null', () => {
    expect(topologyRealModule.nextScheduledEventTick(FIXTURE_STATE, 0)).toBeNull();
    expect(topologyRealModule.nextScheduledEventTick(initialTopologyState(), 0)).toBeNull();
  });

  test('advanceContinuous is identity', () => {
    const ctx = makeCtx(0);
    expect(topologyRealModule.advanceContinuous(FIXTURE_STATE, 0, 10_000, ctx)).toBe(FIXTURE_STATE);
  });
});

