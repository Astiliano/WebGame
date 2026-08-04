import { describe, expect, expectTypeOf, test } from 'vitest';
import type { DomainKey, GameState } from '@core/types';
import { initialAssetsState } from '@core/domains/assets';
import { initialConstructionState } from '@core/domains/construction';
import { initialContractsState } from '@core/domains/contracts';
import { initialEconomyState } from '@core/domains/economy';
import { initialEventsState } from '@core/domains/events';
import { initialIncidentsState } from '@core/domains/incidents';
import { initialNetworkState } from '@core/domains/network';
import { initialPowerState } from '@core/domains/power';
import { initialProgressionState } from '@core/domains/progression';
import { initialThermalState } from '@core/domains/thermal';
import { initialTopologyState } from '@core/domains/topology';
import { initialVerdigrisState } from '@core/domains/verdigris';
import { initialWorkforceState } from '@core/domains/workforce';

const EXPECTED_KEYS = [
  'meta', 'topology', 'assets', 'power', 'thermal', 'workforce',
  'construction', 'contracts', 'economy', 'network', 'events',
  'verdigris', 'incidents', 'progression',
] as const;

describe('GameState composition (arch §2.1)', () => {
  test('has all 13 domain slices plus meta, at the type level', () => {
    expectTypeOf<keyof GameState>().toEqualTypeOf<(typeof EXPECTED_KEYS)[number]>();
  });

  test('DomainKey excludes meta', () => {
    expectTypeOf<DomainKey>().toEqualTypeOf<Exclude<(typeof EXPECTED_KEYS)[number], 'meta'>>();
  });

  test('a constructed GameState literal has every expected key, at runtime', () => {
    const state: GameState = {
      meta: { seed: 'test-seed', saveVersion: 1, tick: 0 },
      topology: initialTopologyState(),
      assets: initialAssetsState(),
      power: initialPowerState(),
      thermal: initialThermalState(),
      workforce: initialWorkforceState(),
      construction: initialConstructionState(),
      contracts: initialContractsState(),
      economy: initialEconomyState(),
      network: initialNetworkState(),
      events: initialEventsState(),
      verdigris: initialVerdigrisState(),
      incidents: initialIncidentsState(),
      progression: initialProgressionState(),
    };

    expect(Object.keys(state).sort()).toEqual([...EXPECTED_KEYS].sort());
  });
});
