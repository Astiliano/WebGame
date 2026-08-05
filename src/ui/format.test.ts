// Unit tests for the display-copy layer (task-B6.0-brief.md). Exercised
// against the midgame fixture (real cross-referenced topology/assets) so
// rackLabel/slotLabel's row+slot joins have something real to resolve.
import { describe, expect, it } from 'vitest';
import { COOLING_UNIT_1, RACK_AC1_1, RACK_AC1_2 } from '@core/domains/__fixtures__/assets.realistic';
import { CONTRACT_ID_CPU_INFERENCE_1, contractsRealisticState } from '@core/domains/__fixtures__/contracts.realistic';
import { ROOM_PDX_1_STARTER, ROW_PDX_1_1, ROW_PDX_1_3 } from '@core/domains/__fixtures__/topology.realistic';
import { rackId, roomId, slotId, staffId } from '@core/ids';
import { gameStateMidgame } from '@core/fixtures/gameState.midgame';
import type { GameState } from '@core/types';
import {
  alertSubjectLabel,
  assignContractorLabel,
  buildProgressLabel,
  coolingPurchaseLabel,
  coolingUnitLabel,
  contractBuyoutLabel,
  contractLabel,
  crewOptionLabel,
  drWarningCopy,
  durationFmt,
  eventCopy,
  generationLaunchCopy,
  incidentCopy,
  jobsToNextLevelCopy,
  moneyFmt,
  offerLabel,
  openRowCopy,
  partsEtaCopy,
  partsStockCopy,
  partsStockoutCopy,
  rackLabel,
  rateCopy,
  refreshQueueItemLabel,
  roomAbandonWarningCopy,
  roomBuildDurationLabel,
  roomLabel,
  roomPaybackCopy,
  rowBreakerUpgradeLabel,
  salaryPerDayCopy,
  siteFeedUpgradeLabel,
  skillLabel,
  slotLabel,
  spendAuthLabel,
  staffRoleEffectCopy,
  staffRoleLabel,
  tierSpecCopy,
  toolEffectCopy,
  toolLabel,
  unacknowledgedIncidentsCopy,
  workOrderClaimantLabel,
  workOrderCopy,
  workOrderKindLabel,
} from './format';

const state: GameState = gameStateMidgame;

describe('moneyFmt', () => {
  it('formats whole-dollar cents with no decimals by default', () => {
    expect(moneyFmt(150_000)).toBe('$1,500');
  });

  it('shows cents when the value is not a whole dollar', () => {
    expect(moneyFmt(432_050)).toBe('$4,320.50');
  });
});

describe('durationFmt', () => {
  it('renders days and hours', () => {
    expect(durationFmt(2 * 86_400 + 3 * 3600)).toBe('2d 3h');
  });

  it('always includes the day count, even at zero', () => {
    expect(durationFmt(5 * 3600)).toBe('0d 5h');
  });

  it('renders Expired at or below zero', () => {
    expect(durationFmt(0)).toBe('Expired');
    expect(durationFmt(-100)).toBe('Expired');
  });
});

describe('rackLabel', () => {
  it('labels a rack by row-letter + 1-indexed slot position, never the raw id', () => {
    const label = rackLabel(state, RACK_AC1_1);
    expect(label).toBe('Rack A1');
    expect(label).not.toMatch(/rack-ac1/);
  });

  it('gives the second slot in the same row the next number', () => {
    expect(rackLabel(state, RACK_AC1_2)).toBe('Rack A2');
  });

  it('falls back gracefully for an unknown rack id, without leaking it', () => {
    const label = rackLabel(state, rackId('rack-does-not-exist'));
    expect(label).toBe('Unknown rack');
  });
});

describe('slotLabel', () => {
  it('labels an empty slot by row + position', () => {
    // row 2's slots are all empty in the topology fixture.
    const label = slotLabel(state, slotId('slot-row-pdx-1-2-1'));
    expect(label).toBe('Row 2 · Slot 1');
    expect(label).not.toMatch(/-slot-\d/);
  });
});

describe('coolingUnitLabel', () => {
  it('labels a cooling unit by its floor position, never the raw id', () => {
    const label = coolingUnitLabel(state, COOLING_UNIT_1);
    expect(label).toBe('Cooling 1');
    expect(label).not.toMatch(/cooling-pdx/);
  });
});

describe('roomLabel', () => {
  it('names the starter room "Starter Room" regardless of raw id', () => {
    const room = state.topology.rooms[ROOM_PDX_1_STARTER];
    if (!room) throw new Error('fixture missing starter room');
    expect(roomLabel(room)).toBe('Starter Room — Active');
  });

  it('names a leased non-starter room by acquisition', () => {
    expect(roomLabel({ isStarterRoom: false, acquisition: 'leased', status: 'active' })).toBe('Leased Room — Active');
  });
});

describe('buildProgressLabel', () => {
  it('renders a rounded percentage', () => {
    expect(buildProgressLabel(0)).toBe('0% built');
    expect(buildProgressLabel(0.42)).toBe('42% built');
    expect(buildProgressLabel(1)).toBe('100% built');
  });

  it('clamps out-of-range progress rather than rendering a negative/over-100 value', () => {
    expect(buildProgressLabel(-0.5)).toBe('0% built');
    expect(buildProgressLabel(1.5)).toBe('100% built');
  });
});

describe('roomBuildDurationLabel', () => {
  it('renders hours and minutes from ticks (1 tick = 1 sim second)', () => {
    expect(roomBuildDurationLabel(3600)).toBe('1h 0m');
    expect(roomBuildDurationLabel(9000)).toBe('2h 30m');
  });

  it('renders 0h 0m for zero/negative/non-finite ticks, never throwing', () => {
    expect(roomBuildDurationLabel(0)).toBe('0h 0m');
    expect(roomBuildDurationLabel(-100)).toBe('0h 0m');
    expect(roomBuildDurationLabel(Infinity)).toBe('0h 0m');
  });
});

describe('crewOptionLabel', () => {
  it('combines crew count and projected duration', () => {
    expect(crewOptionLabel(2, 9000)).toBe('2 crew — ~2h 30m');
    expect(crewOptionLabel(1, 3600)).toBe('1 crew — ~1h 0m');
  });
});

describe('roomPaybackCopy', () => {
  it('renders the rounded lease-day breakeven', () => {
    expect(roomPaybackCopy(2_700_000, 15_000)).toBe('Buys back in ~180 leased days');
  });

  it('rounds a non-exact ratio', () => {
    expect(roomPaybackCopy(100_000, 3_000)).toBe('Buys back in ~33 leased days');
  });
});

describe('offerLabel', () => {
  it('renders archetype, rack count, duration, and rate — never a raw offer id', () => {
    const label = offerLabel({ archetype: 'inference', computeSlots: 2, durationTicks: null, ratePerHourCents: 43_200 });
    expect(label).toBe('Inference — 2 racks · Ongoing · $432/hr');
  });

  it('pluralizes a single rack correctly and renders a fixed duration', () => {
    const label = offerLabel({ archetype: 'batch', computeSlots: 1, durationTicks: 3600, ratePerHourCents: 100_00 });
    expect(label).toBe('Batch — 1 rack · 0d 1h · $100/hr');
  });

  it('shows cents when the rate is not a whole dollar', () => {
    const label = offerLabel({ archetype: 'inference', computeSlots: 1, durationTicks: null, ratePerHourCents: 7_250 });
    expect(label).toContain('$72.50/hr');
  });
});

describe('contractLabel', () => {
  it('includes an ordinal, offer copy, and placement status — never the raw contract id', () => {
    const contract = contractsRealisticState.active[CONTRACT_ID_CPU_INFERENCE_1];
    if (!contract) throw new Error('fixture missing contract');
    const label = contractLabel(contract, 1);
    expect(label).toContain('Contract #1');
    expect(label).toContain('Placed');
    expect(label).not.toMatch(/contract-cpu-inf/);
  });
});

describe('eventCopy / incidentCopy', () => {
  it('composes a subject + phrase into a full human sentence', () => {
    expect(eventCopy('thermal.overTemp', 'Room 1')).toBe('Room 1 over temperature');
    expect(eventCopy('power.breakerTripped', 'Row 1')).toBe('Row 1 breaker tripped');
  });

  it('falls back to a generic phrase for an unrecognized kind, still human', () => {
    expect(eventCopy('made.upKind', 'Something')).toBe('Something issue');
  });

  it('incidentCopy defers to eventCopy using the incident kind', () => {
    expect(incidentCopy({ kind: 'rack.failed' }, 'Rack A1')).toBe('Rack A1 rack failure');
  });

  it('renders budget.breach as the pre-composed subjectLabel verbatim, never subject+phrase concatenation', () => {
    // budget.breach's subjectLabel is already a full sentence (see
    // alertSubjectLabel's tests below) — eventCopy must pass it through
    // untouched rather than appending EVENT_KIND_PHRASE's old 'budget
    // breach' fragment, which produced the broken "A budget category budget
    // breach".
    expect(eventCopy('budget.breach', 'A budget envelope was breached')).toBe('A budget envelope was breached');
    expect(eventCopy('budget.breach', 'Repairs budget over cap')).toBe('Repairs budget over cap');
  });
});

describe('alertSubjectLabel', () => {
  it('resolves a room refId to its name for thermal.overTemp', () => {
    expect(alertSubjectLabel(state, 'thermal.overTemp', ROOM_PDX_1_STARTER)).toBe('Starter Room');
  });

  it('resolves a row refId to its row label for breaker conditions', () => {
    expect(alertSubjectLabel(state, 'power.breakerTripped', ROW_PDX_1_1)).toBe('Row 1');
    expect(alertSubjectLabel(state, 'breaker.tripped', ROW_PDX_1_3)).toBe('Row 3');
  });

  it('resolves a rack refId to its rack label for rack.failed', () => {
    expect(alertSubjectLabel(state, 'rack.failed', RACK_AC1_1)).toBe('Rack A1');
  });

  it('never leaks the raw refId for an unresolvable id', () => {
    const label = alertSubjectLabel(state, 'thermal.overTemp', roomId('room-does-not-exist'));
    expect(label).not.toMatch(/room-does-not-exist/);
  });

  it('renders budget.breach as a subject-free generic sentence for a coarse (non-category) refId', () => {
    // economy.ts's real emission sites set refId to a work-order-style id or
    // a RoomId, never an EnvelopeCategory (incidents.ts's file-header note
    // 2) — this is the actual shape every real budget.breach incident hits.
    expect(alertSubjectLabel(state, 'budget.breach', 'wo-1234')).toBe('A budget envelope was breached');
    expect(alertSubjectLabel(state, 'budget.breach', ROOM_PDX_1_STARTER)).toBe('A budget envelope was breached');
  });

  it('renders budget.breach as a category-specific sentence when refId IS a real category string', () => {
    // Forward-compatible with incidents.ts's flagged fix (economy.ts passing
    // the category via refId) — nothing emits this shape today, but this
    // function must already do the right thing when it does.
    expect(alertSubjectLabel(state, 'budget.breach', 'repairs')).toBe('Repairs budget over cap');
  });
});

describe('workOrder copy', () => {
  it('labels every payload kind with title-case human copy', () => {
    expect(workOrderKindLabel('repair')).toBe('Repair');
    expect(workOrderKindLabel('electricalFitOut')).toBe('Electrical fit-out');
  });

  it('labels spendAuth states in plain language', () => {
    expect(spendAuthLabel('pending')).toBe('Awaiting authorization');
    expect(spendAuthLabel('rejected')).toBe('Rejected — over budget');
  });

  it('composes a full work-order copy line', () => {
    expect(workOrderCopy({ payload: { kind: 'repair', targetAssetId: RACK_AC1_1, costCents: 80_000 }, spendAuth: 'pending' })).toBe(
      'Repair — Awaiting authorization',
    );
  });
});

describe('workOrderClaimantLabel', () => {
  it('reads "Contractor" for a contractor job, regardless of claimedBy/role', () => {
    expect(workOrderClaimantLabel({ claimedBy: null, contractor: true }, null)).toBe('Contractor');
  });

  it('reads "Unclaimed" for an in-house job with no claimant', () => {
    expect(workOrderClaimantLabel({ claimedBy: null, contractor: false }, null)).toBe('Unclaimed');
  });

  it("reads the claimant's role label for a claimed in-house job", () => {
    expect(workOrderClaimantLabel({ claimedBy: staffId('staff-technician-1'), contractor: false }, 'technician')).toBe('Technician');
  });
});

describe('unacknowledgedIncidentsCopy', () => {
  it('reads as a quiet empty state at zero, never a bare "0"', () => {
    expect(unacknowledgedIncidentsCopy(0)).toBe('No unacknowledged incidents');
  });

  it('pluralizes correctly', () => {
    expect(unacknowledgedIncidentsCopy(1)).toBe('1 unacknowledged incident');
    expect(unacknowledgedIncidentsCopy(3)).toBe('3 unacknowledged incidents');
  });
});

describe('refreshQueueItemLabel', () => {
  it('reads as a full sentence at zero — an active, empty queue, never a bare "0" (§6.6 absent-not-zeroed)', () => {
    const label = refreshQueueItemLabel(0);
    expect(label).toBe('Refresh queue empty — no previous-gen hardware');
    expect(label).not.toBe('0');
  });

  it('pluralizes correctly for non-zero counts', () => {
    expect(refreshQueueItemLabel(1)).toBe('1 rack awaiting refresh');
    expect(refreshQueueItemLabel(3)).toBe('3 racks awaiting refresh');
  });
});

describe('generationLaunchCopy', () => {
  it('composes the launched tier and the current superseded count into human copy', () => {
    expect(generationLaunchCopy('G2', 3)).toBe('New hardware generation: G2 launched — 3 racks now previous-gen');
  });

  it('pluralizes a single superseded rack correctly', () => {
    expect(generationLaunchCopy('L1', 1)).toBe('New hardware generation: L1 launched — 1 rack now previous-gen');
  });
});

describe('staffRoleLabel', () => {
  it('labels every StaffRole in plain language', () => {
    expect(staffRoleLabel('founder')).toBe('Founder');
    expect(staffRoleLabel('technician')).toBe('Technician');
    expect(staffRoleLabel('electrician')).toBe('Electrician');
    expect(staffRoleLabel('pm')).toBe('PM');
  });
});

describe('staffRoleEffectCopy', () => {
  it('keeps the PM stacking note accurate but simple (task-B6.1-brief.md verbatim)', () => {
    expect(staffRoleEffectCopy('pm')).toBe('Adds +1 concurrent job per tech; site-wide speed bonus.');
  });

  it('describes technician and electrician labor scope', () => {
    expect(staffRoleEffectCopy('technician')).toContain('repair');
    expect(staffRoleEffectCopy('electrician')).toContain('electrical fit-out');
  });
});

describe('skillLabel', () => {
  it('renders a plain "Level N" for every skill value', () => {
    expect(skillLabel(1)).toBe('Level 1');
    expect(skillLabel(2)).toBe('Level 2');
    expect(skillLabel(3)).toBe('Level 3');
  });
});

describe('salaryPerDayCopy', () => {
  it('renders whole-dollar salary with a /day suffix', () => {
    expect(salaryPerDayCopy(40_000)).toBe('$400/day');
    expect(salaryPerDayCopy(70_000)).toBe('$700/day');
  });
});

describe('jobsToNextLevelCopy', () => {
  it('renders "8/12 jobs to level 2" style copy at skill 1 (task-B6.1-brief.md verbatim example)', () => {
    expect(jobsToNextLevelCopy(8, 1)).toBe('8/12 jobs to level 2');
  });

  it('counts within-level progress relative to the current level\'s own floor', () => {
    expect(jobsToNextLevelCopy(15, 2)).toBe('3/12 jobs to level 3');
  });

  it('reads "Max level" at skill 3, never a nonsensical target level 4', () => {
    expect(jobsToNextLevelCopy(30, 3)).toBe('Max level');
  });
});

describe('toolLabel', () => {
  it('labels every catalog tool key in plain title-case', () => {
    expect(toolLabel('serverLift')).toBe('Server Lift');
    expect(toolLabel('palletJack')).toBe('Pallet Jack');
    expect(toolLabel('diagnosticKit')).toBe('Diagnostic Kit');
    expect(toolLabel('electricalToolset')).toBe('Electrical Toolset');
  });
});

describe('toolEffectCopy', () => {
  it('composes the catalog multiplier and applicable job kinds into human copy', () => {
    expect(toolEffectCopy('serverLift')).toBe('+25% speed on Install, Move');
    expect(toolEffectCopy('palletJack')).toBe('+15% speed on Move');
    expect(toolEffectCopy('diagnosticKit')).toBe('+25% speed on Repair, Maintenance');
    expect(toolEffectCopy('electricalToolset')).toBe('+30% speed on Electrical fit-out');
  });
});

describe('tierSpecCopy', () => {
  it('composes computeSlots and maxDrawMW (1 decimal) for every hardware tier, straight from BALANCE.tiers', () => {
    expect(tierSpecCopy('AC1')).toBe('4 compute slots · 1.0MW max draw');
    expect(tierSpecCopy('G1')).toBe('4 compute slots · 2.5MW max draw');
    expect(tierSpecCopy('G2')).toBe('6 compute slots · 4.0MW max draw');
    expect(tierSpecCopy('L1')).toBe('8 compute slots · 6.0MW max draw');
  });
});

describe('rateCopy', () => {
  it('formats a whole-dollar cents-per-MWh rate with the /MWh suffix', () => {
    expect(rateCopy(8_000)).toBe('$80/MWh');
  });

  it('formats a peak-band rate (base x 1.35)', () => {
    expect(rateCopy(10_800)).toBe('$108/MWh');
  });
});

describe('drWarningCopy', () => {
  const interval = { startTick: 10_000, durationTicks: 3_600, curtailFraction: 0.5, paymentCentsPerMWhAvoided: 12_000 };

  it('reads as an upcoming countdown before the interval starts', () => {
    // 5000 ticks before start = 1h 23m (5000/60=83.33 -> rounds to 83min -> 1h23m).
    const copy = drWarningCopy(interval, 5_000);
    expect(copy).toContain('scheduled demand-response event in');
    expect(copy).toContain('50% curtailment');
    expect(copy).toContain('$120/MWh avoided');
    expect(copy).not.toMatch(/active|curtailing/);
  });

  it('reads as an active curtailment notice with remaining time during the interval', () => {
    const copy = drWarningCopy(interval, 11_000); // 1000 ticks into the 3600-tick window
    expect(copy).toContain('curtailing power');
    expect(copy).toContain('50% curtailment');
    expect(copy).toContain('$120/MWh avoided');
    expect(copy).toContain('ends in');
  });

  it('never leaks a raw interval id or site id (no machine ids)', () => {
    const copy = drWarningCopy(interval, 5_000);
    expect(copy).not.toMatch(/site-|interval-|dr-/);
  });
});

describe('partsStockCopy', () => {
  it('pluralizes correctly', () => {
    expect(partsStockCopy(0)).toBe('0 parts in stock');
    expect(partsStockCopy(1)).toBe('1 part in stock');
    expect(partsStockCopy(5)).toBe('5 parts in stock');
  });
});

describe('partsEtaCopy', () => {
  it('composes qty and durationFmt-formatted ETA', () => {
    expect(partsEtaCopy(5, 14_400)).toBe(`5 parts — arriving in ${durationFmt(14_400)}`);
    expect(partsEtaCopy(1, 3_600)).toBe(`1 part — arriving in ${durationFmt(3_600)}`);
  });
});

describe('partsStockoutCopy', () => {
  it('pluralizes the blocked-repair count', () => {
    expect(partsStockoutCopy(1)).toBe('1 repair blocked — parts stockout');
    expect(partsStockoutCopy(3)).toBe('3 repairs blocked — parts stockout');
  });
});

// Whole-branch review fix wave (findings A1-A3, zero-UI trio): row leasing,
// breaker/feed upgrades, cooling purchase, contract buyout, and manual
// contractor assignment all had zero UI dispatch surface — this copy layer
// is what the new controls render through.
describe('openRowCopy', () => {
  it('states the real cost honestly ($0 direct — no fabricated price)', () => {
    expect(openRowCopy()).toContain('no direct cost');
    expect(openRowCopy()).not.toMatch(/\$/);
  });
});

describe('rowBreakerUpgradeLabel', () => {
  it('names the target level and price for a G2 upgrade', () => {
    expect(rowBreakerUpgradeLabel('g2', 1_000_000)).toBe('Upgrade Breaker to G2 — $10,000');
  });

  it('names the target level and price for an L1 upgrade', () => {
    expect(rowBreakerUpgradeLabel('l1', 1_500_000)).toBe('Upgrade Breaker to L1 — $15,000');
  });
});

describe('siteFeedUpgradeLabel', () => {
  it('shows the MW gain and price', () => {
    expect(siteFeedUpgradeLabel(10, 2_500_000)).toBe('Upgrade Site Feed +10MW — $25,000');
  });
});

describe('coolingPurchaseLabel', () => {
  it('shows the price', () => {
    expect(coolingPurchaseLabel(1_200_000)).toBe('Add Cooling — $12,000');
  });
});

describe('roomAbandonWarningCopy', () => {
  it('warns generically for a non-starter room', () => {
    expect(roomAbandonWarningCopy({ isStarterRoom: false })).not.toMatch(/starter/i);
    expect(roomAbandonWarningCopy({ isStarterRoom: false })).toContain('cannot be undone');
  });

  it('calls out the starter room explicitly (the domain has no isStarterRoom carve-out for voluntary abandon)', () => {
    expect(roomAbandonWarningCopy({ isStarterRoom: true })).toMatch(/starter room/i);
  });
});

describe('contractBuyoutLabel', () => {
  it('shows the price and the 3x-daily-revenue multiplier', () => {
    expect(contractBuyoutLabel(129_600)).toBe('Buy Out — $1,296 (3x daily revenue)');
  });

  it('is cents-precise for a non-whole-dollar cost (an odd hourly rate lands here)', () => {
    expect(contractBuyoutLabel(129_650)).toBe('Buy Out — $1,296.50 (3x daily revenue)');
  });
});

describe('assignContractorLabel', () => {
  it('reads as no direct cost for a zero-cost job (every non-repair kind)', () => {
    expect(assignContractorLabel(0)).toBe('Assign Contractor — no direct cost');
  });

  it('shows the 2x-multiplied price for a costed (repair) job', () => {
    expect(assignContractorLabel(160_000)).toBe('Assign Contractor — $1,600 (2x cost)');
  });
});
