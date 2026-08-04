// The reducer skeleton (task-F7-brief.md). DOMAIN_ORDER, the modules
// registry, and the ACTION_OWNER/EVENT_OWNER static routing tables — all
// append-only, per-domain-region (global-constraints.md). `tick`/`apply`/
// `settle` are Track 5's real pipeline (T5.1); this file only wires the
// stub modules together and increments the sim clock so the
// gameState.stubOnly fixture and this skeleton's own tests can run.
import { assetsStubModule } from './domains/assets.stub';
import { constructionStubModule } from './domains/construction.stub';
import { contractsStubModule } from './domains/contracts.stub';
import { economyStubModule } from './domains/economy.stub';
import { eventsStubModule } from './domains/events.stub';
import { incidentsStubModule } from './domains/incidents.stub';
import { networkStubModule } from './domains/network.stub';
import { powerStubModule } from './domains/power.stub';
import { progressionStubModule } from './domains/progression.stub';
import { thermalStubModule } from './domains/thermal.stub';
import { topologyStubModule } from './domains/topology.stub';
import { verdigrisStubModule } from './domains/verdigris.stub';
import { workforceStubModule } from './domains/workforce.stub';
import type { DomainModule, TickContext } from './domain-module';
import type { DomainEvent } from './domain-events';
import { BALANCE } from './balance';
import { makeRng } from './prng';
import { tickToSeconds } from './sim-time';
import { selectorBag } from './selectors';
import type { Action, DomainKey, GameState } from './types';

// arch §2.5 — the fixed domain evaluation order for a tick's apply/settle pass.
export const DOMAIN_ORDER = [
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

export const modules: { [K in DomainKey]: DomainModule<GameState[K]> } = {
  // === topology region — append-only ===
  topology: topologyStubModule,
  // === verdigris region — append-only ===
  verdigris: verdigrisStubModule,
  // === assets region — append-only ===
  assets: assetsStubModule,
  // === power region — append-only ===
  power: powerStubModule,
  // === thermal region — append-only ===
  thermal: thermalStubModule,
  // === workforce region — append-only ===
  workforce: workforceStubModule,
  // === construction region — append-only ===
  construction: constructionStubModule,
  // === contracts region — append-only ===
  contracts: contractsStubModule,
  // === economy region — append-only ===
  economy: economyStubModule,
  // === network region — append-only ===
  network: networkStubModule,
  // === events region — append-only ===
  events: eventsStubModule,
  // === progression region — append-only ===
  progression: progressionStubModule,
  // === incidents region — append-only ===
  incidents: incidentsStubModule,
};

// Static action→owning-domain routing (arch §2.4). Every domain's Action
// union ships as `never` from F6 (contract-deltas.md), so Action['kind'] is
// `never` and this mapped type is an empty Record today — the 13 region
// markers are placeholders each track's interface task fills as it appends
// its first real action kind.
export const ACTION_OWNER: Record<Action['kind'], DomainKey> = {
  // === topology region — append-only ===
  'row.leaseOpen': 'topology',
  'room.lease': 'topology',
  'room.purchase': 'topology',
  'room.build': 'topology',
  'room.abandon': 'topology',
  // === verdigris region — append-only ===
  // === assets region — append-only ===
  'rack.purchase': 'assets',
  'rack.resell': 'assets',
  'rack.move': 'assets',
  'cooling.purchase': 'assets',
  // === power region — append-only ===
  'breaker.reset': 'power',
  // === thermal region — append-only ===
  // === workforce region — append-only ===
  'job.enqueue': 'workforce',
  'job.cancel': 'workforce',
  'staff.hire': 'workforce',
  'blueprint.save': 'workforce',
  'blueprint.stamp': 'workforce',
  // === construction region — append-only ===
  // === contracts region — append-only ===
  'contract.accept': 'contracts',
  'contract.assign': 'contracts',
  'contract.buyout': 'contracts',
  'anchor.sign': 'contracts',
  'anchor.renew': 'contracts',
  // === economy region — append-only ===
  // === network region — append-only ===
  // === events region — append-only ===
  // === progression region — append-only ===
  // === incidents region — append-only ===
};

// Static event→owning-domain routing (arch §2.5/§2.10). Owner = the domain
// region the event kind is DECLARED under in domain-events.ts, not
// necessarily the domain named in its kind string (e.g.
// `construction.completed` is declared in the topology region because
// topology is its consumer/owner — contract-deltas.md / task-F7 dispatch).
export const EVENT_OWNER: Record<DomainEvent['kind'], DomainKey> = {
  // === topology region — append-only ===
  'topology.slotOccupancyChanged': 'topology',
  'topology.rowEnergized': 'topology',
  'topology.roomAbandonForced': 'topology',
  'construction.completed': 'topology',
  // === verdigris region — append-only ===
  'verdigris.trialExpired': 'verdigris',
  // === assets region — append-only ===
  'assets.rackRepaired': 'assets',
  'assets.coolingUnitRepaired': 'assets',
  'assets.maintenanceCompleted': 'assets',
  'assets.rackInstalled': 'assets',
  'assets.coolingUnitRegistered': 'assets',
  // === power region — append-only ===
  'power.rackDrawZeroed': 'power',
  'power.breakerReset': 'power',
  // === thermal region — append-only ===
  'thermal.overTempEntered': 'thermal',
  'thermal.overTempCleared': 'thermal',
  'thermal.coolingCapacityAdded': 'thermal',
  // === workforce region — append-only ===
  'workforce.repairJobRequested': 'workforce',
  // === construction region — append-only ===
  'construction.laborContributed': 'construction',
  // === contracts region — append-only ===
  'contract.slaBreached': 'contracts',
  'contracts.placementResumed': 'contracts',
  // === economy region — append-only ===
  'economy.spendRequested': 'economy',
  'economy.spendAuthorized': 'economy',
  'economy.spendRejected': 'economy',
  // === network region — append-only ===
  'network.fiberLinkActivated': 'network',
  // === events region — append-only ===
  // (empty region, 1.0)
  // === progression region — append-only ===
  'milestone.reached': 'progression',
  // === incidents region — append-only ===
  'incident.recorded': 'incidents',
  'incident.resolved': 'incidents',
};

export function makeTickContext(prev: GameState, opts: { offlineRateMultiplier?: number; isCatchUp?: boolean } = {}): TickContext {
  return {
    tick: prev.meta.tick,
    simTimeSeconds: tickToSeconds(prev.meta.tick),
    rng: makeRng(prev.meta.seed, prev.meta.tick),
    balance: BALANCE,
    prevState: prev,
    selectors: selectorBag,
    offlineRateMultiplier: opts.offlineRateMultiplier ?? 1.0,
    isCatchUp: opts.isCatchUp ?? false,
  };
}

// T5.1 implements the real tick/apply/settle pipeline: run each domain's
// tick() in DOMAIN_ORDER, route applyAction via ACTION_OWNER, fan out
// emitted events via EVENT_OWNER up to MAX_SETTLE_DEPTH, and honor
// offline catch-up scheduling. This skeleton only advances the sim clock.
export function tick(state: GameState): GameState {
  return { ...state, meta: { ...state.meta, tick: state.meta.tick + 1 } };
}
