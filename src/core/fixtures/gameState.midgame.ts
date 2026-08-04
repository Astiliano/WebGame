// The midgame fixture (task-T5.4-brief.md, R14) — ASSEMBLED by importing
// and merging every domain's own __fixtures__/*.realistic.ts, never
// hand-authored. Each domain's own track owns and tests its fixture's
// content in isolation (src/core/domains/__fixtures__/*.ts,
// src/core/domains/*.test.ts, src/core/selectors/*.test.ts); this file's
// only job is composition, plus a single global "now" tick for the composite
// (see below) — src/core/selectors/index.test.ts's invariants test is what
// proves the composed result is cross-domain-referentially-consistent
// (every slot's rackId exists, every placement's rack exists, every job's
// target exists), not this file.
//
// construction/network/events have no realistic fixture / no plain initial
// state respectively wired here: construction DOES have one
// (constructionRealisticFixture, task-T3.3-brief.md) even though its own
// reducer is still a no-op stub through alpha (arch §9.1) — included for
// completeness. network/events are stub through alpha AND Beta (arch §9.1
// table) and will never have a realistic fixture; their own plain
// initial*State() stands in, which is the correct "nothing going on yet"
// state for a domain that's genuinely inert, not a placeholder gap.
//
// "now": each domain's fixture was authored independently with its own
// implicit/explicit "now" in mind (contracts: CONTRACTS_FIXTURE_NOW_TICK =
// 500; incidents: FIXTURE_NOW_TICK = 5_000; workforce's in-flight repair job
// comments its dueAtTick against an "implied tick 0" — see
// workforce.realistic.ts). This composite picks incidents' FIXTURE_NOW_TICK
// (the latest, and the one most sensitive to "now" via its snooze-expiry
// checks) as the single global meta.tick. This does NOT make every domain's
// internal narrative timing mutually consistent (e.g. the workforce fixture's
// anchor-repair job's dueAtTick predates this "now") — only the THREE
// structural invariants above are guaranteed and tested; deeper cross-domain
// temporal consistency across independently-authored fixtures is out of this
// task's scope (contract-deltas.md's FIXTURE ID DIVERGENCE entry calls out
// ids specifically, not tick-narrative alignment).
import { assetsRealisticFixture } from '../domains/__fixtures__/assets.realistic';
import { constructionRealisticFixture } from '../domains/__fixtures__/construction.realistic';
import { contractsRealisticState } from '../domains/__fixtures__/contracts.realistic';
import { economyRealisticFixture } from '../domains/__fixtures__/economy.realistic';
import { FIXTURE_NOW_TICK, incidentsRealisticFixture } from '../domains/__fixtures__/incidents.realistic';
import { powerRealisticFixture } from '../domains/__fixtures__/power.realistic';
import { progressionRealisticFixture } from '../domains/__fixtures__/progression.realistic';
import { realisticTopologyFixture } from '../domains/__fixtures__/topology.realistic';
import { thermalRealisticFixture } from '../domains/__fixtures__/thermal.realistic';
import { verdigrisRealisticFixture } from '../domains/__fixtures__/verdigris.realistic';
import { workforceRealisticFixture } from '../domains/__fixtures__/workforce.realistic';
import { initialEventsState } from '../domains/events';
import { initialNetworkState } from '../domains/network';
import { CURRENT_VERSION } from '../save';
import type { GameState } from '../types';

export const MIDGAME_NOW_TICK = FIXTURE_NOW_TICK;

export const gameStateMidgame: GameState = {
  meta: { seed: 'midgame', saveVersion: CURRENT_VERSION, tick: MIDGAME_NOW_TICK },
  topology: realisticTopologyFixture,
  verdigris: verdigrisRealisticFixture,
  assets: assetsRealisticFixture,
  power: powerRealisticFixture,
  thermal: thermalRealisticFixture,
  workforce: workforceRealisticFixture,
  construction: constructionRealisticFixture,
  contracts: contractsRealisticState,
  economy: economyRealisticFixture,
  network: initialNetworkState(),
  events: initialEventsState(),
  progression: progressionRealisticFixture,
  incidents: incidentsRealisticFixture,
};
