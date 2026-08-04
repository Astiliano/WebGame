// Frozen selector signatures for incidents (task-F9-brief.md, arch §4).
// Trivial bodies only — Track 4 replaces them in place; signatures never
// change (a signature change is a review-blocking diff).
import type { Incident } from '../domains/incidents';
import type { GameState } from '../types';

export function selectActiveIncidents(_s: Readonly<GameState>, _tick: number): Incident[] {
  return [];
}

export function selectUnacknowledgedCount(_s: Readonly<GameState>): number {
  return 0;
}

export function selectIncidentsSince(_s: Readonly<GameState>, _tick: number): Incident[] {
  return [];
}

export function selectFeed(_s: Readonly<GameState>): Incident[] {
  return [];
}
