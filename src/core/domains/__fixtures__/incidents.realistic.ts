// Hand-authored realistic IncidentsState fixture (task-T4.4-brief.md). A
// mix covering every incident status (active, acknowledged, resolved) plus
// both snooze kinds ('hour', 'nextSession'), across several IncidentKind
// values and severities. "Now" for consumers exercising the snooze/active
// selectors is FIXTURE_NOW_TICK.
import { incidentId, siteId } from '../../ids';
import type { Incident, IncidentsState } from '../incidents';

export const SITE_A = siteId('site-pdx-1'); // topology's convention (contract-deltas.md: "site-pdx-1 recommended")

export const FIXTURE_NOW_TICK = 5_000;

export const INCIDENT_RACK_FAILED_ACTIVE = incidentId('rack.failed-rack-ac1-1-1000');
export const INCIDENT_BREAKER_TRIPPED_ACKNOWLEDGED = incidentId('breaker.tripped-row-pdx-1-1-2000');
export const INCIDENT_SLA_BREACHED_SNOOZED_HOUR = incidentId('contract.slaBreached-contract-cpu-inf-1-3000');
export const INCIDENT_BUDGET_BREACH_RESOLVED = incidentId('budget.breach-wo-42-1500');
export const INCIDENT_COOLING_FAILED_ACTIVE = incidentId('cooling.failed-cooling-pdx-1-1-4000');
export const INCIDENT_BROWNOUT_SNOOZED_NEXT_SESSION = incidentId('power.brownout-site-pdx-1-4500');

const rackFailedActive: Incident = {
  id: INCIDENT_RACK_FAILED_ACTIVE,
  kind: 'rack.failed',
  siteId: SITE_A,
  refId: 'rack-ac1-1',
  severity: 'warn',
  atTick: 1_000,
  status: 'active',
  snoozedUntil: null,
  resolvedAtTick: null,
};

const breakerTrippedAcknowledged: Incident = {
  id: INCIDENT_BREAKER_TRIPPED_ACKNOWLEDGED,
  kind: 'breaker.tripped',
  siteId: SITE_A,
  refId: 'row-pdx-1-1',
  severity: 'warn',
  atTick: 2_000,
  status: 'acknowledged',
  snoozedUntil: null,
  resolvedAtTick: null,
};

const slaBreachedSnoozedHour: Incident = {
  id: INCIDENT_SLA_BREACHED_SNOOZED_HOUR,
  kind: 'contract.slaBreached',
  siteId: SITE_A,
  refId: 'contract-cpu-inf-1',
  severity: 'breach',
  atTick: 3_000,
  status: 'active',
  snoozedUntil: { kind: 'tick', tick: FIXTURE_NOW_TICK + 1_800 }, // still snoozed as of FIXTURE_NOW_TICK
  resolvedAtTick: null,
};

const budgetBreachResolved: Incident = {
  id: INCIDENT_BUDGET_BREACH_RESOLVED,
  kind: 'budget.breach',
  siteId: SITE_A,
  refId: 'wo-42',
  severity: 'breach',
  atTick: 1_500,
  status: 'resolved',
  snoozedUntil: null,
  resolvedAtTick: 1_800,
};

const coolingFailedActive: Incident = {
  id: INCIDENT_COOLING_FAILED_ACTIVE,
  kind: 'cooling.failed',
  siteId: SITE_A,
  refId: 'cooling-pdx-1-1',
  severity: 'info',
  atTick: 4_000,
  status: 'active',
  snoozedUntil: null,
  resolvedAtTick: null,
};

const brownoutSnoozedNextSession: Incident = {
  id: INCIDENT_BROWNOUT_SNOOZED_NEXT_SESSION,
  kind: 'power.brownout',
  siteId: SITE_A,
  refId: 'site-pdx-1',
  severity: 'warn',
  atTick: 4_500,
  status: 'active',
  snoozedUntil: { kind: 'nextSession' },
  resolvedAtTick: null,
};

export const incidentsRealisticFixture: IncidentsState = {
  // Newest-first (the reducer's own append convention — see domains/incidents.ts).
  feed: [
    brownoutSnoozedNextSession,
    coolingFailedActive,
    slaBreachedSnoozedHour,
    breakerTrippedAcknowledged,
    budgetBreachResolved,
    rackFailedActive,
  ],
  aggregates: {
    'rack.failed': 1,
    'cooling.failed': 1,
    'breaker.tripped': 1,
    'power.brownout': 1,
    'contract.slaBreached': 1,
    'budget.breach': 1,
    'link.cut': 0,
  },
};
