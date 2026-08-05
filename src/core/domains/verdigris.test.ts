// T1.5 named tests (task-T1.5-brief.md, design §3.10) — real VerdigrisState/
// module behavior: trial countdown (live ticks only), sequential tier
// purchases with no downgrade, and the plumbing methods
// (applyEvent/nextScheduledEventTick/advanceContinuous).
import { describe, expect, expectTypeOf, test } from 'vitest';
import { BALANCE } from '../balance';
import type { TickContext } from '../domain-module';
import { stubOnlyState } from '../fixtures/gameState.stubOnly';
import { siteId } from '../ids';
import { makeRng } from '../prng';
import { selectorBag } from '../selectors';
import { tickToSeconds } from '../sim-time';
import type { GameState } from '../types';
import { SITE_EV2, SITE_ORCHESTRATION, SITE_TRIAL, verdigrisRealisticFixture } from './__fixtures__/verdigris.realistic';
import { initialVerdigrisState, verdigrisRealModule, type VerdigrisState } from './verdigris';

// Hand-assembled rather than reducer.ts's makeTickContext — a domain file
// (and its test) only gets the allow-listed imports (global-constraints.md);
// @core/reducer is not one of them.
function makeCtx(isCatchUp: boolean): TickContext {
  return {
    tick: stubOnlyState.meta.tick,
    simTimeSeconds: tickToSeconds(stubOnlyState.meta.tick),
    rng: makeRng(stubOnlyState.meta.seed, stubOnlyState.meta.tick),
    balance: BALANCE,
    prevState: stubOnlyState,
    selectors: selectorBag,
    offlineRateMultiplier: 1.0,
    isCatchUp,
  };
}

describe('VerdigrisState', () => {
  test('composes into GameState (type-level)', () => {
    expectTypeOf<GameState>().toHaveProperty('verdigris').toEqualTypeOf<VerdigrisState>();
  });

  test('initialVerdigrisState starts with an empty perSite map', () => {
    expect(initialVerdigrisState()).toEqual({ perSite: {} });
  });
});

describe('verdigrisRealisticFixture', () => {
  test('has exactly the 3 sites spanning trial / tier-1 / tier-3', () => {
    expect(Object.keys(verdigrisRealisticFixture.perSite).sort()).toEqual([SITE_EV2, SITE_ORCHESTRATION, SITE_TRIAL].sort());
  });

  test('composes into a full GameState slice', () => {
    const state: GameState['verdigris'] = verdigrisRealisticFixture;
    expect(state).toBe(verdigrisRealisticFixture);
  });
});

describe('verdigrisRealModule.tick — trial countdown (design §3.10)', () => {
  test('a live (non-catch-up) tick decrements a running trial by 1', () => {
    const state: VerdigrisState = { perSite: { [SITE_TRIAL]: { tier: 0, trial: { remainingTicks: 900 } } } };
    const { state: next, events } = verdigrisRealModule.tick(state, makeCtx(false));
    expect(next.perSite[SITE_TRIAL]?.trial?.remainingTicks).toBe(899);
    expect(events).toEqual([]);
  });

  test('trial expires after exactly BALANCE.trialEv2DurationTicks (1800) live ticks, emitting verdigris.trialExpired', () => {
    let state: VerdigrisState = {
      perSite: { [SITE_TRIAL]: { tier: 0, trial: { remainingTicks: BALANCE.trialEv2DurationTicks } } },
    };
    const ctx = makeCtx(false);
    let lastEvents: unknown[] = [];
    for (let i = 0; i < BALANCE.trialEv2DurationTicks; i++) {
      const result = verdigrisRealModule.tick(state, ctx);
      state = result.state;
      lastEvents = result.events;
    }
    expect(state.perSite[SITE_TRIAL]?.trial).toBeNull();
    expect(lastEvents).toEqual([{ kind: 'verdigris.trialExpired', siteId: SITE_TRIAL }]);
  });

  test('boundary: remainingTicks 1 -> next live tick expires it (never goes negative)', () => {
    const state: VerdigrisState = { perSite: { [SITE_TRIAL]: { tier: 0, trial: { remainingTicks: 1 } } } };
    const { state: next, events } = verdigrisRealModule.tick(state, makeCtx(false));
    expect(next.perSite[SITE_TRIAL]?.trial).toBeNull();
    expect(events).toEqual([{ kind: 'verdigris.trialExpired', siteId: SITE_TRIAL }]);
  });

  test('catch-up ticks never decrement the trial — 500 isCatchUp ticks leave it untouched', () => {
    let state: VerdigrisState = { perSite: { [SITE_TRIAL]: { tier: 0, trial: { remainingTicks: 900 } } } };
    const ctx = makeCtx(true);
    for (let i = 0; i < 500; i++) {
      const result = verdigrisRealModule.tick(state, ctx);
      expect(result.events).toEqual([]);
      state = result.state;
    }
    expect(state.perSite[SITE_TRIAL]?.trial?.remainingTicks).toBe(900);
  });

  test('sites without a trial are untouched by tick (same state reference back)', () => {
    const state: VerdigrisState = { perSite: { [SITE_EV2]: { tier: 1, trial: null } } };
    const { state: next, events } = verdigrisRealModule.tick(state, makeCtx(false));
    expect(next).toBe(state);
    expect(events).toEqual([]);
  });

  test('multiple sites decrement independently within one tick', () => {
    const otherSite = siteId('site-other');
    const state: VerdigrisState = {
      perSite: {
        [SITE_TRIAL]: { tier: 0, trial: { remainingTicks: 10 } },
        [otherSite]: { tier: 0, trial: { remainingTicks: 1 } },
      },
    };
    const { state: next, events } = verdigrisRealModule.tick(state, makeCtx(false));
    expect(next.perSite[SITE_TRIAL]?.trial?.remainingTicks).toBe(9);
    expect(next.perSite[otherSite]?.trial).toBeNull();
    expect(events).toEqual([{ kind: 'verdigris.trialExpired', siteId: otherSite }]);
  });
});

describe('verdigrisRealModule.applyAction — verdigris.purchaseTier (design §3.10)', () => {
  // task-I7-brief.md: a successful purchase now requests its own spend —
  // the alpha-blocking gap this task exists to close (nothing dispatched
  // verdigris.purchaseTier's cost before this, so "Buy EV2 for real" was
  // unreachable end to end even once a UI button existed).
  test('purchasing tier 1 from tier 0 (no prior state) succeeds and emits economy.spendRequested for BALANCE.verdigrisTierCents.ev2', () => {
    const state: VerdigrisState = { perSite: {} };
    const { state: next, events } = verdigrisRealModule.applyAction(
      state,
      { kind: 'verdigris.purchaseTier', siteId: SITE_TRIAL, tier: 1 },
      makeCtx(false),
    );
    expect(next.perSite[SITE_TRIAL]).toEqual({ tier: 1, trial: null });
    expect(events).toEqual([
      { kind: 'economy.spendRequested', category: 'capex', amountCents: BALANCE.verdigrisTierCents.ev2, refId: `verdigris-1-${SITE_TRIAL}` },
    ]);
  });

  test('purchasing tier 2 (Signals) emits economy.spendRequested for BALANCE.verdigrisTierCents.signals', () => {
    const state: VerdigrisState = { perSite: { [SITE_TRIAL]: { tier: 1, trial: null } } };
    const { events } = verdigrisRealModule.applyAction(
      state,
      { kind: 'verdigris.purchaseTier', siteId: SITE_TRIAL, tier: 2 },
      makeCtx(false),
    );
    expect(events).toEqual([
      { kind: 'economy.spendRequested', category: 'capex', amountCents: BALANCE.verdigrisTierCents.signals, refId: `verdigris-2-${SITE_TRIAL}` },
    ]);
  });

  test('purchasing tier 3 (Orchestration) emits economy.spendRequested for BALANCE.verdigrisTierCents.orchestration — alpha-unreachable via the UI, but the domain itself supports it correctly', () => {
    const state: VerdigrisState = { perSite: { [SITE_TRIAL]: { tier: 2, trial: null } } };
    const { events } = verdigrisRealModule.applyAction(
      state,
      { kind: 'verdigris.purchaseTier', siteId: SITE_TRIAL, tier: 3 },
      makeCtx(false),
    );
    expect(events).toEqual([
      {
        kind: 'economy.spendRequested',
        category: 'capex',
        amountCents: BALANCE.verdigrisTierCents.orchestration,
        refId: `verdigris-3-${SITE_TRIAL}`,
      },
    ]);
  });

  // "catch: online always authorizes so cash deducts next settle" — this
  // domain never checks cash itself (economy.ts's own applyEvent is the
  // sole authority, and per its own header comment an ONLINE spend is
  // ALWAYS authorized regardless of amount/cap); this is why the UI MUST
  // gate affordability before ever dispatching the action in the first
  // place. Not re-tested here (that's economy.ts's own contract, covered
  // in economy.test.ts) — asserted here only as the reason the UI-gating
  // requirement exists, so a future reader doesn't "fix" this domain by
  // adding a cash check that would duplicate/contradict economy's own
  // authority over cash.

  test('a real purchase nulls any running trial immediately, even mid-countdown', () => {
    const state: VerdigrisState = { perSite: { [SITE_TRIAL]: { tier: 0, trial: { remainingTicks: 500 } } } };
    const { state: next } = verdigrisRealModule.applyAction(
      state,
      { kind: 'verdigris.purchaseTier', siteId: SITE_TRIAL, tier: 1 },
      makeCtx(false),
    );
    expect(next.perSite[SITE_TRIAL]).toEqual({ tier: 1, trial: null });
  });

  test('sequential purchase: tier 2 requires tier 1 first — skipping ahead from tier 0 is a no-op', () => {
    const state: VerdigrisState = { perSite: { [SITE_TRIAL]: { tier: 0, trial: null } } };
    const { state: next, events } = verdigrisRealModule.applyAction(
      state,
      { kind: 'verdigris.purchaseTier', siteId: SITE_TRIAL, tier: 2 },
      makeCtx(false),
    );
    expect(next).toBe(state);
    expect(events).toEqual([]);
  });

  test('sequential purchase: tier 3 requires tier 2 — skipping ahead from tier 1 is a no-op', () => {
    const state: VerdigrisState = { perSite: { [SITE_TRIAL]: { tier: 1, trial: null } } };
    const { state: next } = verdigrisRealModule.applyAction(
      state,
      { kind: 'verdigris.purchaseTier', siteId: SITE_TRIAL, tier: 3 },
      makeCtx(false),
    );
    expect(next).toBe(state);
  });

  test('no downgrade: buying tier 1 while already at tier 2 is a no-op', () => {
    const state: VerdigrisState = { perSite: { [SITE_TRIAL]: { tier: 2, trial: null } } };
    const { state: next } = verdigrisRealModule.applyAction(
      state,
      { kind: 'verdigris.purchaseTier', siteId: SITE_TRIAL, tier: 1 },
      makeCtx(false),
    );
    expect(next).toBe(state);
  });

  test('repurchasing the current tier is a no-op', () => {
    const state: VerdigrisState = { perSite: { [SITE_TRIAL]: { tier: 1, trial: null } } };
    const { state: next } = verdigrisRealModule.applyAction(
      state,
      { kind: 'verdigris.purchaseTier', siteId: SITE_TRIAL, tier: 1 },
      makeCtx(false),
    );
    expect(next).toBe(state);
  });

  test('purchase is strictly per-site: site A purchase never flips site B', () => {
    const siteB = siteId('site-b');
    const state: VerdigrisState = {
      perSite: { [SITE_TRIAL]: { tier: 0, trial: null }, [siteB]: { tier: 0, trial: null } },
    };
    const { state: next } = verdigrisRealModule.applyAction(
      state,
      { kind: 'verdigris.purchaseTier', siteId: SITE_TRIAL, tier: 1 },
      makeCtx(false),
    );
    expect(next.perSite[SITE_TRIAL]?.tier).toBe(1);
    expect(next.perSite[siteB]?.tier).toBe(0);
  });

  test('sequential purchase chain 0 -> 1 -> 2 -> 3 all succeed in order', () => {
    let state: VerdigrisState = { perSite: {} };
    const ctx = makeCtx(false);
    for (const tier of [1, 2, 3] as const) {
      const result = verdigrisRealModule.applyAction(state, { kind: 'verdigris.purchaseTier', siteId: SITE_TRIAL, tier }, ctx);
      state = result.state;
      expect(state.perSite[SITE_TRIAL]?.tier).toBe(tier);
    }
  });
});

describe('verdigrisRealModule.applyEvent / nextScheduledEventTick / advanceContinuous', () => {
  test('applyEvent is a no-op — no event kind is consumed by verdigris as of this task', () => {
    const ctx = makeCtx(false);
    const { state: next, events } = verdigrisRealModule.applyEvent(
      verdigrisRealisticFixture,
      { kind: 'milestone.reached', milestone: 'firstRackPost' },
      ctx,
    );
    expect(next).toBe(verdigrisRealisticFixture);
    expect(events).toEqual([]);
  });

  test('nextScheduledEventTick is always null — the trial cannot fire while offline', () => {
    expect(verdigrisRealModule.nextScheduledEventTick(verdigrisRealisticFixture, 0)).toBeNull();
    expect(verdigrisRealModule.nextScheduledEventTick(initialVerdigrisState(), 0)).toBeNull();
  });

  test('advanceContinuous is identity — offline jumps never touch the trial', () => {
    const ctx = makeCtx(true);
    expect(verdigrisRealModule.advanceContinuous(verdigrisRealisticFixture, 0, 10_000, ctx)).toBe(verdigrisRealisticFixture);
  });
});
