// Real selector bodies against the incidents.realistic fixture
// (task-T4.4-brief.md).
import { describe, expect, test } from 'vitest';
import { stubOnlyState } from '@core/fixtures/gameState.stubOnly';
import type { GameState } from '@core/types';
import {
  FIXTURE_NOW_TICK,
  INCIDENT_BREAKER_TRIPPED_ACKNOWLEDGED,
  INCIDENT_BROWNOUT_SNOOZED_NEXT_SESSION,
  INCIDENT_BUDGET_BREACH_RESOLVED,
  INCIDENT_COOLING_FAILED_ACTIVE,
  INCIDENT_RACK_FAILED_ACTIVE,
  INCIDENT_SLA_BREACHED_SNOOZED_HOUR,
  incidentsRealisticFixture,
} from '@core/domains/__fixtures__/incidents.realistic';
import { selectActiveIncidents, selectFeed, selectIncidentsSince, selectUnacknowledgedCount } from './incidents';

const fixtureState: GameState = { ...stubOnlyState, incidents: incidentsRealisticFixture };

function deepFreeze<T>(value: T): T {
  if (value !== null && (typeof value === 'object' || typeof value === 'function')) {
    for (const key of Object.getOwnPropertyNames(value)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
    Object.freeze(value);
  }
  return value;
}

describe('selectActiveIncidents', () => {
  test('excludes resolved and both currently-snoozed incidents, at FIXTURE_NOW_TICK', () => {
    const active = selectActiveIncidents(fixtureState, FIXTURE_NOW_TICK);
    const ids = active.map((incident) => incident.id);

    expect(ids).toContain(INCIDENT_RACK_FAILED_ACTIVE);
    expect(ids).toContain(INCIDENT_BREAKER_TRIPPED_ACKNOWLEDGED); // acknowledged still counts as "active" (not resolved)
    expect(ids).toContain(INCIDENT_COOLING_FAILED_ACTIVE);
    expect(ids).not.toContain(INCIDENT_BUDGET_BREACH_RESOLVED); // resolved
    expect(ids).not.toContain(INCIDENT_SLA_BREACHED_SNOOZED_HOUR); // snoozed until a future tick
    expect(ids).not.toContain(INCIDENT_BROWNOUT_SNOOZED_NEXT_SESSION); // snoozed until next session
  });

  test('an hour-snooze becomes visible again once its tick passes', () => {
    const beforeExpiry = selectActiveIncidents(fixtureState, FIXTURE_NOW_TICK);
    expect(beforeExpiry.map((i) => i.id)).not.toContain(INCIDENT_SLA_BREACHED_SNOOZED_HOUR);

    const afterExpiry = selectActiveIncidents(fixtureState, FIXTURE_NOW_TICK + 10_000);
    expect(afterExpiry.map((i) => i.id)).toContain(INCIDENT_SLA_BREACHED_SNOOZED_HOUR);
  });

  test('a nextSession snooze never becomes visible via tick passing alone (only clearSessionSnoozes lifts it)', () => {
    const farFuture = selectActiveIncidents(fixtureState, FIXTURE_NOW_TICK + 10_000_000);
    expect(farFuture.map((i) => i.id)).not.toContain(INCIDENT_BROWNOUT_SNOOZED_NEXT_SESSION);
  });
});

describe('selectUnacknowledgedCount', () => {
  test('counts only status === active (not acknowledged, not resolved)', () => {
    // active: rack.failed, contract.slaBreached (snoozed but still 'active' status), cooling.failed, power.brownout = 4
    expect(selectUnacknowledgedCount(fixtureState)).toBe(4);
  });

  test('acknowledging one drops the count by exactly 1', () => {
    const base = incidentsRealisticFixture.feed.find((i) => i.id === INCIDENT_RACK_FAILED_ACTIVE);
    if (!base) throw new Error('fixture missing rack.failed incident');
    const feed = incidentsRealisticFixture.feed.map((i) => (i.id === base.id ? { ...i, status: 'acknowledged' as const } : i));
    const state: GameState = { ...fixtureState, incidents: { ...incidentsRealisticFixture, feed } };
    expect(selectUnacknowledgedCount(state)).toBe(3);
  });
});

describe('selectIncidentsSince', () => {
  test('returns only incidents recorded after the given tick', () => {
    const since = selectIncidentsSince(fixtureState, 3_500);
    // atTick > 3500: cooling.failed (4000), power.brownout (4500)
    expect(since.map((i) => i.id).sort()).toEqual([INCIDENT_COOLING_FAILED_ACTIVE, INCIDENT_BROWNOUT_SNOOZED_NEXT_SESSION].sort());
  });

  test('includes resolved incidents too (away-report needs the full closed set)', () => {
    const since = selectIncidentsSince(fixtureState, 0);
    expect(since.map((i) => i.id)).toContain(INCIDENT_BUDGET_BREACH_RESOLVED);
  });

  test('returns empty when nothing was recorded after the given tick', () => {
    expect(selectIncidentsSince(fixtureState, 1_000_000)).toEqual([]);
  });
});

describe('selectFeed', () => {
  test('returns the full feed regardless of status', () => {
    expect(selectFeed(fixtureState)).toHaveLength(6);
  });

  test('does not leak a mutable reference to the underlying feed array', () => {
    const feed = selectFeed(fixtureState);
    feed.pop();
    expect(fixtureState.incidents.feed).toHaveLength(6);
  });
});

describe('selectors never mutate state (frozen-state property test)', () => {
  const frozenState = deepFreeze({ ...stubOnlyState, incidents: incidentsRealisticFixture });

  test('every incidents selector runs against a frozen GameState without throwing', () => {
    expect(() => {
      selectActiveIncidents(frozenState, FIXTURE_NOW_TICK);
      selectUnacknowledgedCount(frozenState);
      selectIncidentsSince(frozenState, 0);
      selectFeed(frozenState);
    }).not.toThrow();
  });

  test('the frozen incidents slice is unchanged after every selector runs', () => {
    expect(Object.isFrozen(frozenState.incidents)).toBe(true);
    expect(frozenState.incidents.feed).toHaveLength(6);
  });
});
