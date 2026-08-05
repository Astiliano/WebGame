// Discrete-event offline catch-up scheduler (arch §2.6, design §3.2).
//
// Implements arch §2.6's corrected reference code (the round-2 fromTick-
// captured-before-advance fix) with two elaborations the bare pseudocode
// doesn't spell out but design §3.2 and this task's brief require as
// testable behavior:
//
// 1. `core/sim-time.ts`'s real `offlineRateFor(elapsedOfflineSeconds)` takes
//    ONE argument (elapsed offline seconds), not the two-argument form
//    arch §2.6's sketch calls it with (`offlineRateFor(s.meta.tick,
//    state.meta.tick)`). Translated as `offlineRateFor(<tick> -
//    state.meta.tick)` throughout — the natural single-arg reading of "the
//    elapsed-offline-hours bucket selects" the rate (arch §2.5's own words
//    describing this mechanism).
// 2. The 24h/72h offline-accrual bucket boundaries (design §3.2: "full rate
//    for the first 24h away, 50% rate from 24-72h, nothing beyond 72h")
//    are treated as implicit jump targets alongside each domain's
//    `nextScheduledEventTick`, so a single `advanceContinuousAll` span
//    never straddles a rate change — required for "exact aggregates, not
//    coarse-averaged math" (design §3.2) to hold when large gaps have zero
//    scheduled domain events (true of the whole registry today: every
//    domain's `nextScheduledEventTick` still returns null pending T2-T4's
//    reducers). The bare arch §2.6 code's `if (nextEventTick === Infinity)
//    break` is elaborated into "drain up to the next binding boundary
//    (event, bucket edge, budget, or the 72h idle cap) and keep looping,
//    only stopping for real at budget-exhaustion or the cap" — matching
//    that same line's own comment ("drain remaining as continuous accrual
//    only") and design §3.2's "nothing beyond 72h" cap, which the bare
//    pseudocode doesn't show a mechanism for at all.
import { BALANCE } from './balance';
import type { RackId } from './ids';
import type { Incident } from './domains/incidents';
import type { TickContext } from './domain-module';
import { DOMAIN_ORDER, makeTickContext, modules, tick } from './reducer';
import { selectorBag } from './selectors';
import type { SelectorBag } from './selectors';
import { TICKS_PER_HOUR, offlineRateFor } from './sim-time';
import type { DomainKey, GameState } from './types';

export interface AwayReport {
  readonly awaySeconds: number; // requested elapsed real seconds, clamped to >= 0
  readonly simulatedSeconds: number; // differs from awaySeconds when the 72h cap idles operations (design §3.2)
  readonly netCashDeltaCents: number;
  readonly contractsCompleted: number;
  readonly contractsExpired: number;
  readonly incidents: Incident[]; // from the incidents feed, atTick > departure
  readonly savesAndMisses: { rackId: RackId; outcome: 'saved' | 'missed'; responder: string }[];
  readonly severity: 'clean' | 'warn' | 'breach'; // worst incident severity since departure; 'clean' when none (design §6.5)
}

// design §3.2: "Hazard rolls during catch-up use the correct per-window
// probability conversion 1 − (1 − p)^n". A discrete-event catch-up span
// covers many ticks in one jump; re-rolling a hazard check per tick during
// a jump would defeat the point of event-jumping (back to O(ticks)), and
// naively rolling once at the per-tick probability would under-count the
// chance of at least one occurrence across an n-tick window. This converts
// a known per-tick probability into the exact single-roll probability of
// "at least one hazard occurred somewhere in this window" — for the
// (not-yet-landed) hazard-rolling domains (assets/thermal/network) to call
// from their own advanceContinuous once they implement failure rolls;
// exported here since design §3.2 ties this specifically to the catch-up
// scheduler, and it has no other home yet.
export function cumulativeHazardProbability(perTickProbability: number, ticks: number): number {
  return 1 - Math.pow(1 - perTickProbability, ticks);
}

// design §3.2 — the offline accrual curve's own boundaries. Not exported by
// core/sim-time.ts (only baked into offlineRateFor's body), so re-derived
// here from TICKS_PER_HOUR (1 tick = 1 sim second, sim-time.ts) rather than
// re-hardcoding raw second counts.
const FULL_RATE_CUTOFF_SECONDS = 24 * TICKS_PER_HOUR;
const OFFLINE_CAP_SECONDS = 72 * TICKS_PER_HOUR;

type Registry = typeof modules;

// Same generic-correlation seam as reducer.ts's tick()/apply() (T5.1) — a
// type parameter keeps one domain's key and state type correlated so the
// DOMAIN_ORDER-indexed loops below type-check, and lets tests substitute
// spy/fake DomainModules (nextScheduledEventTick, advanceContinuous, tick)
// without touching the real `modules` const.
function domainNextScheduledEventTick<K extends DomainKey>(
  registry: Registry,
  key: K,
  state: GameState[K],
  now: number,
): number | null {
  return registry[key].nextScheduledEventTick(state, now);
}

function domainAdvanceContinuous<K extends DomainKey>(
  registry: Registry,
  key: K,
  state: GameState[K],
  fromTick: number,
  toTick: number,
  ctx: TickContext,
): GameState[K] {
  return registry[key].advanceContinuous(state, fromTick, toTick, ctx);
}

function withDomain<K extends DomainKey>(state: GameState, key: K, value: GameState[K]): GameState {
  return { ...state, [key]: value };
}

// arch §2.6 (R16) — brings every domain's continuous quantities (cash,
// wear, energy) up to `toTick` EXACTLY, in DOMAIN_ORDER, without firing any
// discrete event. Same function whether the span is 1 tick or tens of
// thousands — coarse-vs-fine equivalence for continuous quantities holds
// by construction, not merely by test coverage (arch §2.6). Always
// isCatchUp: true (design §3.10: verdigris's trial countdown, and any
// future live-only accrual, must see this even during a pure continuous
// drain with no discrete tick() call).
export function advanceContinuousAll(
  state: GameState,
  fromTick: number,
  toTick: number,
  registry: Registry = modules,
  offlineRateMultiplier = 1.0,
): GameState {
  const ctx = makeTickContext(state, { isCatchUp: true, offlineRateMultiplier });
  let next = state;
  for (const domain of DOMAIN_ORDER) {
    const s = domainAdvanceContinuous(registry, domain, next[domain], fromTick, toTick, ctx);
    next = withDomain(next, domain, s);
  }
  // The sim clock itself is a continuous quantity too — advanceContinuousAll
  // is what brings meta.tick to `toTick` (arch §2.6's own invariant: "meta.tick
  // after this call is toTick − 1, by construction" when called with toTick-1
  // as the argument); nothing else in the event-jump loop does this, since
  // the subsequent tick() call only performs the final +1 on top of it.
  return { ...next, meta: { ...next.meta, tick: toTick } };
}

export function catchUp(
  state: GameState,
  elapsedRealSeconds: number,
  registry: Registry = modules,
): { state: GameState; report: AwayReport } {
  const departureTick = state.meta.tick;
  const awaySeconds = Math.max(0, elapsedRealSeconds); // clock-skew clamp, design §3.2
  let s = state;
  let remaining = awaySeconds;

  // 1. First min(fineResolutionSeconds, awaySeconds): fine-resolution —
  //    one tick() per simulated second. Always well within the 24h full-
  //    rate bucket (fineResolutionSeconds is 3600, the bucket is 86_400+),
  //    so no bucket-boundary handling is needed here — each tick computes
  //    its own correct rate independently.
  while (remaining > 0 && s.meta.tick < departureTick + BALANCE.catchup.fineResolutionSeconds) {
    const elapsedOffline = s.meta.tick - departureTick + 1; // offline-seconds reached AFTER this tick
    s = tick(s, { isCatchUp: true, offlineRateMultiplier: offlineRateFor(elapsedOffline) }, registry);
    remaining -= 1;
  }

  // 2. Beyond that: event-jump loop, elaborated with bucket-boundary and
  //    72h-cap stops (see file header).
  while (remaining > 0) {
    const from = s.meta.tick;
    const elapsedOfflineSoFar = from - departureTick;
    if (elapsedOfflineSoFar >= OFFLINE_CAP_SECONDS) break; // design §3.2 — "nothing beyond 72h"

    const capTick = departureTick + OFFLINE_CAP_SECONDS;
    const budgetTick = from + remaining;
    // The next tick at which the accrual rate would change — never jump a
    // single continuous span across it (design §3.2: exact aggregates per
    // bucket, not an averaged rate across buckets).
    const bucketEdges = [departureTick + FULL_RATE_CUTOFF_SECONDS, capTick].filter((t) => t > from);
    const nextBucketEdge = bucketEdges.length > 0 ? Math.min(...bucketEdges) : Infinity;
    const noEventSpanEnd = Math.min(budgetTick, nextBucketEdge);

    // A candidate that is not strictly after `from` is not "next" anything —
    // `state` already reflects everything up to `from`, so a domain
    // reporting <= from is either stale (arch §2.6's contract: "the next
    // tick something changes", which by definition can't already be behind
    // where the state is) or a same-tick duplicate. Trusting it verbatim is
    // catastrophic: `toTick = nextEventTick <= fromTick` makes
    // advanceContinuousAll's unconditional `meta.tick = toTick` snap the
    // clock BACKWARD, and `remaining -= toTick - 1 - fromTick` subtracts a
    // negative number — growing `remaining` instead of draining it — which
    // stalls the loop forever (v2-alpha vitest-hang regression: power.ts's
    // surge-window candidates are never invalidated once elapsed, so it
    // re-offers the same past tick on every iteration once behind).
    //
    // task-BI0: every domain now filters its OWN candidates to `> now`
    // internally (passed as `from` below) before its own min, so this
    // outer filter is no longer the ONLY thing standing between a stale
    // candidate and a stalled loop — but it stays as a defense-in-depth
    // backstop against any domain (or test double, see catchup.test.ts's
    // "stale nextScheduledEventTick guard" regression) that doesn't.
    const dueTicks = DOMAIN_ORDER.map((d) => domainNextScheduledEventTick(registry, d, s[d], from) ?? Infinity);
    const nextEventTick = Math.min(...dueTicks.map((t) => (t > from ? t : Infinity)));

    if (nextEventTick === Infinity || nextEventTick > noEventSpanEnd) {
      // Nothing due within this span — arch §2.6's "nothing left to jump
      // to; drain remaining as continuous accrual only", extended to also
      // stop at the next bucket edge/72h cap rather than draining
      // everything through a rate change in one (incorrectly uniform-rate)
      // call.
      s = advanceContinuousAll(s, from, noEventSpanEnd, registry, offlineRateFor(noEventSpanEnd - departureTick));
      remaining -= noEventSpanEnd - from;
      if (noEventSpanEnd >= capTick) break; // 72h reached exactly on this span
      continue; // budget exhausted (remaining hits 0, loop exits) or a bucket edge — recompute rate and keep going
    }

    const toTick = nextEventTick; // <= noEventSpanEnd, already checked above
    const fromTick = from; // captured BEFORE the advance — round-2 stale-read bugfix (arch §2.6);
    // `s` is reassigned below, so reading `s.meta.tick` afterward would
    // always yield toTick-1 by construction, silently zeroing the
    // `remaining` decrement on every multi-jump gap regardless of jump size.
    s = advanceContinuousAll(s, fromTick, toTick - 1, registry, offlineRateFor(toTick - 1 - departureTick));
    remaining -= toTick - 1 - fromTick;
    // meta.tick: toTick-1 -> toTick, the due event fires here through the
    // normal DOMAIN_ORDER + settle pipeline — catch-up never has a separate
    // "apply the event" path from live play (arch §2.6).
    s = tick(s, { isCatchUp: true, offlineRateMultiplier: offlineRateFor(toTick - departureTick) }, registry);
    remaining -= 1;
  }

  return { state: s, report: buildAwayReport(state, s, awaySeconds, selectorBag) };
}

// Alpha: founder-only labor (global-constraints.md) — the founder is always
// the responder; there is no other staff role able to execute a repair yet.
function computeSavesAndMisses(
  before: Readonly<GameState>,
  after: Readonly<GameState>,
  selectors: SelectorBag,
): AwayReport['savesAndMisses'] {
  const departureTick = before.meta.tick;
  const warnedRackIds = selectors.assets.selectHazardousRacks(before);
  if (warnedRackIds.length === 0) return [];

  const results: AwayReport['savesAndMisses'] = [];
  for (const rackId of warnedRackIds) {
    const rack = selectors.assets.selectRack(after, rackId);
    if (!rack) continue; // alpha never deletes racks; defensive only
    const resolution = rack.history.find(
      (event) => event.atTick > departureTick && (event.kind === 'repaired' || event.kind === 'failed'),
    );
    if (!resolution) continue; // still pending — neither a save nor a miss yet

    results.push({
      rackId,
      outcome: resolution.kind === 'repaired' ? 'saved' : 'missed',
      responder: selectors.workforce.selectFounder(after).name,
    });
  }
  return results;
}

// `Incident` is still F6/F9's placeholder shape (`{ __pending?: never }`)
// until Track 4's incidents reducer lands a real `severity` field. Unlike
// reducer.ts's actionKind() (T5.1) — where the source type is literally
// `never` and so assignable to any shape directly — `Incident` is a proper
// (if trivial) all-optional "weak type" here, and TS's weak-type
// no-common-properties check (TS2559) rejects a direct re-type against
// another all-optional shape with no overlapping property names. Routing
// through `unknown` is the standard escape for exactly this "structurally
// read a field a placeholder type doesn't declare yet, forward-compatibly"
// case — not an `any` leak (the target shape is still fully typed).
function isBreachSeverity(incident: Incident): boolean {
  const typed = incident as unknown as { readonly severity?: 'info' | 'warn' | 'breach' };
  return typed.severity === 'breach';
}

function computeSeverity(incidents: readonly Incident[]): AwayReport['severity'] {
  if (incidents.length === 0) return 'clean';
  return incidents.some(isBreachSeverity) ? 'breach' : 'warn';
}

// arch §5/§2.6 — reads both states via selectors only (never a domain's
// raw slice), so this function needs no edits as domains land real bodies:
// today's stub-bodied selectors (economy.selectCashCents, always 0;
// incidents.selectIncidentsSince, always []) make most fields trivially
// zero/empty by construction, not by a hardcoded shortcut here — the same
// forward-compatible pattern as reducer.ts's apply()/actionKind() (T5.1).
export function buildAwayReport(
  before: GameState,
  after: GameState,
  awaySeconds: number,
  selectors: SelectorBag = selectorBag,
): AwayReport {
  const departureTick = before.meta.tick;
  const simulatedSeconds = after.meta.tick - before.meta.tick;

  const netCashDeltaCents = selectors.economy.selectCashCents(after) - selectors.economy.selectCashCents(before);

  const closedContracts = selectors.contracts.selectContractHistorySince(after, departureTick);
  const contractsCompleted = closedContracts.filter((entry) => entry.outcome === 'completed').length;
  const contractsExpired = closedContracts.filter((entry) => entry.outcome === 'expired').length;

  const incidents = selectors.incidents.selectIncidentsSince(after, departureTick);
  const severity = computeSeverity(incidents);

  const savesAndMisses = computeSavesAndMisses(before, after, selectors);

  return {
    awaySeconds,
    simulatedSeconds,
    netCashDeltaCents,
    contractsCompleted,
    contractsExpired,
    incidents,
    savesAndMisses,
    severity,
  };
}
