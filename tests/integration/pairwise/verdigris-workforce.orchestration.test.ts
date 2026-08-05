// Beta BI1 pairwise (arch §4: verdigris<->workforce, §3.10) — two of
// workforce.tick()'s automation steps (autoMaintenanceStep,
// autoEscalateContractorStep) both run through the real settle pass every
// tick, but only ONE of them is actually gated on verdigris's Orchestration
// tier: auto-maintenance explicitly checks
// ctx.selectors.verdigris.selectAutomationEnabled per candidate
// (workforce.ts's autoMaintenanceCandidates); auto-escalation carries NO
// tier check anywhere in autoEscalateContractorStep — it fires purely off
// the per-category contractorAutoEscalate toggle + elapsed time, regardless
// of verdigris tier. verdigris-gates.test.ts already covers three OTHER
// tier gates (Signals warnings, thermal diagnostics-always, blueprint.stamp)
// but never this workforce automation pair — this file closes that gap and
// documents the asymmetry directly (auto-escalation is NOT an Orchestration
// feature, despite living in the same tickImpl neighborhood as one that is),
// then proves both fire together, correctly, in the SAME real tick()'s
// settle pass once genuinely at tier 3.
import { describe, expect, test } from 'vitest';
import { BALANCE } from '@core/balance';
import type { Rack } from '@core/domains/assets';
import type { VerdigrisState } from '@core/domains/verdigris';
import type { WorkOrder, WorkforceState } from '@core/domains/workforce';
import { gameStateMinimal, MINIMAL_FOUNDER_ID, MINIMAL_RACK_ID, MINIMAL_ROW_ID, MINIMAL_SITE_ID, MINIMAL_SLOT_IDS } from '@core/fixtures/gameState.minimal';
import { jobId, rackId } from '@core/ids';
import { tick } from '@core/reducer';
import type { GameState } from '@core/types';
import { must } from './testUtil';

const SECOND_SLOT_ID = must(MINIMAL_SLOT_IDS[1], 'a second slot in the starter row');
const SECOND_RACK_ID = rackId('rack-ac1-second');
const STALLED_JOB_ID = jobId('job-stalled-repair');

function withTier(tier: 0 | 1 | 2 | 3): VerdigrisState {
  return { perSite: { [MINIMAL_SITE_ID]: { tier, trial: null } } };
}

function degradedRackState(tier: 0 | 1 | 2 | 3): GameState {
  const degraded: Rack = { ...must(gameStateMinimal.assets.racks[MINIMAL_RACK_ID], 'MINIMAL_RACK_ID'), condition: 50 }; // below BALANCE.autoMaintenance.conditionThreshold (70)
  return {
    ...gameStateMinimal,
    verdigris: withTier(tier),
    assets: { ...gameStateMinimal.assets, racks: { ...gameStateMinimal.assets.racks, [MINIMAL_RACK_ID]: degraded } },
  };
}

// A second installed rack, hosting the STALLED repair job — kept separate
// from MINIMAL_RACK_ID so a pre-existing 'repair' order on it never trips
// autoMaintenanceCandidates' own hasOpenOrder guard for the maintenance
// scenario above (that guard checks both 'maintenance' AND 'repair' orders
// on the SAME asset).
function secondRack(): Rack {
  return {
    id: SECOND_RACK_ID,
    tier: 'AC1',
    condition: 100,
    ageTicks: 0,
    purchaseCents: BALANCE.tiers.AC1.costCents,
    purchasedAtTick: 0,
    location: { kind: 'slot', slotId: SECOND_SLOT_ID },
    online: true,
    scheduledFailure: null,
    history: [{ atTick: 0, kind: 'installed' }],
  };
}

// The fixture's only staff member (the founder) would otherwise be an idle
// claim candidate and simply pick up the "stalled" repair order at step 1
// (claimJobs) — BEFORE autoEscalateContractorStep (step 1.5) ever sees it,
// since that step's own guard skips anything already claimed. A perpetually-
// busy dummy job (same idiom construction-topology.build.test.ts's own
// baseStateWithBusyFounder uses) keeps the founder unavailable so the
// repair order genuinely stays unclaimed long enough to reach escalation —
// matching the real scenario autoEscalateContractorStep exists for (a job
// no idle in-house responder ever gets to), not an artifact of this test's
// own setup.
const FOUNDER_DUMMY_JOB_ID = jobId('job-founder-perpetually-busy');
// Deliberately NOT MINIMAL_RACK_ID or SECOND_RACK_ID — either would trip
// autoMaintenanceCandidates' own hasOpenOrder guard for one of the two
// scenarios this file actually tests, since that guard checks ANY
// maintenance/repair order already targeting an asset, not just claimed
// ones. This dummy job's target need not resolve to a real assets entry: it
// never completes (requiredTicks is effectively infinite) and no other step
// this file exercises reads its targetAssetId for anything.
const FOUNDER_DUMMY_TARGET_ID = rackId('rack-dummy-busy-target');

function busyFounderDummyJob(): WorkOrder {
  return {
    id: FOUNDER_DUMMY_JOB_ID,
    siteId: MINIMAL_SITE_ID,
    payload: { kind: 'maintenance', targetAssetId: FOUNDER_DUMMY_TARGET_ID },
    priorityBand: 3,
    claimedBy: MINIMAL_FOUNDER_ID,
    progressTicks: 0,
    requiredTicks: 999_999_999,
    spendAuth: 'notRequired',
    dueAtTick: null,
    spendRequestedAtTick: null,
    contractor: false,
    partsBlocked: false,
  };
}

function stalledRepairOrder(nowTick: number): WorkOrder {
  return {
    id: STALLED_JOB_ID,
    siteId: MINIMAL_SITE_ID,
    payload: { kind: 'repair', targetAssetId: SECOND_RACK_ID, costCents: 80_000 },
    priorityBand: 1,
    claimedBy: null,
    progressTicks: 0,
    requiredTicks: BALANCE.laborHours.repair * 3600,
    spendAuth: 'authorized', // already resolved — the STUCK condition being tested is "unclaimed", not "unauthorized"
    dueAtTick: null,
    spendRequestedAtTick: nowTick - (BALANCE.contractorAutoEscalateAfterTicks + 1), // strictly past the ">2h" escalation threshold
    contractor: false,
    partsBlocked: false,
  };
}

describe('verdigris <-> workforce: auto-maintenance requires Orchestration (tier >= 3); auto-escalation does not (§3.10, arch §4 pairwise)', () => {
  test('below tier 3: a degraded rack is never auto-enqueued for maintenance', () => {
    const state = degradedRackState(2);
    const next = tick(state);
    expect(next.workforce.queue.some((o) => o.payload.kind === 'maintenance' && o.payload.targetAssetId === MINIMAL_RACK_ID)).toBe(false);
  });

  test('at tier 3: the identical degraded rack IS auto-enqueued for maintenance on the very next tick()', () => {
    const state = degradedRackState(3);
    const next = tick(state);
    const order = next.workforce.queue.find((o) => o.payload.kind === 'maintenance' && o.payload.targetAssetId === MINIMAL_RACK_ID);
    expect(order).toBeDefined();
    expect(order?.priorityBand).toBe(1); // MINIMAL_RACK_ID carries no anchor contract — ordinary band, not the anchor-carrying band 0
  });

  test('tier 0 (no Orchestration at all): a stalled, auto-escalate-enabled repair job STILL converts to contractor — proving escalation is genuinely tier-independent, not accidentally gated', () => {
    const workforce: WorkforceState = {
      ...gameStateMinimal.workforce,
      queue: [busyFounderDummyJob(), stalledRepairOrder(gameStateMinimal.meta.tick)],
      contractorAutoEscalate: { ...gameStateMinimal.workforce.contractorAutoEscalate, repairs: true },
    };
    const state: GameState = {
      ...gameStateMinimal,
      verdigris: withTier(0),
      assets: { ...gameStateMinimal.assets, racks: { ...gameStateMinimal.assets.racks, [SECOND_RACK_ID]: secondRack() } },
      workforce,
    };

    const next = tick(state);
    const order = must(
      next.workforce.queue.find((o) => o.id === STALLED_JOB_ID),
      'the stalled repair order after tick()',
    );
    expect(order.contractor).toBe(true);
    // The conversion's own economy.spendRequested resolves in the SAME
    // settle pass (online spend always authorizes) — same single-call
    // handshake economy-workforce.spend.test.ts's flagship test proves for
    // the ordinary (non-escalation) path.
    expect(order.spendAuth).toBe('authorized');
  });
});

describe('verdigris <-> workforce: at real Orchestration (tier 3), both automation steps fire in the SAME real tick()\'s settle pass (§3.10, arch §4 pairwise)', () => {
  test('a degraded rack is auto-enqueued for maintenance AND an unrelated stalled repair auto-escalates to contractor, together, in one tick()', () => {
    const degraded: Rack = { ...must(gameStateMinimal.assets.racks[MINIMAL_RACK_ID], 'MINIMAL_RACK_ID'), condition: 50 };
    const workforce: WorkforceState = {
      ...gameStateMinimal.workforce,
      queue: [busyFounderDummyJob(), stalledRepairOrder(gameStateMinimal.meta.tick)],
      contractorAutoEscalate: { ...gameStateMinimal.workforce.contractorAutoEscalate, repairs: true },
    };
    const state: GameState = {
      ...gameStateMinimal,
      verdigris: withTier(3),
      assets: {
        ...gameStateMinimal.assets,
        racks: { ...gameStateMinimal.assets.racks, [MINIMAL_RACK_ID]: degraded, [SECOND_RACK_ID]: secondRack() },
      },
      workforce,
    };

    const next = tick(state);

    const maintenanceOrder = next.workforce.queue.find((o) => o.payload.kind === 'maintenance' && o.payload.targetAssetId === MINIMAL_RACK_ID);
    expect(maintenanceOrder).toBeDefined();

    const repairOrder = must(
      next.workforce.queue.find((o) => o.id === STALLED_JOB_ID),
      'the stalled repair order',
    );
    expect(repairOrder.contractor).toBe(true);

    // Row/site sanity — MINIMAL_ROW_ID is where both racks live; not asserted
    // directly, just documents the shared topology both automation steps
    // read through ctx.selectors this same tick.
    expect(next.topology.rows[MINIMAL_ROW_ID]).toBeDefined();
  });
});
