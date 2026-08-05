// I2 — Level-2 tick-pipeline invariants: a 6h run over gameState.midgame,
// checked every 1000 ticks, never violates:
//  1. every occupied slot's rackId still resolves to a real rack
//  2. every placement's rackId still resolves to a real rack
//  3. the cash equation: Δcash === Δrevenue − Δpower − Δleases − Δ(tracked
//     expenses), reconstructed from economy's own accounting fields
//     (selectCashCents/selectMonthlyPL + spendThisMonthCents) — see
//     "cash equation" below for why this is exact, not a fallback, for this
//     specific (no-player-action) run.
//  4. settle depth never exceeds MAX_SETTLE_DEPTH (2) — proven by the run
//     never throwing (settle() throws unconditionally on the first cascade
//     that would exceed it, reducer.ts), not by separate instrumentation.
//  5. every incident-worthy occurrence (incident.recorded, emitted
//     alongside its primary domain event — arch §2.10) has a matching
//     incidents.feed entry.
//
// Uses catchUp() for each 1000-tick span (task-I2-brief.md: "mind the 2s
// catchup budget... use catchUp for coarse spans where the test intent
// allows") rather than 21,600 individual tick() calls — the checkpoint
// cadence itself (every 1000 ticks) is what the brief asks to verify at,
// not fine-tick resolution.
import { describe, expect, test } from 'vitest';
import type { DomainModule } from '@core/domain-module';
import type { DomainEvent } from '@core/domain-events';
import { catchUp } from '@core/catchup';
import { gameStateMidgame } from '@core/fixtures/gameState.midgame';
import { DOMAIN_ORDER, MAX_SETTLE_DEPTH, modules } from '@core/reducer';
import { selectCashCents, selectMonthlyPL } from '@core/selectors/economy';
import type { DomainKey, GameState } from '@core/types';

const SIX_HOURS = 6 * 3600;
const CHECKPOINT_TICKS = 1000;

// --- Structural invariants (1) and (2) --------------------------------------

function findStructuralViolations(state: GameState): string[] {
  const violations: string[] = [];
  for (const slot of Object.values(state.topology.slots)) {
    if (slot.rackId !== null && !(slot.rackId in state.assets.racks)) {
      violations.push(`topology.slots['${slot.id}'].rackId ('${slot.rackId}') has no matching assets.racks entry`);
    }
  }
  for (const placement of Object.values(state.contracts.placements)) {
    if (!(placement.rackId in state.assets.racks)) {
      violations.push(`contracts.placements['${placement.id}'].rackId ('${placement.rackId}') has no matching assets.racks entry`);
    }
  }
  return violations;
}

// --- Cash equation (3) -------------------------------------------------------
//
// EconomyState.plHistory's OPEN (last) month entry tracks revenue/power/
// leases live, every tick/advanceContinuous call (domains/economy.ts's
// creditLiveMonth) — including the task-I2-report.md fix that made
// advanceContinuous do this too (it previously only moved cashCents,
// silently under-reporting plHistory for catch-up-jumped spans). Repair/
// maintenance/freight/contractor/capex/salary spend is tracked live in
// spendThisMonthCents (updated in the SAME state transition that debits
// cashCents, both in tick()'s economy.spendRequested handling and in
// advanceContinuous's salary posting) — NOT mirrored into plHistory until
// closeMonth() (30 days out, arch §2.9's "live current-month accumulator"),
// so spendThisMonthCents, not plHistory, is this reconciliation's expense
// source. Exact to the cent for THIS run specifically because: (a) 6h is
// far short of a month boundary (plHistory.length asserted constant below,
// so there's no month-close zeroing/re-basing to account for), and (b) this
// run dispatches zero player actions, so the one expense path this
// reconciliation can't see — rack.resell's NEGATIVE-amount credit, which
// bypasses spendThisMonthCents by design (contract-deltas.md's RESELL
// CREDIT decision) — never fires. A run that dispatched actions (capex
// purchases, resells) would need to also track those via
// economy.spendAuthorized/economy.spendRejected events or exclude them.
interface EconomySnapshot {
  cashCents: number;
  plHistoryLength: number;
  revenueCents: number;
  powerCents: number;
  leasesCents: number;
  trackedExpenseCents: number;
}

function snapshotEconomy(state: GameState): EconomySnapshot {
  const plHistory = selectMonthlyPL(state);
  const openMonth = plHistory[plHistory.length - 1];
  const spend = state.economy.spendThisMonthCents;
  return {
    cashCents: selectCashCents(state),
    plHistoryLength: plHistory.length,
    revenueCents: openMonth?.revenueCents ?? 0,
    powerCents: openMonth?.powerCents ?? 0,
    leasesCents: openMonth?.leasesCents ?? 0,
    trackedExpenseCents: spend.repairs + spend.maintenance + spend.freight + spend.contractors + spend.capex + spend.salaries,
  };
}

function assertCashEquation(before: EconomySnapshot, after: EconomySnapshot): void {
  expect(after.plHistoryLength).toBe(before.plHistoryLength); // no month boundary crossed this chunk — see file header
  const expectedDeltaCents =
    after.revenueCents - before.revenueCents - (after.powerCents - before.powerCents) - (after.leasesCents - before.leasesCents) -
    (after.trackedExpenseCents - before.trackedExpenseCents);
  const actualDeltaCents = after.cashCents - before.cashCents;
  expect(actualDeltaCents).toBe(expectedDeltaCents);
  expect(Number.isNaN(after.cashCents)).toBe(false);
}

// --- Incident-feed coverage (5) ----------------------------------------------

interface RecordedKey {
  incidentKind: string;
  refId: string;
}

function isIncidentRecorded(event: DomainEvent): event is Extract<DomainEvent, { kind: 'incident.recorded' }> {
  return event.kind === 'incident.recorded';
}

// Wraps every domain's tick/applyEvent to capture incident.recorded events
// as they flow through, without altering behavior — same registry-injection
// seam reducer.ts's tick()/apply() (T5.1) and catchup.ts's catchUp() (T5.2)
// use for testability, reused here for observation rather than substitution.
function buildIncidentObservingRegistry(recorded: RecordedKey[]): typeof modules {
  function wrap<K extends DomainKey>(key: K): DomainModule<GameState[K]> {
    const real = modules[key];
    return {
      ...real,
      tick: (state, ctx) => {
        const result = real.tick(state, ctx);
        for (const event of result.events) {
          if (isIncidentRecorded(event)) recorded.push({ incidentKind: event.incidentKind, refId: event.refId });
        }
        return result;
      },
      applyEvent: (state, event, ctx) => {
        const result = real.applyEvent(state, event, ctx);
        for (const emitted of result.events) {
          if (isIncidentRecorded(emitted)) recorded.push({ incidentKind: emitted.incidentKind, refId: emitted.refId });
        }
        return result;
      },
    };
  }
  return Object.fromEntries(DOMAIN_ORDER.map((key) => [key, wrap(key)])) as typeof modules;
}

// At least one feed entry per (kind, refId) that was ever recorded — not a
// 1:1 count match. incidents.ts's own dedupe rule (domains/incidents.ts:
// "an already-ACTIVE incident with the same key is never duplicated by a
// repeat incident.recorded") means a SECOND recorded event for a still-open
// incident is a legitimate no-op, not a missed feed entry.
function findMissingFeedEntries(recorded: readonly RecordedKey[], feed: readonly { kind: string; refId: string }[]): string[] {
  const missing: string[] = [];
  const checked = new Set<string>();
  for (const { incidentKind, refId } of recorded) {
    const key = `${incidentKind}:${refId}`;
    if (checked.has(key)) continue;
    checked.add(key);
    const hasFeedEntry = feed.some((entry) => entry.kind === incidentKind && entry.refId === refId);
    if (!hasFeedEntry) missing.push(key);
  }
  return missing;
}

// Flake hardening (task-BI1-brief.md added scope): this file's own 6h-
// simulation case was the recurring (~1-in-3 FULL-suite runs) transient
// failure — it carries NO explicit per-test timeout, so it inherits
// vitest's 5_000ms default (vitest.config.ts sets no override). The run
// itself does real work every one of the 22 catchUp() checkpoints (each
// wraps EVERY domain's tick/applyEvent via buildIncidentObservingRegistry,
// on top of catchUp()'s own event-jump loop) — comfortably under 5s in
// isolation, but under parallel-worker CPU contention (many integration
// files' own heavy runs — replay.test.ts's ~500-action script,
// power-catchup.test.ts's multi-thousand-tick fine loops, etc. — all
// competing for the same CPU cores) it can occasionally cross that default
// budget with no correctness issue at all, exactly the flake profile
// reported (never reproduces in isolation, only under full-suite load).
// Fixed the same way replay.test.ts's own multi-thousand-action script
// already is (that file's two describe blocks each carry `{ timeout:
// 30_000 }`) — an explicit, generous per-suite timeout budget for the one
// genuinely long-running case, not a blind global bump that would mask a
// real hang anywhere else in the suite.
describe('tick-pipeline invariants over a 6h midgame run (checked every 1000 ticks)', { timeout: 30_000 }, () => {
  test('no invariant violation across the full 6h run', () => {
    const recorded: RecordedKey[] = [];
    const registry = buildIncidentObservingRegistry(recorded);

    let state = gameStateMidgame;
    let economyBefore = snapshotEconomy(state);
    let elapsed = 0;

    // MAX_SETTLE_DEPTH (reducer.ts) — referenced so this test breaks loudly
    // if that constant ever changes without this file being revisited, not
    // used as a runtime spy target (see file header on why "never throws"
    // is itself the depth-2 proof).
    expect(MAX_SETTLE_DEPTH).toBe(2);

    expect(() => {
      while (elapsed < SIX_HOURS) {
        const span = Math.min(CHECKPOINT_TICKS, SIX_HOURS - elapsed);
        state = catchUp(state, span, registry).state;
        elapsed += span;

        const structuralViolations = findStructuralViolations(state);
        expect(structuralViolations).toEqual([]);

        const economyAfter = snapshotEconomy(state);
        assertCashEquation(economyBefore, economyAfter);
        economyBefore = economyAfter;
      }
    }).not.toThrow(); // the definitive settle-depth-never-exceeds-2 proof (invariant 4)

    expect(state.meta.tick - gameStateMidgame.meta.tick).toBe(SIX_HOURS);

    const missingFeedEntries = findMissingFeedEntries(recorded, state.incidents.feed);
    expect(missingFeedEntries).toEqual([]);
    // Sanity: the run actually exercised the incident-recording path at
    // least once — otherwise invariant 5 would pass vacuously. midgame's
    // assets fixture ships a scheduled rack failure (assets.realistic.ts's
    // RACK_AC1_3_SCHEDULED_FAILURE, dueTick 14_400 — inside this 21_600-tick
    // window from meta.tick 5_000... note the fixture's dueTick is an
    // absolute tick authored independently of midgame's own "now"; whether
    // it actually fires this run depends on hazard rolls / due-tick timing
    // that may or may not land inside the window, so this asserts on
    // whatever the real (possibly zero) count is via the >0 check below
    // rather than a specific expected count.
    if (recorded.length === 0) {
      throw new Error(
        'test sanity check failed: zero incident.recorded events fired across the whole 6h run — invariant 5 would pass vacuously; the run/fixture needs adjusting, not this assertion removed.',
      );
    }
  });
});
