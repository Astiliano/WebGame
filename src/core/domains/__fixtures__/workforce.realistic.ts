// Hand-authored realistic WorkforceState fixture (arch §4/R14,
// task-T3.1-brief.md). One founder plus a 4-order queue and a 4-entry
// history at a single site. siteId 'site-pdx-1' and 'rack-ac1-1'-style asset
// ids match the topology fixture's naming convention.
//
// The queue's insertion order is DELIBERATELY not band-sorted (2, 1, 0, 3)
// — this is what proves selectQueueForSite (src/core/selectors/workforce.ts)
// actually re-sorts by band rather than passing the array through unchanged.
//
// Site id reconciled to 'site-pdx-1' (task-T5.4-brief.md / contract-deltas.md
// "FIXTURE ID DIVERGENCE" — topology is the structural source; this fixture
// previously used 'PDX-1'). The install job's target slot and the
// maintenance job's target cooling unit are ALSO reconciled here — both
// previously referenced ids ('slot-r1-2', 'cooling-1') that don't exist in
// topology.realistic/assets.realistic at all (a pre-existing authoring
// mismatch, not introduced by the site-id fix), which the midgame invariants
// test (src/core/selectors/index.test.ts) now checks for: "every job's
// target exists". Every consumer imports FIXTURE_SITE_ID rather than
// hardcoding the literal, so the site-id change is value-only.
import { coolingUnitId, jobId, rackId, siteId, slotId, staffId } from '../../ids';
import type { WorkforceState } from '../workforce';

export const FIXTURE_SITE_ID = siteId('site-pdx-1');
export const FIXTURE_FOUNDER_ID = staffId('staff-founder');

export const FIXTURE_JOB_INSTALL_ID = jobId('job-install-g1-1');
export const FIXTURE_JOB_REPAIR_PENDING_ID = jobId('job-repair-ac1-1');
export const FIXTURE_JOB_REPAIR_ANCHOR_ID = jobId('job-repair-ac1-2');
export const FIXTURE_JOB_MAINTENANCE_ID = jobId('job-maintenance-cooling-1');

export const workforceRealisticFixture: WorkforceState = {
  staff: {
    [FIXTURE_FOUNDER_ID]: {
      id: FIXTURE_FOUNDER_ID,
      name: 'Founder',
      role: 'founder',
      skill: 3,
      siteId: FIXTURE_SITE_ID,
      salaryPerDayCents: 0,
      // Beta B3.2: skill:3 is a starting-competence grant (task-T3.1-brief.md
      // "decent generalist"), not earned via jobsCompleted — the reducer's
      // monotonic skill recompute (tickImpl) never downgrades it, so 0 here
      // is honest and safe (matches the alpha founder's real jobsCompleted
      // history, which this fixture predates entirely).
      jobsCompleted: 0,
    },
  },
  queue: [
    {
      id: FIXTURE_JOB_INSTALL_ID,
      siteId: FIXTURE_SITE_ID,
      // slot-row-pdx-1-2-1: an open slot in topology.realistic's row 2
      // (reconciled from 'slot-r1-2', which matched no real topology slot).
      payload: { kind: 'install', rackId: rackId('rack-g1-1'), slotId: slotId('slot-row-pdx-1-2-1') },
      priorityBand: 2,
      claimedBy: null,
      progressTicks: 0,
      requiredTicks: 5_400,
      spendAuth: 'notRequired',
      dueAtTick: null,
      spendRequestedAtTick: null,
      contractor: false,
      partsBlocked: false,
    },
    {
      id: FIXTURE_JOB_REPAIR_PENDING_ID,
      siteId: FIXTURE_SITE_ID,
      payload: { kind: 'repair', targetAssetId: rackId('rack-ac1-1'), costCents: 80_000 },
      priorityBand: 1,
      claimedBy: null,
      progressTicks: 0,
      requiredTicks: 7_200,
      spendAuth: 'pending', // costed repair blocked on the T3.2 authorization handshake
      dueAtTick: null,
      // Already requested (blocked awaiting economy's response) — a
      // 'pending' job with no assignee yet must have had its request sent
      // already, or nothing would ever authorize/reject it.
      spendRequestedAtTick: 0,
      contractor: false,
      partsBlocked: false,
    },
    {
      id: FIXTURE_JOB_REPAIR_ANCHOR_ID,
      siteId: FIXTURE_SITE_ID,
      payload: { kind: 'repair', targetAssetId: rackId('rack-ac1-2'), costCents: 80_000 },
      priorityBand: 0, // anchor-rack repair — always band 0, §4.3
      claimedBy: FIXTURE_FOUNDER_ID,
      progressTicks: 1_800,
      requiredTicks: 7_200,
      spendAuth: 'authorized',
      // Claimed, in flight — 5_400 ticks remaining at the founder's skill-3
      // rate (1.5x, non-catch-up): ceil(5_400 / 1.5) = 3_600 ticks from "now"
      // (this fixture's implied tick 0, illustrative, not selector-asserted).
      dueAtTick: 3_600,
      spendRequestedAtTick: 0, // requested and already authorized, well before "now"
      contractor: false,
      partsBlocked: false,
    },
    {
      id: FIXTURE_JOB_MAINTENANCE_ID,
      siteId: FIXTURE_SITE_ID,
      // cooling-pdx-1-2: assets.realistic's offline/failed cooling unit
      // (reconciled from 'cooling-1', which matched no real assets fixture
      // cooling unit) — a failed unit is the sensible maintenance target.
      payload: { kind: 'maintenance', targetAssetId: coolingUnitId('cooling-pdx-1-2') },
      priorityBand: 3,
      claimedBy: null,
      progressTicks: 0,
      requiredTicks: 3_600,
      spendAuth: 'notRequired',
      dueAtTick: null,
      spendRequestedAtTick: null,
      contractor: false,
      partsBlocked: false,
    },
  ],
  history: {
    [FIXTURE_SITE_ID]: [
      {
        jobId: jobId('job-hist-1'),
        siteId: FIXTURE_SITE_ID,
        payloadKind: 'install',
        completedAtTick: 3_600,
        durationTicks: 5_400,
        executedBy: FIXTURE_FOUNDER_ID,
        costCents: 0,
      },
      {
        jobId: jobId('job-hist-2'),
        siteId: FIXTURE_SITE_ID,
        payloadKind: 'repair',
        completedAtTick: 10_800,
        durationTicks: 7_200,
        executedBy: FIXTURE_FOUNDER_ID,
        costCents: 80_000,
      },
      {
        jobId: jobId('job-hist-3'),
        siteId: FIXTURE_SITE_ID,
        payloadKind: 'electricalFitOut',
        completedAtTick: 21_600,
        durationTicks: 10_800,
        executedBy: FIXTURE_FOUNDER_ID,
        costCents: 0,
      },
      {
        jobId: jobId('job-hist-4'),
        siteId: FIXTURE_SITE_ID,
        payloadKind: 'maintenance',
        completedAtTick: 28_800,
        durationTicks: 3_600,
        executedBy: FIXTURE_FOUNDER_ID,
        costCents: 0,
      },
    ],
  },
  blueprints: [],
  // Beta B3.4: no site has an explicit depot entry in this fixture — every
  // site behaves as freshly seeded via getDepot's lazy default.
  parts: {},
  partsOrdersInFlight: {},
  // Beta B3.3: no category has auto-escalation enabled in this fixture —
  // matches a brand-new game's default (initialWorkforceState).
  contractorAutoEscalate: {
    repairs: false,
    maintenance: false,
    freight: false,
    contractors: false,
    capex: false,
    salaries: false,
  },
};
