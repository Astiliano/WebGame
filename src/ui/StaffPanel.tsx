// Staff panel (design §6.1, task-T6.8-brief.md): the roster. NOT MOUNTED
// at all (returns null, not a disabled/empty state) while no non-founder
// staff exist — alpha ships founder-only labor (global-constraints.md),
// so this stays absent through every alpha-reachable session; appears at
// first-hire unlock. App.tsx-level gating (deciding whether to even
// RENDER <StaffPanel/> in the tree) lands at I3 — this component gates
// itself defensively in the meantime via the same showStaffPanel
// predicate.
import type { StaffMember } from '@core/domains/workforce';
import type { GameState } from '@core/types';
import { showStaffPanel } from './disclosure';
import { useGameSelector } from './store/GameStore';

function byId(a: StaffMember, b: StaffMember): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

// Module-level (stable reference across every render) — deliberately NOT
// an inline arrow function in the component body: useGameSelector's
// effect re-subscribes whenever its selector argument's REFERENCE
// changes (src/ui/store/GameStore.ts), and an inline selector is a new
// reference every render, which re-triggers setValue unconditionally
// inside that effect — an infinite render loop even when the selected
// VALUE is shallowly unchanged. (Caught by this file's own tests hanging
// during development — every other selector in this codebase already
// follows this rule via useCallback; a plain module-level function is
// the same fix without the wrapper.)
function selectRoster(s: GameState): StaffMember[] {
  return Object.values(s.workforce.staff).sort(byId);
}

export function StaffPanel() {
  const visible = useGameSelector(showStaffPanel);
  const roster = useGameSelector(selectRoster);

  if (!visible) return null;

  return (
    <section class="vg-staff-panel" aria-label="Staff" data-testid="staff-panel">
      <h2>Staff</h2>
      <ul>
        {roster.map((member) => (
          <li key={member.id} data-testid={`staff-row-${member.id}`}>
            <span>{member.name}</span>
            <span>{member.role}</span>
            <span class="vg-mono">{member.skill}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
