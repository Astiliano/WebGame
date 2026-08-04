import { describe, expect, it } from 'vitest';
import { workforceRealisticFixture, FIXTURE_SITE_ID } from '@core/domains/__fixtures__/workforce.realistic';
import { staffId } from '@core/ids';
import { stubOnlyState } from '@core/fixtures/gameState.stubOnly';
import type { GameState } from '@core/types';
import { showPUEChip, showRefreshQueue, showStaffPanel } from './disclosure';

describe('showStaffPanel', () => {
  it('is true once the founder alone is on staff (Beta: hiring is a day-1 capability, task-B6.1-brief.md)', () => {
    const state: GameState = { ...stubOnlyState, workforce: workforceRealisticFixture };
    expect(showStaffPanel(state)).toBe(true);
  });

  it('is true once any non-founder staff member exists too', () => {
    const technicianId = staffId('staff-technician-1');
    const state: GameState = {
      ...stubOnlyState,
      workforce: {
        ...workforceRealisticFixture,
        staff: {
          ...workforceRealisticFixture.staff,
          [technicianId]: { id: technicianId, name: 'Tech', role: 'technician', skill: 1, siteId: FIXTURE_SITE_ID, salaryPerDayCents: 40_000, jobsCompleted: 0 },
        },
      },
    };
    expect(showStaffPanel(state)).toBe(true);
  });

  it('is false only against a synthetic staff-less (stubOnly) roster — never produced by real play', () => {
    expect(showStaffPanel(stubOnlyState)).toBe(false);
  });
});

describe('showPUEChip', () => {
  it('is always true — top bar is exempt from progressive disclosure (design §6.6)', () => {
    expect(showPUEChip(stubOnlyState)).toBe(true);
    expect(showPUEChip({ ...stubOnlyState, workforce: workforceRealisticFixture })).toBe(true);
  });
});

describe('showRefreshQueue', () => {
  it('is false before any generation launch has fired (source vacuous, design §6.6)', () => {
    expect(showRefreshQueue(stubOnlyState)).toBe(false);
    expect(showRefreshQueue({ ...stubOnlyState, workforce: workforceRealisticFixture })).toBe(false);
  });

  it('is true once any launch has fired, regardless of how many tiers', () => {
    const oneLaunched: GameState = { ...stubOnlyState, assets: { ...stubOnlyState.assets, generationLaunches: { fired: ['G2'] } } };
    expect(showRefreshQueue(oneLaunched)).toBe(true);

    const bothLaunched: GameState = { ...stubOnlyState, assets: { ...stubOnlyState.assets, generationLaunches: { fired: ['G2', 'L1'] } } };
    expect(showRefreshQueue(bothLaunched)).toBe(true);
  });
});
