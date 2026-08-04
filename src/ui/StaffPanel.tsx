// Staff panel (design §6.1, task-B6.1-brief.md): the roster + hire
// controls, live from game start in Beta. Hiring is now a day-1 capability
// (global-constraints.md's UI-reachability flip: staff.hire) — this panel's
// own disclosure predicate (disclosure.ts's showStaffPanel) no longer waits
// for a first hire the way alpha's founder-only-labor world required; a
// fresh game already has a founder to show, so the roster is never empty in
// practice.
//
// Hire buttons follow MonitoringPanel's exact affordability-gated
// dispatch-handler pattern (task-B6.1-brief.md: "copy it exactly") — the
// handler re-checks affordability itself rather than trusting the <button
// disabled> attribute alone, since a synthetic dispatch (e.g. a direct
// fireEvent.click bypassing real pointer/keyboard gating) doesn't go
// through that native check.
import { useCallback } from 'preact/hooks';
import { BALANCE } from '@core/balance';
import type { HireableStaffRole, StaffMember } from '@core/domains/workforce';
import type { SiteId } from '@core/ids';
import { selectCashCents } from '@core/selectors/economy';
import { selectStaffBySite } from '@core/selectors/workforce';
import type { GameState } from '@core/types';
import { playUiClick } from '@audio/sfx';
import { jobsToNextLevelCopy, moneyFmt, salaryPerDayCopy, skillLabel, staffRoleEffectCopy, staffRoleLabel } from './format';
import { onActivateKey } from './keyboardActivation';
import { useGameSelector, useGameStore } from './store/GameStore';

interface StaffPanelData {
  roster: StaffMember[];
  cashCents: number;
}

function byId(a: StaffMember, b: StaffMember): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function selectStaffPanelData(s: GameState, siteId: SiteId): StaffPanelData {
  return { roster: [...selectStaffBySite(s, siteId)].sort(byId), cashCents: selectCashCents(s) };
}

// Display order (task-B6.1-brief.md verbatim: "technician/electrician/pm")
// — a fixed display contract, not an incidental read of HireableStaffRole's
// own declaration order in workforce.ts.
const HIREABLE_ROLES: readonly HireableStaffRole[] = ['technician', 'electrician', 'pm'];

// Per-role hire capex (task-B3.2-brief.md, mirrored verbatim from
// workforce.ts's own hireCostCentsFor — technician reuses the alpha's
// existing ctx.balance.hireCents; electrician/pm read their own Beta B0.2
// balance sub-tables).
function hireCostCentsFor(role: HireableStaffRole): number {
  switch (role) {
    case 'technician':
      return BALANCE.hireCents;
    case 'electrician':
      return BALANCE.electrician.hireCents;
    case 'pm':
      return BALANCE.pm.hireCents;
  }
}

export function StaffPanel({ siteId }: { siteId: SiteId }) {
  const data = useGameSelector(useCallback((s: GameState) => selectStaffPanelData(s, siteId), [siteId]));
  const store = useGameStore();

  return (
    <section class="vg-staff-panel" aria-label="Staff" data-testid="staff-panel">
      <h2>Staff</h2>
      {data.roster.length === 0 ? (
        <p class="vg-empty-state">No staff at this site yet.</p>
      ) : (
        <ul class="vg-staff-roster">
          {data.roster.map((member) => (
            <li key={member.id} class="vg-staff-card" data-testid={`staff-row-${member.id}`}>
              <span data-testid={`staff-role-${member.id}`}>{staffRoleLabel(member.role)}</span>
              <span class="vg-mono" data-testid={`staff-skill-${member.id}`}>
                {skillLabel(member.skill)}
              </span>
              <span class="vg-mono" data-testid={`staff-salary-${member.id}`}>
                {salaryPerDayCopy(member.salaryPerDayCents)}
              </span>
              <span data-testid={`staff-progress-${member.id}`}>{jobsToNextLevelCopy(member.jobsCompleted, member.skill)}</span>
            </li>
          ))}
        </ul>
      )}

      <h3>Hire</h3>
      <ul class="vg-hire-list">
        {HIREABLE_ROLES.map((role) => {
          const costCents = hireCostCentsFor(role);
          const canAfford = data.cashCents >= costCents;
          // Re-checked inside the handler itself, not just via the
          // <button disabled> attribute — MonitoringPanel's own
          // documented reasoning applies identically here: workforce.ts's
          // staff.hire reducer doesn't check cash either, so this handler
          // is the last line of defense against a negative-cash hire.
          const hire = (): void => {
            if (!canAfford) return;
            playUiClick();
            store.dispatch({ kind: 'staff.hire', siteId, role });
          };
          return (
            <li key={role} class="vg-hire-card" data-testid={`hire-row-${role}`}>
              <span>{staffRoleLabel(role)}</span>
              <span class="vg-hire-effect">{staffRoleEffectCopy(role)}</span>
              <button
                type="button"
                class="vg-btn vg-btn-primary"
                data-testid={`hire-${role}`}
                disabled={!canAfford}
                onClick={hire}
                onKeyDown={onActivateKey(hire)}
              >
                Hire — {moneyFmt(costCents, { decimals: false })}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
