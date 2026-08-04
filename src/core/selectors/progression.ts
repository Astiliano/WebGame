// Real selectors for progression (task-T6.3-brief.md). Read-only views of
// ProgressionState for UI/other domains — mirrors the (s, ...ownParams)
// convention (global-constraints.md).
import type { MilestoneKind } from '../domain-types';
import type { TutorialStep } from '../domains/progression';
import type { GameState } from '../types';

export function selectMilestoneReachedTick(s: Readonly<GameState>, kind: MilestoneKind): number | null {
  return s.progression.milestones[kind];
}

export function selectTutorialStep(s: Readonly<GameState>): TutorialStep {
  return s.progression.tutorialStep;
}
