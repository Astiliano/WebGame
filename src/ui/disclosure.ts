// Progressive disclosure predicates (design §6.6, task-T6.8-brief.md):
// UI panels appear only when the system they represent unlocks. Named
// here so StaffPanel (this task) and App.tsx (I3) read the identical
// rule, rather than each re-deriving its own gating logic.
import type { GameState } from '@core/types';

// StaffPanel is visible from game start in Beta (task-B6.1-brief.md, design
// §6.1): hiring is now a day-1 capability, not an unlock — the alpha-era
// "appears at first-hire" language above described the alpha's founder-only
// no-hiring world (global-constraints.md), where this predicate could never
// actually flip true. Still a genuinely DERIVED predicate reading
// GameState, not a bare `true` flag (contrast showPUEChip below, which is
// truly exempt from progressive disclosure) — it reads true once ANY staff
// record exists, which is every reachable state from new-game.ts's own
// founder seed onward (a fresh game always seeds the founder). Only a
// synthetic staff-less fixture (stubOnlyState) — never produced by real
// play — still reads false.
export function showStaffPanel(s: GameState): boolean {
  return Object.keys(s.workforce.staff).length > 0;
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

// The hardware-generation refresh-queue view/item (design §6.6/§3.6, task-
// B6.3-brief.md): unlocks once ANY generation launch has fired
// (AssetsState.generationLaunches.fired, core/domains/assets.ts) — before
// the first launch, the refresh queue's source is vacuous (no rack can be
// superseded yet, selectTierSuperseded/selectSuperseded always return
// false/[]), so the view/item stays absent rather than a disabled/empty
// placeholder. Reads `fired.length > 0` directly rather than going through
// selectSuperseded — a launch having fired is sufficient on its own
// (a player could resell every superseded rack down to a 0-length queue
// without the FEATURE itself un-unlocking; the item then shows an active,
// empty-queue state via format.ts's refreshQueueItemLabel, still distinct
// from being hidden).
export function showRefreshQueue(s: GameState): boolean {
  return s.assets.generationLaunches.fired.length > 0;
}
