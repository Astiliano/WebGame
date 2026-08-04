// Fleet-wide cash ledger and budget envelopes (arch §1.2/§2.9, R11).
// Minimal-but-real starting shape for F6 — refined additively by Track 4 as
// the real reducer lands. `envelopes` is deliberately omitted here rather
// than typed as Record<EnvelopeCategory, never>: EnvelopeCategory is a
// finite literal union, so that mapped type would require every category
// key present with an uninhabitable `never` value — impossible to
// construct. Track 4 adds the real envelope shape with its reducer.
export interface EconomyState {
  cashCents: number;
}

export function initialEconomyState(): EconomyState {
  return { cashCents: 0 };
}

// No day-1 action kinds in F6 — Track 4 appends real variants (e.g. 'budget.setEnvelope',
// arch §2.4) alongside its real reducer.
export type EconomyAction = never;

// Placeholder shape (task-F9-brief.md) — src/core/selectors/economy.ts's
// frozen signatures need a concrete named type without inventing the real
// shape ahead of Track 4's reducer. Track 4 replaces (additive) this with
// the plan's real interface; the selector signatures that reference it do
// not change.
export interface MonthlyPL {
  readonly __pending?: never;
}
