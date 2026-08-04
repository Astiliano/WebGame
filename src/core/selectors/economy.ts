// Frozen selector signatures for economy (task-F9-brief.md, arch §4). Real
// bodies (task-T4.3-brief.md) — Track 4 replaces them in place; signatures
// never change (a signature change is a review-blocking diff).
import { computeEffectiveEnvelopeCapCents, type MonthlyPL } from '../domains/economy';
import type { EnvelopeCategory } from '../domain-types';
import type { GameState } from '../types';
import { selectHighestTopTierRepairCostCents } from './assets';

export function selectCashCents(s: Readonly<GameState>): number {
  return s.economy.cashCents;
}

// arch §2.9 code verbatim (formula factored into domains/economy.ts's
// computeEffectiveEnvelopeCapCents so the reducer — which only ever has its
// own in-progress local slice, not a full GameState — can share the exact
// same math instead of re-deriving it).
export function selectEffectiveEnvelopeCap(s: Readonly<GameState>, category: EnvelopeCategory): number {
  const envelope = s.economy.envelopes[category];
  return computeEffectiveEnvelopeCapCents(envelope, s.economy.trailing30dRevenueCents, category, selectHighestTopTierRepairCostCents(s));
}

export function selectEnvelopeBreached(s: Readonly<GameState>, category: EnvelopeCategory): boolean {
  return s.economy.spendThisMonthCents[category] > selectEffectiveEnvelopeCap(s, category);
}

export function selectTrailing30dRevenueCents(s: Readonly<GameState>): number {
  return s.economy.trailing30dRevenueCents;
}

export function selectMonthlyPL(s: Readonly<GameState>): MonthlyPL[] {
  return [...s.economy.plHistory];
}
