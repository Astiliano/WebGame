// Milestone detection and tutorial-step state (arch §1.2). Minimal-but-real
// starting shape for F6 — refined additively by Track 6 as the real reducer
// lands. `milestonesReached` is keyed by string rather than
// Record<MilestoneKind, never>: MilestoneKind is a finite literal union, so
// that mapped type would require every milestone key present with an
// uninhabitable `never` value — impossible to construct.
export interface ProgressionState {
  milestonesReached: Record<string, never>;
}

export function initialProgressionState(): ProgressionState {
  return { milestonesReached: {} };
}

// No day-1 action kinds in F6 — Track 6 appends real variants alongside its real reducer.
export type ProgressionAction = never;
