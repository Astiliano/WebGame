// Rack/AssetEvent/CoolingUnit/Tool entity registry (arch §1.2,
// task-T1.3-brief.md interfaces; task-T1.4-brief.md real reducer). Real
// interfaces, the 4-variant AssetsAction, and the real DomainModule (tick/
// applyAction/applyEvent/nextScheduledEventTick/advanceContinuous/
// retentionPolicy) — this task swaps stub -> real in reducer.ts's modules
// registry (own-domain registry-line allowance, task-F8-brief.md).
import { BALANCE } from '../balance';
import type { DomainEvent } from '../domain-events';
import type { DomainModule, TickContext } from '../domain-module';
import type { HardwareTier } from '../domain-types';
import type { CoolingUnitId, RackId, RoomId, SiteId, SlotId, ToolId } from '../ids';
import { coolingUnitId, rackId, toolId } from '../ids';
import { logger } from '../log';

// Beta B1.1 recorded decision (design §3.6, extends alpha's affordability-
// not-mechanism ruling): all four tiers are PURCHASABLE from Beta start —
// new-game.ts seeds unlockedTiers to this exact array, and the v1->v2
// migration below widens any pre-Beta save to it too. Also doubles as the
// tier ORDER selectSuperseded/selectTierSuperseded (selectors/assets.ts)
// walk to decide which tiers a fired generation launch supersedes.
export const ALL_HARDWARE_TIERS: HardwareTier[] = ['AC1', 'G1', 'G2', 'L1'];

// Local mirror of selectors/assets.ts's selectTierSuperseded — same rule (a
// tier is superseded once a LATER tier's generation launch has fired),
// duplicated here rather than imported because it needs zero cross-domain
// state: state.generationLaunches.fired already lives on THIS domain's own
// AssetsState, so no ctx.selectors/ctx.prevState hop is needed or
// appropriate (arch's cross-domain read path is for OTHER domains' state,
// not a roundabout way to read your own). Used by applyRackResell (below)
// so a resold rack's credit prices at the same rate the ledger displays
// (B6.3 finding: applyRackResell previously always used bookValue.currentGen,
// even for an already-superseded tier — see this file's rack.resell tests).
function isTierSuperseded(state: Pick<AssetsState, 'generationLaunches'>, tier: HardwareTier): boolean {
  const tierIndex = ALL_HARDWARE_TIERS.indexOf(tier);
  return state.generationLaunches.fired.some((firedTier) => ALL_HARDWARE_TIERS.indexOf(firedTier) > tierIndex);
}

export interface AssetEvent {
  atTick: number;
  kind: 'installed' | 'failed' | 'repaired' | 'maintained' | 'moved' | 'resold';
}

export interface Rack {
  id: RackId;
  tier: HardwareTier;
  condition: number; // 0..100
  ageTicks: number;
  purchaseCents: number;
  purchasedAtTick: number;
  location: { kind: 'slot'; slotId: SlotId } | { kind: 'storage'; siteId: SiteId };
  online: boolean; // false while failed / being moved / uninstalled
  scheduledFailure: { dueTick: number; warnAtTick: number } | null; // §3.8 Signals warning window
  history: AssetEvent[]; // rolling 50 (retentionPolicy)
}

// cooling fails like any asset (design §3.5/§3.8)
export interface CoolingUnit {
  id: CoolingUnitId;
  roomId: RoomId;
  floorPosition: number;
  ratingMW: number;
  condition: number;
  online: boolean;
  scheduledFailure: { dueTick: number; warnAtTick: number } | null;
  history: AssetEvent[];
}

// Beta B1.2 (design §4.1): the catalog key (BALANCE.tools) a purchased Tool
// was bought as. Additive — needed to (a) reject a second purchase of the
// same tool at a site and (b) let selectToolMultiplier (selectors/assets.ts)
// look the tool's appliesTo/multiplier back up in BALANCE.tools without a
// second, driftable copy of that data on the entity itself.
export type ToolCatalogKey = keyof typeof BALANCE.tools;

export interface Tool {
  id: ToolId;
  siteId: SiteId;
  name: string;
  speedMultiplier: number;
  catalogKey: ToolCatalogKey;
}

export interface AssetsState {
  racks: Record<RackId, Rack>;
  coolingUnits: Record<CoolingUnitId, CoolingUnit>;
  tools: Record<ToolId, Tool>;
  preventedFailureCount: number; // arch §1.2 — sole owner
  unlockedTiers: HardwareTier[]; // ['AC1'] at start; G1 unlock is a purchase-gate flag
  lifetimeAggregates: { failures: number; repairs: number; maintenances: number };
  // Additive (task-T1.4-brief.md): local mirror of thermal's per-room
  // over-temp flag, kept in sync via thermal.overTempEntered/Cleared
  // (applyEvent) — condition-decay's overTempMult multiplier reads THIS,
  // never thermal state directly (a domain file may only cross-read via
  // events/selectors, global-constraints.md). Empty (nothing over-temp)
  // until thermal's real reducer (T2.2) starts emitting those events.
  overTempRooms: Record<RoomId, boolean>;
  // Additive (task-T1.4-brief.md): monotonic id-minting counter for
  // rack.purchase/cooling.purchase. New entity ids can't be derived from
  // Date.now()/Math.random() (forbidden under src/core/, global-
  // constraints.md) — a persisted counter is the simplest replay-safe
  // alternative.
  nextAssetSeq: number;
  // Additive (Beta B1.1, design §3.6): which BALANCE.generations.launches
  // tiers have already fired. Supersession (selectSuperseded/
  // selectTierSuperseded, selectors/assets.ts) DERIVES from this + a rack's
  // own tier — there is no per-rack "superseded" flag to keep in sync.
  generationLaunches: { fired: HardwareTier[] };
}

export function initialAssetsState(): AssetsState {
  return {
    racks: {},
    coolingUnits: {},
    tools: {},
    preventedFailureCount: 0,
    unlockedTiers: ['AC1'],
    lifetimeAggregates: { failures: 0, repairs: 0, maintenances: 0 },
    overTempRooms: {},
    nextAssetSeq: 1,
    generationLaunches: { fired: [] },
  };
}

export type AssetsAction =
  | { kind: 'rack.purchase'; tier: HardwareTier; siteId: SiteId }
  | { kind: 'rack.resell'; rackId: RackId }
  | { kind: 'rack.move'; rackId: RackId; toSlotId: SlotId } // enqueue is workforce's; this validates + marks pending
  | { kind: 'cooling.purchase'; roomId: RoomId }
  // Beta B1.2 (design §4.1): a site owns at most one of each catalog tool —
  // a duplicate purchase is rejected (unchanged state, zero events).
  | { kind: 'tool.purchase'; siteId: SiteId; tool: ToolCatalogKey };

// === Tuning constants not (yet) covered by BALANCE (flagged in
// task-T1.4-report.md for I6/bot-sim balance-table completion) ===

// F5's `hazard` table (balance.ts) only covers FAILURE-PROBABILITY inputs —
// base/loadExponent/conditionKnee/conditionMaxMult/overTempMult — the plan
// text never assigns a numeric coefficient to "condition decay per
// load-hours" (task-T1.4-brief.md's own wording, a materially separate
// mechanic from failure hazard). DECISION: a rack run at 100% load
// continuously loses 1 condition point per 240 hours (864,000 ticks — 1
// tick = 1 sim second, sim-time.ts) of full-load operation, scaled by tier
// heatRatio and multiplied by BALANCE.hazard.overTempMult while its room
// runs hot. Chosen to keep condition a slow secondary hazard driver (the
// load%^1.5 term already dominates failure risk) rather than a fast timer.
const CONDITION_DECAY_PER_FULL_LOAD_TICK = 1 / 864_000;

// Cooling units carry no tier/heatRatio — same order-of-magnitude baseline
// decay while online, same overTempMult multiplier while their room runs
// hot (flagged alongside the constant above).
const COOLING_CONDITION_DECAY_PER_ONLINE_TICK = 1 / 864_000;

// No BALANCE field prices a cooling-unit repair (only `site1.coolingUnitCents`,
// the PURCHASE price). Racks repair at exactly 10% of their tier's purchase
// price (verified against balance.ts: AC1 800_000→80_000, G1
// 2_100_000→210_000) — applying that same ratio to cooling's purchase price
// gives a documented, consistent placeholder.
// Exported (T6.7-review-fix-2) so UI bulk-action call sites (AssetLedger)
// can dispatch a cooling repair with the identical cost this domain module
// itself uses for cooling.failed's repairJobRequested — the same relationship
// BALANCE.tiers[tier].repairCostCents already has with rack repairs.
export const COOLING_REPAIR_COST_CENTS = Math.round(BALANCE.site1.coolingUnitCents * 0.1);

// No BALANCE field rates a newly-purchased cooling unit's capacity either.
// 8MW matches the smaller of the two hand-authored task-T1.3-brief.md
// fixture units — a conservative "standard" size.
const STANDARD_COOLING_UNIT_RATING_MW = 8;

// === small pure helpers ===

function pushHistory(history: AssetEvent[], entry: AssetEvent): AssetEvent[] {
  return [...history, entry].slice(-BALANCE.retention.eventsPerAsset);
}

function minOrNull(a: number | null, b: number): number {
  return a === null ? b : Math.min(a, b);
}

// design §3.8: h = base · (load%)^loadExponent · g(condition) · overTempMult.
// g(condition): 1 at/above the knee, ramping linearly up to conditionMaxMult
// at condition 0 (the knee/max-mult pair balance.ts documents, F5-brief.md).
function hazardProbability(loadFraction: number, condition: number, overTemp: boolean): number {
  const h = BALANCE.hazard;
  const clampedLoad = Math.max(0, Math.min(1, loadFraction));
  const loadTerm = Math.pow(clampedLoad, h.loadExponent);
  const conditionTerm =
    condition >= h.conditionKnee ? 1 : 1 + (h.conditionMaxMult - 1) * ((h.conditionKnee - condition) / h.conditionKnee);
  const overTempTerm = overTemp ? h.overTempMult : 1;
  return h.base * loadTerm * conditionTerm * overTempTerm;
}

// §3.8 Signals warning window: the SAME warnLeadTicks value (seeded
// 300–900, BALANCE.warnLeadTicks) both sets how far ahead of "now" the
// failure is scheduled (dueTick) and how far ahead of dueTick the warning
// fires (warnAtTick) — so warnAtTick always lands on the tick the hazard
// rolled positive, i.e. Signals warns the instant the schedule is created,
// `warnLeadTicks` ticks of advance notice before it actually fires.
function warnLeadTicksFor(ctx: TickContext, id: string): number {
  const { min, max } = BALANCE.warnLeadTicks;
  const roll = ctx.rng('warnLead', id);
  return Math.round(min + roll * (max - min));
}

function roomIdForSlot(ctx: TickContext, slotId: SlotId): RoomId | null {
  const row = ctx.selectors.topology.selectRowForSlot(ctx.prevState, slotId);
  if (!row) return null;
  const room = ctx.selectors.topology.selectRoomForRow(ctx.prevState, row.id);
  return room ? room.id : null;
}

function rackOverTemp(state: AssetsState, ctx: TickContext, rack: Rack): boolean {
  if (rack.location.kind !== 'slot') return false;
  const roomId = roomIdForSlot(ctx, rack.location.slotId);
  return roomId !== null && (state.overTempRooms[roomId] ?? false);
}

function resolveRackSiteId(ctx: TickContext, rack: Rack): SiteId | null {
  if (rack.location.kind === 'storage') return rack.location.siteId;
  const row = ctx.selectors.topology.selectRowForSlot(ctx.prevState, rack.location.slotId);
  if (!row) return null;
  return ctx.selectors.topology.selectSiteForRoom(ctx.prevState, row.roomId);
}

function resolveRoomSiteId(ctx: TickContext, roomId: RoomId): SiteId | null {
  return ctx.selectors.topology.selectSiteForRoom(ctx.prevState, roomId);
}

// Design §5.1 draw attribution, read the only legal cross-domain way (a
// selector call against ctx.prevState, never ctx.prevState.contracts
// destructured directly, global-constraints.md): sum this rack's active
// placements' current draw and divide by its tier's max draw.
function rackLoadFractionAtTick(ctx: TickContext, rack: Rack, tick: number): number {
  const maxDrawMW = BALANCE.tiers[rack.tier].maxDrawMW;
  if (maxDrawMW <= 0) return 0;
  let drawMW = 0;
  for (const placement of ctx.selectors.contracts.selectPlacementsForRack(ctx.prevState, rack.id)) {
    drawMW += ctx.selectors.contracts.selectPlacementDrawMW(ctx.prevState, placement.id, tick);
  }
  return Math.max(0, Math.min(1, drawMW / maxDrawMW));
}

// Exact aggregate of rackLoadFractionAtTick summed over [fromTick, toTick) —
// design §3.2's "same function for 1 tick or 10k ticks" rule. The
// underlying draw pattern (BALANCE.patterns.*, read only via the contracts
// selector) repeats every `cycleLen` ticks, so the sum over any range
// decomposes into (full cycles × one cycle's sum) + (the exact partial-cycle
// remainder) — O(cycleLen) regardless of how large the range is.
function exactAggregateRackLoadTicks(ctx: TickContext, rack: Rack, fromTick: number, toTick: number): number {
  const maxDrawMW = BALANCE.tiers[rack.tier].maxDrawMW;
  const totalTicks = toTick - fromTick;
  if (maxDrawMW <= 0 || totalTicks <= 0) return 0;

  const placements = ctx.selectors.contracts.selectPlacementsForRack(ctx.prevState, rack.id);
  if (placements.length === 0) return 0;

  // Both BALANCE.patterns.inference and .batch share this length
  // (balance.ts) — the length is what matters here, not the values
  // (read only through the contracts selector below).
  const cycleLen = BALANCE.patterns.inference.length;
  const fullCycles = Math.floor(totalTicks / cycleLen);
  const remainder = totalTicks - fullCycles * cycleLen;

  const drawAt = (tick: number): number => {
    let drawMW = 0;
    for (const placement of placements) {
      drawMW += ctx.selectors.contracts.selectPlacementDrawMW(ctx.prevState, placement.id, tick);
    }
    return drawMW;
  };

  let cycleDrawMW = 0;
  for (let i = 0; i < cycleLen; i++) cycleDrawMW += drawAt(fromTick + i);

  let remainderDrawMW = 0;
  for (let i = 0; i < remainder; i++) remainderDrawMW += drawAt(fromTick + i);

  const totalDrawMWTicks = fullCycles * cycleDrawMW + remainderDrawMW;
  return Math.max(0, Math.min(totalTicks, totalDrawMWTicks / maxDrawMW));
}

function assetIdIsRack(state: AssetsState, assetId: RackId | CoolingUnitId): assetId is RackId {
  return assetId in state.racks;
}

// === per-tick asset processors ===

interface RackTickResult {
  rack: Rack;
  events: DomainEvent[];
  firedFailure: boolean;
}

function processRackTick(state: AssetsState, rack: Rack, ctx: TickContext): RackTickResult {
  const events: DomainEvent[] = [];
  const overTemp = rackOverTemp(state, ctx, rack);
  const loadFraction = rackLoadFractionAtTick(ctx, rack, ctx.tick);

  const heatRatio = BALANCE.tiers[rack.tier].heatRatio;
  const decay = CONDITION_DECAY_PER_FULL_LOAD_TICK * loadFraction * heatRatio * (overTemp ? BALANCE.hazard.overTempMult : 1);
  const condition = Math.max(0, rack.condition - decay);

  let scheduledFailure = rack.scheduledFailure;
  let online = rack.online;
  let history = rack.history;
  let firedFailure = false;

  if (scheduledFailure === null) {
    const roll = ctx.rng('failure', rack.id);
    const h = hazardProbability(loadFraction, condition, overTemp);
    if (roll < h) {
      const warnLeadTicks = warnLeadTicksFor(ctx, rack.id);
      const dueTick = ctx.tick + warnLeadTicks;
      const warnAtTick = dueTick - warnLeadTicks;
      scheduledFailure = { dueTick, warnAtTick };
    }
  }

  if (scheduledFailure !== null) {
    if (ctx.tick === scheduledFailure.warnAtTick) {
      const siteId = resolveRackSiteId(ctx, rack);
      if (siteId !== null && ctx.selectors.verdigris.selectTierAtLeast(ctx.prevState, siteId, 2)) {
        events.push({ kind: 'incident.recorded', siteId, incidentKind: 'rack.failed', severity: 'warn', refId: rack.id, atTick: ctx.tick });
      }
    }

    if (ctx.tick === scheduledFailure.dueTick) {
      online = false;
      scheduledFailure = null;
      history = pushHistory(history, { atTick: ctx.tick, kind: 'failed' });
      firedFailure = true;
      events.push({ kind: 'power.rackDrawZeroed', rackId: rack.id });
      // Site resolution failing here means the rack references topology
      // data that doesn't exist (an inconsistent cross-domain state, not
      // something this task can repair) — the LOCAL failure state change
      // above still applies; only the site-scoped sibling events are
      // skipped rather than fabricating a SiteId. T1.4 review round 1,
      // finding 2 (Important): silently skipping made a failed, now-
      // unrepairable rack invisible — log it loud instead.
      const siteId = resolveRackSiteId(ctx, rack);
      if (siteId !== null) {
        events.push({
          kind: 'workforce.repairJobRequested',
          targetAssetId: rack.id,
          siteId,
          costCents: BALANCE.tiers[rack.tier].repairCostCents,
        });
        events.push({ kind: 'incident.recorded', siteId, incidentKind: 'rack.failed', severity: 'breach', refId: rack.id, atTick: ctx.tick });
      } else {
        logger.error(
          'assets',
          { rackId: rack.id },
          `rack ${rack.id} failed at tick ${String(ctx.tick)} but its site could not be resolved (missing/inconsistent topology data) — repairJobRequested and incident.recorded were NOT emitted; the rack is now offline and unrepairable via the normal workforce flow`,
          ctx.tick,
        );
      }
    }
  }

  const nextRack: Rack = { ...rack, condition, ageTicks: rack.ageTicks + 1, online, scheduledFailure, history };
  return { rack: nextRack, events, firedFailure };
}

interface CoolingTickResult {
  unit: CoolingUnit;
  events: DomainEvent[];
  firedFailure: boolean;
}

function processCoolingTick(state: AssetsState, unit: CoolingUnit, ctx: TickContext): CoolingTickResult {
  const events: DomainEvent[] = [];
  const overTemp = state.overTempRooms[unit.roomId] ?? false;
  // A cooling unit has no "load%" of its own (design: it either runs at
  // rated capacity or doesn't) — 1.0 while online mirrors a rack at full
  // load for both the decay and hazard formulas below; 0 (idle, no wear/
  // hazard) while offline, matching a rack with no active draw.
  const loadFraction = unit.online ? 1 : 0;

  const decay = COOLING_CONDITION_DECAY_PER_ONLINE_TICK * loadFraction * (overTemp ? BALANCE.hazard.overTempMult : 1);
  const condition = Math.max(0, unit.condition - decay);

  let scheduledFailure = unit.scheduledFailure;
  let online = unit.online;
  let history = unit.history;
  let firedFailure = false;

  if (scheduledFailure === null && unit.online) {
    const roll = ctx.rng('failure', unit.id);
    const h = hazardProbability(loadFraction, condition, overTemp);
    if (roll < h) {
      const warnLeadTicks = warnLeadTicksFor(ctx, unit.id);
      const dueTick = ctx.tick + warnLeadTicks;
      const warnAtTick = dueTick - warnLeadTicks;
      scheduledFailure = { dueTick, warnAtTick };
    }
  }

  if (scheduledFailure !== null) {
    if (ctx.tick === scheduledFailure.warnAtTick) {
      const siteId = resolveRoomSiteId(ctx, unit.roomId);
      if (siteId !== null && ctx.selectors.verdigris.selectTierAtLeast(ctx.prevState, siteId, 2)) {
        events.push({ kind: 'incident.recorded', siteId, incidentKind: 'cooling.failed', severity: 'warn', refId: unit.id, atTick: ctx.tick });
      }
    }

    if (ctx.tick === scheduledFailure.dueTick) {
      online = false;
      scheduledFailure = null;
      history = pushHistory(history, { atTick: ctx.tick, kind: 'failed' });
      firedFailure = true;
      // No power sibling for cooling — capacity loss propagates via
      // selectCoolingCapacityMW reading `online` (task-T1.4-brief.md).
      // T1.4 review round 1, finding 2 (Important): log loud if the room's
      // site can't be resolved rather than silently dropping the sibling
      // events (same reasoning as processRackTick above).
      const siteId = resolveRoomSiteId(ctx, unit.roomId);
      if (siteId !== null) {
        events.push({
          kind: 'workforce.repairJobRequested',
          targetAssetId: unit.id,
          siteId,
          costCents: COOLING_REPAIR_COST_CENTS,
        });
        events.push({ kind: 'incident.recorded', siteId, incidentKind: 'cooling.failed', severity: 'breach', refId: unit.id, atTick: ctx.tick });
      } else {
        logger.error(
          'assets',
          { coolingUnitId: unit.id },
          `cooling unit ${unit.id} failed at tick ${String(ctx.tick)} but its site could not be resolved (missing/inconsistent topology data) — repairJobRequested and incident.recorded were NOT emitted; the unit is now offline and unrepairable via the normal workforce flow`,
          ctx.tick,
        );
      }
    }
  }

  const nextUnit: CoolingUnit = { ...unit, condition, online, scheduledFailure, history };
  return { unit: nextUnit, events, firedFailure };
}

// === generation launches (§3.6) ===

// Fixed-tick, hashed-roll-free scheduled events (BALANCE.generations.launches
// — no per-entity id, so no ctx.rng call is needed or appropriate here,
// unlike scheduledFailure's hazard rolls). Fires each launch the first tick
// ctx.tick reaches or passes its own atTick (never re-fires — guarded by
// state.generationLaunches.fired), stamping the fired tier into state AND
// emitting the sibling event in the same tick() pass; the event's own
// applyEvent handling (below) is a deliberate no-op — nothing else needs a
// second write, this domain already made the only state change that
// matters, and selectSuperseded/selectTierSuperseded (selectors/assets.ts)
// derive supersession from state.generationLaunches.fired + a rack's tier,
// not from the event.
//
// review round 1 (confirmed hard bug, not a soft edge case): a strict
// `ctx.tick === launch.atTick` guard can never fire retroactively — a v1
// save migrated (migrations[1] fills generationLaunches: { fired: [] }
// unconditionally, no tick-aware backfill) at meta.tick already past a
// launch's atTick would never again see ctx.tick land exactly on that
// value, and catchup.ts's event-jump loop (line ~179) discards any
// nextScheduledEventTick candidate that isn't strictly after `from` from
// jump-target selection by design, so it can't rescue this either — the
// launch would be permanently stuck unfired. `>=` makes this self-healing:
// whatever tick play first resumes on (a live tick, or catchup.ts's very
// first tick() call at a jump boundary) fires any launch whose atTick has
// already passed, with no change needed to the migration or to
// nextScheduledEventTick (its `+1` candidate still correctly wakes the
// event-jump loop for a launch still pending in the FUTURE; it's simply no
// longer the only path that can make ctx.tick reach an already-past one).
function processGenerationLaunches(state: AssetsState, ctx: TickContext): { state: AssetsState; events: DomainEvent[] } {
  const events: DomainEvent[] = [];
  let fired = state.generationLaunches.fired;
  let changed = false;

  for (const launch of BALANCE.generations.launches) {
    if (fired.includes(launch.tier)) continue;
    if (ctx.tick >= launch.atTick) {
      fired = [...fired, launch.tier];
      changed = true;
      events.push({ kind: 'assets.generationLaunched', tier: launch.tier, atTick: ctx.tick });
    }
  }

  if (!changed) return { state, events: [] };
  return { state: { ...state, generationLaunches: { fired } }, events };
}

// === applyAction handlers ===

function applyRackPurchase(
  state: AssetsState,
  action: Extract<AssetsAction, { kind: 'rack.purchase' }>,
  ctx: TickContext,
): { state: AssetsState; events: DomainEvent[] } {
  if (!state.unlockedTiers.includes(action.tier)) return { state, events: [] };

  const id = rackId(`rack-${action.tier.toLowerCase()}-${String(state.nextAssetSeq)}`);
  const newRack: Rack = {
    id,
    tier: action.tier,
    condition: 100,
    ageTicks: 0,
    purchaseCents: BALANCE.tiers[action.tier].costCents,
    purchasedAtTick: ctx.tick,
    // Purchased into storage — a following assets.rackInstalled event
    // (workforce's install job completing) is what moves it into a slot
    // and flips it online.
    location: { kind: 'storage', siteId: action.siteId },
    online: false,
    scheduledFailure: null,
    history: [],
  };

  return {
    state: { ...state, racks: { ...state.racks, [id]: newRack }, nextAssetSeq: state.nextAssetSeq + 1 },
    events: [{ kind: 'economy.spendRequested', category: 'capex', amountCents: newRack.purchaseCents, refId: id }],
  };
}

function applyRackResell(
  state: AssetsState,
  action: Extract<AssetsAction, { kind: 'rack.resell' }>,
): { state: AssetsState; events: DomainEvent[] } {
  const rack = state.racks[action.rackId];
  if (!rack) return { state, events: [] };

  const { [action.rackId]: _removed, ...remainingRacks } = state.racks;
  const bookValueRate = isTierSuperseded(state, rack.tier) ? BALANCE.bookValue.superseded : BALANCE.bookValue.currentGen;
  const bookValueCents = Math.round(rack.purchaseCents * bookValueRate);

  const events: DomainEvent[] = [
    // RESELL CREDIT (contract-deltas.md, recorded decision): NEGATIVE
    // amountCents ⇒ economy treats it as a credit (cash += |amount|,
    // always authorized, excluded from spendThisMonth/breach logic) rather
    // than a debit. T4.3 implements the economy-side handling.
    { kind: 'economy.spendRequested', category: 'capex', amountCents: -bookValueCents, refId: action.rackId },
  ];

  // T1.4 review round 1, finding 1 (Critical): an installed rack occupies a
  // topology slot — deleting it from state.racks without freeing that slot
  // leaves topology.slots[x].rackId pointing at a rack that no longer
  // exists, permanently stranding the slot. Only topology owns
  // slots/rows/rooms (global-constraints.md), so assets can only ask via
  // the event, never write topology state itself.
  if (rack.location.kind === 'slot') {
    events.push({ kind: 'topology.slotOccupancyChanged', rackId: action.rackId, fromSlotId: rack.location.slotId, toSlotId: null });
  }

  return { state: { ...state, racks: remainingRacks }, events };
}

function applyRackMove(
  state: AssetsState,
  action: Extract<AssetsAction, { kind: 'rack.move' }>,
): { state: AssetsState; events: DomainEvent[] } {
  const rack = state.racks[action.rackId];
  if (!rack?.online) return { state, events: [] }; // unknown, already offline, or already pending — no-op

  // Marks the rack pending-move ("online: false while failed / being moved
  // / uninstalled") — the actual relocation completes later via
  // assets.rackInstalled once workforce finishes the move job (brief:
  // "delegates to workforce ... emits nothing itself in alpha").
  const nextRack: Rack = { ...rack, online: false };
  return { state: { ...state, racks: { ...state.racks, [action.rackId]: nextRack } }, events: [] };
}

function applyCoolingPurchase(
  state: AssetsState,
  action: Extract<AssetsAction, { kind: 'cooling.purchase' }>,
): { state: AssetsState; events: DomainEvent[] } {
  const id = coolingUnitId(`cooling-${String(state.nextAssetSeq)}`);
  const floorPosition = Object.values(state.coolingUnits).filter((unit) => unit.roomId === action.roomId).length + 1;

  const newUnit: CoolingUnit = {
    id,
    roomId: action.roomId,
    floorPosition,
    ratingMW: STANDARD_COOLING_UNIT_RATING_MW,
    condition: 100,
    online: false,
    scheduledFailure: null,
    history: [],
  };

  return {
    state: { ...state, coolingUnits: { ...state.coolingUnits, [id]: newUnit }, nextAssetSeq: state.nextAssetSeq + 1 },
    events: [{ kind: 'economy.spendRequested', category: 'capex', amountCents: BALANCE.site1.coolingUnitCents, refId: id }],
  };
}

// Turns a camelCase catalog key ('diagnosticKit') into a display name
// ('Diagnostic Kit') — matches the hand-authored fixture
// (__fixtures__/assets.realistic.ts's diagnosticKit Tool) exactly, so no
// separate display-name table needs to be kept in sync with BALANCE.tools.
function toolDisplayName(key: ToolCatalogKey): string {
  return key.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());
}

function applyToolPurchase(
  state: AssetsState,
  action: Extract<AssetsAction, { kind: 'tool.purchase' }>,
): { state: AssetsState; events: DomainEvent[] } {
  const alreadyOwned = Object.values(state.tools).some(
    (tool) => tool.siteId === action.siteId && tool.catalogKey === action.tool,
  );
  if (alreadyOwned) return { state, events: [] };

  const catalogEntry = BALANCE.tools[action.tool];
  const id = toolId(`tool-${action.tool.toLowerCase()}-${String(state.nextAssetSeq)}`);
  const newTool: Tool = {
    id,
    siteId: action.siteId,
    name: toolDisplayName(action.tool),
    speedMultiplier: catalogEntry.multiplier,
    catalogKey: action.tool,
  };

  return {
    state: { ...state, tools: { ...state.tools, [id]: newTool }, nextAssetSeq: state.nextAssetSeq + 1 },
    events: [{ kind: 'economy.spendRequested', category: 'capex', amountCents: catalogEntry.costCents, refId: id }],
  };
}

// === applyEvent handlers ===

function applyRackRepaired(
  state: AssetsState,
  event: Extract<DomainEvent, { kind: 'assets.rackRepaired' }>,
  ctx: TickContext,
): { state: AssetsState; events: DomainEvent[] } {
  const rack = state.racks[event.rackId];
  if (!rack) return { state, events: [] };

  const prevented = rack.scheduledFailure !== null && ctx.tick < rack.scheduledFailure.dueTick;
  const nextRack: Rack = {
    ...rack,
    condition: 100,
    online: true,
    scheduledFailure: null,
    history: pushHistory(rack.history, { atTick: ctx.tick, kind: 'repaired' }),
  };

  return {
    state: {
      ...state,
      racks: { ...state.racks, [event.rackId]: nextRack },
      preventedFailureCount: state.preventedFailureCount + (prevented ? 1 : 0),
      lifetimeAggregates: { ...state.lifetimeAggregates, repairs: state.lifetimeAggregates.repairs + 1 },
    },
    events: [],
  };
}

function applyCoolingUnitRepaired(
  state: AssetsState,
  event: Extract<DomainEvent, { kind: 'assets.coolingUnitRepaired' }>,
  ctx: TickContext,
): { state: AssetsState; events: DomainEvent[] } {
  const unit = state.coolingUnits[event.coolingUnitId];
  if (!unit) return { state, events: [] };

  const prevented = unit.scheduledFailure !== null && ctx.tick < unit.scheduledFailure.dueTick;
  const nextUnit: CoolingUnit = {
    ...unit,
    condition: 100,
    online: true,
    scheduledFailure: null,
    history: pushHistory(unit.history, { atTick: ctx.tick, kind: 'repaired' }),
  };

  return {
    state: {
      ...state,
      coolingUnits: { ...state.coolingUnits, [event.coolingUnitId]: nextUnit },
      preventedFailureCount: state.preventedFailureCount + (prevented ? 1 : 0),
      lifetimeAggregates: { ...state.lifetimeAggregates, repairs: state.lifetimeAggregates.repairs + 1 },
    },
    events: [],
  };
}

function applyMaintenanceCompleted(
  state: AssetsState,
  event: Extract<DomainEvent, { kind: 'assets.maintenanceCompleted' }>,
  ctx: TickContext,
): { state: AssetsState; events: DomainEvent[] } {
  const { assetId } = event;

  if (assetIdIsRack(state, assetId)) {
    const rack = state.racks[assetId];
    if (!rack) return { state, events: [] };
    const prevented = rack.scheduledFailure !== null && ctx.tick < rack.scheduledFailure.dueTick;
    const nextRack: Rack = {
      ...rack,
      condition: 100,
      scheduledFailure: null,
      history: pushHistory(rack.history, { atTick: ctx.tick, kind: 'maintained' }),
    };
    return {
      state: {
        ...state,
        racks: { ...state.racks, [assetId]: nextRack },
        preventedFailureCount: state.preventedFailureCount + (prevented ? 1 : 0),
        lifetimeAggregates: { ...state.lifetimeAggregates, maintenances: state.lifetimeAggregates.maintenances + 1 },
      },
      events: [],
    };
  }

  const unit = state.coolingUnits[assetId];
  if (!unit) return { state, events: [] };

  const prevented = unit.scheduledFailure !== null && ctx.tick < unit.scheduledFailure.dueTick;
  const nextUnit: CoolingUnit = {
    ...unit,
    condition: 100,
    scheduledFailure: null,
    history: pushHistory(unit.history, { atTick: ctx.tick, kind: 'maintained' }),
  };
  return {
    state: {
      ...state,
      coolingUnits: { ...state.coolingUnits, [assetId]: nextUnit },
      preventedFailureCount: state.preventedFailureCount + (prevented ? 1 : 0),
      lifetimeAggregates: { ...state.lifetimeAggregates, maintenances: state.lifetimeAggregates.maintenances + 1 },
    },
    events: [],
  };
}

function applyRackInstalled(
  state: AssetsState,
  event: Extract<DomainEvent, { kind: 'assets.rackInstalled' }>,
  ctx: TickContext,
): { state: AssetsState; events: DomainEvent[] } {
  const rack = state.racks[event.rackId];
  if (!rack) return { state, events: [] };

  const alreadyPlacedBefore = rack.history.some((entry) => entry.kind === 'installed' || entry.kind === 'moved');
  const nextRack: Rack = {
    ...rack,
    location: { kind: 'slot', slotId: event.slotId },
    online: true,
    history: pushHistory(rack.history, { atTick: ctx.tick, kind: alreadyPlacedBefore ? 'moved' : 'installed' }),
  };

  return { state: { ...state, racks: { ...state.racks, [event.rackId]: nextRack } }, events: [] };
}

function applyCoolingUnitRegistered(
  state: AssetsState,
  event: Extract<DomainEvent, { kind: 'assets.coolingUnitRegistered' }>,
  ctx: TickContext,
): { state: AssetsState; events: DomainEvent[] } {
  const unit = state.coolingUnits[event.coolingUnitId];
  if (!unit) return { state, events: [] };

  const alreadyRegisteredBefore = unit.history.some((entry) => entry.kind === 'installed' || entry.kind === 'moved');
  const nextUnit: CoolingUnit = {
    ...unit,
    roomId: event.roomId,
    online: true,
    history: pushHistory(unit.history, { atTick: ctx.tick, kind: alreadyRegisteredBefore ? 'moved' : 'installed' }),
  };

  return { state: { ...state, coolingUnits: { ...state.coolingUnits, [event.coolingUnitId]: nextUnit } }, events: [] };
}

function applyOverTempEntered(
  state: AssetsState,
  event: Extract<DomainEvent, { kind: 'thermal.overTempEntered' }>,
): { state: AssetsState; events: DomainEvent[] } {
  return { state: { ...state, overTempRooms: { ...state.overTempRooms, [event.roomId]: true } }, events: [] };
}

function applyOverTempCleared(
  state: AssetsState,
  event: Extract<DomainEvent, { kind: 'thermal.overTempCleared' }>,
): { state: AssetsState; events: DomainEvent[] } {
  return { state: { ...state, overTempRooms: { ...state.overTempRooms, [event.roomId]: false } }, events: [] };
}

// === retention pruning (§5.5 rolling window) ===

function pruneAssetsHistory(state: AssetsState): AssetsState {
  let changed = false;

  const nextRacks: Record<RackId, Rack> = { ...state.racks };
  for (const rack of Object.values(state.racks)) {
    if (rack.history.length > BALANCE.retention.eventsPerAsset) {
      nextRacks[rack.id] = { ...rack, history: rack.history.slice(-BALANCE.retention.eventsPerAsset) };
      changed = true;
    }
  }

  const nextCoolingUnits: Record<CoolingUnitId, CoolingUnit> = { ...state.coolingUnits };
  for (const unit of Object.values(state.coolingUnits)) {
    if (unit.history.length > BALANCE.retention.eventsPerAsset) {
      nextCoolingUnits[unit.id] = { ...unit, history: unit.history.slice(-BALANCE.retention.eventsPerAsset) };
      changed = true;
    }
  }

  if (!changed) return state;
  return { ...state, racks: nextRacks, coolingUnits: nextCoolingUnits };
}

// === the real DomainModule ===

export const assetsRealModule: DomainModule<AssetsState> = {
  initial: initialAssetsState,

  tick(state, ctx) {
    const events: DomainEvent[] = [];
    let racksChanged = false;
    let coolingChanged = false;
    let failuresDelta = 0;

    const nextRacks: Record<RackId, Rack> = { ...state.racks };
    for (const rack of Object.values(state.racks)) {
      const result = processRackTick(state, rack, ctx);
      if (result.rack !== rack) {
        nextRacks[rack.id] = result.rack;
        racksChanged = true;
      }
      if (result.firedFailure) failuresDelta += 1;
      events.push(...result.events);
    }

    const nextCoolingUnits: Record<CoolingUnitId, CoolingUnit> = { ...state.coolingUnits };
    for (const unit of Object.values(state.coolingUnits)) {
      const result = processCoolingTick(state, unit, ctx);
      if (result.unit !== unit) {
        nextCoolingUnits[unit.id] = result.unit;
        coolingChanged = true;
      }
      if (result.firedFailure) failuresDelta += 1;
      events.push(...result.events);
    }

    const launches = processGenerationLaunches(state, ctx);
    events.push(...launches.events);

    if (!racksChanged && !coolingChanged && failuresDelta === 0 && launches.state === state) return { state, events: [] };

    const nextState: AssetsState = {
      ...launches.state,
      racks: racksChanged ? nextRacks : launches.state.racks,
      coolingUnits: coolingChanged ? nextCoolingUnits : launches.state.coolingUnits,
      lifetimeAggregates:
        failuresDelta === 0
          ? launches.state.lifetimeAggregates
          : { ...launches.state.lifetimeAggregates, failures: launches.state.lifetimeAggregates.failures + failuresDelta },
    };
    return { state: nextState, events };
  },

  applyAction(state, action, ctx) {
    switch (action.kind) {
      case 'rack.purchase':
        return applyRackPurchase(state, action, ctx);
      case 'rack.resell':
        return applyRackResell(state, action);
      case 'rack.move':
        return applyRackMove(state, action);
      case 'cooling.purchase':
        return applyCoolingPurchase(state, action);
      case 'tool.purchase':
        return applyToolPurchase(state, action);
      default:
        return { state, events: [] };
    }
  },

  applyEvent(state, event, ctx) {
    switch (event.kind) {
      case 'assets.rackRepaired':
        return applyRackRepaired(state, event, ctx);
      case 'assets.coolingUnitRepaired':
        return applyCoolingUnitRepaired(state, event, ctx);
      case 'assets.maintenanceCompleted':
        return applyMaintenanceCompleted(state, event, ctx);
      case 'assets.rackInstalled':
        return applyRackInstalled(state, event, ctx);
      case 'assets.coolingUnitRegistered':
        return applyCoolingUnitRegistered(state, event, ctx);
      case 'thermal.overTempEntered':
        return applyOverTempEntered(state, event);
      case 'thermal.overTempCleared':
        return applyOverTempCleared(state, event);
      case 'assets.generationLaunched':
        // No-op by design (see processGenerationLaunches's header comment) —
        // tick() already stamped generationLaunches.fired in the same pass
        // that emitted this event; a second write here would be redundant.
        return { state, events: [] };
      default:
        return { state, events: [] };
    }
  },

  // task-BI0: `now` widening — each candidate below is filtered to `> now`
  // before folding into `min`, so a stale (already-elapsed) warnAtTick/
  // dueTick/launch.atTick can never mask a still-live one of this domain's
  // OTHER candidates (see domain-module.ts's nextScheduledEventTick doc).
  nextScheduledEventTick(state, now) {
    let min: number | null = null;
    for (const rack of Object.values(state.racks)) {
      if (!rack.scheduledFailure) continue;
      if (rack.scheduledFailure.warnAtTick > now) min = minOrNull(min, rack.scheduledFailure.warnAtTick);
      if (rack.scheduledFailure.dueTick > now) min = minOrNull(min, rack.scheduledFailure.dueTick);
    }
    for (const unit of Object.values(state.coolingUnits)) {
      if (!unit.scheduledFailure) continue;
      if (unit.scheduledFailure.warnAtTick > now) min = minOrNull(min, unit.scheduledFailure.warnAtTick);
      if (unit.scheduledFailure.dueTick > now) min = minOrNull(min, unit.scheduledFailure.dueTick);
    }
    // Beta B1.1 (§3.6): unlike scheduledFailure's warnAtTick/dueTick above
    // (never adjusted — their own warnLeadTicks window is always well
    // inside catchup.ts's fine-resolution span, so the event-jump loop's
    // fromTick/toTick off-by-one below never actually bites them in
    // practice), a generation launch's atTick is scheduled days out
    // (BALANCE.generations.launches) — squarely inside the event-jump
    // loop's own dueTicks bucket. catchup.ts's event-jump loop calls the
    // discrete tick() with ctx.tick = toTick − 1 (advances continuously to
    // toTick − 1 first, THEN calls tick(), which reads ctx.tick from
    // state.meta.tick BEFORE incrementing it to toTick — economy.ts's own
    // documented convention, file header) — so returning atTick verbatim
    // would land tick()'s ctx.tick one tick short of the `ctx.tick ===
    // launch.atTick` equality check processGenerationLaunches actually
    // gates on, silently never firing. Returned atTick + 1 so toTick − 1
    // lands exactly on atTick.
    for (const launch of BALANCE.generations.launches) {
      if (state.generationLaunches.fired.includes(launch.tier)) continue;
      const candidate = launch.atTick + 1;
      if (candidate > now) min = minOrNull(min, candidate);
    }
    return min;
  },

  // Exact aggregate wear only (condition + ageTicks) — the catch-up
  // scheduler (T5.2) guarantees no scheduled event (nextScheduledEventTick)
  // falls strictly inside [fromTick, toTick), so hazard rolls/firing never
  // need to run here (design §3.2's coarse/fine split).
  advanceContinuous(state, fromTick, toTick, ctx) {
    const totalTicks = toTick - fromTick;
    if (totalTicks <= 0) return state;

    let changed = false;

    const nextRacks: Record<RackId, Rack> = { ...state.racks };
    for (const rack of Object.values(state.racks)) {
      const loadTicks = exactAggregateRackLoadTicks(ctx, rack, fromTick, toTick);
      if (loadTicks === 0) {
        nextRacks[rack.id] = { ...rack, ageTicks: rack.ageTicks + totalTicks };
        changed = true;
        continue;
      }
      const overTemp = rackOverTemp(state, ctx, rack);
      const heatRatio = BALANCE.tiers[rack.tier].heatRatio;
      const decay = CONDITION_DECAY_PER_FULL_LOAD_TICK * loadTicks * heatRatio * (overTemp ? BALANCE.hazard.overTempMult : 1);
      nextRacks[rack.id] = { ...rack, condition: Math.max(0, rack.condition - decay), ageTicks: rack.ageTicks + totalTicks };
      changed = true;
    }

    const nextCoolingUnits: Record<CoolingUnitId, CoolingUnit> = { ...state.coolingUnits };
    for (const unit of Object.values(state.coolingUnits)) {
      if (!unit.online) continue; // offline units don't wear
      const overTemp = state.overTempRooms[unit.roomId] ?? false;
      const decay = COOLING_CONDITION_DECAY_PER_ONLINE_TICK * totalTicks * (overTemp ? BALANCE.hazard.overTempMult : 1);
      nextCoolingUnits[unit.id] = { ...unit, condition: Math.max(0, unit.condition - decay) };
      changed = true;
    }

    if (!changed) return state;
    return { ...state, racks: nextRacks, coolingUnits: nextCoolingUnits };
  },

  retentionPolicy: pruneAssetsHistory,

  // global-constraints.md save-migration mechanism: v1 -> v2 (Beta B1.1).
  // A v1 save predates both the hardware-generation-launch scaffold (no
  // generationLaunches field existed at all) and the Beta "all four tiers
  // purchasable from start" ruling (a v1 save's unlockedTiers is at most
  // ['AC1','G1'], per alpha's own I5 Finding 1 ruling) — this fills the new
  // field with the empty (nothing-fired-yet) default and widens
  // unlockedTiers to the full Beta set, same as new-game.ts seeds for a
  // brand-new save.
  migrations: {
    1: (prev: unknown): AssetsState => {
      const v1 = prev as Omit<AssetsState, 'generationLaunches' | 'unlockedTiers'>;
      return {
        ...v1,
        unlockedTiers: ALL_HARDWARE_TIERS,
        generationLaunches: { fired: [] },
      };
    },
  },
};
