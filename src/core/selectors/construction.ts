// Real selectors (task-B3.1-brief.md) — signatures frozen by task-F9-brief.md
// ('selectActiveBuilds(s): Build[]', 'selectBuildProgress(s, buildId): number').
// selectBuildForTarget is additive (task-B3.1 fix round 1 — review finding:
// crew release).
import { computeRequiredEffectiveTicks } from '../domains/construction';
import type { Build } from '../domains/construction';
import type { BuildId, RoomId, SiteId } from '../ids';
import type { GameState } from '../types';

function byId(a: Build, b: Build): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function selectActiveBuilds(s: Readonly<GameState>): Build[] {
  return Object.values(s.construction.builds)
    .filter((build) => build.status === 'inProgress')
    .sort(byId);
}

// Additive (task-B3.1 fix round 1 — review finding: crew release). Returns
// the Build targeting a given room/site, regardless of status — workforce.ts
// needs to distinguish "no Build yet" (still forming — don't release the
// crew) from "Build is 'complete'" (release it), which selectActiveBuilds
// alone can't express (it only ever returns 'inProgress' builds, so a
// completed build and a not-yet-created one would look identical: absent).
export function selectBuildForTarget(s: Readonly<GameState>, targetId: RoomId | SiteId): Build | null {
  return Object.values(s.construction.builds).find((build) => build.targetId === targetId) ?? null;
}

// 0..1, clamped — the UI's build-progress bar (B6.2). Crew-adjusted: reads
// the SAME live crew count the domain reducer itself uses (selector files
// may read any slice of s, global-constraints.md — unlike domain reducer
// code, which must go through ctx.selectors), so the bar reflects the
// CURRENT crew's threshold, not the stale one at build-creation time.
export function selectBuildProgress(s: Readonly<GameState>, buildId: BuildId): number {
  const build = s.construction.builds[buildId];
  if (!build) return 0;
  if (build.status === 'complete') return 1;

  const crew = s.workforce.queue.filter(
    (order) =>
      order.payload.kind === 'construction' &&
      order.payload.targetId === build.targetId &&
      order.claimedBy !== null &&
      order.spendAuth !== 'pending' &&
      order.spendAuth !== 'rejected',
  ).length;

  const requiredEffectiveTicks = computeRequiredEffectiveTicks(build.baselineTicks, crew);
  if (!Number.isFinite(requiredEffectiveTicks) || requiredEffectiveTicks <= 0) return 0;
  return Math.min(1, build.laborTicksContributed / requiredEffectiveTicks);
}
