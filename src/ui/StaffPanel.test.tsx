import { describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { BALANCE } from '@core/balance';
import { FIXTURE_FOUNDER_ID, FIXTURE_SITE_ID, workforceRealisticFixture } from '@core/domains/__fixtures__/workforce.realistic';
import { siteId, staffId } from '@core/ids';
import type { GameState } from '@core/types';
import { createStore } from './store/GameStore';
import { buildTestState } from './testFixtures';
import { StaffPanel } from './StaffPanel';

function stateWithRoster(overrides: Partial<GameState> = {}): GameState {
  return buildTestState({ workforce: workforceRealisticFixture, ...overrides });
}

describe('StaffPanel', () => {
  it('mounts on a fresh game (founder-only roster) — Beta: hiring is a day-1 capability', () => {
    createStore(stateWithRoster());
    render(<StaffPanel siteId={FIXTURE_SITE_ID} />);
    expect(screen.getByTestId('staff-panel')).toBeTruthy();
  });

  it('shows the founder in the roster with role, skill, salary, and jobs-to-next-level copy', () => {
    createStore(stateWithRoster());
    render(<StaffPanel siteId={FIXTURE_SITE_ID} />);

    const founderRow = screen.getByTestId(`staff-row-${FIXTURE_FOUNDER_ID}`);
    expect(founderRow.textContent).toContain('Founder');
    expect(founderRow.textContent).toContain('Level 3');
    expect(founderRow.textContent).toContain('$0/day');
    expect(founderRow.textContent).toContain('Max level');
  });

  it('shows a hired technician with role/skill/salary/progress copy, never the raw name field (which embeds the staff id)', () => {
    const technicianId = staffId('staff-technician-1');
    const state = stateWithRoster({
      workforce: {
        ...workforceRealisticFixture,
        staff: {
          ...workforceRealisticFixture.staff,
          [technicianId]: {
            id: technicianId,
            name: `Technician ${technicianId}`, // matches workforce.ts's real staff.hire naming (embeds the raw id) — must never render as-is
            role: 'technician',
            skill: 1,
            siteId: FIXTURE_SITE_ID,
            salaryPerDayCents: 40_000,
            jobsCompleted: 8,
          },
        },
      },
    });
    createStore(state);
    render(<StaffPanel siteId={FIXTURE_SITE_ID} />);

    const row = screen.getByTestId(`staff-row-${technicianId}`);
    expect(row.textContent).toContain('Technician');
    expect(row.textContent).toContain('Level 1');
    expect(row.textContent).toContain('$400/day');
    expect(row.textContent).toContain('8/12 jobs to level 2');
    expect(row.textContent).not.toMatch(/staff-technician-1/);
  });

  it('only lists staff stationed at the given siteId (selectStaffBySite)', () => {
    const otherSiteId = siteId('site-elsewhere');
    const otherSiteStaffId = staffId('staff-other-site-1');
    const state = stateWithRoster({
      workforce: {
        ...workforceRealisticFixture,
        staff: {
          ...workforceRealisticFixture.staff,
          [otherSiteStaffId]: {
            id: otherSiteStaffId,
            name: 'Elsewhere',
            role: 'technician',
            skill: 1,
            siteId: otherSiteId,
            salaryPerDayCents: 40_000,
            jobsCompleted: 0,
          },
        },
      },
    });
    createStore(state);
    render(<StaffPanel siteId={FIXTURE_SITE_ID} />);
    expect(screen.queryByTestId(`staff-row-${otherSiteStaffId}`)).toBeNull();
  });

  describe('hiring', () => {
    it('renders a hire button per hireable role with the correct BALANCE cost', () => {
      createStore(stateWithRoster());
      render(<StaffPanel siteId={FIXTURE_SITE_ID} />);

      expect(screen.getByTestId('hire-technician').textContent).toContain('$2,000');
      expect(screen.getByTestId('hire-electrician').textContent).toContain('$2,800');
      expect(screen.getByTestId('hire-pm').textContent).toContain('$3,500');
    });

    it('hire cost matches BALANCE exactly (technician reuses the alpha hireCents; electrician/pm read their own namespaces)', () => {
      expect(BALANCE.hireCents).toBe(200_000);
      expect(BALANCE.electrician.hireCents).toBe(280_000);
      expect(BALANCE.pm.hireCents).toBe(350_000);
    });

    it('dispatches staff.hire with the exact {siteId, role} payload on click when affordable', () => {
      const store = createStore(stateWithRoster());
      render(<StaffPanel siteId={FIXTURE_SITE_ID} />);
      const dispatchSpy = vi.spyOn(store, 'dispatch');

      const button = screen.getByTestId('hire-technician');
      expect(button.hasAttribute('disabled')).toBe(false);

      fireEvent.click(button);
      expect(dispatchSpy).toHaveBeenCalledWith({ kind: 'staff.hire', siteId: FIXTURE_SITE_ID, role: 'technician' });
    });

    it('dispatches the exact role for electrician and pm too', () => {
      const store = createStore(stateWithRoster());
      render(<StaffPanel siteId={FIXTURE_SITE_ID} />);
      const dispatchSpy = vi.spyOn(store, 'dispatch');

      fireEvent.click(screen.getByTestId('hire-electrician'));
      expect(dispatchSpy).toHaveBeenCalledWith({ kind: 'staff.hire', siteId: FIXTURE_SITE_ID, role: 'electrician' });

      fireEvent.click(screen.getByTestId('hire-pm'));
      expect(dispatchSpy).toHaveBeenCalledWith({ kind: 'staff.hire', siteId: FIXTURE_SITE_ID, role: 'pm' });
    });

    it('is disabled and does not dispatch when cash is insufficient (the domain does not check cash, so the UI must)', () => {
      const state = stateWithRoster({ economy: { ...buildTestState().economy, cashCents: BALANCE.hireCents - 1 } });
      const store = createStore(state);
      render(<StaffPanel siteId={FIXTURE_SITE_ID} />);
      const dispatchSpy = vi.spyOn(store, 'dispatch');

      const button = screen.getByTestId('hire-technician');
      expect(button.hasAttribute('disabled')).toBe(true);

      fireEvent.click(button);
      expect(dispatchSpy).not.toHaveBeenCalled();
    });

    it('is enabled at exactly the price (>= not >)', () => {
      const state = stateWithRoster({ economy: { ...buildTestState().economy, cashCents: BALANCE.hireCents } });
      createStore(state);
      render(<StaffPanel siteId={FIXTURE_SITE_ID} />);
      expect(screen.getByTestId('hire-technician').hasAttribute('disabled')).toBe(false);
    });

    it('the hire buttons dispatch on both Enter and Space (panel-local keyboard path)', () => {
      for (const key of ['Enter', ' ']) {
        const store = createStore(stateWithRoster());
        render(<StaffPanel siteId={FIXTURE_SITE_ID} />);
        const dispatchSpy = vi.spyOn(store, 'dispatch');
        const button = screen.getByTestId('hire-technician');

        button.focus();
        fireEvent.keyDown(button, { key });

        expect(dispatchSpy).toHaveBeenCalledTimes(1);
        expect(dispatchSpy).toHaveBeenCalledWith({ kind: 'staff.hire', siteId: FIXTURE_SITE_ID, role: 'technician' });

        cleanup(); // no afterEach between loop iterations — clean up explicitly
      }
    });

    it('purchasing (real store, not a mock) actually adds the staff member and deducts cash via economy.spendRequested', () => {
      const state = stateWithRoster();
      const store = createStore(state);
      const cashBefore = store.getState().economy.cashCents;
      const rosterBefore = Object.keys(store.getState().workforce.staff).length;
      render(<StaffPanel siteId={FIXTURE_SITE_ID} />);

      fireEvent.click(screen.getByTestId('hire-technician'));

      expect(Object.keys(store.getState().workforce.staff).length).toBe(rosterBefore + 1);
      expect(store.getState().economy.cashCents).toBe(cashBefore - BALANCE.hireCents);
    });
  });
});
