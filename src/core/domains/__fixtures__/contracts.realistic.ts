// Realistic ContractsState fixture (task-T4.1-brief.md). 4 board offers (2
// cpu-inference, 1 gpu-batch, 1 gpu-inference), 3 active contracts placed on
// racks matching the `topology.realistic` / `assets.realistic` fixture ids
// (`rack-ac1-1`, `rack-ac1-2`, `rack-g1-1`, site `site-pdx-1`), 1 closed
// non-exempt outage interval, repPoints 23 (below the 55-point 3★
// threshold — no anchor is eligible yet), anchorSlot null. Domain-file
// import allow-list (global-constraints.md): only `../../ids` and the
// domain's own relative types here — the full GameState composition (this
// fixture + stubOnlyState + a chosen "now" tick) is assembled by consuming
// test files under src/core/selectors/, which carry no such restriction.
//
// Site id reconciled to 'site-pdx-1' (task-T5.4-brief.md / contract-deltas.md
// "FIXTURE ID DIVERGENCE" — topology is the structural source; this fixture
// previously used 'PDX-1', which never matched topology/assets/incidents/
// verdigris's 'site-pdx-1'). Every consumer imports CONTRACTS_FIXTURE_SITE_ID
// rather than hardcoding the literal, so this is a value-only change.
import { contractId, offerId, placementId, rackId, siteId } from '../../ids';
import type { ActiveContract, ContractsState, Offer, OutageInterval, Placement } from '../contracts';

export const CONTRACTS_FIXTURE_SITE_ID = siteId('site-pdx-1');
export const CONTRACTS_FIXTURE_RACK_AC1_1 = rackId('rack-ac1-1');
export const CONTRACTS_FIXTURE_RACK_AC1_2 = rackId('rack-ac1-2');
export const CONTRACTS_FIXTURE_RACK_G1_1 = rackId('rack-g1-1');

// Reference "now" tick for consumers exercising trailing-window selectors
// (e.g. selectIsSLAHealthy) against this fixture.
export const CONTRACTS_FIXTURE_NOW_TICK = 500;

export const CONTRACT_ID_CPU_INFERENCE_1 = contractId('contract-cpu-inf-1');
export const CONTRACT_ID_CPU_INFERENCE_2 = contractId('contract-cpu-inf-2');
export const CONTRACT_ID_GPU_INFERENCE_1 = contractId('contract-gpu-inf-1');

export const PLACEMENT_ID_1 = placementId('placement-1');
export const PLACEMENT_ID_2 = placementId('placement-2');
export const PLACEMENT_ID_3 = placementId('placement-3');

// --- Board offers: 2 cpu-inference, 1 gpu-batch, 1 gpu-inference ---

const boardCpuInference1: Offer = {
  id: offerId('offer-board-cpu-inf-1'),
  archetype: 'inference',
  workloadClass: 'cpu',
  requiredTier: 'AC1',
  computeSlots: 1,
  maxDrawMW: 0.3,
  ratePerHourCents: 4_320,
  durationTicks: null,
  slaUptimePct: 99.0,
  expiresAtTick: 9_000,
  anchor: false,
};

const boardCpuInference2: Offer = {
  id: offerId('offer-board-cpu-inf-2'),
  archetype: 'inference',
  workloadClass: 'cpu',
  requiredTier: 'AC1',
  computeSlots: 2,
  maxDrawMW: 0.6,
  ratePerHourCents: 8_640,
  durationTicks: null,
  slaUptimePct: 99.0,
  expiresAtTick: 12_000,
  anchor: false,
};

const boardGpuBatch1: Offer = {
  id: offerId('offer-board-gpu-batch-1'),
  archetype: 'batch',
  workloadClass: 'gpu',
  requiredTier: 'G1',
  computeSlots: 2,
  maxDrawMW: 2.0,
  ratePerHourCents: 32_000,
  durationTicks: 4_320,
  slaUptimePct: 95.0,
  expiresAtTick: 15_000,
  anchor: false,
};

const boardGpuInference1: Offer = {
  id: offerId('offer-board-gpu-inf-1'),
  archetype: 'inference',
  workloadClass: 'gpu',
  requiredTier: 'G1',
  computeSlots: 1,
  maxDrawMW: 1.5,
  ratePerHourCents: 24_000,
  durationTicks: null,
  slaUptimePct: 99.0,
  expiresAtTick: 20_000,
  anchor: false,
};

// --- Active contracts' own (accepted, off-board) offers ---

const activeCpuInference1Offer: Offer = {
  id: offerId('offer-active-cpu-inf-1'),
  archetype: 'inference',
  workloadClass: 'cpu',
  requiredTier: 'AC1',
  computeSlots: 1,
  maxDrawMW: 0.8,
  ratePerHourCents: 11_520,
  durationTicks: null,
  slaUptimePct: 99.0,
  expiresAtTick: 50_000,
  anchor: false,
};

const activeCpuInference2Offer: Offer = {
  id: offerId('offer-active-cpu-inf-2'),
  archetype: 'inference',
  workloadClass: 'cpu',
  requiredTier: 'AC1',
  computeSlots: 1,
  maxDrawMW: 0.6,
  ratePerHourCents: 8_640,
  durationTicks: null,
  slaUptimePct: 99.0,
  expiresAtTick: 50_000,
  anchor: false,
};

const activeGpuInference1Offer: Offer = {
  id: offerId('offer-active-gpu-inf-1'),
  archetype: 'inference',
  workloadClass: 'gpu',
  requiredTier: 'G1',
  computeSlots: 1,
  maxDrawMW: 2.0,
  ratePerHourCents: 32_000,
  durationTicks: null,
  slaUptimePct: 99.0,
  expiresAtTick: 50_000,
  anchor: false,
};

// --- Placements ---

const placement1: Placement = {
  id: PLACEMENT_ID_1,
  contractId: CONTRACT_ID_CPU_INFERENCE_1,
  rackId: CONTRACTS_FIXTURE_RACK_AC1_1,
  suspended: false,
  suspendedReason: null,
};

const placement2: Placement = {
  id: PLACEMENT_ID_2,
  contractId: CONTRACT_ID_CPU_INFERENCE_2,
  rackId: CONTRACTS_FIXTURE_RACK_AC1_2,
  suspended: false,
  suspendedReason: null,
};

const placement3: Placement = {
  id: PLACEMENT_ID_3,
  contractId: CONTRACT_ID_GPU_INFERENCE_1,
  rackId: CONTRACTS_FIXTURE_RACK_G1_1,
  suspended: false,
  suspendedReason: null,
};

// The fixture's one closed, non-exempt outage interval — attached to
// contract-cpu-inf-2 / placement-2. 300 ticks of downtime inside a 500-tick
// elapsed window (fixture "now" = CONTRACTS_FIXTURE_NOW_TICK) drives that
// contract's uptime to 40%, well under its 99% SLA target — the fixture's
// one deliberately SLA-unhealthy contract.
const closedNonExemptOutage: OutageInterval = {
  placementId: PLACEMENT_ID_2,
  startTick: 100,
  endTick: 400,
  slaExempt: false,
};

// --- Active contracts ---

const contractCpuInference1: ActiveContract = {
  id: CONTRACT_ID_CPU_INFERENCE_1,
  offer: activeCpuInference1Offer,
  acceptedAtTick: 50,
  placements: [PLACEMENT_ID_1],
  outages: [],
  breaches: 0,
  cancelled: false,
  anchorVariant: null,
  anchorBonusStars: null,
  anchorSignedTier: null,
};

const contractCpuInference2: ActiveContract = {
  id: CONTRACT_ID_CPU_INFERENCE_2,
  offer: activeCpuInference2Offer,
  acceptedAtTick: 80,
  placements: [PLACEMENT_ID_2],
  outages: [closedNonExemptOutage],
  breaches: 1,
  cancelled: false,
  anchorVariant: null,
  anchorBonusStars: null,
  anchorSignedTier: null,
};

const contractGpuInference1: ActiveContract = {
  id: CONTRACT_ID_GPU_INFERENCE_1,
  offer: activeGpuInference1Offer,
  acceptedAtTick: 120,
  placements: [PLACEMENT_ID_3],
  outages: [],
  breaches: 0,
  cancelled: false,
  anchorVariant: null,
  anchorBonusStars: null,
  anchorSignedTier: null,
};

export const contractsRealisticState: ContractsState = {
  board: {
    [boardCpuInference1.id]: boardCpuInference1,
    [boardCpuInference2.id]: boardCpuInference2,
    [boardGpuBatch1.id]: boardGpuBatch1,
    [boardGpuInference1.id]: boardGpuInference1,
  },
  active: {
    [contractCpuInference1.id]: contractCpuInference1,
    [contractCpuInference2.id]: contractCpuInference2,
    [contractGpuInference1.id]: contractGpuInference1,
  },
  placements: {
    [placement1.id]: placement1,
    [placement2.id]: placement2,
    [placement3.id]: placement3,
  },
  repPoints: {
    [CONTRACTS_FIXTURE_SITE_ID]: 23,
  },
  anchorSlot: {
    [CONTRACTS_FIXTURE_SITE_ID]: null,
  },
  history: [],
  lifetime: { completed: 0, cancelled: 0, breached: 0 },
  // T4.2 additions (domains/contracts.ts note 1) — no board refresh/rep
  // accrual has happened yet against this fixture's "now" (tick 500).
  nextBoardRefreshTick: {},
  nextRepAccrualTick: null,
  // T4.2 review-round-2 addition — no applyEvent(contracts.placementResumed)
  // has queued a pending breach evaluation against this fixture.
  pendingBreachEvaluation: [],
  // Beta B4.2 addition — repPoints (23) is below the 55-point 3★ threshold,
  // so no site here has ever begun an anchor-eligibility episode.
  anchorOfferState: {},
};
