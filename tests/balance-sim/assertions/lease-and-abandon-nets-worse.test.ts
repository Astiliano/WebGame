// I5 assertion: lease-and-abandon nets worse (design §5.3) — habitual
// speculative room leasing followed by abandonment (rather than deliberate,
// used-capacity planning) should leave a player strictly worse off than a
// baseline that plans its capacity instead. `room.lease`/`room.abandon`
// (topology.ts) are both real, unit-tested, UI-reachable-in-alpha actions
// (task-T1.1-brief.md) — this drives them directly through a scripted
// "churn" policy variant layered on top of greedy-ROI's own baseline
// decisions (repair/accept/install/purchase unchanged), so the ONLY
// behavioral difference between the two runs is the lease/abandon churn
// itself.
import { describe, expect, test } from 'vitest';
import type { RoomId } from '@core/ids';
import { selectAllSiteIds, selectLeasedRooms } from '@core/selectors/topology';
import type { Action } from '@core/types';
import { runBotSim, traceForDay } from '../bot-player';
import type { Policy } from '../bot-player';
import { greedyRoiPolicy } from '../greedy-roi-policy';
import { must } from '../testUtil';

const DAYS = 18;

// Every 3rd check-in: lease a speculative new room. The check-in right
// after: abandon whichever non-starter leased room exists (if the previous
// lease is still around — `room.abandon`'s own gate, topology.ts, may
// reject a too-recent lease; a rejected abandon is a real, silent no-op,
// same tolerance runBotSim's applyAll already documents). Never builds a
// row or installs anything in the leased room — pure speculative churn,
// paying `BALANCE.roomLeasePerDayCents` for capacity that's never used
// before it's abandoned again.
const churnPolicy: Policy = {
  name: 'lease-and-abandon-churn',
  decide(state, day) {
    const base = greedyRoiPolicy.decide(state, day);
    const siteId = selectAllSiteIds(state)[0];
    if (!siteId) return base;
    const actions: Action[] = [...base];
    if (day % 3 === 0) {
      actions.push({ kind: 'room.lease', siteId });
    } else if (day % 3 === 1) {
      const speculativeRoomIds: RoomId[] = selectLeasedRooms(state)
        .filter((room) => !room.isStarterRoom)
        .map((room) => room.id);
      const target = speculativeRoomIds[0];
      if (target) actions.push({ kind: 'room.abandon', roomId: target });
    }
    return actions;
  },
};

describe('lease-and-abandon nets worse (design §5.3)', () => {
  // Run both variants once at describe-collection time (not per-test) — two
  // 18-day sims, shared by every test below, keeps this file's real
  // runtime cost to "2 runs", not "2 runs × N tests" (same pattern
  // no-runaway-exponential.test.ts and daily-checkins-beat-3-day-gaps.test.ts
  // already use).
  const churn = runBotSim({ policy: churnPolicy, days: DAYS });
  const baseline = runBotSim({ policy: greedyRoiPolicy, days: DAYS });
  const churnFinal = must(traceForDay(churn.trace, DAYS), 'churn day-18 entry');
  const baselineFinal = must(traceForDay(baseline.trace, DAYS), 'baseline day-18 entry');

  test('by day 18, a habitual lease-and-abandon churner has strictly less cumulative revenue than the planning baseline', () => {
    expect(churn.trace.some((entry) => entry.events.includes('room.lease'))).toBe(true); // sanity: churn actually happened
    expect(baselineFinal.cumulativeRevenueCents).toBeGreaterThan(churnFinal.cumulativeRevenueCents);
  });

  test('the churner also ends with a smaller (or equal) fleet — capital that went to lease fees never converted into installed capacity', () => {
    expect(baselineFinal.fleetSize).toBeGreaterThanOrEqual(churnFinal.fleetSize);
  });
});
