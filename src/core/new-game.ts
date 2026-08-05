// New-game boot state (design §2/§3.5.1, task-I3-brief.md): `initialGameState(seed)`
// assembles the tutorial-ready "first playable moment" — 1 site, 1 leased
// starter room, 1 energized row with its slots, EXACTLY 1 free starter AC1
// rack installed+online (design §2/§3.5.1: the other 2 AC1s the pacing
// table's Day-0 "$29,925" cash figure accounts for are PLAYER PURCHASES
// made during actual play, not part of the boot grant — this function must
// never seed more than the one free rack, or Day-0 cash math no longer
// matches the audited curve), the founder, an active Verdigris trial on the
// starter site (contract-deltas.md: "Trial EV2 grant is NOT created by
// verdigris.tick — I3's new-game initialGameState seeds SiteVerdigris.trial"),
// a starter CPU-inference offer sitting UNACCEPTED on the contract board
// (design §2's first-10-minutes beat: "accept a starter CPU-inference
// contract... drag it onto a rack" is the PLAYER'S first action, so at boot
// this is an offer to accept, not an already-active/placed contract), and an
// otherwise-untouched economy at the full BALANCE.startingCashCents.
//
// Deliberately core-owned (not ui-owned) despite being boot-specific: this
// function is pure (same GameState-literal-assembly style as
// core/fixtures/gameState.minimal.ts, which this closely mirrors structurally
// — see that file's own header for why hand-authoring is correct here rather
// than composing from each domain's independently-authored __fixtures__/
// *.realistic.ts the way gameState.midgame.ts does) and produces a real
// GameState with no browser/DOM dependency; `seed` is the only thing that
// varies between calls (every id below is a static literal — safe because a
// fresh boot always creates exactly one of everything, so there is no
// uniqueness collision to avoid by seed-deriving ids, same reasoning
// gameState.minimal.ts's own header gives).
import { BALANCE } from './balance';
import { CURRENT_VERSION } from './save';
import { offerId, rackId, roomId, rowId, siteId, slotId, staffId } from './ids';
import type { ContractsState, Offer } from './domains/contracts';
import { initialEconomyState } from './domains/economy';
import { initialEventsState } from './domains/events';
import { initialIncidentsState } from './domains/incidents';
import { initialConstructionState } from './domains/construction';
import { initialNetworkState } from './domains/network';
import { initialPowerState } from './domains/power';
import { initialProgressionState } from './domains/progression';
import { ALL_HARDWARE_TIERS } from './domains/assets';
import type { Rack } from './domains/assets';
import type { Room, Row, Site, Slot } from './domains/topology';
import { initialThermalState } from './domains/thermal';
import type { VerdigrisState } from './domains/verdigris';
import type { StaffMember, WorkforceState } from './domains/workforce';
import type { GameState } from './types';

export const NEW_GAME_SITE_ID = siteId('site-pdx-1');
export const NEW_GAME_ROOM_ID = roomId('site-pdx-1-room-1');
export const NEW_GAME_ROW_ID = rowId('site-pdx-1-room-1-row-1');
export const NEW_GAME_SLOT_IDS = Array.from({ length: BALANCE.rowSlots }, (_, i) => slotId(`${NEW_GAME_ROW_ID}-slot-${String(i + 1)}`));
// BALANCE.rowSlots is always >= 1 (site1.floorPositions/rowSlots are fixed
// positive BALANCE constants) — the fallback keeps this non-partial for the
// type checker without asserting/narrowing away the real possibility TS sees.
export const NEW_GAME_OCCUPIED_SLOT_ID = NEW_GAME_SLOT_IDS[0] ?? slotId(`${NEW_GAME_ROW_ID}-slot-1`);
export const NEW_GAME_RACK_ID = rackId('rack-ac1-1');
export const NEW_GAME_FOUNDER_ID = staffId('staff-founder');
export const NEW_GAME_OFFER_ID = offerId('offer-starter-cpu-inf-1');

function buildStarterOffer(): Offer {
  return {
    id: NEW_GAME_OFFER_ID,
    archetype: 'inference',
    workloadClass: 'cpu',
    requiredTier: 'AC1', // "small, accepting-legal on AC1" (I3 dispatch)
    computeSlots: 1,
    maxDrawMW: 0.3,
    ratePerHourCents: 4_320,
    durationTicks: null,
    slaUptimePct: 99.0,
    expiresAtTick: BALANCE.board.offerTtlTicks.max,
    anchor: false,
  };
}

export function initialGameState(seed: string): GameState {
  const site: Site = {
    id: NEW_GAME_SITE_ID,
    name: 'PDX-1',
    feedCapacityMW: BALANCE.site1.stockFeedMW,
    feedUpgradesPurchased: 0,
  };

  const starterRoom: Room = {
    id: NEW_GAME_ROOM_ID,
    siteId: NEW_GAME_SITE_ID,
    acquisition: 'leased',
    leasePerDayCents: BALANCE.roomLeasePerDayCents,
    floorPositions: BALANCE.site1.floorPositions,
    status: 'active',
    openedAtTick: 0,
    isStarterRoom: true,
    facilityFeedCapacityMW: BALANCE.site1.roomFacilityFeedMW,
  };

  const energizedRow: Row = {
    id: NEW_GAME_ROW_ID,
    roomId: NEW_GAME_ROOM_ID,
    floorPosition: 1,
    breakerLimitMW: BALANCE.site1.rowBreakerMW,
    breakerUpgrade: 'none',
    energized: true, // fit-out done (I3 dispatch: "1 energized row ... + fit-out done")
  };

  const slots: Slot[] = NEW_GAME_SLOT_IDS.map((id) => ({
    id,
    rowId: NEW_GAME_ROW_ID,
    rackId: id === NEW_GAME_OCCUPIED_SLOT_ID ? NEW_GAME_RACK_ID : null,
  }));

  const starterRack: Rack = {
    id: NEW_GAME_RACK_ID,
    tier: 'AC1',
    condition: 100,
    ageTicks: 0,
    purchaseCents: BALANCE.tiers.AC1.costCents, // recorded for book-value math, not deducted — this rack is a FREE grant, not a purchase
    purchasedAtTick: 0,
    location: { kind: 'slot', slotId: NEW_GAME_OCCUPIED_SLOT_ID },
    online: true,
    scheduledFailure: null,
    history: [{ atTick: 0, kind: 'installed' }],
  };

  const founder: StaffMember = {
    id: NEW_GAME_FOUNDER_ID,
    name: 'Founder',
    role: 'founder',
    skill: 3,
    siteId: NEW_GAME_SITE_ID,
    salaryPerDayCents: 0,
    jobsCompleted: 0, // a brand-new game's founder hasn't completed any jobs yet; skill:3 is a starting grant, not derived
  };

  const workforceState: WorkforceState = {
    staff: { [NEW_GAME_FOUNDER_ID]: founder },
    queue: [],
    history: {},
    blueprints: [],
    contractorAutoEscalate: { repairs: false, maintenance: false, freight: false, contractors: false, capex: false, salaries: false },
    // Beta B3.4: no site has an explicit depot entry at boot — the starter
    // site behaves as freshly seeded via getDepot's lazy default.
    parts: {},
    partsOrdersInFlight: {},
  };

  const starterOffer = buildStarterOffer();

  // The offer sits on the board, UNACCEPTED — design §2's first-10-minutes
  // beat is the player's own "accept it, drag it onto a rack" action, not
  // something boot pre-completes. active/placements stay empty; no revenue
  // has accrued yet.
  const contractsState: ContractsState = {
    board: { [NEW_GAME_OFFER_ID]: starterOffer },
    active: {},
    placements: {},
    repPoints: { [NEW_GAME_SITE_ID]: 0 },
    anchorSlot: { [NEW_GAME_SITE_ID]: null },
    history: [],
    lifetime: { completed: 0, cancelled: 0, breached: 0 },
    nextBoardRefreshTick: {},
    nextRepAccrualTick: null,
    pendingBreachEvaluation: [],
    anchorOfferState: {},
  };

  // contract-deltas.md: "Trial EV2 grant is NOT created by verdigris.tick —
  // I3's new-game initialGameState seeds SiteVerdigris.trial = {
  // remainingTicks: BALANCE.trialEv2DurationTicks } for the starter site."
  const verdigrisState: VerdigrisState = {
    perSite: { [NEW_GAME_SITE_ID]: { tier: 0, trial: { remainingTicks: BALANCE.trialEv2DurationTicks } } },
  };

  return {
    meta: { seed, saveVersion: CURRENT_VERSION, tick: 0 },
    topology: {
      sites: { [NEW_GAME_SITE_ID]: site },
      rooms: { [NEW_GAME_ROOM_ID]: starterRoom },
      rows: { [NEW_GAME_ROW_ID]: energizedRow },
      slots: Object.fromEntries(slots.map((slot) => [slot.id, slot])),
    },
    verdigris: verdigrisState,
    assets: {
      racks: { [NEW_GAME_RACK_ID]: starterRack },
      coolingUnits: {},
      tools: {},
      preventedFailureCount: 0,
      // Beta B1.1 recorded decision (extends the alpha's own I5 Finding 1
      // affordability-not-mechanism ruling, design §9.1/§3.6): all FOUR
      // tiers are purchasable from Beta start — §8.4's greedy bot "tried L1
      // every day" implies always-purchasable, not gated by an unlock
      // mechanism. Hardware-generation LAUNCHES (BALANCE.generations.
      // launches) are a separate, later concept — scheduled SUPERSESSION
      // events (book value 50%->25%), not purchase gates.
      unlockedTiers: ALL_HARDWARE_TIERS,
      lifetimeAggregates: { failures: 0, repairs: 0, maintenances: 0 },
      overTempRooms: {},
      // Additive (Beta B1.1) — a brand-new game starts before either
      // BALANCE.generations.launches entry has fired.
      generationLaunches: { fired: [] },
      // CRITICAL FIX (found while building first-hour-progression.test.ts,
      // I5 review round 1): must start at 2, not 1. `NEW_GAME_RACK_ID` is
      // hardcoded to `rack-ac1-1` (this file, above) — `applyRackPurchase`
      // (assets.ts) generates a purchased rack's id as
      // `rack-${tier}-${nextAssetSeq}`, so seeding this at 1 meant the
      // player's very first AC1 purchase (the single most common opening
      // move in the entire game) generated the EXACT SAME id as the free
      // starter rack and silently overwrote it in `assets.racks` (object-
      // spread key collision — assets.ts line ~426's `{ ...state.racks,
      // [id]: newRack }`), destroying the starter rack's online/installed
      // state while `topology.slots` still pointed at that (now wrong-
      // shaped) id — a real cross-domain data-corruption bug, confirmed via
      // a scratch repro: `firstRackPost` stopped detecting any online rack
      // in the starter room immediately after a single `rack.purchase`
      // call. Starting at 2 guarantees no auto-generated id ever collides
      // with a hardcoded seed id.
      nextAssetSeq: 2,
    },
    // power/thermal recompute their whole state fresh from selectors every
    // tick() (domains/power.ts, domains/thermal.ts) — starting from their
    // plain initial() state is exact, not an approximation; the first
    // tick() call populates real draw/temp numbers for the one row/room
    // above (same reasoning gameState.minimal.ts's own header gives).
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
}
