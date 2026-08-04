// Per-site Verdigris tier state and trial-meter (arch §1.2, design §3.10,
// task-T1.5-brief.md). Complete domain: real interfaces, the
// verdigris.purchaseTier action, and the real DomainModule (tick/
// applyAction/applyEvent) — this task swaps stub -> real in reducer.ts's
// modules registry (own-domain registry-line allowance, task-F8-brief.md).
import type { SiteId } from '../ids';
import type { VerdigrisTier } from '../domain-types';
import type { DomainModule } from '../domain-module';
import type { DomainEvent } from '../domain-events';

// VerdigrisTier (0|1|2|3) is final in @core/domain-types (contract-deltas.md)
// — imported, not redefined here.
export interface SiteVerdigris {
  tier: VerdigrisTier;
  // Countdown decremented once per tick() where ctx.isCatchUp === false
  // (design §3.10/§2: "30 minutes of play", not wall-clock or offline
  // time) — null means no trial (never granted, expired, or superseded by
  // a real purchase, which nulls it immediately).
  trial: { remainingTicks: number } | null;
}

export interface VerdigrisState {
  perSite: Record<SiteId, SiteVerdigris>;
}

export function initialVerdigrisState(): VerdigrisState {
  return { perSite: {} };
}

// A single-variant union — @typescript-eslint/consistent-type-definitions
// requires `interface` over an object-literal `type` alias here; unioned
// into `Action` (src/core/types.ts) exactly the same either way.
export interface VerdigrisAction {
  kind: 'verdigris.purchaseTier';
  siteId: SiteId;
  tier: 1 | 2 | 3;
}

// A site with no perSite entry yet is tier 0 / no trial — every read goes
// through this so "never purchased/granted anything" and "explicitly tier
// 0, no trial" are the same state, not two representations of it.
function siteOrDefault(state: VerdigrisState, siteId: SiteId): SiteVerdigris {
  return state.perSite[siteId] ?? { tier: 0, trial: null };
}

export const verdigrisRealModule: DomainModule<VerdigrisState> = {
  initial: initialVerdigrisState,

  // Live-tick-only trial countdown (design §3.10: the trial counts play
  // time, not wall-clock/offline time — catch-up never touches it).
  tick(state, ctx) {
    if (ctx.isCatchUp) return { state, events: [] };

    const events: DomainEvent[] = [];
    let nextPerSite: Record<SiteId, SiteVerdigris> | null = null;

    for (const [siteId, site] of Object.entries(state.perSite) as [SiteId, SiteVerdigris][]) {
      if (site.trial === null) continue;

      nextPerSite ??= { ...state.perSite };
      const remainingTicks = site.trial.remainingTicks - 1;
      if (remainingTicks <= 0) {
        nextPerSite[siteId] = { ...site, trial: null };
        events.push({ kind: 'verdigris.trialExpired', siteId });
      } else {
        nextPerSite[siteId] = { ...site, trial: { remainingTicks } };
      }
    }

    if (nextPerSite === null) return { state, events: [] };
    return { state: { perSite: nextPerSite }, events };
  },

  // Alpha simplification (recorded, task-T1.5-brief.md dispatch): this
  // reducer does not check cash at all — economy owns cash, and the UI
  // never offers a purchase the player can't afford in alpha. What IS
  // enforced here is the progression rule design §3.10 states directly:
  // tiers are purchased strictly in sequence (tier N requires the site
  // already be at tier N-1) and there is no downgrade; any other request
  // (skip-ahead, downgrade, repurchase of the current tier) is a no-op.
  applyAction(state, action, _ctx) {
    if (action.kind !== 'verdigris.purchaseTier') return { state, events: [] };

    const { siteId, tier } = action;
    const current = siteOrDefault(state, siteId);
    if (tier !== current.tier + 1) return { state, events: [] };

    // A real purchase supersedes any running trial immediately (§3.10).
    const nextSite: SiteVerdigris = { tier, trial: null };
    return {
      state: { perSite: { ...state.perSite, [siteId]: nextSite } },
      events: [],
    };
  },

  applyEvent(state) {
    // No event kind in the day-1 vocabulary (domain-events.ts) is consumed
    // by verdigris as of this task — trial grants are seeded by save-init/
    // campaign setup (out of this task's scope), not by reacting to
    // another domain's event.
    return { state, events: [] };
  },

  // The trial is a play-time countdown, not a scheduled sim-clock event —
  // it cannot fire while offline, so there is nothing to jump to.
  nextScheduledEventTick: () => null,

  // Catch-up never advances the trial (see tick() above), and there is no
  // other continuous verdigris quantity to aggregate offline.
  advanceContinuous: (state) => state,
};
