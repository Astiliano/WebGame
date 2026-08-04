// Frozen selector signatures for economy (task-F9-brief.md, arch §4).
// Trivial bodies only — Track 4 replaces them in place; signatures never
// change (a signature change is a review-blocking diff).
import type { MonthlyPL } from '../domains/economy';
import type { EnvelopeCategory } from '../domain-types';
import type { GameState } from '../types';

export function selectCashCents(_s: Readonly<GameState>): number {
  return 0;
}

export function selectEffectiveEnvelopeCap(_s: Readonly<GameState>, _category: EnvelopeCategory): number {
  return 0;
}

export function selectEnvelopeBreached(_s: Readonly<GameState>, _category: EnvelopeCategory): boolean {
  return false;
}

export function selectTrailing30dRevenueCents(_s: Readonly<GameState>): number {
  return 0;
}

export function selectMonthlyPL(_s: Readonly<GameState>): MonthlyPL[] {
  return [];
}
