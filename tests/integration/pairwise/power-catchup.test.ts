// task-B2.1-brief.md Step 1's third required test: "catch-up across band
// boundaries exact (real catchUp())". power.test.ts (domain-owned tests)
// hand-assembles TickContext and calls powerRealModule.tick()/
// advanceContinuous() directly — it never drives the real event-jump
// scheduler (catchup.ts), so it can't prove the exactness guarantee holds
// once catchUp()'s own bucket-edge splitting (24h/72h offline-rate buckets,
// see catchup.ts's file header) chops a single logical span into several
// advanceContinuousAll() sub-calls. This test drives a REAL catchUp() over a
// span that crosses BOTH a tod-band edge (§3.4: off-peak/baseline/peak) AND
// catchup.ts's own 24h full-rate bucket edge, then checks the result against
// an independent tick-by-tick reference sum (not a reuse of production
// segment code) — same "drive the real mechanism, not just the reducer in
// isolation" rationale as economy-catchup.test.ts.
//
// Only a facility (cooling-unit) draw is used — no contracts/rack placement
// — so power's nextScheduledEventTick stays null throughout (no surge/
// brownout candidates), meaning the ENTIRE post-fine-resolution window
// resolves via advanceContinuous(), which is exactly what's under test here.
import { describe, expect, test } from 'vitest';
import { catchUp } from '@core/catchup';
import { BALANCE } from '@core/balance';
import { initialAssetsState } from '@core/domains/assets';
import { initialPowerState } from '@core/domains/power';
import { coolingUnitId, roomId, siteId } from '@core/ids';
import { stubOnlyState } from '@core/fixtures/gameState.stubOnly';
import type { GameState } from '@core/types';

const SITE = siteId('site-a');
const ROOM = roomId('room-a');
const COOLING_UNIT = coolingUnitId('cooling-a');
const FACILITY_MW = 4;

function referenceTodMultiplier(tick: number): number {
  const hourOfDay = Math.floor((tick % 86_400) / 3600);
  if (hourOfDay >= 14 && hourOfDay < 20) return 1.35;
  if (hourOfDay >= 0 && hourOfDay < 6) return 0.8;
  return 1.0;
}

// Independent oracle: a plain tick-by-tick sum using the brief's verbatim
// band values, deliberately NOT calling any of power.ts's own segment code —
// this is the thing that must agree with the real reducer's output, not a
// restatement of it.
function referenceEnergyBilledCents(fromTick: number, toTick: number): number {
  let total = 0;
  for (let t = fromTick; t < toTick; t++) {
    total += (FACILITY_MW * BALANCE.powerRateCentsPerMWh * referenceTodMultiplier(t)) / 3600;
  }
  return total;
}

function stateWithFacilityDraw(): GameState {
  const topology: GameState['topology'] = {
    sites: { [SITE]: { id: SITE, name: 'Site A', feedCapacityMW: 1000, feedUpgradesPurchased: 0 } },
    rooms: {
      [ROOM]: {
        id: ROOM,
        siteId: SITE,
        acquisition: 'leased',
        leasePerDayCents: 0,
        floorPositions: 10,
        status: 'active',
        openedAtTick: 0,
        isStarterRoom: true,
        facilityFeedCapacityMW: 1000,
      },
    },
    rows: {},
    slots: {},
  };

  const assets: GameState['assets'] = {
    ...initialAssetsState(),
    coolingUnits: {
      [COOLING_UNIT]: {
        id: COOLING_UNIT,
        roomId: ROOM,
        floorPosition: 1,
        ratingMW: FACILITY_MW,
        condition: 100,
        online: true,
        scheduledFailure: null,
        history: [],
      },
    },
  };

  return { ...stubOnlyState, topology, assets, power: initialPowerState() };
}

describe('power x catchup pairwise — tod-pricing exactness across a real event-jump span (task-B2.1-brief.md)', () => {
  test('a real catchUp() spanning 30h from midnight (off-peak -> baseline -> peak -> baseline -> off-peak, crossing catchup.ts\'s own 24h bucket edge) bills exactly, matching an independent per-tick reference sum', () => {
    const departureTick = 0; // midnight — off-peak band starts immediately
    const state: GameState = { ...stateWithFacilityDraw(), meta: { ...stubOnlyState.meta, tick: departureTick } };

    const awaySeconds = 30 * 3600; // 30h: past the 1h fine-resolution window, crosses every tod band at least once, AND catchup.ts's 24h full-rate bucket edge
    const { state: after, report } = catchUp(state, awaySeconds);

    expect(after.meta.tick - departureTick).toBe(awaySeconds); // sanity: full span simulated, not short-circuited
    expect(report.simulatedSeconds).toBe(awaySeconds);

    const expected = referenceEnergyBilledCents(departureTick, departureTick + awaySeconds);
    expect(after.power.energyBilledCents).toBeCloseTo(expected, 6);
    expect(after.power.energyBilledCents).toBeGreaterThan(0);
  });
});
