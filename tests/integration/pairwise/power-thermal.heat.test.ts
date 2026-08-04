// I1 pairwise (arch §4: power->thermal) — draw computed by power's REAL
// tick() drives thermal's heat load, and a sustained deficit against the
// room's (zero, in the minimal fixture) cooling capacity eventually crosses
// the over-temp threshold, through the real settle pass each tick.
import { describe, expect, test } from 'vitest';
import {
  MINIMAL_CONTRACT_ID,
  MINIMAL_RACK_ID,
  MINIMAL_ROOM_ID,
  MINIMAL_ROW_ID,
  gameStateMinimal,
} from '@core/fixtures/gameState.minimal';
import { selectHeatLoadMW, selectRoomOverTemp, selectRoomTempC } from '@core/selectors/thermal';
import { tick } from '@core/reducer';
import type { GameState } from '@core/types';
import { must } from './testUtil';

// The minimal fixture's starter contract draws far too little (offer.
// maxDrawMW 0.3) to cross the 22->27°C gap in a test-sized tick budget —
// amplified here (still through the REAL pipeline: power still computes it
// via selectPlacementDrawMW × pattern × jitter each tick, nothing hand-set)
// so the causal chain is exercised end-to-end without an impractically long
// tick() loop.
function bigDrawState(): GameState {
  const contract = must(gameStateMinimal.contracts.active[MINIMAL_CONTRACT_ID], 'MINIMAL_CONTRACT_ID');
  return {
    ...gameStateMinimal,
    contracts: {
      ...gameStateMinimal.contracts,
      active: { ...gameStateMinimal.contracts.active, [MINIMAL_CONTRACT_ID]: { ...contract, offer: { ...contract.offer, maxDrawMW: 5 } } },
    },
  };
}

describe('power -> thermal: real draw drives heat load and over-temp (arch §4 pairwise)', () => {
  test('after one real tick, the room’s heat load matches its one online rack’s actual (power-computed) draw', () => {
    const next = tick(gameStateMinimal);

    const rowDrawMW = next.power.rowDraw[MINIMAL_ROW_ID]?.instantaneousMW ?? 0;
    expect(rowDrawMW).toBeGreaterThan(0); // the starter contract is actively drawing

    // AC1's heatRatio is 1.0, and this room has exactly one online rack —
    // its full apportioned share equals the row's whole draw exactly.
    const heatLoadMW = selectHeatLoadMW(next, MINIMAL_ROOM_ID);
    expect(heatLoadMW).toBeCloseTo(rowDrawMW, 9);
  });

  test('zero cooling capacity (the minimal fixture has none) means the room’s temp only ever rises, never falls, while it draws', () => {
    let state = gameStateMinimal;
    for (let i = 0; i < 5; i++) state = tick(state);
    const temps = [selectRoomTempC(state, MINIMAL_ROOM_ID)];
    for (let i = 0; i < 5; i++) {
      state = tick(state);
      temps.push(selectRoomTempC(state, MINIMAL_ROOM_ID));
    }
    for (let i = 1; i < temps.length; i++) {
      expect(temps[i]).toBeGreaterThanOrEqual(must(temps[i - 1], `temps[${String(i - 1)}]`));
    }
  });

  test('a sustained draw deficit eventually crosses the real over-temp threshold, through the real tick/settle pipeline', () => {
    let state = bigDrawState();
    expect(selectRoomOverTemp(state, MINIMAL_ROOM_ID)).toBe(false);

    let crossedAtTick: number | null = null;
    for (let i = 0; i < 1000 && crossedAtTick === null; i++) {
      state = tick(state);
      if (selectRoomOverTemp(state, MINIMAL_ROOM_ID)) crossedAtTick = state.meta.tick;
    }

    expect(crossedAtTick).not.toBeNull();
    expect(selectRoomTempC(state, MINIMAL_ROOM_ID)).toBeGreaterThan(27);
  });

  test('no draw at all (rack offline) means no heat load and temp stays at ambient', () => {
    const offlineState: GameState = {
      ...gameStateMinimal,
      assets: {
        ...gameStateMinimal.assets,
        racks: { ...gameStateMinimal.assets.racks, [MINIMAL_RACK_ID]: { ...must(gameStateMinimal.assets.racks[MINIMAL_RACK_ID], 'MINIMAL_RACK_ID'), online: false } },
      },
    };
    const next = tick(offlineState);
    expect(selectHeatLoadMW(next, MINIMAL_ROOM_ID)).toBe(0);
    expect(selectRoomTempC(next, MINIMAL_ROOM_ID)).toBe(22);
  });
});
