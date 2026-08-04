// A fully-stubbed GameState (task-F7-brief.md) — every domain slice comes
// from its stub module's initial(), not from a real reducer. Exists so
// core-level tests can exercise reducer.ts's skeleton (and, later, Track
// 5's real pipeline) against a concrete, always-valid starting state before
// any domain ships real content.
//
// construction is the one exception (task-B3.1-brief.md): its
// construction.stub.ts was deleted (the brief's explicit instruction, unlike
// every other now-real domain, which keeps its old *.stub.ts around purely
// for this fixture) — initialConstructionState() produces the identical
// `{ builds: {} }` shape the deleted stub's own initial() did.
import { assetsStubModule } from '../domains/assets.stub';
import { initialConstructionState } from '../domains/construction';
import { contractsStubModule } from '../domains/contracts.stub';
import { economyStubModule } from '../domains/economy.stub';
import { eventsStubModule } from '../domains/events.stub';
import { incidentsStubModule } from '../domains/incidents.stub';
import { networkStubModule } from '../domains/network.stub';
import { powerStubModule } from '../domains/power.stub';
import { progressionStubModule } from '../domains/progression.stub';
import { thermalStubModule } from '../domains/thermal.stub';
import { topologyStubModule } from '../domains/topology.stub';
import { verdigrisStubModule } from '../domains/verdigris.stub';
import { workforceStubModule } from '../domains/workforce.stub';
import { CURRENT_VERSION } from '../save';
import type { GameState } from '../types';

export const stubOnlyState: GameState = {
  meta: { seed: 'fixture', saveVersion: CURRENT_VERSION, tick: 0 },
  topology: topologyStubModule.initial(),
  assets: assetsStubModule.initial(),
  power: powerStubModule.initial(),
  thermal: thermalStubModule.initial(),
  workforce: workforceStubModule.initial(),
  construction: initialConstructionState(),
  contracts: contractsStubModule.initial(),
  economy: economyStubModule.initial(),
  network: networkStubModule.initial(),
  events: eventsStubModule.initial(),
  verdigris: verdigrisStubModule.initial(),
  incidents: incidentsStubModule.initial(),
  progression: progressionStubModule.initial(),
};
