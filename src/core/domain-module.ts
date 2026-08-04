// The DomainModule<S> contract every sim domain implements (arch §2.2),
// plus one plan-level extension carried in task-F6-brief.md:
// `isCatchUp`. Not in arch §2.2's field list — recorded here as a
// deviation, motivated by design §4.1/§3.10 fidelity (it keys founder
// fatigue, T3.2, and trial-meter accrual, T1.5). False for live ticks;
// true for every tick/advance driven by catchUp(), including the
// fine-resolution first hour.
import type { Balance } from './balance';
import type { DomainEvent } from './domain-events';
import type { SelectorBag } from './selectors';
import type { Action, GameState } from './types';

export interface TickContext {
  readonly tick: number;
  readonly simTimeSeconds: number;
  readonly rng: (purpose: string, entityId: string) => number; // hash(seed, entityId, purpose, tick)
  readonly balance: Balance; // core/balance.ts, read-only
  readonly prevState: Readonly<GameState>; // full state as of end of PREVIOUS tick's settle pass
  readonly selectors: SelectorBag; // core/selectors/*, the only legal cross-domain read path
  readonly offlineRateMultiplier: number; // 1.0 online; 1.0/0.5/0 per §3.2 offline accrual curve during catch-up
  readonly isCatchUp: boolean; // plan-level extension (task-F6-brief.md) — see file header
}

export interface DomainModule<S> {
  initial(): S;

  tick(state: S, ctx: TickContext): { state: S; events: DomainEvent[] };

  // Returns null if this action does not belong to this domain — but in practice
  // apply() never asks; ACTION_OWNER routes statically (arch §2.4).
  applyAction(state: S, action: Action, ctx: TickContext): { state: S; events: DomainEvent[] };

  applyEvent(state: S, event: DomainEvent, ctx: TickContext): { state: S; events: DomainEvent[] };

  // Catch-up scheduler hooks (arch §3.2) — enables event-jumping instead of per-tick stepping.
  nextScheduledEventTick(state: S): number | null;
  advanceContinuous(state: S, fromTick: number, toTick: number, ctx: TickContext): S; // exact aggregates, not averaged

  // Optional — only domains with save-schema history need these.
  migrations?: Record<number, (prev: unknown) => unknown>;
  retentionPolicy?: (state: S) => S; // §5.5 rolling-window pruning
}
