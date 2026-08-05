// Fleet-wide cash ledger, budget envelopes, P&L, and §5.3 abandonment
// tracking (arch §1.2/§2.9, R11, task-T4.3-brief.md). Real EconomyState +
// the budget.setEnvelope action + the full DomainModule (tick/applyAction/
// applyEvent/advanceContinuous/nextScheduledEventTick) — this task swaps
// stub -> real in reducer.ts's modules registry (own-domain registry-line
// allowance, task-F8-brief.md).
//
// --- Design notes recorded here because they shape several functions below ---
//
// 1. "Live current-month accumulator": `plHistory`'s LAST entry is always
//    the still-open, in-progress month, continuously updated by
//    `creditLiveMonth` every tick/day-boundary; `closeMonth` finalizes it
//    and appends a fresh zeroed entry for the next month. This is what lets
//    a monthly P&L be reconstructed from EconomyState's exact interface
//    (task-T4.3-brief.md) without an extra "current month" field: the
//    array's own length/last-element double as that accumulator.
//    `spendThisMonthCents` (by EnvelopeCategory) separately doubles as the
//    accumulator for the 5 of MonthlyPL's fields that share a name with an
//    envelope category (repairs/maintenance/freight/contractors/salaries);
//    `capex` spend is tracked for the envelope cap but never appears as a
//    MonthlyPL line (capex is capitalized, not expensed — no `capexCents`
//    field exists on MonthlyPL, by design).
// 2. `depreciationCents` has no computable source yet — no domain exposes a
//    depreciation-rate selector (assets.ts only exposes point-in-time book
//    value via `selectBookValueCents`, task-T1.3-brief.md) — it stays 0.
// 3. Room enumeration gap (RESOLVED — T4.3 FOLLOW-UP ROUND, contract-
//    deltas.md): `selectors/topology.ts` originally exposed only
//    `selectStarterRoom(s): Room | null` (global, not per-site), so daily
//    lease postings and forced-abandonment only ever reached the starter
//    room — a real bug once a player leases a second room via `room.lease`
//    (real, UI-reachable in alpha per task-T1.1-brief.md): that second
//    room's lease cost silently never got charged, and it could never be
//    forced-abandoned no matter how deep the cash crisis. Fixed by
//    consuming the additive `selectLeasedRooms(s): Room[]` selector
//    (topology.ts, added for exactly this fix) — fleet-wide, every room
//    with `acquisition === 'leased' && status === 'active'` — in both
//    `dailyLeaseCents` and `applyNegativeCashTracking` below. Only the
//    STARTER room keeps its named 21-day forced-abandonment exemption
//    (design §5.3 names that exemption for the starter room specifically);
//    every other leased room has no such grace period.
// 4. §3.2's offline accrual curve ("full rate first 24h, 50% 24-72h,
//    nothing beyond") is read as applying uniformly to every continuous
//    cash flow this domain accrues (revenue, power cost, lease, salary) —
//    the design text frames it generally ("linear accrual of continuous
//    quantities (cash, wear) between events"), not carved out per line
//    item, and `ctx.offlineRateMultiplier` is already exactly this curve's
//    value at any given tick (online: 1.0 by construction, `makeTickContext`).
// 5. Catch-up boundary off-by-ones (RESOLVED — T4.3 FOLLOW-UP ROUND):
//    catchup.ts's event-jump loop calls the discrete `tick()` with
//    `ctx.tick = toTick − 1` (it advances continuously to `toTick − 1`,
//    THEN calls `tick()`, which reads `ctx.tick` from `state.meta.tick`
//    BEFORE incrementing it to `toTick` — same contract contracts.ts's and
//    workforce.ts's own `nextScheduledEventTick` comments document). Both of
//    this domain's `nextScheduledEventTick` candidates were returned
//    verbatim (`plHistory.length * TICKS_PER_MONTH`,
//    `negativeCashSinceTick + BALANCE.abandonment.negativeCashSeconds`),
//    one tick short of the strict-equality checks (`ctx.tick %
//    TICKS_PER_MONTH === 0`, `elapsed !== negativeCashSeconds`) that
//    actually gate the transitions in `tick()` — so an event-jump landed
//    tick() exactly ONE TICK BEFORE the condition, the strict check missed,
//    nothing fired, and — because the (unfired, unchanged) candidate was
//    now `<= from` on the very next loop iteration — catchup.ts's `t > from
//    ? t : Infinity` filter discards it as stale forever. REAL BUG: an
//    offline 24h-continuous-negative-cash stretch (and, in principle, a
//    month boundary, though TICKS_PER_MONTH's 30-day span exceeds the 72h
//    catch-up cap in practice) could be silently skipped rather than fired,
//    with no error, no retry, and no way to detect it happened short of
//    reading raw state. Fixed by returning both candidates `+ 1` (same
//    convention as contracts.ts/workforce.ts's own due-tick fields).
import { BALANCE } from '../balance';
import type { EnvelopeCategory } from '../domain-types';
import type { DomainModule, TickContext } from '../domain-module';
import type { DomainEvent } from '../domain-events';
import { siteId } from '../ids';
import type { SiteId } from '../ids';
import { TICKS_PER_DAY } from '../sim-time';

export interface BudgetEnvelope {
  shareOfFleetTrailing30dRevenue: number; // 0..1, all categories sum to 1.0 — fleet-wide, not per-site (R11)
  floorCents: number; // display/cache of the last-recomputed floor — selectEffectiveEnvelopeCap derives its own, live (arch §2.9)
}

export interface MonthlyPL {
  monthIndex: number;
  revenueCents: number;
  powerCents: number;
  leasesCents: number;
  salariesCents: number;
  maintenanceCents: number;
  repairsCents: number;
  freightCents: number;
  contractorCents: number;
  depreciationCents: number;
  drPaymentsCents: number; // Beta B0.2: §3.4 demand-response payment income
}

export interface EconomyState {
  cashCents: number; // single fleet-wide ledger — no per-site cash split
  envelopes: Record<EnvelopeCategory, BudgetEnvelope>;
  trailing30dRevenueCents: number; // fleet-wide sum, recomputed monthly (§5.4)
  plHistory: MonthlyPL[]; // rolling 100 + lifetime stats (§5.5) — retentionPolicy is a later task; last entry is always the open month, see note 1 above
  negativeCashSinceTick: number | null; // §5.3 interval tracking
  spendThisMonthCents: Record<EnvelopeCategory, number>;
}

export interface EconomyAction {
  kind: 'budget.setEnvelope';
  shares: Record<EnvelopeCategory, number>; // must sum to 1.0
}

const ENVELOPE_CATEGORIES: readonly EnvelopeCategory[] = ['repairs', 'maintenance', 'freight', 'contractors', 'capex', 'salaries'];

// Economy-local business-calendar constant — sim-time.ts only defines
// TICKS_PER_DAY (a general primitive); "a month is 30 days" is specific to
// this domain's P&L/envelope cadence (design §5.4: "trailing 30-day
// revenue", "monthly P&L"), not a sim-wide concept.
export const TICKS_PER_MONTH = 30 * TICKS_PER_DAY;

// Default fleet-wide budget allocation (task-T4.3-brief.md decision — design
// §5.4 specifies shares must sum to 100% but leaves the *default* split
// unspecified; `budget.setEnvelope` lets the player reallocate at will).
// Weighted toward capex/salaries, the two categories that dominate early-
// fleet spend per §5.1's pacing curve.
const DEFAULT_ENVELOPE_SHARES: Record<EnvelopeCategory, number> = {
  repairs: 0.15,
  maintenance: 0.1,
  freight: 0.05,
  contractors: 0.1,
  capex: 0.35,
  salaries: 0.25,
};

// §5.4: "Each category's effective cap is max(share × trailing30dRevenue,
// categoryFloor) — floors seeded at $1k for all categories except
// repairs/maintenance", whose floor is `max($3k, top-tier repair cost)`.
// Exported so selectors/economy.ts can share this exact formula rather than
// re-deriving it (arch §2.9's own pseudocode reads `s.economy.envelopes`
// directly; this domain file's reducer only ever has its own in-progress
// local slice, not a full GameState, so it calls this pure function with
// pre-fetched values instead of the selector).
export function computeEffectiveEnvelopeCapCents(
  envelope: BudgetEnvelope,
  trailing30dRevenueCents: number,
  category: EnvelopeCategory,
  highestTopTierRepairCostCents: number,
): number {
  const floorCents = repairFloorFor(category, highestTopTierRepairCostCents);
  return Math.max(envelope.shareOfFleetTrailing30dRevenue * trailing30dRevenueCents, floorCents);
}

function repairFloorFor(category: EnvelopeCategory, highestTopTierRepairCostCents: number): number {
  return category === 'repairs' || category === 'maintenance'
    ? Math.max(BALANCE.envelopes.repairsFloorCents, highestTopTierRepairCostCents)
    : BALANCE.envelopes.floorCents;
}

function initialEnvelopes(): Record<EnvelopeCategory, BudgetEnvelope> {
  const envelopes = {} as Record<EnvelopeCategory, BudgetEnvelope>;
  for (const category of ENVELOPE_CATEGORIES) {
    envelopes[category] = {
      shareOfFleetTrailing30dRevenue: DEFAULT_ENVELOPE_SHARES[category],
      floorCents: repairFloorFor(category, 0), // no racks owned yet at game start
    };
  }
  return envelopes;
}

function zeroedByCategory(): Record<EnvelopeCategory, number> {
  const zeroed = {} as Record<EnvelopeCategory, number>;
  for (const category of ENVELOPE_CATEGORIES) zeroed[category] = 0;
  return zeroed;
}

function zeroedMonth(monthIndex: number): MonthlyPL {
  return {
    monthIndex,
    revenueCents: 0,
    powerCents: 0,
    leasesCents: 0,
    salariesCents: 0,
    maintenanceCents: 0,
    repairsCents: 0,
    freightCents: 0,
    contractorCents: 0,
    depreciationCents: 0,
    drPaymentsCents: 0,
  };
}

export function initialEconomyState(): EconomyState {
  return {
    cashCents: BALANCE.startingCashCents,
    envelopes: initialEnvelopes(),
    trailing30dRevenueCents: 0,
    plHistory: [zeroedMonth(0)],
    negativeCashSinceTick: null,
    spendThisMonthCents: zeroedByCategory(),
  };
}

// Sentinel used only when no site exists yet to attribute a fleet-wide
// budget-breach incident to (shouldn't occur in practice — alpha always has
// site PDX-1 from game start, design §9.1) — keeps the function total
// without a non-null assertion or a thrown invariant-violation.
const FLEET_WIDE_SITE_ID = siteId('fleet-wide');

function primarySiteId(ctx: TickContext): SiteId {
  return ctx.selectors.topology.selectAllSiteIds(ctx.prevState)[0] ?? FLEET_WIDE_SITE_ID;
}

// §5.1 revenue formula: drawShare_MW × $80/MWh × multiplier(archetype,
// tier, anchorBonus) / 3600 (1 tick = 1 second, balance.ts's rate is
// per-hour) — summed over every currently active, unsuspended placement.
function tickRevenueCents(ctx: TickContext): number {
  let total = 0;
  for (const placement of ctx.selectors.contracts.selectActivePlacements(ctx.prevState)) {
    if (placement.suspended) continue;
    const drawMW = ctx.selectors.contracts.selectPlacementDrawMW(ctx.prevState, placement.id, ctx.tick);
    const multiplier = ctx.selectors.contracts.selectRevenueMultiplier(ctx.prevState, placement.contractId);
    total += (drawMW * BALANCE.powerRateCentsPerMWh * multiplier) / 3600;
  }
  return total;
}

// FIXED (task-B4.4-brief.md "Added scope" — B2.1 review finding): this used
// to independently recompute power cost as `totalSiteDrawMW *
// BALANCE.powerRateCentsPerMWh / 3600` — the FLAT alpha rate, oblivious to
// §3.4 time-of-day pricing (task-B2.1-brief.md) and demand-response
// curtailment (task-B2.2-brief.md), so the player's cash silently ignored
// both.
//
// FIX ROUND 1 (review finding, adjudicated fix-now): the first version of
// this fix routed the LIVE tick() case through
// selectors/power.ts's selectExactPowerCostCentsForRange (a 1-tick range) —
// correct for band/DR-awareness, but that selector deliberately omits the
// surge multiplier (a jump-path simplification power.ts's own
// advanceContinuous already accepted, and this task's Part 2 extended to
// the range-based side on purpose) — which silently DROPPED surge from the
// live path too, where surge genuinely fires tick-by-tick (SURGE_MULTIPLIER
// 1.15x for 5 ticks after a placement starts/restarts drawing,
// task-T2.2-brief.md). Fixed by reverting to the pre-Part-2 shape for the
// live case specifically: sum the REAL, already-computed
// selectSiteDraw (power's own rowDraw/facilityDraw — surge, DR curtailment,
// and breaker-trip all already baked in by power.tick()'s own pass this
// same reducer round, one-tick-lagged via ctx.prevState same as every other
// cross-domain read here) and apply the correct band-aware rate for
// ctx.tick via selectCurrentRateCentsPerMWh (task-B2.1-brief.md's own
// frozen selector) instead of the flat rate. This keeps
// advanceContinuous() below (the jump path) byte-identical — it still
// consumes selectExactPowerCostCentsForRange exactly as Part 2 shipped it,
// including the deliberate, jump-path-only surge omission.
function tickPowerCostMW(ctx: TickContext): number {
  let totalMW = 0;
  for (const site of ctx.selectors.topology.selectAllSiteIds(ctx.prevState)) {
    totalMW += ctx.selectors.power.selectSiteDraw(ctx.prevState, site);
  }
  return totalMW;
}

function tickPowerCostCents(ctx: TickContext): number {
  const rate = ctx.selectors.power.selectCurrentRateCentsPerMWh(ctx.prevState, ctx.tick);
  return (tickPowerCostMW(ctx) * rate) / 3600;
}

// Note 3 (file header, RESOLVED): every active leased room, fleet-wide —
// not just the starter room.
function dailyLeaseCents(ctx: TickContext): number {
  let total = 0;
  for (const room of ctx.selectors.topology.selectLeasedRooms(ctx.prevState)) {
    total += room.leasePerDayCents;
  }
  return total;
}

// FIXED (task-B4.4-brief.md, coordinator-assigned scope addendum): this
// used to sum ONLY the founder (via selectFounder, whose own
// salaryPerDayCents is 0 by design, task-T3.1-brief.md) — correct in alpha's
// founder-only-labor world, but a real gap once staff.hire (B3.2, real in
// this checkout) lets the player hire technicians/electricians/PMs who each
// carry their own real salaryPerDayCents: hired staff drew a full salary in
// workforce's own state but were never actually billed against cash. Fixed
// by summing selectAllStaff's full fleet-wide roster (additive,
// selectors/workforce.ts) instead — the founder is just one more roster
// entry today (salaryPerDayCents 0), so this is exactly the founder-only
// total in alpha and the correct fleet total once other roles are hired.
// selectAllStaff returns [] (not a throw) for a brand-new, founder-less
// GameState, so no try/catch is needed here anymore.
function dailySalaryCents(ctx: TickContext): number {
  let total = 0;
  for (const member of ctx.selectors.workforce.selectAllStaff(ctx.prevState)) {
    total += member.salaryPerDayCents;
  }
  return total;
}

interface MonthDelta {
  revenueCents?: number;
  powerCents?: number;
  leasesCents?: number;
  drPaymentsCents?: number;
}

// Adds to the open (last) plHistory entry — see note 1 (file header).
// salariesCents is deliberately NOT tracked here: it's sourced from
// spendThisMonthCents.salaries at closeMonth time instead (the same single
// running total also used for the salaries envelope cap check) — tracking
// it in both places would double-count the same daily postings.
function creditLiveMonth(state: EconomyState, delta: MonthDelta): EconomyState {
  const idx = state.plHistory.length - 1;
  const current = state.plHistory[idx];
  if (!current) return state; // defensive; initialEconomyState always seeds one entry
  const updated: MonthlyPL = {
    ...current,
    revenueCents: current.revenueCents + (delta.revenueCents ?? 0),
    powerCents: current.powerCents + (delta.powerCents ?? 0),
    leasesCents: current.leasesCents + (delta.leasesCents ?? 0),
    drPaymentsCents: current.drPaymentsCents + (delta.drPaymentsCents ?? 0),
  };
  const plHistory = [...state.plHistory];
  plHistory[idx] = updated;
  return { ...state, plHistory };
}

// §5.3: 24h-continuous-negative-cash tracked as an interval, not per-tick
// sampling — a broken streak (cash recovers) resets negativeCashSinceTick.
// Fires forced abandonment on the EXACT tick the interval crosses the
// threshold (never re-fires on later ticks of the same still-negative
// streak — tick() always advances by exactly 1, so an equality check is
// sufficient and avoids repeat-emitting the same abandonment every tick).
function applyNegativeCashTracking(state: EconomyState, ctx: TickContext): { state: EconomyState; events: DomainEvent[] } {
  if (state.cashCents >= 0) {
    if (state.negativeCashSinceTick === null) return { state, events: [] };
    return { state: { ...state, negativeCashSinceTick: null }, events: [] };
  }

  const since = state.negativeCashSinceTick ?? ctx.tick;
  const next: EconomyState = state.negativeCashSinceTick === since ? state : { ...state, negativeCashSinceTick: since };
  const elapsed = ctx.tick - since;

  if (elapsed !== BALANCE.abandonment.negativeCashSeconds) {
    return { state: next, events: [] };
  }

  // Note 3 (file header, RESOLVED): forced abandonment hits every active
  // leased room fleet-wide, not just the starter room — only the starter
  // room keeps its named 21-day exemption.
  const events: DomainEvent[] = [];
  for (const room of ctx.selectors.topology.selectLeasedRooms(ctx.prevState)) {
    // §5.3: the starter room is exempt from forced abandonment for the
    // first 21 in-game days — absolute game age (ctx.tick from game start),
    // not the streak's own age. No other leased room has this exemption.
    if (room.isStarterRoom && ctx.tick < BALANCE.abandonment.starterRoomExemptDays * TICKS_PER_DAY) continue;

    events.push({ kind: 'topology.roomAbandonForced', roomId: room.id });
    // No dedicated IncidentKind exists for forced abandonment
    // (domain-types.ts's IncidentKind is a Foundation-owned, non-additive
    // enum outside this task's file list) — 'budget.breach' is the
    // closest real match (abandonment is fundamentally a sustained
    // budget/cash crisis outcome); flagged in task-T4.3-report.md.
    events.push({
      kind: 'incident.recorded',
      siteId: room.siteId,
      incidentKind: 'budget.breach',
      severity: 'breach',
      refId: room.id,
      atTick: ctx.tick,
    });
  }

  return { state: next, events };
}

function closeMonth(state: EconomyState, ctx: TickContext): EconomyState {
  const closedIdx = state.plHistory.length - 1;
  const closed = state.plHistory[closedIdx];
  if (!closed) return state;

  const finalized: MonthlyPL = {
    ...closed,
    maintenanceCents: state.spendThisMonthCents.maintenance,
    repairsCents: state.spendThisMonthCents.repairs,
    freightCents: state.spendThisMonthCents.freight,
    contractorCents: state.spendThisMonthCents.contractors,
    salariesCents: state.spendThisMonthCents.salaries,
  };

  const highestTopTierRepairCostCents = ctx.selectors.assets.selectHighestTopTierRepairCostCents(ctx.prevState);
  const envelopes = { ...state.envelopes };
  for (const category of ENVELOPE_CATEGORIES) {
    envelopes[category] = { ...envelopes[category], floorCents: repairFloorFor(category, highestTopTierRepairCostCents) };
  }

  const plHistory = [...state.plHistory];
  plHistory[closedIdx] = finalized;
  plHistory.push(zeroedMonth(closedIdx + 1));

  return {
    ...state,
    plHistory,
    trailing30dRevenueCents: finalized.revenueCents,
    envelopes,
    spendThisMonthCents: zeroedByCategory(),
  };
}

export const economyRealModule: DomainModule<EconomyState> = {
  initial: initialEconomyState,

  tick(state, ctx) {
    const events: DomainEvent[] = [];
    const rate = ctx.offlineRateMultiplier;
    let next = state;

    // Guarded on non-zero so a tick with nothing to accrue (e.g. an
    // all-empty fixture) returns the exact same state reference rather than
    // a new-but-deep-equal object — same reference-identity discipline
    // verdigris's real tick() already established (reducer.skeleton.test.ts).
    const revenueCents = Math.round(tickRevenueCents(ctx) * rate);
    const powerCostCents = Math.round(tickPowerCostCents(ctx) * rate);
    if (revenueCents !== 0 || powerCostCents !== 0) {
      next = creditLiveMonth(next, { revenueCents, powerCents: powerCostCents });
      next = { ...next, cashCents: next.cashCents + revenueCents - powerCostCents };
    }

    if (ctx.tick > 0 && ctx.tick % TICKS_PER_DAY === 0) {
      const leaseCents = Math.round(dailyLeaseCents(ctx) * rate);
      const salaryCents = Math.round(dailySalaryCents(ctx) * rate);
      if (leaseCents !== 0 || salaryCents !== 0) {
        next = creditLiveMonth(next, { leasesCents: leaseCents });
        next = {
          ...next,
          cashCents: next.cashCents - leaseCents - salaryCents,
          spendThisMonthCents: { ...next.spendThisMonthCents, salaries: next.spendThisMonthCents.salaries + salaryCents },
        };
      }
    }

    const tracked = applyNegativeCashTracking(next, ctx);
    next = tracked.state;
    events.push(...tracked.events);

    if (ctx.tick > 0 && ctx.tick % TICKS_PER_MONTH === 0) {
      next = closeMonth(next, ctx);
    }

    return { state: next, events };
  },

  applyAction(state, action, _ctx) {
    if (action.kind !== 'budget.setEnvelope') return { state, events: [] };

    const sum = ENVELOPE_CATEGORIES.reduce((total, category) => total + action.shares[category], 0);
    if (Math.abs(sum - 1.0) > 1e-9) return { state, events: [] }; // rejected — must sum to 1.0

    const envelopes = { ...state.envelopes };
    for (const category of ENVELOPE_CATEGORIES) {
      envelopes[category] = { ...envelopes[category], shareOfFleetTrailing30dRevenue: action.shares[category] };
    }
    return { state: { ...state, envelopes }, events: [] };
  },

  applyEvent(state, event, ctx) {
    // Beta B0.2 DR-payment scaffold (§3.4): pure income, always authorized —
    // same creditLiveMonth pattern tick()'s revenue posting uses, but on its
    // own dedicated MonthlyPL.drPaymentsCents line rather than revenueCents,
    // and with no envelope/cap semantics (this isn't a spend request).
    if (event.kind === 'economy.drPaymentEarned') {
      const next = creditLiveMonth(state, { drPaymentsCents: event.amountCents });
      return { state: { ...next, cashCents: next.cashCents + event.amountCents }, events: [] };
    }

    // 1.0 C0.2 refund scaffold (Beta debt): the inverse of
    // economy.spendRequested's own posting just below — cash INCREASES by
    // amountCents (never negative for a refund, unlike spendRequested's
    // dual-purpose amountCents), spendThisMonthCents[category] DECREASES by
    // the same amount, floored at 0 (recorded decision, this file's
    // domain-events.ts EconomySpendRefundedEvent doc comment has the full
    // cross-month reasoning). No envelope/cap semantics and no emitted
    // events — same shape as economy.drPaymentEarned above, since a refund
    // is unconditional income too, just attributed to an existing category
    // rather than a dedicated P&L line.
    if (event.kind === 'economy.spendRefunded') {
      const { category, amountCents } = event;
      const spentSoFar = state.spendThisMonthCents[category];
      return {
        state: {
          ...state,
          cashCents: state.cashCents + amountCents,
          spendThisMonthCents: { ...state.spendThisMonthCents, [category]: Math.max(0, spentSoFar - amountCents) },
        },
        events: [],
      };
    }

    if (event.kind !== 'economy.spendRequested') return { state, events: [] };
    const { category, amountCents, refId } = event;

    // Credits (e.g. assets' rack.resell book-value proceeds, task-T1.4)
    // carry a negative amountCents — always authorized, cash increases by
    // the credit's magnitude, never counted into spendThisMonthCents, never
    // a budget.breach (recorded T4.3 dispatch addendum: caps bound
    // spending, not income).
    if (amountCents < 0) {
      return {
        state: { ...state, cashCents: state.cashCents + Math.abs(amountCents) },
        events: [{ kind: 'economy.spendAuthorized', category, amountCents, refId }],
      };
    }

    const highestTopTierRepairCostCents = ctx.selectors.assets.selectHighestTopTierRepairCostCents(ctx.prevState);
    const cap = computeEffectiveEnvelopeCapCents(state.envelopes[category], state.trailing30dRevenueCents, category, highestTopTierRepairCostCents);
    const spentSoFar = state.spendThisMonthCents[category];
    const wouldBreach = spentSoFar + amountCents > cap;

    const breachIncident: DomainEvent = {
      kind: 'incident.recorded',
      siteId: primarySiteId(ctx),
      incidentKind: 'budget.breach',
      severity: 'breach',
      refId,
      atTick: ctx.tick,
    };

    // Offline/automated: hard ceiling — reject outright, no ledger change
    // (design §5.4: "For all automated or offline spending ... they are
    // hard ceilings — spend simply cannot cross them, regardless of
    // urgency"). Online: always authorized — a breach just becomes visible
    // via selectEnvelopeBreached ("Online, they alert — decision support").
    if (wouldBreach && ctx.isCatchUp) {
      return { state, events: [{ kind: 'economy.spendRejected', category, amountCents, refId }, breachIncident] };
    }

    const next: EconomyState = {
      ...state,
      cashCents: state.cashCents - amountCents,
      spendThisMonthCents: { ...state.spendThisMonthCents, [category]: spentSoFar + amountCents },
    };
    const events: DomainEvent[] = [{ kind: 'economy.spendAuthorized', category, amountCents, refId }];
    if (wouldBreach) events.push(breachIncident);
    return { state: next, events };
  },

  // Note 4 (file header) on offlineRateMultiplier scaling; note 3 on the
  // room-enumeration gap (lease charges); day-boundary lease/salary charges
  // are folded in as an exact count of boundaries crossed (see
  // daysCrossedIn below) rather than requiring per-tick stepping.
  //
  // task-I2-report.md finding, fixed here (trivial + obvious — mirrors
  // tick()'s own creditLiveMonth calls line-for-line): this function
  // previously updated cashCents (and spendThisMonthCents.salaries) but
  // never called creditLiveMonth, so a catch-up span that went through
  // advanceContinuous rather than tick() moved cash without ever recording
  // *why* in plHistory's open month — selectMonthlyPL would silently
  // under-report revenue/power/leases for any offline-jumped period. Same
  // reference-identity-when-unchanged discipline as tick()'s own guard.
  advanceContinuous(state, fromTick, toTick, ctx) {
    if (toTick <= fromTick) return state;
    const rate = ctx.offlineRateMultiplier;
    let next = state;

    const revenueCents = Math.round(exactRevenueCentsOverRange(ctx, fromTick, toTick) * rate);
    // FIXED (task-B4.4-brief.md "Added scope"): was `tickPowerCostMW(ctx) *
    // elapsedTicks * BALANCE.powerRateCentsPerMWh / 3600` — a flat-rate,
    // constant-draw approximation that ignored §3.4 time-of-day pricing
    // entirely (and would have under/over-billed even at a flat rate, since
    // real per-tick draw isn't constant across a jump). Replaced with the
    // same exact, band-aware, DR-aware selector tick()'s own
    // tickPowerCostCents now uses (selectors/power.ts's
    // selectExactPowerCostCentsForRange), called with the full [fromTick,
    // toTick) range instead of a 1-tick one — same formula, so a bulk jump
    // and many fine ticks agree by construction.
    const powerCostCents = Math.round(ctx.selectors.power.selectExactPowerCostCentsForRange(ctx.prevState, fromTick, toTick) * rate);
    if (revenueCents !== 0 || powerCostCents !== 0) {
      next = creditLiveMonth(next, { revenueCents, powerCents: powerCostCents });
    }
    next = { ...next, cashCents: next.cashCents + revenueCents - powerCostCents };

    const daysCrossed = daysCrossedIn(fromTick, toTick);
    if (daysCrossed > 0) {
      const leaseCents = Math.round(dailyLeaseCents(ctx) * daysCrossed * rate);
      const salaryCents = Math.round(dailySalaryCents(ctx) * daysCrossed * rate);
      if (leaseCents !== 0) {
        next = creditLiveMonth(next, { leasesCents: leaseCents });
      }
      next = {
        ...next,
        cashCents: next.cashCents - leaseCents - salaryCents,
        spendThisMonthCents: { ...next.spendThisMonthCents, salaries: next.spendThisMonthCents.salaries + salaryCents },
      };
    }

    // Best-effort negative-cash-streak bookkeeping — see file header: exact
    // crossing-point detection within a bulk-jumped range would require
    // sub-range simulation (defeating advanceContinuous's purpose).
    // Approximates the crossing as having started at fromTick (the
    // beginning of this jumped segment) when it wasn't already tracked.
    // advanceContinuous cannot emit events (DomainModule return type is a
    // bare S) — the catch-up scheduler is expected to bound each call's
    // span using nextScheduledEventTick and call tick() at that exact
    // boundary for abandonment to actually fire.
    if (next.cashCents < 0) {
      next = { ...next, negativeCashSinceTick: next.negativeCashSinceTick ?? fromTick };
    } else {
      next = { ...next, negativeCashSinceTick: null };
    }

    return next;
  },

  // ADDED (1.0 C0.2, "scaffold B"): a day-boundary candidate, closing the
  // T4.3-era gap this comment used to document (see task-T4.3-report.md and
  // the git history of this comment for the prior reasoning) — derived
  // straight from `now` (task-BI0's own widened signature already makes
  // this possible with no stored anchor field: `nextDayBoundaryAfter(now)`
  // is the smallest multiple of TICKS_PER_DAY strictly greater than `now`,
  // same "+1" convention as the other two candidates below). This makes the
  // event-jump loop actually STOP at every daily salary/lease posting
  // during offline catch-up, rather than relying solely on
  // advanceContinuous's own daysCrossedIn folding (which still exists and
  // still matters — see below).
  //
  // Interaction with daysCrossedIn (IMPORTANT, read before touching either):
  // catchup.ts's "due" branch always calls `advanceContinuousAll(fromTick,
  // toTick - 1)` immediately followed by a discrete `tick()` whose
  // `ctx.tick` is that SAME `toTick - 1` — so whenever a candidate's real
  // firing tick is itself a day boundary (guaranteed for month-boundary,
  // now also true for this new candidate whenever it wins), daysCrossedIn
  // must NOT also fold that same boundary, or the daily charge posts
  // twice. daysCrossedIn is exclusive of its own `toTick` for exactly this
  // reason (see its own doc comment) — verified against a real catchUp()
  // spanning a month boundary with an active leased room, which charged 2x
  // before that fix (task-C0.2-report.md).
  //
  // KNOWN RESIDUAL GAP (documented, not fixed here — same "best-effort"
  // tolerance this file already accepts for negative-cash tracking across a
  // bulk jump, file header note 4): when this candidate's real firing tick
  // coincides EXACTLY with catchup.ts's own bucket edge/72h cap/remaining-
  // budget cutoff (`noEventSpanEnd`), the event-jump loop's `>` comparison
  // treats it as "nothing due within this span" and drains continuously up
  // to (but excluding, per the fix above) that tick — that one day's charge
  // is then never independently owned by either call and is skipped for
  // this catch-up (never double-charged, occasionally under-charged by one
  // day in this narrow coincidence). Fixing this generally requires
  // catchup.ts to compare a candidate's real firing tick rather than its
  // "+1"'d form against `noEventSpanEnd`, which regressed several OTHER
  // domains' exact-boundary invariants (72h cap overshoot, exact-awaySeconds
  // tests) when tried — out of this task's scope; flagged in
  // task-C0.2-report.md for a dedicated follow-up.
  // Note 5 (file header, RESOLVED): both candidates are the tick BEFORE the
  // one tick() actually gets called at during an event-jump (catchup.ts
  // calls tick() with ctx.tick = toTick − 1) — returned + 1 so toTick − 1
  // lands exactly on the strict-equality condition tick() checks, matching
  // contracts.ts's/workforce.ts's own due-tick convention for the identical
  // reason.
  // task-BI0: `now` widening — both candidates below already carry their
  // own "+1" (see this function's own header comment: the boundary is
  // returned +1'd so catchup.ts's toTick-1 lands exactly on the strict-
  // equality condition tick() checks), so they're directly comparable to
  // `now` — filtered to `> now` before the min, so a stale one can never
  // mask the other still-live candidate.
  nextScheduledEventTick(state, now) {
    const candidates: number[] = [state.plHistory.length * TICKS_PER_MONTH + 1, nextDayBoundaryAfter(now) + 1];
    if (state.negativeCashSinceTick !== null) {
      candidates.push(state.negativeCashSinceTick + BALANCE.abandonment.negativeCashSeconds + 1);
    }
    const live = candidates.filter((c) => c > now);
    return live.length > 0 ? Math.min(...live) : null;
  },

  // global-constraints.md save-migration mechanism: v1 -> v2 (Beta B0.2)
  // fills the new required MonthlyPL.drPaymentsCents field with 0 on every
  // plHistory entry — both already-closed months and the still-open live
  // month (plHistory's last entry doubles as that accumulator, see file
  // header note 1), since a v1 save predates the DR-payment scaffold and
  // never posted anything to that line.
  migrations: {
    1: (prev: unknown): EconomyState => {
      const v1 = prev as Omit<EconomyState, 'plHistory'> & { plHistory: Omit<MonthlyPL, 'drPaymentsCents'>[] };
      return {
        ...v1,
        plHistory: v1.plHistory.map((month) => ({ ...month, drPaymentsCents: 0 })),
      };
    },
  },
};

// exactRevenueCentsOverRange's shared cycle length (T4.3 FOLLOW-UP ROUND,
// contract-deltas.md): was hardcoded `60` — correct today only because both
// of BALANCE's archetype pattern arrays (selectors/contracts.ts's
// patternFor: inference, batch) happen to share that length, silently
// fragile the moment they don't. Derived from patterns.inference instead,
// with a loud dev-time assertion that patterns.batch really does match it —
// this only ever runs once at module load (a balance.ts content edit, not a
// runtime user path), so throwing here is safe and correct: it fails fast
// in CI/dev rather than silently miscomputing revenue for a mixed-archetype
// fleet in production.
const PATTERN_CYCLE_LENGTH = BALANCE.patterns.inference.length;
if (BALANCE.patterns.batch.length !== PATTERN_CYCLE_LENGTH) {
  throw new Error(
    `economy.ts: BALANCE.patterns.batch.length (${String(BALANCE.patterns.batch.length)}) !== ` +
      `BALANCE.patterns.inference.length (${String(PATTERN_CYCLE_LENGTH)}) — exactRevenueCentsOverRange's ` +
      'shared-cycle-length assumption is broken; every archetype pattern array must be the same length ' +
      "for this domain's per-cycle math to stay exact across a mixed-archetype fleet",
  );
}

// Exact per-placement revenue over [fromTick, toTick), using the pattern's
// PATTERN_CYCLE_LENGTH-tick periodicity: one representative cycle gives the
// exact per-cycle total, then `fullCycles × cycleTotal + remainder` is exact
// for any range length — never averaged (design §3.2).
function exactRevenueCentsOverRange(ctx: TickContext, fromTick: number, toTick: number): number {
  let total = 0;
  for (const placement of ctx.selectors.contracts.selectActivePlacements(ctx.prevState)) {
    if (placement.suspended) continue;
    const multiplier = ctx.selectors.contracts.selectRevenueMultiplier(ctx.prevState, placement.contractId);
    const rateFactor = (BALANCE.powerRateCentsPerMWh * multiplier) / 3600;

    let cycleTotalMW = 0;
    for (let i = 0; i < PATTERN_CYCLE_LENGTH; i++) {
      cycleTotalMW += ctx.selectors.contracts.selectPlacementDrawMW(ctx.prevState, placement.id, fromTick + i);
    }

    const span = toTick - fromTick;
    const fullCycles = Math.floor(span / PATTERN_CYCLE_LENGTH);
    const remainder = span % PATTERN_CYCLE_LENGTH;
    let remainderMW = 0;
    for (let i = 0; i < remainder; i++) {
      remainderMW += ctx.selectors.contracts.selectPlacementDrawMW(ctx.prevState, placement.id, fromTick + i);
    }

    total += (fullCycles * cycleTotalMW + remainderMW) * rateFactor;
  }
  return total;
}

// Count of TICKS_PER_DAY multiples in [fromTick, toTick) — exclusive of
// BOTH ends (1.0 C0.2 fix, see below), matching exactRevenueCentsOverRange's
// own `[fromTick, toTick)` convention just above rather than the inclusive-
// of-toTick convention this used to document.
//
// FIXED (1.0 C0.2, discovered while wiring nextScheduledEventTick's new
// day-boundary candidate — scaffold B): the OLD inclusive-of-toTick formula
// (`floor(toTick/D) - floor(fromTick/D)`) double-charges lease/salary
// whenever catchup.ts's event-jump loop's "due" branch fires for a
// candidate whose real firing tick IS itself a day boundary — true of
// EVERY month-boundary jump (30 days is always day-aligned) even before
// this task, and would become true of nearly every jump once a dedicated
// day-boundary candidate exists (this task). The due branch always calls
// `advanceContinuousAll(s, fromTick, toTick - 1, ...)` immediately followed
// by a discrete `tick()` call whose `ctx.tick` is exactly that same
// `toTick - 1` — so whichever tick the due branch's continuous call ends
// on is ALSO the exact tick the following discrete tick() processes.
// Revenue/power already avoid this because exactRevenueCentsOverRange is
// exclusive of its own `toTick` (the discrete tick() call computes that
// tick's revenue/power itself, via tickRevenueCents/tickPowerCostCents,
// with no overlap) — daysCrossedIn was the one holdout using the opposite
// (right-inclusive) convention, verified by a throwaway reproduction: a
// real catchUp() spanning a month boundary with an active leased room
// charged 2x the correct lease amount before this fix (task-C0.2-report.md).
// Left-exclusive stays: a boundary exactly at fromTick was already charged
// by whichever call produced that fromTick (chain continuity — each call's
// toTick becomes the next call's fromTick, so both ends being exclusive
// keeps every real boundary tick counted by AT MOST one call in the chain,
// with no double-count). The one remaining gap — a boundary landing exactly
// on catchup.ts's own bucket-edge/72h-cap/budget cutoff, where no call ever
// owns it — is the documented, accepted residual (nextScheduledEventTick's
// own "KNOWN RESIDUAL GAP" comment above has the full reasoning for why
// fixing catchup.ts's side of this turned out to be out of scope).
function daysCrossedIn(fromTick: number, toTick: number): number {
  if (toTick <= fromTick) return 0;
  return Math.floor((toTick - 1) / TICKS_PER_DAY) - Math.floor(fromTick / TICKS_PER_DAY);
}

// Smallest multiple of TICKS_PER_DAY strictly greater than `now` — the raw
// (not yet "+1"'d) day boundary nextScheduledEventTick's new candidate is
// built from. `now` itself may or may not already be a multiple; either way
// this returns the NEXT one, never `now` itself (tick()'s own day-boundary
// condition already gates `ctx.tick > 0`, so there's no tick-0 edge case to
// special-case here either — the smallest possible return value is
// TICKS_PER_DAY itself, when now is anywhere in [0, TICKS_PER_DAY)).
function nextDayBoundaryAfter(now: number): number {
  return (Math.floor(now / TICKS_PER_DAY) + 1) * TICKS_PER_DAY;
}
