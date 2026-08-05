// Frozen selector signatures for assets (task-F9-brief.md, arch §4). Real
// bodies (task-T1.3-brief.md) — Track 1 replaces them in place; signatures
// never change (a signature change is a review-blocking diff).
import { BALANCE } from '../balance';
import type { HardwareTier } from '../domain-types';
import type { CoolingUnitId, RackId, RoomId, SiteId } from '../ids';
import { ALL_HARDWARE_TIERS } from '../domains/assets';
import type { CoolingUnit, Rack } from '../domains/assets';
import type { WorkOrderPayload } from '../domains/workforce';
import { selectSiteOfRack } from './topology';
import type { GameState } from '../types';

export function selectRack(s: Readonly<GameState>, rackId: RackId): Rack | null {
  return s.assets.racks[rackId] ?? null;
}

// Shared by selectHazardousRacks/selectOnlineRacksInRoom: walks a slotted
// rack's location up through topology to the room it's installed in.
function roomIdForRack(s: Readonly<GameState>, rack: Rack): RoomId | null {
  if (rack.location.kind !== 'slot') return null;
  const slot = s.topology.slots[rack.location.slotId];
  const row = slot ? s.topology.rows[slot.rowId] : undefined;
  return row?.roomId ?? null;
}

// Hazardous: condition below the hazard knee, or installed in a room the
// thermal domain has flagged over-temp (design §5.4 / arch §1.2). thermal.ts
// is still F6's minimal placeholder shape (`overTemp: Record<RoomId, never>`
// — Track 2 replaces it with real `boolean` values); reading a `never`
// property value here is type-safe (never is bottom-typed, so it satisfies
// any boolean check) and stays correct once T2 lands real booleans.
export function selectHazardousRacks(s: Readonly<GameState>): RackId[] {
  const hazardous: RackId[] = [];
  for (const rack of Object.values(s.assets.racks)) {
    const conditionHazard = rack.condition < BALANCE.hazard.conditionKnee;
    const roomId = roomIdForRack(s, rack);
    const overTempHazard = roomId !== null && Boolean(s.thermal.overTemp[roomId]);

    if (conditionHazard || overTempHazard) hazardous.push(rack.id);
  }
  return hazardous.sort();
}

// siteId is a frozen-signature param (task-F9-brief.md); alpha is
// single-site (global-constraints.md) so preventedFailureCount is not yet
// partitioned per-site in state — every site reads the same domain-wide
// counter until a later multi-site milestone splits it.
export function selectPreventedFailureCount(s: Readonly<GameState>, _siteId: SiteId): number {
  return s.assets.preventedFailureCount;
}

// §5.4 indexed floor input: the most expensive repair cost among tiers the
// player currently owns at least one rack of.
export function selectHighestTopTierRepairCostCents(s: Readonly<GameState>): number {
  let highest = 0;
  for (const rack of Object.values(s.assets.racks)) {
    const repairCostCents = BALANCE.tiers[rack.tier].repairCostCents;
    if (repairCostCents > highest) highest = repairCostCents;
  }
  return highest;
}

// Beta B1.1 (design §3.6/§5.5): a tier is superseded once a LATER tier's
// generation launch has fired (BALANCE.generations.launches, AssetsState.
// generationLaunches.fired) — e.g. G2's launch supersedes AC1+G1; L1's
// launch additionally supersedes G2. Derived purely from fired + tier order
// (ALL_HARDWARE_TIERS) — no per-rack "superseded" flag exists to fall out
// of sync (assets.ts's own interface comment).
export function selectTierSuperseded(s: Readonly<GameState>, tier: HardwareTier): boolean {
  const tierIndex = ALL_HARDWARE_TIERS.indexOf(tier);
  return s.assets.generationLaunches.fired.some((firedTier) => ALL_HARDWARE_TIERS.indexOf(firedTier) > tierIndex);
}

// Every currently-owned rack whose tier has been superseded (see
// selectTierSuperseded above) — feeds B6.3's refresh-queue view.
export function selectSuperseded(s: Readonly<GameState>): RackId[] {
  const superseded: RackId[] = [];
  for (const rack of Object.values(s.assets.racks)) {
    if (selectTierSuperseded(s, rack.tier)) superseded.push(rack.id);
  }
  return superseded.sort();
}

// Beta B1.1: superseded tiers book at BALANCE.bookValue.superseded (25%)
// instead of the current-gen 50% (task-T1.3-brief.md's original alpha-only
// behavior, before any generation launch could ever fire).
export function selectBookValueCents(s: Readonly<GameState>, rackId: RackId): number {
  const rack = s.assets.racks[rackId];
  if (!rack) return 0;
  const rate = selectTierSuperseded(s, rack.tier) ? BALANCE.bookValue.superseded : BALANCE.bookValue.currentGen;
  return Math.round(rack.purchaseCents * rate);
}

export function selectCoolingCapacityMW(s: Readonly<GameState>, roomId: RoomId): number {
  let totalMW = 0;
  for (const unit of Object.values(s.assets.coolingUnits)) {
    if (unit.roomId !== roomId || !unit.online) continue;
    totalMW += unit.ratingMW;
  }
  return totalMW;
}

export function selectOnlineRacksInRoom(s: Readonly<GameState>, roomId: RoomId): RackId[] {
  const online: RackId[] = [];
  for (const rack of Object.values(s.assets.racks)) {
    if (!rack.online) continue;
    if (roomIdForRack(s, rack) === roomId) online.push(rack.id);
  }
  return online.sort();
}

const TIER_RANK: Record<HardwareTier, number> = { AC1: 0, G1: 1, G2: 2, L1: 3 };

// §3.7 tier-ceiling rule input (task-B4.1): the highest tier among racks the
// player currently OWNS — any condition, any location (installed in a slot
// or sitting in warehouse storage) — null if the player owns no racks at
// all. Additive selector (same precedent as T5.2's selectContractHistorySince
// on the contracts side): contracts.ts's board generation reads this via
// ctx.selectors.assets to bound how far ahead of the player's current fleet
// a training offer's required tier may lead (design §3.7: "demand leads
// supply by one tier, keeping upgrade pull real").
export function selectHighestOwnedTier(s: Readonly<GameState>): HardwareTier | null {
  let highest: HardwareTier | null = null;
  for (const rack of Object.values(s.assets.racks)) {
    if (highest === null || TIER_RANK[rack.tier] > TIER_RANK[highest]) highest = rack.tier;
  }
  return highest;
}

// Beta B1.2 (design §4.1): product of every owned tool's multiplier at this
// site whose catalog entry's appliesTo includes payloadKind — 1.0 baseline
// (no matching tools owned). B3.2 (workforce's duration formula) consumes
// this in place of today's TOOL_MULTIPLIER = 1 placeholder constant
// (domains/workforce.ts).
export function selectToolMultiplier(s: Readonly<GameState>, siteId: SiteId, payloadKind: WorkOrderPayload['kind']): number {
  let multiplier = 1;
  for (const tool of Object.values(s.assets.tools)) {
    if (tool.siteId !== siteId) continue;
    const catalogEntry = BALANCE.tools[tool.catalogKey];
    // Widening cast, not an `any` escape: each tool's appliesTo tuple (e.g.
    // diagnosticKit's readonly ['repair', 'maintenance']) only covers ITS
    // OWN slice of WorkOrderPayload['kind'], never the full union — so
    // `.includes(payloadKind)` wouldn't type-check against the narrower
    // tuple type directly. Widening to readonly string[] is safe because
    // every element of every tuple is already a string literal.
    if ((catalogEntry.appliesTo as readonly string[]).includes(payloadKind)) {
      multiplier *= catalogEntry.multiplier;
    }
  }
  return multiplier;
}

// Beta B4.2 anchor-eligibility input (§5.1/§2 round-7): every rack at
// `siteId` matching `tier` exactly and currently online — fills the "list
// all racks at a site" gap contracts.ts's own T4.2 header note 5 flagged
// (no such selector existed anywhere in assets/topology). Resolves site via
// topology's selectSiteOfRack directly — selector files may freely
// cross-import each other's bodies (same precedent as thermal.ts importing
// from assets.ts/power.ts/topology.ts). contracts.ts's tick() combines this
// with its own usedComputeSlotsOnRack to derive "dedicated-capable" —
// "capable" (online + right tier + at-site) is this selector's job;
// "dedicated" (0 assigned compute slots) is contracts' own state to know.
export function selectOnlineRacksAtSiteByTier(s: Readonly<GameState>, siteId: SiteId, tier: HardwareTier): RackId[] {
  const racks: RackId[] = [];
  for (const rack of Object.values(s.assets.racks)) {
    if (rack.tier !== tier || !rack.online) continue;
    if (selectSiteOfRack(s, rack.id) !== siteId) continue;
    racks.push(rack.id);
  }
  return racks.sort();
}

// Beta B4.3 (orchestration auto-assign, §3.10): every owned rack's id,
// regardless of tier/site/online status — the base candidate universe for
// contracts.ts's selectBestRackForContract (shared, byte-for-byte, between
// contracts.tick's auto-assign step and selectAssignmentSuggestion). No
// tier/site/online filter here — those are the ranking function's own
// legality gates (mirroring contract.assign's manual legality exactly, which
// never filters by site either; Beta stays single-site, global-
// constraints.md). Fills the same "list all racks" gap contracts.ts's own
// T4.2 header note 5 flagged (selectOnlineRacksAtSiteByTier above only
// covers an EXACT tier+site match; auto-assign needs the full universe
// since an unplaced contract has no site of its own yet).
export function selectAllRackIds(s: Readonly<GameState>): RackId[] {
  return Object.values(s.assets.racks)
    .map((rack) => rack.id)
    .sort();
}

// Beta B3.5 (orchestration auto-maintenance, §3.10) — fills the same "list
// every owned X" gap selectAllRackIds (above) fills for racks, but for
// cooling units: no selector anywhere exposed the cooling-unit registry
// before this task (selectCoolingCapacityMW, above, only ever aggregates a
// room's total online rating — it never surfaces individual unit ids/
// condition). workforce.ts's auto-maintenance step needs to walk every
// cooling unit's condition the same way it walks every rack's, so this and
// selectCoolingUnit (below) mirror selectAllRackIds/selectRack exactly.
export function selectAllCoolingUnitIds(s: Readonly<GameState>): CoolingUnitId[] {
  return Object.values(s.assets.coolingUnits)
    .map((unit) => unit.id)
    .sort();
}

export function selectCoolingUnit(s: Readonly<GameState>, coolingUnitId: CoolingUnitId): CoolingUnit | null {
  return s.assets.coolingUnits[coolingUnitId] ?? null;
}
