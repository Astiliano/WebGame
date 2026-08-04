// T5.4 — SelectorBag barrel verification (F9's skeleton hardened, arch §1.3
// open-question resolution: stable singleton, no per-tick allocation) plus
// the shared fixtures' own contract: gameState.midgame composes without a
// type error, satisfies the cross-domain referential invariants the brief
// names, and a 100-tick real tick() loop over it never throws (the
// real-wiring smoke arch §1.3 wants). gameState.minimal gets its own tick()
// smoke here too, since no other test file in this task's file list is
// designated to cover it.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { makeTickContext, tick } from '@core/reducer';
import { gameStateMidgame } from '@core/fixtures/gameState.midgame';
import { gameStateMinimal } from '@core/fixtures/gameState.minimal';
import type { GameState } from '@core/types';
import { selectorBag } from '@core/selectors';

const EXPECTED_DOMAIN_KEYS = [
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
] as const;

describe('selectorBag composition', () => {
  test('has exactly the 13 domain keys', () => {
    expect(Object.keys(selectorBag).sort()).toEqual([...EXPECTED_DOMAIN_KEYS].sort());
  });

  test('is a stable, frozen singleton — the same reference every ctx sees, never per-tick-allocated', () => {
    expect(Object.isFrozen(selectorBag)).toBe(true);

    // makeTickContext (reducer.ts) is called fresh every tick() — if it (or
    // anything upstream) ever rebuilt the bag instead of referencing the
    // module singleton, these two ctx objects' `.selectors` would differ.
    const ctxA = makeTickContext(gameStateMinimal);
    const ctxB = makeTickContext(gameStateMinimal);
    expect(ctxA.selectors).toBe(selectorBag);
    expect(ctxB.selectors).toBe(selectorBag);
    expect(ctxA.selectors).toBe(ctxB.selectors);
  });
});

describe('selectorBag barrel — imports only from selectors/* (source scan)', () => {
  test('every import in index.ts is a relative sibling-module import naming a known domain', () => {
    const source = readFileSync(fileURLToPath(new URL('./index.ts', import.meta.url)), 'utf-8');
    const importSpecifiers = [...source.matchAll(/from\s+'([^']+)'/g)]
      .map((m) => m[1])
      .filter((specifier): specifier is string => specifier !== undefined);

    expect(importSpecifiers.length).toBeGreaterThan(0);
    for (const specifier of importSpecifiers) {
      expect(specifier).toMatch(/^\.\/[a-z]+$/);
      const domainName = specifier.replace(/^\.\//, '');
      expect(EXPECTED_DOMAIN_KEYS).toContain(domainName);
    }

    // Every domain must actually be imported (source-scan companion to the
    // "13 keys" runtime test above — this one specifically guards the
    // *barrel's own source*, not just its resulting object).
    const importedDomains = new Set(importSpecifiers.map((s) => s.replace(/^\.\//, '')));
    for (const domain of EXPECTED_DOMAIN_KEYS) {
      expect(importedDomains.has(domain)).toBe(true);
    }
  });
});

// --- gameState.midgame: cross-domain referential invariants ---------------
//
// "the result must satisfy: every slot's rackId exists; every placement's
// rack exists; every job's target exists" (task-T5.4-brief.md). Existence
// only — not a claim about deeper business-rule/temporal consistency (see
// gameState.midgame.ts's own file header).
function findInvariantViolations(state: GameState): string[] {
  const violations: string[] = [];

  for (const slot of Object.values(state.topology.slots)) {
    if (slot.rackId !== null && !(slot.rackId in state.assets.racks)) {
      violations.push(`topology.slots['${slot.id}'].rackId ('${slot.rackId}') has no matching assets.racks entry`);
    }
  }

  for (const placement of Object.values(state.contracts.placements)) {
    if (!(placement.rackId in state.assets.racks)) {
      violations.push(`contracts.placements['${placement.id}'].rackId ('${placement.rackId}') has no matching assets.racks entry`);
    }
  }

  for (const job of state.workforce.queue) {
    const payload = job.payload;
    switch (payload.kind) {
      case 'repair':
      case 'maintenance': {
        const exists = payload.targetAssetId in state.assets.racks || payload.targetAssetId in state.assets.coolingUnits;
        if (!exists) {
          violations.push(`workforce.queue['${job.id}'] (${payload.kind}) targetAssetId ('${payload.targetAssetId}') matches no rack or cooling unit`);
        }
        break;
      }
      case 'install':
        if (!(payload.rackId in state.assets.racks)) {
          violations.push(`workforce.queue['${job.id}'] (install) rackId ('${payload.rackId}') has no matching assets.racks entry`);
        }
        if (!(payload.slotId in state.topology.slots)) {
          violations.push(`workforce.queue['${job.id}'] (install) slotId ('${payload.slotId}') has no matching topology.slots entry`);
        }
        break;
      case 'move':
        if (!(payload.rackId in state.assets.racks)) {
          violations.push(`workforce.queue['${job.id}'] (move) rackId ('${payload.rackId}') has no matching assets.racks entry`);
        }
        if (!(payload.fromSlotId in state.topology.slots)) {
          violations.push(`workforce.queue['${job.id}'] (move) fromSlotId ('${payload.fromSlotId}') has no matching topology.slots entry`);
        }
        if (!(payload.toSlotId in state.topology.slots)) {
          violations.push(`workforce.queue['${job.id}'] (move) toSlotId ('${payload.toSlotId}') has no matching topology.slots entry`);
        }
        break;
      case 'electricalFitOut':
        if (!(payload.rowId in state.topology.rows)) {
          violations.push(`workforce.queue['${job.id}'] (electricalFitOut) rowId ('${payload.rowId}') has no matching topology.rows entry`);
        }
        break;
      case 'fiberPull':
        // network is a permanent no-op stub through alpha AND Beta (arch
        // §9.1) — there is no link registry anywhere to check against.
        break;
      case 'coolingInstall':
        if (!(payload.coolingUnitId in state.assets.coolingUnits)) {
          violations.push(`workforce.queue['${job.id}'] (coolingInstall) coolingUnitId ('${payload.coolingUnitId}') has no matching assets.coolingUnits entry`);
        }
        if (!(payload.roomId in state.topology.rooms)) {
          violations.push(`workforce.queue['${job.id}'] (coolingInstall) roomId ('${payload.roomId}') has no matching topology.rooms entry`);
        }
        break;
      case 'construction': {
        const registry = payload.targetKind === 'room' ? state.topology.rooms : state.topology.sites;
        if (!(payload.targetId in registry)) {
          violations.push(`workforce.queue['${job.id}'] (construction/${payload.targetKind}) targetId ('${payload.targetId}') has no matching topology entry`);
        }
        break;
      }
    }
  }

  return violations;
}

describe('gameState.midgame (R14 — assembled from every domain\'s __fixtures__/*.realistic.ts)', () => {
  test('composes to a full 13-domain GameState with no type error (compile-time — this test running at all proves it)', () => {
    expect(Object.keys(gameStateMidgame).sort()).toEqual(['meta', ...EXPECTED_DOMAIN_KEYS].sort());
  });

  test('satisfies the cross-domain referential invariants: every slot\'s rackId exists, every placement\'s rack exists, every job\'s target exists', () => {
    expect(findInvariantViolations(gameStateMidgame)).toEqual([]);
  });

  test('the invariant checker actually detects a violation (proves the test above isn\'t vacuous)', () => {
    const brokenSlot = Object.values(gameStateMidgame.topology.slots).find((slot) => slot.rackId !== null);
    expect(brokenSlot).toBeDefined();
    if (!brokenSlot) throw new Error('unreachable — asserted above');

    const broken: GameState = {
      ...gameStateMidgame,
      topology: {
        ...gameStateMidgame.topology,
        slots: { ...gameStateMidgame.topology.slots, [brokenSlot.id]: { ...brokenSlot, rackId: 'rack-does-not-exist' as never } },
      },
    };

    expect(findInvariantViolations(broken).length).toBeGreaterThan(0);
  });

  test('a 100-tick real tick() loop over midgame never throws (real-wiring smoke, arch §1.3)', () => {
    let state = gameStateMidgame;
    expect(() => {
      for (let i = 0; i < 100; i++) {
        state = tick(state);
      }
    }).not.toThrow();
    expect(state.meta.tick).toBe(gameStateMidgame.meta.tick + 100);
  });
});

describe('gameState.minimal', () => {
  test('satisfies the same referential invariants (trivially, by hand-authored construction)', () => {
    expect(findInvariantViolations(gameStateMinimal)).toEqual([]);
  });

  test('passes a tick() smoke — a single real tick() call never throws', () => {
    expect(() => tick(gameStateMinimal)).not.toThrow();
  });

  test('passes a 100-tick real tick() loop smoke', () => {
    let state = gameStateMinimal;
    expect(() => {
      for (let i = 0; i < 100; i++) {
        state = tick(state);
      }
    }).not.toThrow();
    expect(state.meta.tick).toBe(gameStateMinimal.meta.tick + 100);
  });
});
