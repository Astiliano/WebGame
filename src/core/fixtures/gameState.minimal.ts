// Smallest valid alpha state (task-T5.4-brief.md): 1 site, 1 leased starter
// room, 1 energized row with its slots, 1 installed+online AC1 rack, 1
// active cpu-inference contract with its placement on that rack, the
// founder, an active Verdigris trial on the starter site, an otherwise-
// initial economy, day 0. Hand-authored (unlike gameState.midgame.ts, which
// is assembled — R14 — from every domain's own __fixtures__/*.realistic.ts)
// because this fixture's whole point is to BE the minimal narrative: the
// first playable moment of a brand-new game, not a composite of each
// domain's independently-authored "interesting" scenario.
//
// Ids follow the same derivation conventions the real reducer would produce
// (topology.ts's nextRoomId/nextRowId/slotIdsForRow — `${parent}-room-N`,
// `${roomId}-row-N`, `${rowId}-slot-N`) so this reads as "what a fresh game
// actually looks like", not an arbitrary placeholder.
import { BALANCE } from '../balance';
import { contractId, offerId, placementId, rackId, roomId, rowId, siteId, slotId, staffId } from '../ids';
import type { ActiveContract, ContractsState, Offer, Placement } from '../domains/contracts';
import { initialEconomyState } from '../domains/economy';
import { initialEventsState } from '../domains/events';
import { initialIncidentsState } from '../domains/incidents';
import { initialConstructionState } from '../domains/construction';
import { initialNetworkState } from '../domains/network';
import { initialPowerState } from '../domains/power';
import { initialProgressionState } from '../domains/progression';
import type { Rack } from '../domains/assets';
import type { Room, Row, Site, Slot } from '../domains/topology';
import { initialThermalState } from '../domains/thermal';
import type { VerdigrisState } from '../domains/verdigris';
import type { StaffMember, WorkforceState } from '../domains/workforce';
import { CURRENT_VERSION } from '../save';
import type { GameState } from '../types';

export const MINIMAL_SITE_ID = siteId('site-pdx-1');
export const MINIMAL_ROOM_ID = roomId('site-pdx-1-room-1');
export const MINIMAL_ROW_ID = rowId('site-pdx-1-room-1-row-1');
export const MINIMAL_SLOT_IDS = Array.from({ length: BALANCE.rowSlots }, (_, i) => slotId(`${MINIMAL_ROW_ID}-slot-${String(i + 1)}`));
export const MINIMAL_OCCUPIED_SLOT_ID = MINIMAL_SLOT_IDS[0] ?? slotId(`${MINIMAL_ROW_ID}-slot-1`); // BALANCE.rowSlots is always >= 1; the fallback keeps this non-partial for the type checker
export const MINIMAL_RACK_ID = rackId('rack-ac1-1');
export const MINIMAL_FOUNDER_ID = staffId('staff-founder');
export const MINIMAL_CONTRACT_ID = contractId('contract-cpu-inf-1');
export const MINIMAL_PLACEMENT_ID = placementId('placement-1');

const site: Site = {
  id: MINIMAL_SITE_ID,
  name: 'PDX-1',
  feedCapacityMW: BALANCE.site1.stockFeedMW,
  feedUpgradesPurchased: 0,
};

const starterRoom: Room = {
  id: MINIMAL_ROOM_ID,
  siteId: MINIMAL_SITE_ID,
  acquisition: 'leased',
  leasePerDayCents: BALANCE.roomLeasePerDayCents,
  floorPositions: BALANCE.site1.floorPositions,
  status: 'active',
  openedAtTick: 0,
  isStarterRoom: true,
  facilityFeedCapacityMW: BALANCE.site1.roomFacilityFeedMW,
};

const energizedRow: Row = {
  id: MINIMAL_ROW_ID,
  roomId: MINIMAL_ROOM_ID,
  floorPosition: 1,
  breakerLimitMW: BALANCE.site1.rowBreakerMW,
  breakerUpgrade: 'none',
  energized: true,
};

const slots: Slot[] = MINIMAL_SLOT_IDS.map((id) => ({
  id,
  rowId: MINIMAL_ROW_ID,
  rackId: id === MINIMAL_OCCUPIED_SLOT_ID ? MINIMAL_RACK_ID : null,
}));

const installedRack: Rack = {
  id: MINIMAL_RACK_ID,
  tier: 'AC1',
  condition: 100,
  ageTicks: 0,
  purchaseCents: BALANCE.tiers.AC1.costCents,
  purchasedAtTick: 0,
  location: { kind: 'slot', slotId: MINIMAL_OCCUPIED_SLOT_ID },
  online: true,
  scheduledFailure: null,
  history: [{ atTick: 0, kind: 'installed' }],
};

const founder: StaffMember = {
  id: MINIMAL_FOUNDER_ID,
  name: 'Founder',
  role: 'founder',
  skill: 3,
  siteId: MINIMAL_SITE_ID,
  salaryPerDayCents: 0,
  jobsCompleted: 0,
};

const workforceState: WorkforceState = {
  staff: { [MINIMAL_FOUNDER_ID]: founder },
  queue: [],
  history: {},
  blueprints: [],
  contractorAutoEscalate: { repairs: false, maintenance: false, freight: false, contractors: false, capex: false, salaries: false },
  parts: {},
  partsOrdersInFlight: {},
};

const starterOffer: Offer = {
  id: offerId('offer-active-cpu-inf-1'),
  archetype: 'inference',
  workloadClass: 'cpu',
  requiredTier: 'AC1',
  computeSlots: 1,
  maxDrawMW: 0.3,
  ratePerHourCents: 4_320,
  durationTicks: null,
  slaUptimePct: 99.0,
  expiresAtTick: 50_000,
  anchor: false,
};

const starterPlacement: Placement = {
  id: MINIMAL_PLACEMENT_ID,
  contractId: MINIMAL_CONTRACT_ID,
  rackId: MINIMAL_RACK_ID,
  suspended: false,
  suspendedReason: null,
};

const starterContract: ActiveContract = {
  id: MINIMAL_CONTRACT_ID,
  offer: starterOffer,
  acceptedAtTick: 0,
  placements: [MINIMAL_PLACEMENT_ID],
  outages: [],
  breaches: 0,
  cancelled: false,
  anchorVariant: null,
  anchorBonusStars: null,
  anchorSignedTier: null,
};

const contractsState: ContractsState = {
  board: {},
  active: { [MINIMAL_CONTRACT_ID]: starterContract },
  placements: { [MINIMAL_PLACEMENT_ID]: starterPlacement },
  repPoints: { [MINIMAL_SITE_ID]: 0 },
  anchorSlot: { [MINIMAL_SITE_ID]: null },
  history: [],
  lifetime: { completed: 0, cancelled: 0, breached: 0 },
  nextBoardRefreshTick: {},
  nextRepAccrualTick: null,
  pendingBreachEvaluation: [],
  anchorOfferState: {},
};

// contract-deltas.md: "Trial EV2 grant is NOT created by verdigris.tick —
// I3's new-game initialGameState seeds SiteVerdigris.trial ... for the
// starter site" — this fixture IS that seeding, in the absence of a
// dedicated initialGameState assembly function landing yet.
const verdigrisState: VerdigrisState = {
  perSite: { [MINIMAL_SITE_ID]: { tier: 0, trial: { remainingTicks: BALANCE.trialEv2DurationTicks } } },
};

export const gameStateMinimal: GameState = {
  meta: { seed: 'minimal-alpha', saveVersion: CURRENT_VERSION, tick: 0 },
  topology: {
    sites: { [MINIMAL_SITE_ID]: site },
    rooms: { [MINIMAL_ROOM_ID]: starterRoom },
    rows: { [MINIMAL_ROW_ID]: energizedRow },
    slots: Object.fromEntries(slots.map((slot) => [slot.id, slot])),
  },
  verdigris: verdigrisState,
  assets: {
    racks: { [MINIMAL_RACK_ID]: installedRack },
    coolingUnits: {},
    tools: {},
    preventedFailureCount: 0,
    unlockedTiers: ['AC1'],
    lifetimeAggregates: { failures: 0, repairs: 0, maintenances: 0 },
    overTempRooms: {},
    // 2, not 1: purchased-asset ids mint as `rack-<tier>-<seq>` (assets.ts),
    // and this fixture's installed rack is hardcoded 'rack-ac1-1' — seq 1
    // would let the first purchase overwrite it (same collision new-game.ts
    // fixed in I5's first-hour regression round).
    nextAssetSeq: 2,
    // Additive (Beta B1.1) — nothing fired against this fixture.
    generationLaunches: { fired: [] },
  },
  // power/thermal recompute their whole state fresh from selectors every
  // tick() (domains/power.ts, domains/thermal.ts) — starting from their
  // plain initial() state is exact, not an approximation; the first tick()
  // call populates real draw/temp numbers for the one row/room above.
  power: initialPowerState(),
  thermal: initialThermalState(),
  workforce: workforceState,
  construction: initialConstructionState(),
  contracts: contractsState,
  economy: initialEconomyState(),
  network: initialNetworkState(),
  events: initialEventsState(),
  progression: initialProgressionState(),
  incidents: initialIncidentsState(),
};
