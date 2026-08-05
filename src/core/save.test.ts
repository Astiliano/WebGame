// T5.3 — versioned saves, migration chain, retention orchestration (arch §2.7).
// No domain has shipped a real `migrations` or `retentionPolicy` yet
// (CURRENT_VERSION is still 1; BALANCE.retention's numbers exist but no
// domain module wires a pruning function to them) — tests that exercise
// those orchestration mechanisms inject a registry with fake/test-only
// DomainModules, the same registry seam reducer.ts's tick()/apply() (T5.1)
// and catchup.ts's catchUp() (T5.2) use.
import { afterEach, describe, expect, test, vi } from 'vitest';
import { BALANCE } from '@core/balance';
import type { DomainModule } from '@core/domain-module';
import { contractId, jobId, rackId, siteId, staffId } from '@core/ids';
import { logger } from '@core/log';
import { modules } from '@core/reducer';
import { stubOnlyState } from '@core/fixtures/gameState.stubOnly';
import { assetsRealisticFixture } from '@core/domains/__fixtures__/assets.realistic';
import { constructionRealisticFixture } from '@core/domains/__fixtures__/construction.realistic';
import { contractsRealisticState } from '@core/domains/__fixtures__/contracts.realistic';
import { powerRealisticFixture } from '@core/domains/__fixtures__/power.realistic';
import { realisticTopologyFixture } from '@core/domains/__fixtures__/topology.realistic';
import { verdigrisRealisticFixture } from '@core/domains/__fixtures__/verdigris.realistic';
import { workforceRealisticFixture } from '@core/domains/__fixtures__/workforce.realistic';
import saveV1MinimalFixture from '@core/save/__fixtures__/save-v1-minimal.json';
import saveV2MinimalFixture from '@core/save/__fixtures__/save-v2-minimal.json';
import type { AssetsState } from '@core/domains/assets';
import type { ContractsState } from '@core/domains/contracts';
import type { IncidentsState } from '@core/domains/incidents';
import type { WorkforceState } from '@core/domains/workforce';
import type { DomainKey, GameState } from '@core/types';
import {
  CURRENT_VERSION,
  SaveMigrationError,
  clearStorage,
  deserialize,
  exportSave,
  importSave,
  loadFromStorage,
  migrate,
  readLastSeenMs,
  recordLastSeen,
  saveToStorage,
  serialize,
} from '@core/save';

// A midgame-ish composite (T5.4's "real" fixture assembly hasn't landed
// yet) — every domain with a realistic fixture spread over the all-stub
// baseline, same composition catchup-perf.test.ts (T5.2) uses.
const midgameState: GameState = {
  ...stubOnlyState,
  topology: realisticTopologyFixture,
  assets: assetsRealisticFixture,
  power: powerRealisticFixture,
  workforce: workforceRealisticFixture,
  contracts: contractsRealisticState,
  construction: constructionRealisticFixture,
  verdigris: verdigrisRealisticFixture,
};

// Generic-correlation helpers (same trick as reducer.ts's/catchup.ts's own
// dispatch helpers, T5.1/T5.2).
function overrideMigrations<K extends DomainKey>(
  key: K,
  migrations: Record<number, (prev: unknown) => unknown>,
): DomainModule<GameState[K]> {
  return { ...modules[key], migrations };
}

function overrideRetention<K extends DomainKey>(
  key: K,
  retentionPolicy: (state: GameState[K]) => GameState[K],
): DomainModule<GameState[K]> {
  return { ...modules[key], retentionPolicy };
}

describe('serialize/deserialize round-trip', () => {
  test('deserialize(migrate(serialize(s))) deep-equals s — stubOnly', () => {
    const result = deserialize(migrate(serialize(stubOnlyState)));
    expect(result).toEqual(stubOnlyState);
  });

  test('deserialize(migrate(serialize(s))) deep-equals s — a realistic composite (midgame-ish) state', () => {
    const result = deserialize(migrate(serialize(midgameState)));
    expect(result).toEqual(midgameState);
  });

  test('importSave(exportSave(s)) round-trips through the string boundary too', () => {
    const result = importSave(exportSave(midgameState));
    expect(result).toEqual(midgameState);
  });
});

describe('migrate() — version handling', () => {
  test('a save version newer than CURRENT_VERSION throws a typed SaveMigrationError', () => {
    const future = { version: CURRENT_VERSION + 1, seed: 'seed', state: {} };
    expect(() => migrate(future)).toThrow(SaveMigrationError);
  });

  test('a synthetic v0 -> v1 domain migration chains correctly', () => {
    const registry: typeof modules = {
      ...modules,
      economy: overrideMigrations('economy', {
        0: (prev) => ({ ...(prev as Record<string, unknown>), migratedMarker: true }),
      }),
    };
    const v0Save = { version: 0, seed: 'seed-x', state: { economy: { cashCents: 500 } } };

    const migrated = migrate(v0Save, registry);

    expect(migrated.version).toBe(CURRENT_VERSION);
    const state = migrated.state as { economy: unknown; meta: { saveVersion: number } };
    expect(state.economy).toEqual({ cashCents: 500, migratedMarker: true });
    expect(state.meta.saveVersion).toBe(CURRENT_VERSION);
  });
});

describe('save-v1-minimal.json fixture (task-B0.2-brief.md Step 2 — NEVER changes again)', () => {
  test('genuinely version-1-shaped as checked in', () => {
    expect(saveV1MinimalFixture.version).toBe(1);
  });

  test('migrates + deserializes cleanly under CURRENT_VERSION, with meta.saveVersion updated to CURRENT_VERSION', () => {
    // Loud-failure canary (global-constraints.md): any later task that adds
    // a required persisted field without a domain migrations[1] filler
    // breaks this test, since this fixture is a real v1 save and is never
    // regenerated.
    const migrated = migrate(saveV1MinimalFixture);
    expect(migrated.version).toBe(CURRENT_VERSION);

    const state = deserialize(migrated);
    expect(state.meta.saveVersion).toBe(CURRENT_VERSION);
    expect(state.economy.plHistory.every((month) => typeof month.drPaymentsCents === 'number')).toBe(true);
    // Beta B1.1: same loud-failure canary for assets' own migrations[1] —
    // the fixture's raw JSON has no generationLaunches field at all and an
    // unlockedTiers of just ['AC1','G1'] (pre-Beta shape).
    expect(state.assets.generationLaunches).toEqual({ fired: [] });
    expect(state.assets.unlockedTiers).toEqual(['AC1', 'G1', 'G2', 'L1']);
    // Beta B4.2: same loud-failure canary for contracts' own migrations[1] —
    // the fixture's raw JSON has no anchorOfferState field at all.
    expect(state.contracts.anchorOfferState).toEqual({});
    // Beta B3.3: same loud-failure canary for workforce's EXTENDED
    // migrations[1] — the fixture's raw JSON has no contractorAutoEscalate
    // field at all (predates contractor fallback entirely).
    expect(state.workforce.contractorAutoEscalate).toEqual({
      repairs: false,
      maintenance: false,
      freight: false,
      contractors: false,
      capex: false,
      salaries: false,
    });
  });
});

describe('save-v2-minimal.json fixture (task-C0.2-brief.md Step 2 — NEVER changes again)', () => {
  test('genuinely version-2-shaped as checked in', () => {
    expect(saveV2MinimalFixture.version).toBe(2);
  });

  test('migrates + deserializes cleanly under CURRENT_VERSION, with meta.saveVersion updated to CURRENT_VERSION', () => {
    // Loud-failure canary (global-constraints.md): any later 1.0 task that
    // adds a required persisted field without a domain migrations[2] filler
    // breaks this test, since this fixture is a real v2 save (generated
    // from the pre-C0.2 serializer, immutable from here on) and is never
    // regenerated.
    const migrated = migrate(saveV2MinimalFixture);
    expect(migrated.version).toBe(CURRENT_VERSION);

    const state = deserialize(migrated);
    expect(state.meta.saveVersion).toBe(CURRENT_VERSION);
    // 1.0 C0.2: same loud-failure canary for progression's own
    // migrations[2] — the fixture's raw JSON milestones record predates
    // the 4 new 1.0 MilestoneKind entries entirely.
    expect(state.progression.milestones.secondSiteOnline).toBeNull();
    expect(state.progression.milestones.firstFiberLink).toBeNull();
    expect(state.progression.milestones.firstDistributedContract).toBeNull();
    expect(state.progression.milestones.fleetCommandUnlocked).toBeNull();
    // Every pre-existing milestone field survives the migration untouched.
    expect(state.progression.milestones.firstContractRevenue).toBeNull();
    expect(state.progression.tutorialStep).toBe('acceptStarterContract');
  });
});

describe('retention pruning on deserialize', () => {
  test('oversized histories are pruned to BALANCE.retention\'s limits (200/50/500/100)', () => {
    const SITE = siteId('site-1');
    const oversizedWorkforce: WorkforceState = {
      staff: {},
      queue: [],
      blueprints: [],
      contractorAutoEscalate: { repairs: false, maintenance: false, freight: false, contractors: false, capex: false, salaries: false },
      parts: {},
      partsOrdersInFlight: {},
      history: {
        [SITE]: Array.from({ length: 260 }, (_, i) => ({
          jobId: jobId(`job-${String(i)}`),
          siteId: SITE,
          payloadKind: 'repair' as const,
          completedAtTick: i,
          durationTicks: 1,
          executedBy: staffId('staff-1'),
          costCents: 0,
        })),
      },
    };
    const oversizedAssets: AssetsState = {
      racks: {
        [rackId('rack-1')]: {
          id: rackId('rack-1'),
          tier: 'AC1',
          condition: 90,
          ageTicks: 0,
          purchaseCents: 0,
          purchasedAtTick: 0,
          location: { kind: 'storage', siteId: SITE },
          online: true,
          scheduledFailure: null,
          history: Array.from({ length: 70 }, (_, i) => ({ atTick: i, kind: 'maintained' as const })),
        },
      },
      coolingUnits: {},
      tools: {},
      preventedFailureCount: 0,
      unlockedTiers: ['AC1'],
      lifetimeAggregates: { failures: 0, repairs: 0, maintenances: 0 },
      overTempRooms: {},
      nextAssetSeq: 1,
      generationLaunches: { fired: [] },
    };
    const oversizedContracts: ContractsState = {
      board: {},
      active: {},
      placements: {},
      repPoints: {},
      anchorSlot: {},
      history: Array.from({ length: 130 }, (_, i) => ({
        contractId: contractId(`c-${String(i)}`),
        archetype: 'inference' as const,
        outcome: 'completed' as const,
        closedAtTick: i,
        lifetimeRevenueCents: 0,
        breaches: 0,
      })),
      lifetime: { completed: 0, cancelled: 0, breached: 0 },
      // Additive contracts fields (task-T4.2-brief.md) — no board refresh/
      // rep accrual has happened against this synthetic fixture.
      nextBoardRefreshTick: {},
      nextRepAccrualTick: null,
      pendingBreachEvaluation: [],
      anchorOfferState: {},
    };
    // incidents.ts (still F7's stub, IncidentsState = { items: Record<IncidentId, never> })
    // has no array field yet to meaningfully prune — synthetic `feed` array
    // grafted on purely to exercise the orchestration mechanism against
    // BALANCE.retention.incidents (500), same as the not-yet-real
    // clearSessionSnoozes hook below. Not a claim about real incidents shape.
    const oversizedIncidents = {
      items: {},
      feed: Array.from({ length: 600 }, (_, i) => ({ atTick: i })),
    } as unknown as IncidentsState;

    const registry: typeof modules = {
      ...modules,
      workforce: overrideRetention('workforce', (state) => ({
        ...state,
        history: Object.fromEntries(
          Object.entries(state.history).map(([site, entries]) => [site, entries.slice(-BALANCE.retention.workOrdersPerSite)]),
        ),
      })),
      assets: overrideRetention('assets', (state) => ({
        ...state,
        racks: Object.fromEntries(
          Object.entries(state.racks).map(([id, rack]) => [id, { ...rack, history: rack.history.slice(-BALANCE.retention.eventsPerAsset) }]),
        ),
      })),
      contracts: overrideRetention('contracts', (state) => ({
        ...state,
        history: state.history.slice(-BALANCE.retention.contracts),
      })),
      incidents: overrideRetention('incidents', (state) => {
        const typed = state as unknown as { items: unknown; feed: unknown[] };
        return { items: typed.items, feed: typed.feed.slice(-BALANCE.retention.incidents) } as unknown as IncidentsState;
      }),
    };

    const oversizedState: GameState = {
      ...stubOnlyState,
      workforce: oversizedWorkforce,
      assets: oversizedAssets,
      contracts: oversizedContracts,
      incidents: oversizedIncidents,
    };

    const result = deserialize(migrate(serialize(oversizedState), registry), registry);

    expect(Object.values(result.workforce.history).flat()).toHaveLength(BALANCE.retention.workOrdersPerSite);
    expect(result.assets.racks[rackId('rack-1')]?.history).toHaveLength(BALANCE.retention.eventsPerAsset);
    expect(result.contracts.history).toHaveLength(BALANCE.retention.contracts);
    expect((result.incidents as unknown as { feed: unknown[] }).feed).toHaveLength(BALANCE.retention.incidents);
  });
});

describe('incidents session-snooze clearing hook', () => {
  test('runs during deserialize when the incidents module exposes clearSessionSnoozes', () => {
    let called = false;
    const registry: typeof modules = {
      ...modules,
      incidents: {
        ...modules.incidents,
        clearSessionSnoozes: (state: IncidentsState) => {
          called = true;
          return { ...state, snoozesCleared: true } as unknown as IncidentsState;
        },
      } as unknown as typeof modules.incidents,
    };

    const result = deserialize(migrate(serialize(stubOnlyState), registry), registry);

    expect(called).toBe(true);
    expect((result.incidents as unknown as { snoozesCleared: boolean }).snoozesCleared).toBe(true);
  });

  test('deserialize does not throw when the incidents module has no such hook (current F7 stub)', () => {
    expect(() => deserialize(migrate(serialize(stubOnlyState)))).not.toThrow();
  });
});

describe('malformed input never crashes — typed SaveMigrationError instead', () => {
  test('malformed JSON', () => {
    expect(() => importSave('{ this is not valid json')).toThrow(SaveMigrationError);
  });

  test('valid JSON, wrong top-level shape', () => {
    expect(() => importSave(JSON.stringify({ foo: 'bar' }))).toThrow(SaveMigrationError);
    expect(() => importSave(JSON.stringify([1, 2, 3]))).toThrow(SaveMigrationError);
    expect(() => importSave(JSON.stringify(null))).toThrow(SaveMigrationError);
  });

  test('valid top-level shape, non-object state', () => {
    expect(() => importSave(JSON.stringify({ version: 1, seed: 'x', state: 'not-an-object' }))).toThrow(SaveMigrationError);
  });

  test('a state object missing a required domain key', () => {
    const badSave = { version: CURRENT_VERSION, seed: 'x', state: { meta: {} } }; // no domain keys at all
    expect(() => deserialize(migrate(badSave))).toThrow(SaveMigrationError);
  });

  test('a missing/non-string seed', () => {
    expect(() => importSave(JSON.stringify({ version: 1, state: {} }))).toThrow(SaveMigrationError);
  });

  test('migrate() called directly (bypassing importSave\'s own validation) with a non-object state', () => {
    expect(() => migrate({ version: 0, seed: 'x', state: 'not-an-object' })).toThrow(SaveMigrationError);
  });

  test('deserialize() called directly (bypassing migrate) with the wrong version', () => {
    const staleSave = { version: 0, seed: 'x', state: stubOnlyState } as unknown as Parameters<typeof deserialize>[0];
    expect(() => deserialize(staleSave)).toThrow(SaveMigrationError);
  });
});

describe('the log ring buffer is never serialized', () => {
  test('a WARN logged before exportSave does not appear in the serialized output', () => {
    const marker = `save-test-marker-${String(Math.random())}`;
    logger.warn('save-test', {}, marker, 0);

    const json = exportSave(stubOnlyState);

    expect(json).not.toContain(marker);
  });
});

describe('localStorage adapter (the only impure code in core/)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function fakeStorage(): { getItem: (k: string) => string | null; setItem: (k: string, v: string) => void; removeItem: (k: string) => void } {
    const store = new Map<string, string>();
    return {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => {
        store.set(k, v);
      },
      removeItem: (k) => {
        store.delete(k);
      },
    };
  }

  test('saveToStorage then loadFromStorage round-trips a GameState', () => {
    vi.stubGlobal('localStorage', fakeStorage());

    expect(saveToStorage(stubOnlyState)).toBe(true);
    expect(loadFromStorage()).toEqual(stubOnlyState);
  });

  test('loadFromStorage returns null when nothing is stored', () => {
    vi.stubGlobal('localStorage', fakeStorage());

    expect(loadFromStorage()).toBeNull();
  });

  test('clearStorage removes the saved game — loadFromStorage returns null afterward (task-T6.7-brief.md reset-game support)', () => {
    vi.stubGlobal('localStorage', fakeStorage());
    saveToStorage(stubOnlyState);
    expect(loadFromStorage()).toEqual(stubOnlyState);

    clearStorage();

    expect(loadFromStorage()).toBeNull();
  });

  test('clearStorage never throws when storage is unavailable', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => undefined,
      removeItem: () => {
        throw new Error('storage unavailable');
      },
    });

    expect(() => {
      clearStorage();
    }).not.toThrow();
  });

  test('saveToStorage catches a quota-exceeded throw, logs WARN, and returns false — never crashes', () => {
    const warnSpy = vi.spyOn(logger, 'warn');
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => {
        throw new DOMException('quota exceeded', 'QuotaExceededError');
      },
    });

    const ok = saveToStorage(stubOnlyState);

    expect(ok).toBe(false);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0]?.[0]).toBe('save');
  });

  test('loadFromStorage catches a storage-access throw (privacy mode), logs WARN, and returns null — never crashes', () => {
    const warnSpy = vi.spyOn(logger, 'warn');
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('storage unavailable in this context');
      },
      setItem: () => undefined,
    });

    const result = loadFromStorage();

    expect(result).toBeNull();
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });

  test('loadFromStorage catches a corrupt stored value and returns null gracefully', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => '{ not valid json at all',
      setItem: () => undefined,
    });

    expect(loadFromStorage()).toBeNull();
  });

  describe('recordLastSeen / readLastSeenMs (task-I3-brief.md, offline-delta boot glue)', () => {
    test('round-trips a timestamp through the sibling storage key', () => {
      vi.stubGlobal('localStorage', fakeStorage());

      recordLastSeen(1_700_000_000_000);

      expect(readLastSeenMs()).toBe(1_700_000_000_000);
    });

    test('readLastSeenMs returns null when nothing has ever been recorded', () => {
      vi.stubGlobal('localStorage', fakeStorage());

      expect(readLastSeenMs()).toBeNull();
    });

    test('readLastSeenMs returns null for a corrupt (non-numeric) stored value', () => {
      vi.stubGlobal('localStorage', fakeStorage());
      globalThis.localStorage.setItem('hyperscale.lastSeen', 'not-a-number');

      expect(readLastSeenMs()).toBeNull();
    });

    test('a later recordLastSeen call overwrites the earlier one', () => {
      vi.stubGlobal('localStorage', fakeStorage());

      recordLastSeen(1_000);
      recordLastSeen(2_000);

      expect(readLastSeenMs()).toBe(2_000);
    });

    test('recordLastSeen catches a storage failure, logs WARN, and never throws', () => {
      const warnSpy = vi.spyOn(logger, 'warn');
      vi.stubGlobal('localStorage', {
        getItem: () => null,
        setItem: () => {
          throw new DOMException('quota exceeded', 'QuotaExceededError');
        },
      });

      expect(() => {
        recordLastSeen(1_000);
      }).not.toThrow();
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy.mock.calls[0]?.[0]).toBe('save');
    });

    test('readLastSeenMs catches a storage-access throw and returns null, never throws', () => {
      const warnSpy = vi.spyOn(logger, 'warn');
      vi.stubGlobal('localStorage', {
        getItem: () => {
          throw new Error('storage unavailable in this context');
        },
        setItem: () => undefined,
      });

      expect(readLastSeenMs()).toBeNull();
      expect(warnSpy).toHaveBeenCalledTimes(1);
    });

    test('is independent of the save key — clearStorage (reset-game) does not clear it', () => {
      vi.stubGlobal('localStorage', fakeStorage());
      saveToStorage(stubOnlyState);
      recordLastSeen(5_000);

      clearStorage();

      expect(loadFromStorage()).toBeNull();
      expect(readLastSeenMs()).toBe(5_000);
    });
  });
});
