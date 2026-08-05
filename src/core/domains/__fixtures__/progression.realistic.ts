// Hand-authored realistic ProgressionState fixture (task-T6.3-brief.md).
// Two milestones already reached at distinct ticks (firstRackPost,
// firstContractRevenue), the rest still unreached (null); tutorial partway
// through (tripBreaker) — exercises selectMilestoneReachedTick's both
// reached/unreached paths and selectTutorialStep against a non-initial
// value.
import type { ProgressionState } from '../progression';

export const progressionRealisticFixture: ProgressionState = {
  milestones: {
    firstRackPost: 500,
    firstContractRevenue: 1_200,
    firstPreventedFailure: null,
    firstMillionMonth: null,
    firstMegawatt: null,
    fiveNines: null,
    threeSites: null,
    firstSiteConstruction: null,
    secondSiteOnline: null,
    firstFiberLink: null,
    firstDistributedContract: null,
    fleetCommandUnlocked: null,
  },
  tutorialStep: 'tripBreaker',
};
