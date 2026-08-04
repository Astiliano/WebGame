import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/preact';
import { FIXTURE_FOUNDER_ID, FIXTURE_SITE_ID, workforceRealisticFixture } from '@core/domains/__fixtures__/workforce.realistic';
import { staffId } from '@core/ids';
import type { GameState } from '@core/types';
import { createStore } from './store/GameStore';
import { buildTestState } from './testFixtures';
import { StaffPanel } from './StaffPanel';

describe('StaffPanel', () => {
  it('is not mounted (renders null) while the roster has only the founder — alpha fixture', () => {
    createStore(buildTestState({ workforce: workforceRealisticFixture }));
    const { container } = render(<StaffPanel />);
    expect(container.innerHTML).toBe('');
    expect(screen.queryByTestId('staff-panel')).toBeNull();
  });

  it('is not mounted against an empty (stubOnly) roster', () => {
    createStore(buildTestState());
    const { container } = render(<StaffPanel />);
    expect(container.innerHTML).toBe('');
  });

  it('mounts with the full roster once a synthetic (non-founder) hire exists', () => {
    const technicianId = staffId('staff-technician-1');
    const state: GameState = {
      ...buildTestState(),
      workforce: {
        ...workforceRealisticFixture,
        staff: {
          ...workforceRealisticFixture.staff,
          [technicianId]: { id: technicianId, name: 'Alex Tech', role: 'technician', skill: 2, siteId: FIXTURE_SITE_ID, salaryPerDayCents: 45_000, jobsCompleted: 0 },
        },
      },
    };
    createStore(state);
    render(<StaffPanel />);

    expect(screen.getByTestId('staff-panel')).toBeTruthy();
    // Roster includes everyone once visible, founder included.
    expect(screen.getByTestId(`staff-row-${FIXTURE_FOUNDER_ID}`).textContent).toContain('founder');
    const technicianRow = screen.getByTestId(`staff-row-${technicianId}`);
    expect(technicianRow.textContent).toContain('Alex Tech');
    expect(technicianRow.textContent).toContain('technician');
    expect(technicianRow.textContent).toContain('2');
  });
});
