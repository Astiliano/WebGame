// Frozen selector signatures + SelectorBag skeleton (task-F9-brief.md,
// arch §4). Every function named here is FINAL as of Foundation — owning
// tracks replace bodies in-place, never signatures (a signature change is a
// review-blocking diff, per the brief).
import { describe, expect, test } from 'vitest';
import * as topology from './topology';
import * as assets from './assets';
import * as power from './power';
import * as thermal from './thermal';
import * as workforce from './workforce';
import * as construction from './construction';
import * as contracts from './contracts';
import * as economy from './economy';
import * as network from './network';
import * as events from './events';
import * as verdigris from './verdigris';
import * as incidents from './incidents';
import * as progression from './progression';
import { selectorBag } from './index';
import type { SelectorBag } from './index';

// name -> [module, expected exported function names], transcribed verbatim
// from tasks T1.1/T1.3/T1.5/T2.1/T2.3/T3.1/T4.1/T4.3/T4.4/T6.3's selector lists.
const DOMAINS_WITH_SELECTORS: Record<string, { mod: object; names: string[] }> = {
  topology: {
    mod: topology,
    names: [
      'selectSlotsForRow',
      'selectRowForSlot',
      'selectRoomForRow',
      'selectSiteForRoom',
      'selectOpenFloorPositions',
      'selectRowsInRoom',
      'selectStarterRoom',
      'selectSiteOfRack',
      'selectAllSiteIds',
      'selectRoomsForSite',
      'selectLeasedRooms',
    ],
  },
  assets: {
    mod: assets,
    names: [
      'selectRack',
      'selectHazardousRacks',
      'selectPreventedFailureCount',
      'selectHighestTopTierRepairCostCents',
      'selectBookValueCents',
      'selectCoolingCapacityMW',
      'selectOnlineRacksInRoom',
    ],
  },
  power: {
    mod: power,
    names: [
      'selectRowITDraw',
      'selectFacilityDraw',
      'selectSiteDraw',
      'selectPUE',
      'selectBreakerTripped',
      'selectSiteBrownedOut',
      'selectDrIntervals',
    ],
  },
  thermal: {
    mod: thermal,
    names: ['selectRoomOverTemp', 'selectRoomTempC', 'selectStrandedCapacity', 'selectHeatLoadMW'],
  },
  workforce: {
    mod: workforce,
    names: ['selectQueueForSite', 'selectBlockedJobs', 'selectActiveJobForStaff', 'selectFounder', 'selectConstructionCrew'],
  },
  construction: {
    mod: construction,
    names: ['selectActiveBuilds', 'selectBuildProgress', 'selectBuildForTarget'],
  },
  contracts: {
    mod: contracts,
    names: [
      'selectIsSLAHealthy',
      'selectRepStars',
      'selectActivePlacements',
      'selectPlacementsForRack',
      'selectAnchorRackIds',
      'selectRevenueMultiplier',
      'selectBoardOffers',
      'selectPlacementDrawMW',
    ],
  },
  economy: {
    mod: economy,
    names: [
      'selectCashCents',
      'selectEffectiveEnvelopeCap',
      'selectEnvelopeBreached',
      'selectTrailing30dRevenueCents',
      'selectMonthlyPL',
    ],
  },
  verdigris: {
    mod: verdigris,
    names: [
      'selectTier',
      'selectTierAtLeast',
      'selectPowerVisible',
      'selectWarningsEnabled',
      'selectAutomationEnabled',
      'selectTrialRemainingTicks',
    ],
  },
  incidents: {
    mod: incidents,
    names: ['selectActiveIncidents', 'selectUnacknowledgedCount', 'selectIncidentsSince', 'selectFeed'],
  },
  progression: {
    mod: progression,
    names: ['selectMilestoneReachedTick', 'selectTutorialStep'],
  },
};

// No consumers named in this plan (task-F9-brief.md) — empty modules.
// construction moved out of this list (task-B3.1-brief.md): it now has real
// selectors (see DOMAINS_WITH_SELECTORS above).
const EMPTY_SELECTOR_MODULES: Record<string, object> = { network, events };

describe('selector signature stubs (task-F9-brief.md)', () => {
  for (const [domain, { mod, names }] of Object.entries(DOMAINS_WITH_SELECTORS)) {
    describe(domain, () => {
      for (const name of names) {
        test(`exports ${name} as a function`, () => {
          const fn = (mod as Record<string, unknown>)[name];
          expect(typeof fn).toBe('function');
        });
      }
    });
  }

  for (const [domain, mod] of Object.entries(EMPTY_SELECTOR_MODULES)) {
    test(`${domain} selector module has no exported functions (no consumers named yet)`, () => {
      const exportedFunctionNames = Object.entries(mod as Record<string, unknown>)
        .filter(([, v]) => typeof v === 'function')
        .map(([k]) => k);
      expect(exportedFunctionNames).toEqual([]);
    });
  }
});

describe('SelectorBag (arch §1.3, task-F9-brief.md)', () => {
  const expectedKeys: (keyof SelectorBag)[] = [
    'topology',
    'verdigris',
    'assets',
    'power',
    'thermal',
    'workforce',
    'construction',
    'contracts',
    'economy',
    'network',
    'events',
    'progression',
    'incidents',
  ];

  test('has exactly the 13 domain keys', () => {
    expect(Object.keys(selectorBag).sort()).toEqual([...expectedKeys].sort());
  });

  test('is frozen (append-only composition, not a mutable bag)', () => {
    expect(Object.isFrozen(selectorBag)).toBe(true);
  });

  test('each key is the corresponding domain selector namespace', () => {
    expect(selectorBag.topology).toBe(topology);
    expect(selectorBag.assets).toBe(assets);
    expect(selectorBag.power).toBe(power);
    expect(selectorBag.thermal).toBe(thermal);
    expect(selectorBag.workforce).toBe(workforce);
    expect(selectorBag.construction).toBe(construction);
    expect(selectorBag.contracts).toBe(contracts);
    expect(selectorBag.economy).toBe(economy);
    expect(selectorBag.network).toBe(network);
    expect(selectorBag.events).toBe(events);
    expect(selectorBag.verdigris).toBe(verdigris);
    expect(selectorBag.incidents).toBe(incidents);
    expect(selectorBag.progression).toBe(progression);
  });
});
