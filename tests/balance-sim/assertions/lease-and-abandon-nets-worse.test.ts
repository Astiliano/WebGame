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

  // NOTE (discovered post-G1-unlock, real test-design fix, not a threshold
  // tweak): `cumulativeRevenueCents` is GROSS revenue only (economy.ts's
  // live-month accumulator credits `revenueCents` separately from
  // `leasesCents` — a room's daily lease charge is a cost line, never
  // netted against revenue). Leasing-and-abandoning a room that never hosts
  // any capacity earns/costs nothing on the revenue side by construction —
  // the two runs' gross revenue is IDENTICAL (confirmed: both exactly
  // 15,534,643c over this exact 18-day run) whenever churn doesn't also
  // change the underlying purchase/accept schedule, which it stopped doing
  // once G1 gave the baseline enough ROI headroom to fill capacity on
  // roughly the same days regardless of the churn's small cash drain. Cash
  // (`cashCents`) is the metric that actually captures a lease-and-abandon
  // habit's real cost — it's net of every cost line, lease fees included —
  // so it's what "nets worse" (design §5.3's own wording) should mean here.
  test('by day 18, a habitual lease-and-abandon churner ends with strictly less cash than the planning baseline (the lease fees are a pure cost with no offsetting revenue)', () => {
    expect(churn.trace.some((entry) => entry.events.includes('room.lease'))).toBe(true); // sanity: churn actually happened
    expect(baselineFinal.cashCents).toBeGreaterThan(churnFinal.cashCents);
  });

  test('the churner never ends up with a LARGER fleet than the baseline either — capital that went to speculative lease fees never converts into extra installed capacity', () => {
    expect(baselineFinal.fleetSize).toBeGreaterThanOrEqual(churnFinal.fleetSize);
  });
});
