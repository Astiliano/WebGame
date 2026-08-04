// I1 pairwise (arch §4: thermal<->assets, both directions) — an over-temp
// room multiplies condition decay for everything installed in it, via
// assets' own LOCAL MIRROR of thermal's flag (overTempRooms, kept in sync
// exclusively through thermal.overTempEntered/Cleared — assets never reads
// thermal state directly, global-constraints.md), and the mirror itself
// must actually get set/cleared by the real settle pass, not just assumed.
import { describe, expect, test } from 'vitest';
import { BALANCE } from '@core/balance';
import type { CoolingUnit } from '@core/domains/assets';
import {
  MINIMAL_CONTRACT_ID,
  MINIMAL_RACK_ID,
  MINIMAL_ROOM_ID,
  gameStateMinimal,
} from '@core/fixtures/gameState.minimal';
import { coolingUnitId } from '@core/ids';
import { tick } from '@core/reducer';
import { selectRoomOverTemp } from '@core/selectors/thermal';
import type { GameState } from '@core/types';
import { must } from './testUtil';

// A parallel scenario, differing ONLY in whether the room is (genuinely,
// hysteresis-consistently) over-temp: roomTempC must actually be hot enough
// that thermal's own tick() PRESERVES the flag (nextOverTemp's "stays over
// until it drops below 25°C" rule) rather than immediately clearing it —
// hand-setting overTemp:true against an ambient roomTempC would get
// clobbered back to false by thermal's own hysteresis check this same tick.
function makeState(hot: boolean): GameState {
  return {
    ...gameStateMinimal,
    thermal: { ...gameStateMinimal.thermal, overTemp: { [MINIMAL_ROOM_ID]: hot }, roomTempC: { [MINIMAL_ROOM_ID]: hot ? 30 : 22 } },
    assets: { ...gameStateMinimal.assets, overTempRooms: { [MINIMAL_ROOM_ID]: hot } },
  };
}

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

describe('thermal <-> assets: over-temp multiplies condition decay via the event mirror (arch §4 pairwise)', () => {
  test('a rack in a genuinely over-temp room decays condition exactly BALANCE.hazard.overTempMult times faster than an identical rack in a cool room', () => {
    const hotNext = tick(makeState(true));
    const coolNext = tick(makeState(false));

    const hotDecay = 100 - (hotNext.assets.racks[MINIMAL_RACK_ID]?.condition ?? 100);
    const coolDecay = 100 - (coolNext.assets.racks[MINIMAL_RACK_ID]?.condition ?? 100);

    expect(coolDecay).toBeGreaterThan(0); // sanity: the rack IS drawing/decaying at all
    expect(hotDecay / coolDecay).toBeCloseTo(BALANCE.hazard.overTempMult, 6);
  });

  test('an online cooling unit in a genuinely over-temp room decays condition exactly BALANCE.hazard.overTempMult times faster too', () => {
    const unit: CoolingUnit = {
      id: coolingUnitId('cooling-1'),
      roomId: MINIMAL_ROOM_ID,
      floorPosition: 1,
      ratingMW: 8,
      condition: 100,
      online: true,
      scheduledFailure: null,
      history: [],
    };
    const withUnit = (hot: boolean): GameState => {
      const base = makeState(hot);
      return { ...base, assets: { ...base.assets, coolingUnits: { [coolingUnitId('cooling-1')]: unit } } };
    };

    const hotNext = tick(withUnit(true));
    const coolNext = tick(withUnit(false));

    const hotDecay = 100 - (hotNext.assets.coolingUnits[coolingUnitId('cooling-1')]?.condition ?? 100);
    const coolDecay = 100 - (coolNext.assets.coolingUnits[coolingUnitId('cooling-1')]?.condition ?? 100);

    expect(coolDecay).toBeGreaterThan(0);
    expect(hotDecay / coolDecay).toBeCloseTo(BALANCE.hazard.overTempMult, 6);
  });

  test('the mirror is actually SET by the real pipeline: sustained draw crosses into over-temp, and assets.overTempRooms follows within the same tick (event, not a poll)', () => {
    let state = bigDrawState();
    let crossed = false;
    for (let i = 0; i < 1000 && !crossed; i++) {
      state = tick(state);
      crossed = selectRoomOverTemp(state, MINIMAL_ROOM_ID);
    }

    expect(crossed).toBe(true);
    expect(state.assets.overTempRooms[MINIMAL_ROOM_ID]).toBe(true);
  });

  test('the mirror is actually CLEARED by the real pipeline: removing the load lets temp fall, and assets.overTempRooms follows thermal back to false', () => {
    let state = bigDrawState();
    for (let i = 0; i < 1000 && !selectRoomOverTemp(state, MINIMAL_ROOM_ID); i++) state = tick(state);
    expect(selectRoomOverTemp(state, MINIMAL_ROOM_ID)).toBe(true);
    expect(state.assets.overTempRooms[MINIMAL_ROOM_ID]).toBe(true);

    // Take the rack offline (heat load drops to 0) AND add cooling capacity
    // (the minimal fixture has none at all) — with zero heat load and zero
    // cooling the deficit is exactly 0, which holds temp steady rather than
    // actively cooling it; real cooling capacity is what drives it back down.
    state = {
      ...state,
      assets: {
        ...state.assets,
        racks: { ...state.assets.racks, [MINIMAL_RACK_ID]: { ...must(state.assets.racks[MINIMAL_RACK_ID], 'MINIMAL_RACK_ID'), online: false } },
        coolingUnits: {
          [coolingUnitId('cooling-clear-test')]: {
            id: coolingUnitId('cooling-clear-test'),
            roomId: MINIMAL_ROOM_ID,
            floorPosition: 1,
            ratingMW: 8,
            condition: 100,
            online: true,
            scheduledFailure: null,
            history: [],
          },
        },
      },
    };
    for (let i = 0; i < 20_000 && selectRoomOverTemp(state, MINIMAL_ROOM_ID); i++) state = tick(state);

    expect(selectRoomOverTemp(state, MINIMAL_ROOM_ID)).toBe(false);
    expect(state.assets.overTempRooms[MINIMAL_ROOM_ID]).toBe(false);
  });
});
