// Progressive disclosure predicates (design §6.6, task-T6.8-brief.md):
// UI panels appear only when the system they represent unlocks. Named
// here so StaffPanel (this task) and App.tsx (I3) read the identical
// rule, rather than each re-deriving its own gating logic.
import type { GameState } from '@core/types';

// StaffPanel appears at first-hire unlock (design §6.1) — alpha ships
// founder-only labor (global-constraints.md), so this reads false against
// every alpha-reachable fixture; real once a track 3+ hire lands.
export function showStaffPanel(s: GameState): boolean {
  return Object.values(s.workforce.staff).some((member) => member.role !== 'founder');
}

// Top bar is EXEMPT from progressive disclosure (design §6.6): "always
// present regardless of unlock state... The PUE chip specifically
// populates once the cooling system exists, which per §9.1 is
// alpha-present, so in practice it reads live from the first session."
// Always true, not derived from any unlock state — the exemption IS the
// rule.
export function showPUEChip(_s: GameState): boolean {
  return true;
}

// The hardware-generation refresh-queue view/item is a Beta feature
// (design §6.6/§3.6) — its source is vacuous in alpha (no hardware
// generations to refresh between yet), so this is always false, not a
// disabled/empty placeholder.
export function showRefreshQueue(_s: GameState): boolean {
  return false;
}
