// I5 bot-sim harness (task-I5-brief.md, design §8.4/§2) — a pure driver:
// loop over the real `tick()`/`apply()` pipeline (`catchUp()` for coarse
// spans) with a policy callback deciding actions each check-in day from
// selector reads. No UI, no mocks — the exact same `@core/reducer`/
// `@core/catchup`/`@core/new-game` production code every other real
// integration test in this repo drives.
//
// Day-indexed trace output ({ day, fleetSize, hires, cashCents, events })
// matches design §2's "Day | Event | Fleet size | Hires | Cash after"
// pacing table shape, so a trace can be read directly against that table
// for auditability (task-I5-brief.md).
import { catchUp } from '@core/catchup';
import type { RackId } from '@core/ids';
import { initialGameState } from '@core/new-game';
import { apply } from '@core/reducer';
import { selectBookValueCents } from '@core/selectors/assets';
import { selectRepStars } from '@core/selectors/contracts';
import { selectCashCents, selectMonthlyPL } from '@core/selectors/economy';
import { selectAllSiteIds } from '@core/selectors/topology';
import { TICKS_PER_DAY } from '@core/sim-time';
import type { Action, GameState } from '@core/types';

export interface DayTraceEntry {
  readonly day: number;
  readonly fleetSize: number;
  readonly hires: number;
  readonly cashCents: number;
  // cashCents + the book value of every owned rack (selectBookValueCents,
  // selectors/assets.ts) — a snapshot-timing-robust "how well off is this
  // fleet really" figure. Comparing raw cashCents between two runs is
  // sensitive to a pure artifact: if run A happens to make its Nth rack
  // purchase ON the snapshot day and run B made the same purchase one day
  // earlier, A's cash looks lower purely because that capex hasn't had a
  // day to recoup yet — even though A isn't actually worse off (it just
  // converted cash into an asset, same book value). netWorthCents nets
  // that out; assertion files comparing "who ended up ahead" should prefer
  // it over cashCents alone (lease-and-abandon-nets-worse.test.ts is the
  // file that surfaced this — see its own comment for the concrete case).
  readonly netWorthCents: number;
  // Cumulative revenue since the CURRENT (still-open) month's start, read
  // off `plHistory`'s live last entry (economy.ts note 1: "continuously
  // updated by creditLiveMonth every tick/day-boundary", not a once-a-month
  // snapshot like `trailing30dRevenueCents`). Every I5 run is ≤18 days —
  // well inside month 0 — so this is exactly "cumulative revenue since game
  // start" in practice; assertion files that want a single day's revenue
  // take the delta between two consecutive entries.
  readonly cumulativeRevenueCents: number;
  // Cumulative operating profitability since the current (still-open)
  // month's start: revenue + DR payments, minus every operating-cost P&L
  // line (power/leases/salaries/maintenance/repairs/freight/contractor).
  // Deliberately excludes capex and book-value/depreciation entirely —
  // rack purchases are a pure cash<->asset transfer, never posted to any
  // P&L line — so unlike netWorthCents this figure is immune to which day
  // a scenario happens to convert cash into a rack (see the investigation
  // this addresses: .superpowers/sdd/2026-08-04-hyperscale-beta/
  // investigation-lease-dr.md, "capex-purchase-timing noise"). Same
  // month-boundary caveat as cumulativeRevenueCents above: only correct as
  // "since game start" while the run stays within month 0.
  readonly operatingNetCents: number;
  // Reputation stars for the FIRST site (`selectAllSiteIds(state)[0]`) — the
  // only site alpha's bot-sim ever reaches (second-site is a Beta/1.0 stub,
  // manifest.md's ⛔ rows). 0 if no site exists yet (never true after
  // initialGameState).
  readonly repStars: 0 | 1 | 2 | 3 | 4 | 5;
  readonly events: readonly string[];
}

// A policy is a pure function of (state, day) -> the actions to dispatch
// at this check-in, in order. Never mutates state itself — runBotSim is
// the only thing that ever calls apply()/catchUp().
export interface Policy {
  readonly name: string;
  decide(state: Readonly<GameState>, day: number): Action[];
}

export interface RunBotSimOptions {
  readonly policy: Policy;
  readonly days: number;
  readonly seed?: string;
  // Days between player check-ins — catchUp() bridges the gap between them
  // (design §3.2's offline accrual curve applies to any gap, including a
  // 1-day one: only the first 3600 ticks of any span run at fine
  // per-tick resolution; the rest is exact-aggregate/event-jumped). Default
  // 1 (a daily check-in); daily-checkins-beat-3-day-gaps.test.ts is the one
  // file that varies this on purpose.
  readonly checkinIntervalDays?: number;
  // Injected actions for a specific day, computed from that day's
  // (already-caught-up, pre-policy) state — applied AFTER the policy's own
  // decisions. The hook assertion files use for narrative-specific beats
  // (forced repairs, anchor signing via direct apply() since the board
  // never generates a real anchor offer in alpha) without teaching the
  // POLICY itself about one-off test scenarios.
  readonly scriptedActions?: Readonly<Record<number, (state: Readonly<GameState>) => Action[]>>;
  // Direct pre-tick state rewrite for a specific day (e.g. forcing a
  // rack's scheduledFailure due today) — applied at the START of that day,
  // before that day's policy decisions and before catch-up runs to reach
  // it. GameState is plain data; this is just a pure transform.
  readonly scriptedMutations?: Readonly<Record<number, (state: GameState) => GameState>>;
}

export interface RunBotSimResult {
  readonly finalState: GameState;
  readonly trace: readonly DayTraceEntry[];
}

export function fleetSize(state: Readonly<GameState>): number {
  return Object.keys(state.assets.racks).length;
}

// "Hires" per design §2's table = paid technicians, not the free founder.
export function hireCount(state: Readonly<GameState>): number {
  return Object.values(state.workforce.staff).filter((member) => member.role !== 'founder').length;
}

function describeEvents(before: Readonly<GameState>, after: Readonly<GameState>, dispatched: readonly Action[]): string[] {
  const events: string[] = dispatched.map((action) => action.kind);
  const fleetBefore = fleetSize(before);
  const fleetAfter = fleetSize(after);
  if (fleetAfter !== fleetBefore) events.push(`fleet ${String(fleetBefore)}->${String(fleetAfter)}`);
  const hiresBefore = hireCount(before);
  const hiresAfter = hireCount(after);
  if (hiresAfter !== hiresBefore) events.push(`hires ${String(hiresBefore)}->${String(hiresAfter)}`);
  return events;
}

// `plHistory`'s last entry is always the still-open current month (economy.ts
// note 1) — 0 if, implausibly, plHistory is ever empty (never true after
// initialGameState, but typed defensively rather than with a non-null
// assertion, per this repo's no-`!` lint rule).
function currentMonthRevenueCents(state: Readonly<GameState>): number {
  const history = selectMonthlyPL(state);
  const open = history[history.length - 1];
  return open ? open.revenueCents : 0;
}

// See DayTraceEntry.operatingNetCents above for what this measures and why
// (capex-timing-immune operating profitability, not balance-sheet value).
function currentMonthOperatingNetCents(state: Readonly<GameState>): number {
  const history = selectMonthlyPL(state);
  const open = history[history.length - 1];
  if (!open) return 0;
  return (
    open.revenueCents + open.drPaymentsCents
    - open.powerCents - open.leasesCents - open.salariesCents
    - open.maintenanceCents - open.repairsCents - open.freightCents - open.contractorCents
  );
}

function firstSiteRepStars(state: Readonly<GameState>): 0 | 1 | 2 | 3 | 4 | 5 {
  const siteId = selectAllSiteIds(state)[0];
  return siteId ? selectRepStars(state, siteId) : 0;
}

function netWorthCents(state: Readonly<GameState>): number {
  let bookValue = 0;
  for (const rackId of Object.keys(state.assets.racks) as RackId[]) {
    bookValue += selectBookValueCents(state, rackId);
  }
  return selectCashCents(state) + bookValue;
}

// Applies a list of actions in order, tolerating (not throwing on) an
// individual action's real, silent no-op rejection (e.g. an unaffordable
// purchase, or — Finding 1, tests/assertions/manifest.md — a tier that
// isn't unlocked) exactly the way a real player's rejected dispatch would:
// state simply doesn't change for that one action, and the loop continues.
function applyAll(state: GameState, actions: readonly Action[]): GameState {
  let next = state;
  for (const action of actions) next = apply(next, action);
  return next;
}

// The core loop (task-I5-brief.md: "loop over tick()/apply() (and catchUp
// for coarse spans) with a policy callback deciding actions each game-day
// from selector reads"). Day 0 is the boot state itself (no catch-up
// needed to reach it) — every subsequent day is reached via exactly one
// catchUp() call spanning `checkinIntervalDays` days, never a per-tick
// loop (keeps the whole suite's runtime budget, task-I5-brief.md: "<3
// min", far under budget: catchUp() event-jumps discrete spans in O(events)
// not O(ticks)).
export function runBotSim(opts: RunBotSimOptions): RunBotSimResult {
  const checkinIntervalDays = opts.checkinIntervalDays ?? 1;
  let state = initialGameState(opts.seed ?? 'bot-sim');
  const trace: DayTraceEntry[] = [];

  let day = 0;
  for (;;) {
    const mutate = opts.scriptedMutations?.[day];
    if (mutate) state = mutate(state);

    const before = state;
    const decided = opts.policy.decide(state, day);
    state = applyAll(state, decided);

    const scripted = opts.scriptedActions?.[day]?.(state) ?? [];
    state = applyAll(state, scripted);

    trace.push({
      day,
      fleetSize: fleetSize(state),
      hires: hireCount(state),
      cashCents: selectCashCents(state),
      netWorthCents: netWorthCents(state),
      cumulativeRevenueCents: currentMonthRevenueCents(state),
      operatingNetCents: currentMonthOperatingNetCents(state),
      repStars: firstSiteRepStars(state),
      events: describeEvents(before, state, [...decided, ...scripted]),
    });

    if (day >= opts.days) break;

    const nextDay = Math.min(day + checkinIntervalDays, opts.days);
    const elapsedSeconds = (nextDay - day) * TICKS_PER_DAY;
    const { state: advanced } = catchUp(state, elapsedSeconds);
    state = advanced;
    day = nextDay;
  }

  return { finalState: state, trace };
}

// Convenience for assertion files that want the minimum cash observed
// across a day range (inclusive), reading straight off the trace instead
// of re-deriving it.
export function minCashCentsInRange(trace: readonly DayTraceEntry[], fromDay: number, toDay: number): number {
  const inRange = trace.filter((entry) => entry.day >= fromDay && entry.day <= toDay);
  return Math.min(...inRange.map((entry) => entry.cashCents));
}

export function traceForDay(trace: readonly DayTraceEntry[], day: number): DayTraceEntry | undefined {
  return trace.find((entry) => entry.day === day);
}

// Revenue earned strictly between two trace entries, derived from the
// cumulative-current-month-revenue delta (valid as long as neither day has
// crossed a month boundary — true for every I5 run, all ≤18 days, well
// inside month 0). Returns null if either day is missing from the trace
// (e.g. a checkinIntervalDays skip) so callers don't silently treat a
// missing sample as zero revenue.
export function revenueBetween(trace: readonly DayTraceEntry[], fromDay: number, toDay: number): number | null {
  const from = traceForDay(trace, fromDay);
  const to = traceForDay(trace, toDay);
  if (!from || !to) return null;
  return to.cumulativeRevenueCents - from.cumulativeRevenueCents;
}
