// Frozen selector signatures for incidents (task-F9-brief.md, arch §4).
// Real bodies (task-T4.4-brief.md) — Track 4 replaces them in place;
// signatures never change (a signature change is a review-blocking diff).
import type { Incident } from '../domains/incidents';
import type { GameState } from '../types';

function isSnoozedAt(incident: Incident, tick: number): boolean {
  if (incident.snoozedUntil === null) return false;
  if (incident.snoozedUntil.kind === 'nextSession') return true; // only clearSessionSnoozes lifts this, never tick passing
  return tick < incident.snoozedUntil.tick;
}

// §6.4 alert strip: unresolved AND not currently snoozed as of `tick`.
export function selectActiveIncidents(s: Readonly<GameState>, tick: number): Incident[] {
  return s.incidents.feed.filter((incident) => incident.status !== 'resolved' && !isSnoozedAt(incident, tick));
}

// "Needs attention" — acknowledging or resolving both take it out of this
// count; snoozing does not (an unacknowledged incident stays unacknowledged
// while snoozed, it's just hidden from the active list for now).
export function selectUnacknowledgedCount(s: Readonly<GameState>): number {
  return s.incidents.feed.filter((incident) => incident.status === 'active').length;
}

// Away-report input (arch §5/§2.6) — everything recorded after departure,
// regardless of current status.
export function selectIncidentsSince(s: Readonly<GameState>, tick: number): Incident[] {
  return s.incidents.feed.filter((incident) => incident.atTick > tick);
}

export function selectFeed(s: Readonly<GameState>): Incident[] {
  return [...s.incidents.feed];
}
