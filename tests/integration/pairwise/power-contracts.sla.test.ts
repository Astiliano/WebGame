// I1 pairwise (arch §4: power<->contracts) — a breaker trip opens a
// non-exempt outage on every placement on that row's racks (contracts'
// live-poll, tick() step 4), a real breaker.reset closes it back out, and a
// synthetic DR-exempt interval (alpha's own DR branch is never actually
// producible — power.selectDrIntervals is always [], contract-deltas.md —
// but the classifier itself must still treat one correctly) is excluded
// from the uptime calculation.
import { describe, expect, test } from 'vitest';
import { BALANCE } from '@core/balance';
import type { DrInterval, PowerState } from '@core/domains/power';
import {
  MINIMAL_CONTRACT_ID,
  MINIMAL_PLACEMENT_ID,
  MINIMAL_ROW_ID,
  MINIMAL_SITE_ID,
  gameStateMinimal,
} from '@core/fixtures/gameState.minimal';
import { apply, tick } from '@core/reducer';
import { selectIsSLAHealthy } from '@core/selectors/contracts';
import type { GameState } from '@core/types';
import { must } from './testUtil';

// meta.tick starts well into the trailing SLA window (not tick 0) — the
// window's own normalization (computeUptimePct's windowLength = now -
// max(0, now - trailingWindowTicks)) is itself "elapsed real time since
// game start" near the very beginning of a fresh game, so evaluating a
// brief trip's breach impact AT tick~0-2 makes even a 1-tick outage look
// like 50%+ downtime — an artifact of testing at game-start, not a real
// SLA condition. Every test in this file starts from a realistic "the game
// has been running a while" baseline instead.
const REALISTIC_NOW_TICK = 100_000;

function trippedRowState(): GameState {
  const power: PowerState = {
    ...gameStateMinimal.power,
    rowDraw: { [MINIMAL_ROW_ID]: { instantaneousMW: 0, breakerTripped: true } },
  };
  return { ...gameStateMinimal, meta: { ...gameStateMinimal.meta, tick: REALISTIC_NOW_TICK }, power };
}

describe('power <-> contracts: breaker trip/reset drives SLA outages (arch §4 pairwise)', () => {
  test('a tripped row opens a non-exempt outage on the affected placement, suspended for reason breakerTrip', () => {
    const next = tick(trippedRowState());

    const placement = next.contracts.placements[MINIMAL_PLACEMENT_ID];
    expect(placement?.suspended).toBe(true);
    expect(placement?.suspendedReason).toBe('breakerTrip');

    const contract = next.contracts.active[MINIMAL_CONTRACT_ID];
    const outage = contract?.outages.at(-1);
    expect(outage?.placementId).toBe(MINIMAL_PLACEMENT_ID);
    expect(outage?.endTick).toBeNull(); // still open
    expect(outage?.slaExempt).toBe(false); // alpha has no DR source — every live-poll suspension is non-exempt
  });

  test('a real breaker.reset action, one tick later, closes the outage and resumes the placement — contract stays healthy (single short trip)', () => {
    const afterTrip = tick(trippedRowState());
    expect(afterTrip.contracts.placements[MINIMAL_PLACEMENT_ID]?.suspended).toBe(true);

    // Row's default 13MW breaker limit comfortably covers even a 115%
    // restart surge of the starter contract's tiny 0.3MW draw — accepted.
    const afterReset = apply(afterTrip, { kind: 'breaker.reset', rowId: MINIMAL_ROW_ID });
    expect(afterReset.power.rowDraw[MINIMAL_ROW_ID]?.breakerTripped).toBe(false);

    const afterClose = tick(afterReset);
    const placement = afterClose.contracts.placements[MINIMAL_PLACEMENT_ID];
    expect(placement?.suspended).toBe(false);
    expect(placement?.suspendedReason).toBeNull();

    const contract = afterClose.contracts.active[MINIMAL_CONTRACT_ID];
    const outage = contract?.outages.at(-1);
    expect(outage?.endTick).not.toBeNull(); // closed

    // A single brief (1-tick) trip is nowhere near the trailing-window SLA
    // breach threshold at this realistic (REALISTIC_NOW_TICK-based) point
    // in the game — both the reducer's OWN internal breach evaluation
    // (contract.breaches, below) and a fresh read of the same data agree.
    expect(selectIsSLAHealthy(afterClose, MINIMAL_CONTRACT_ID)).toBe(true);
    expect(contract?.breaches).toBe(0);
    expect(contract?.cancelled).toBe(false);
  });

  test('a synthetic DR-exempt interval is excluded from the uptime calculation (the classifier branch, even though alpha never produces one itself)', () => {
    const now = 100_000;
    const contract = must(gameStateMinimal.contracts.active[MINIMAL_CONTRACT_ID], 'MINIMAL_CONTRACT_ID');
    // A long exempt interval that WOULD fail the 99% SLA target if counted
    // as ordinary downtime (10% of the trailing window) — proving the
    // exemption, not just an absence of any outage at all.
    const exemptState: GameState = {
      ...gameStateMinimal,
      meta: { ...gameStateMinimal.meta, tick: now },
      contracts: {
        ...gameStateMinimal.contracts,
        active: {
          ...gameStateMinimal.contracts.active,
          [MINIMAL_CONTRACT_ID]: {
            ...contract,
            outages: [{ placementId: MINIMAL_PLACEMENT_ID, startTick: now - 10_000, endTick: now - 5_000, slaExempt: true }],
          },
        },
      },
    };

    expect(selectIsSLAHealthy(exemptState, MINIMAL_CONTRACT_ID)).toBe(true);

    // Contrast: the IDENTICAL interval marked non-exempt DOES breach (proves
    // the test scenario itself is meaningful, not vacuously always-healthy).
    const nonExemptState: GameState = {
      ...exemptState,
      contracts: {
        ...exemptState.contracts,
        active: {
          ...exemptState.contracts.active,
          [MINIMAL_CONTRACT_ID]: {
            ...must(exemptState.contracts.active[MINIMAL_CONTRACT_ID], 'MINIMAL_CONTRACT_ID in exemptState'),
            outages: [{ placementId: MINIMAL_PLACEMENT_ID, startTick: now - 10_000, endTick: now - 5_000, slaExempt: false }],
          },
        },
      },
    };
    expect(selectIsSLAHealthy(nonExemptState, MINIMAL_CONTRACT_ID)).toBe(false);
  });

  // task-B2.2-brief.md's pairwise extension: DR interval ⇒ SLA-clean;
  // equal-length breaker trip ⇒ breach. Unlike the classifier test above
  // (which fabricates a slaExempt outage directly, since alpha never
  // produces one), this drives power's OWN real DR interval through the
  // real reducer's tick() — proving power.ts's DR curtailment never opens
  // any contracts outage at all (draw only scales down; the placement is
  // never suspended), which is why the classifier's exempt branch stays
  // provably dead code through this task too (see contracts.ts's openOutage
  // comment) — while a real, equal-length breaker trip over the identical
  // span genuinely breaches.
  const DR_LENGTH_TICKS = 6100; // > 1% of the 7-day trailing window (6048 ticks) — long enough to breach if it counted as ordinary downtime

  test('an active DR interval never suspends the placement — a real tick() mid-interval leaves the contract SLA-healthy', () => {
    const now = REALISTIC_NOW_TICK;
    const interval: DrInterval = {
      id: 'dr-pairwise-1',
      siteId: MINIMAL_SITE_ID,
      startTick: now - DR_LENGTH_TICKS / 2,
      durationTicks: DR_LENGTH_TICKS,
      curtailFraction: BALANCE.dr.curtailFraction,
      paymentCentsPerMWhAvoided: BALANCE.dr.paymentCentsPerMWhAvoided,
    };
    const drState: GameState = {
      ...gameStateMinimal,
      meta: { ...gameStateMinimal.meta, tick: now },
      power: { ...gameStateMinimal.power, drCurtailment: [interval] },
    };

    const next = tick(drState);

    const placement = next.contracts.placements[MINIMAL_PLACEMENT_ID];
    expect(placement?.suspended).toBe(false); // DR curtails draw only — never suspends
    const contract = next.contracts.active[MINIMAL_CONTRACT_ID];
    expect(contract?.outages).toHaveLength(0); // no outage ever opened
    expect(selectIsSLAHealthy(next, MINIMAL_CONTRACT_ID)).toBe(true);
    expect(contract?.breaches).toBe(0);
  });

  test('contrast: an equal-length (non-exempt) outage over the identical span DOES breach — proving the DR scenario above is meaningful, not vacuously healthy', () => {
    const now = REALISTIC_NOW_TICK;
    const startTick = now - DR_LENGTH_TICKS;
    const contract = must(gameStateMinimal.contracts.active[MINIMAL_CONTRACT_ID], 'MINIMAL_CONTRACT_ID');
    const trippedState: GameState = {
      ...gameStateMinimal,
      meta: { ...gameStateMinimal.meta, tick: now },
      contracts: {
        ...gameStateMinimal.contracts,
        active: {
          ...gameStateMinimal.contracts.active,
          [MINIMAL_CONTRACT_ID]: {
            ...contract,
            outages: [{ placementId: MINIMAL_PLACEMENT_ID, startTick, endTick: now, slaExempt: false }],
          },
        },
      },
    };

    expect(selectIsSLAHealthy(trippedState, MINIMAL_CONTRACT_ID)).toBe(false);
  });
});
