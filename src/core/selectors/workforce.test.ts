// T3.1 named tests (task-T3.1-brief.md).
import { describe, expect, test } from 'vitest';
import { BALANCE } from '../balance';
import { jobId, rackId, siteId, staffId } from '../ids';
import {
  FIXTURE_FOUNDER_ID,
  FIXTURE_JOB_INSTALL_ID,
  FIXTURE_JOB_MAINTENANCE_ID,
  FIXTURE_JOB_REPAIR_ANCHOR_ID,
  FIXTURE_JOB_REPAIR_PENDING_ID,
  FIXTURE_SITE_ID,
  workforceRealisticFixture,
} from '../domains/__fixtures__/workforce.realistic';
import type { StaffMember, WorkforceState } from '../domains/workforce';
import { stubOnlyState } from '../fixtures/gameState.stubOnly';
import type { GameState } from '../types';
import {
  selectActiveJobForStaff,
  selectBlockedJobs,
  selectContractorPolicy,
  selectFounder,
  selectPartsAutoRestock,
  selectPartsStock,
  selectPendingPartsOrders,
  selectPmBonusForSite,
  selectQueueForSite,
  selectStaffBySite,
} from './workforce';

const fixtureState: GameState = { ...stubOnlyState, workforce: workforceRealisticFixture };

function deepFreeze<T>(value: T): T {
  if (value !== null && (typeof value === 'object' || typeof value === 'function')) {
    for (const key of Object.getOwnPropertyNames(value)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
    Object.freeze(value);
  }
  return value;
}

describe('selectQueueForSite', () => {
  test('returns band order 0<1<2<3 (fixture enqueue order is deliberately scrambled: 2,1,0,3)', () => {
    // Sanity check the fixture really is scrambled, not accidentally pre-sorted.
    expect(workforceRealisticFixture.queue.map((o) => o.priorityBand)).toEqual([2, 1, 0, 3]);

    const result = selectQueueForSite(fixtureState, FIXTURE_SITE_ID);
    expect(result.map((o) => o.id)).toEqual([
      FIXTURE_JOB_REPAIR_ANCHOR_ID, // band 0
      FIXTURE_JOB_REPAIR_PENDING_ID, // band 1
      FIXTURE_JOB_INSTALL_ID, // band 2
      FIXTURE_JOB_MAINTENANCE_ID, // band 3
    ]);
    expect(result.map((o) => o.priorityBand)).toEqual([0, 1, 2, 3]);
  });

  test('preserves FIFO (insertion) order among jobs that share a band', () => {
    const siteA = siteId('site-tie');
    const tieState: WorkforceState = {
      staff: {},
      queue: [
        {
          id: jobId('job-c'),
          siteId: siteA,
          payload: { kind: 'maintenance', targetAssetId: rackId('rack-tie-1') },
          priorityBand: 1,
          claimedBy: null,
          progressTicks: 0,
          requiredTicks: 100,
          spendAuth: 'notRequired',
          dueAtTick: null,
          spendRequestedAtTick: null,
          contractor: false,
          partsBlocked: false,
        },
        {
          id: jobId('job-a'),
          siteId: siteA,
          payload: { kind: 'maintenance', targetAssetId: rackId('rack-tie-1') },
          priorityBand: 1,
          claimedBy: null,
          progressTicks: 0,
          requiredTicks: 100,
          spendAuth: 'notRequired',
          dueAtTick: null,
          spendRequestedAtTick: null,
          contractor: false,
          partsBlocked: false,
        },
        {
          id: jobId('job-b'),
          siteId: siteA,
          payload: { kind: 'maintenance', targetAssetId: rackId('rack-tie-1') },
          priorityBand: 1,
          claimedBy: null,
          progressTicks: 0,
          requiredTicks: 100,
          spendAuth: 'notRequired',
          dueAtTick: null,
          spendRequestedAtTick: null,
          contractor: false,
          partsBlocked: false,
        },
      ],
      history: {},
      blueprints: [],
      contractorAutoEscalate: { repairs: false, maintenance: false, freight: false, contractors: false, capex: false, salaries: false },
      parts: {},
      partsOrdersInFlight: {},
    };
    const state: GameState = { ...stubOnlyState, workforce: tieState };

    const result = selectQueueForSite(state, siteA);
    // Insertion order was c, a, b — FIFO means that relative order survives
    // the band sort untouched (not re-sorted alphabetically by id).
    expect(result.map((o) => o.id)).toEqual([jobId('job-c'), jobId('job-a'), jobId('job-b')]);
  });

  test('filters to the requested site only', () => {
    const result = selectQueueForSite(fixtureState, siteId('some-other-site'));
    expect(result).toEqual([]);
  });
});

describe('selectBlockedJobs', () => {
  test('returns exactly the pending-auth repair', () => {
    const result = selectBlockedJobs(fixtureState, FIXTURE_SITE_ID);
    expect(result).toHaveLength(1);
    expect(result[0]?.id).toBe(FIXTURE_JOB_REPAIR_PENDING_ID);
    expect(result[0]?.spendAuth).toBe('pending');
  });
});

describe('selectActiveJobForStaff', () => {
  test('returns the job claimed by the given staff member', () => {
    const result = selectActiveJobForStaff(fixtureState, FIXTURE_FOUNDER_ID);
    expect(result?.id).toBe(FIXTURE_JOB_REPAIR_ANCHOR_ID);
  });

  test('returns null when the staff member has no active claim', () => {
    const result = selectActiveJobForStaff(fixtureState, staffId('nobody'));
    expect(result).toBeNull();
  });
});

describe('selectFounder', () => {
  test("returns the role: 'founder' member with salaryPerDayCents === 0", () => {
    const founder = selectFounder(fixtureState);
    expect(founder.role).toBe('founder');
    expect(founder.salaryPerDayCents).toBe(0);
    expect(founder.id).toBe(FIXTURE_FOUNDER_ID);
  });
});

describe('selectStaffBySite (task-B3.2-brief.md)', () => {
  test('returns every staff member at the given site, id-sorted', () => {
    const result = selectStaffBySite(fixtureState, FIXTURE_SITE_ID);
    expect(result.map((m) => m.id)).toEqual([FIXTURE_FOUNDER_ID]);
  });

  test('returns an empty array for a site with no staff', () => {
    const result = selectStaffBySite(fixtureState, siteId('some-other-site'));
    expect(result).toEqual([]);
  });

  test('filters out staff at other sites when the roster spans multiple sites', () => {
    const OTHER_SITE = siteId('site-2');
    const otherTech: StaffMember = {
      id: staffId('tech-other'),
      name: 'Tech',
      role: 'technician',
      skill: 1,
      siteId: OTHER_SITE,
      salaryPerDayCents: 40_000,
      jobsCompleted: 0,
    };
    const state: GameState = {
      ...stubOnlyState,
      workforce: { ...workforceRealisticFixture, staff: { ...workforceRealisticFixture.staff, [otherTech.id]: otherTech } },
    };

    expect(selectStaffBySite(state, FIXTURE_SITE_ID).map((m) => m.id)).toEqual([FIXTURE_FOUNDER_ID]);
    expect(selectStaffBySite(state, OTHER_SITE).map((m) => m.id)).toEqual([otherTech.id]);
  });
});

describe('selectPmBonusForSite (task-B3.2-brief.md, §4.1 — construction.ts\'s PM_BONUS_SEAM replacement)', () => {
  function stateWithPmCount(count: number): GameState {
    const staff: Record<string, StaffMember> = {};
    for (let i = 0; i < count; i++) {
      const id = staffId(`pm-${String(i)}`);
      staff[id] = { id, name: 'PM', role: 'pm', skill: 1, siteId: FIXTURE_SITE_ID, salaryPerDayCents: 70_000, jobsCompleted: 0 };
    }
    return { ...stubOnlyState, workforce: { ...workforceRealisticFixture, staff } };
  }

  test('no PMs at the site: baseline 1.0', () => {
    expect(selectPmBonusForSite(stateWithPmCount(0), FIXTURE_SITE_ID)).toBe(1);
  });

  test('one PM: exactly BALANCE.pm.siteSpeedBonus', () => {
    expect(selectPmBonusForSite(stateWithPmCount(1), FIXTURE_SITE_ID)).toBe(BALANCE.pm.siteSpeedBonus);
  });

  test('two PMs: siteSpeedBonus SQUARED (per-PM stacking, not a flat presence check)', () => {
    expect(selectPmBonusForSite(stateWithPmCount(2), FIXTURE_SITE_ID)).toBeCloseTo(Math.pow(BALANCE.pm.siteSpeedBonus, 2), 10);
  });

  test('a PM at a different site contributes nothing to this site\'s bonus', () => {
    const state = stateWithPmCount(1);
    expect(selectPmBonusForSite(state, siteId('site-elsewhere'))).toBe(1);
  });
});

describe('selectContractorPolicy (task-B3.3-brief.md)', () => {
  test('returns false for every category on a fresh fixture (default off)', () => {
    expect(selectContractorPolicy(fixtureState, 'repairs')).toBe(false);
    expect(selectContractorPolicy(fixtureState, 'maintenance')).toBe(false);
    expect(selectContractorPolicy(fixtureState, 'contractors')).toBe(false);
  });

  test('reflects an enabled category', () => {
    const state: GameState = {
      ...fixtureState,
      workforce: { ...workforceRealisticFixture, contractorAutoEscalate: { ...workforceRealisticFixture.contractorAutoEscalate, repairs: true } },
    };
    expect(selectContractorPolicy(state, 'repairs')).toBe(true);
    expect(selectContractorPolicy(state, 'maintenance')).toBe(false); // untouched categories stay false
  });
});

describe('selectPartsStock / selectPendingPartsOrders (task-B3.4-brief.md, §4.4)', () => {
  test('selectPartsStock reads the explicit depot entry when one exists', () => {
    const state: GameState = {
      ...fixtureState,
      workforce: { ...workforceRealisticFixture, parts: { [FIXTURE_SITE_ID]: { stock: 7, pending: [], autoRestock: false, restockThreshold: 2 } } },
    };
    expect(selectPartsStock(state, FIXTURE_SITE_ID)).toBe(7);
  });

  test('selectPartsStock lazily defaults to BALANCE.parts.orderBatch for a site with no explicit depot entry', () => {
    expect(selectPartsStock(fixtureState, FIXTURE_SITE_ID)).toBe(BALANCE.parts.orderBatch);
  });

  test('selectPendingPartsOrders reads the explicit depot\'s pending array when one exists', () => {
    const pending = [{ qty: 5, arrivesAtTick: 14_400 }];
    const state: GameState = {
      ...fixtureState,
      workforce: { ...workforceRealisticFixture, parts: { [FIXTURE_SITE_ID]: { stock: 3, pending, autoRestock: false, restockThreshold: 2 } } },
    };
    expect(selectPendingPartsOrders(state, FIXTURE_SITE_ID)).toEqual(pending);
  });

  test('selectPendingPartsOrders returns [] for a site with no explicit depot entry', () => {
    expect(selectPendingPartsOrders(fixtureState, FIXTURE_SITE_ID)).toEqual([]);
  });
});

describe('selectPartsAutoRestock (task-B6.4-brief.md, §4.4)', () => {
  test('reads the explicit depot entry when one exists', () => {
    const state: GameState = {
      ...fixtureState,
      workforce: { ...workforceRealisticFixture, parts: { [FIXTURE_SITE_ID]: { stock: 7, pending: [], autoRestock: true, restockThreshold: 2 } } },
    };
    expect(selectPartsAutoRestock(state, FIXTURE_SITE_ID)).toEqual({ enabled: true, threshold: 2 });
  });

  test('lazily defaults to disabled for a site with no explicit depot entry (matches defaultPartsDepot)', () => {
    expect(selectPartsAutoRestock(fixtureState, FIXTURE_SITE_ID)).toEqual({ enabled: false, threshold: BALANCE.parts.defaultRestockThreshold });
  });
});

describe('selectors never mutate state (freeze test)', () => {
  test('every workforce selector runs clean against a deep-frozen GameState', () => {
    const frozenState = deepFreeze({ ...stubOnlyState, workforce: structuredClone(workforceRealisticFixture) });

    expect(() => {
      selectQueueForSite(frozenState, FIXTURE_SITE_ID);
      selectBlockedJobs(frozenState, FIXTURE_SITE_ID);
      selectActiveJobForStaff(frozenState, FIXTURE_FOUNDER_ID);
      selectFounder(frozenState);
      selectStaffBySite(frozenState, FIXTURE_SITE_ID);
      selectPmBonusForSite(frozenState, FIXTURE_SITE_ID);
      selectContractorPolicy(frozenState, 'repairs');
      selectPartsStock(frozenState, FIXTURE_SITE_ID);
      selectPendingPartsOrders(frozenState, FIXTURE_SITE_ID);
      selectPartsAutoRestock(frozenState, FIXTURE_SITE_ID);
    }).not.toThrow();

    // And the frozen source data itself is provably untouched.
    expect(frozenState.workforce.queue).toHaveLength(4);
    expect(frozenState.workforce.queue.map((o) => o.priorityBand)).toEqual([2, 1, 0, 3]);
  });
});
