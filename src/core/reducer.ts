// DOMAIN_ORDER, the modules registry, and the ACTION_OWNER/EVENT_OWNER
// static routing tables (task-F7-brief.md) — all append-only,
// per-domain-region (global-constraints.md). `tick`/`apply`/`settle` below
// are Track 5's real pipeline (T5.1, arch §2.5): run every domain's tick()
// in DOMAIN_ORDER against one frozen pre-tick snapshot, fan out emitted
// events via EVENT_OWNER up to MAX_SETTLE_DEPTH, and route actions via
// ACTION_OWNER through the identical settle pass.
import { assetsRealModule } from './domains/assets';
import { constructionRealModule } from './domains/construction';
import { contractsRealModule } from './domains/contracts';
import { economyRealModule } from './domains/economy';
import { eventsStubModule } from './domains/events.stub';
import { incidentsRealModule } from './domains/incidents';
import { networkStubModule } from './domains/network.stub';
import { powerRealModule } from './domains/power';
import { progressionRealModule } from './domains/progression';
import { thermalRealModule } from './domains/thermal';
import { topologyRealModule } from './domains/topology';
import { verdigrisRealModule } from './domains/verdigris';
import { workforceRealModule } from './domains/workforce';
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
  topology: topologyRealModule,
  // === verdigris region — append-only ===
  verdigris: verdigrisRealModule,
  // === assets region — append-only ===
  assets: assetsRealModule,
  // === power region — append-only ===
  power: powerRealModule,
  // === thermal region — append-only ===
  thermal: thermalRealModule,
  // === workforce region — append-only ===
  workforce: workforceRealModule,
  // === construction region — append-only ===
  construction: constructionRealModule,
  // === contracts region — append-only ===
  contracts: contractsRealModule,
  // === economy region — append-only ===
  economy: economyRealModule,
  // === network region — append-only ===
  network: networkStubModule,
  // === events region — append-only ===
  events: eventsStubModule,
  // === progression region — append-only ===
  progression: progressionRealModule,
  // === incidents region — append-only ===
  incidents: incidentsRealModule,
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
  'row.upgradeBreaker': 'topology',
  'site.upgradeFeed': 'topology',
  // === verdigris region — append-only ===
  'verdigris.purchaseTier': 'verdigris',
  // === assets region — append-only ===
  'rack.purchase': 'assets',
  'rack.resell': 'assets',
  'rack.move': 'assets',
  'cooling.purchase': 'assets',
  'tool.purchase': 'assets',
  // === power region — append-only ===
  'breaker.reset': 'power',
  // === thermal region — append-only ===
  // === workforce region — append-only ===
  'job.enqueue': 'workforce',
  'job.cancel': 'workforce',
  'staff.hire': 'workforce',
  'blueprint.save': 'workforce',
  'blueprint.stamp': 'workforce',
  'job.assignContractor': 'workforce',
  'contractor.setAutoEscalate': 'workforce',
  'parts.order': 'workforce',
  'parts.setAutoRestock': 'workforce',
  // === construction region — append-only ===
  // === contracts region — append-only ===
  'contract.accept': 'contracts',
  'contract.assign': 'contracts',
  'contract.buyout': 'contracts',
  'anchor.sign': 'contracts',
  'anchor.renew': 'contracts',
  // === economy region — append-only ===
  'budget.setEnvelope': 'economy',
  // === network region — append-only ===
  // === events region — append-only ===
  // === progression region — append-only ===
  // === incidents region — append-only ===
  'incident.acknowledge': 'incidents',
  'incident.snooze': 'incidents',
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
  'assets.generationLaunched': 'assets',
  // Cross-region move (I1 pairwise-suite fix, same precedent as
  // construction.completed/economy.spendAuthorized-Rejected above/below):
  // emitted by thermal, but consumer-owned by assets — assets.ts's
  // applyOverTempEntered/applyOverTempCleared is what keeps its own
  // overTempRooms mirror (the condition-decay multiplier's input) in sync.
  // Previously self-routed to 'thermal', whose applyEvent doesn't handle
  // either kind — the mirror was dead code until this fix (found by
  // tests/integration/pairwise/thermal-assets.decay.test.ts).
  'thermal.overTempEntered': 'assets',
  'thermal.overTempCleared': 'assets',
  // === power region — append-only ===
  'power.rackDrawZeroed': 'power',
  'power.breakerReset': 'power',
  // === thermal region — append-only ===
  'thermal.coolingCapacityAdded': 'thermal',
  // === workforce region — append-only ===
  'workforce.repairJobRequested': 'workforce',
  // Cross-region move (orchestrator-sanctioned, same precedent as
  // construction.completed living in topology's region): emitted by
  // economy, but consumer-owned by workforce (arch §2.10) — workforce's
  // applyEvent is what maps these onto a WorkOrder's spendAuth field.
  'economy.spendAuthorized': 'workforce',
  'economy.spendRejected': 'workforce',
  // === construction region — append-only ===
  'construction.laborContributed': 'construction',
  // === contracts region — append-only ===
  'contract.slaBreached': 'contracts',
  'contracts.placementResumed': 'contracts',
  // === economy region — append-only ===
  'economy.spendRequested': 'economy',
  'economy.drPaymentEarned': 'economy',
  'economy.spendRefunded': 'economy',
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
    // Frozen so no domain's tick/applyAction/applyEvent can mutate the
    // pre-tick snapshot every domain reads this tick (arch §2.3/T5.1 brief) —
    // a write here would be a silent order-dependent-read bug.
    prevState: Object.freeze(prev),
    selectors: selectorBag,
    offlineRateMultiplier: opts.offlineRateMultiplier ?? 1.0,
    isCatchUp: opts.isCatchUp ?? false,
  };
}

// The stub/real module registry the pipeline dispatches through. Exposed as
// a type (not just the `modules` const) so tick()/apply() can accept an
// optional override — the smallest seam that lets tests inject spy stubs
// without touching the real `modules` const (which is otherwise the single
// production wiring point, arch §2.5).
type Registry = typeof modules;

// 1 tick-emitted pass + 1 settle-emitted cascade pass; exceeding this is a
// dev-time assertion failure, never a real gameplay chain (arch §2.5/R17).
// Exported (task-I2-report.md) so integration tests can reference the
// authoritative constant instead of re-hardcoding `2` — settle() throws
// unconditionally whenever a cascade would exceed it, so "an extended run
// never throws" is itself the proof depth never exceeded this value; no
// other instrumentation seam was added (depth isn't threaded through
// anything a registry override could intercept without changing settle()'s
// own signature).
export const MAX_SETTLE_DEPTH = 2;

// Generic dispatch helpers — correlate a single domain key K to that
// domain's own state type via a type parameter, rather than indexing
// `registry`/`state` directly with a `DomainKey`-typed (union) variable.
// Indexing directly would force TS to treat `registry[domain]` as a union
// of 13 differently-shaped `DomainModule<S>` objects and compute call
// signatures as an intersection of all 13 domains' param types (see
// reducer.skeleton.test.ts's `exerciseModule` comment for the same
// constraint) — going through a generic function keeps `S = GameState[K]`
// abstract instead, so it type-checks for whichever single domain is
// actually being dispatched to at runtime.
function runDomainTick<K extends DomainKey>(
  registry: Registry,
  key: K,
  state: GameState[K],
  ctx: TickContext,
): { state: GameState[K]; events: DomainEvent[] } {
  return registry[key].tick(state, ctx);
}

function runDomainApplyEvent<K extends DomainKey>(
  registry: Registry,
  key: K,
  state: GameState[K],
  event: DomainEvent,
  ctx: TickContext,
): { state: GameState[K]; events: DomainEvent[] } {
  return registry[key].applyEvent(state, event, ctx);
}

function runDomainApplyAction<K extends DomainKey>(
  registry: Registry,
  key: K,
  state: GameState[K],
  action: Action,
  ctx: TickContext,
): { state: GameState[K]; events: DomainEvent[] } {
  return registry[key].applyAction(state, action, ctx);
}

// Same generic-correlation trick as the dispatch helpers above, applied to
// the write side: `{ ...state, [key]: value }` with a `DomainKey`-union-typed
// `key` variable has the same union-vs-single-type problem in reverse.
function withDomain<K extends DomainKey>(state: GameState, key: K, value: GameState[K]): GameState {
  return { ...state, [key]: value };
}

// arch §2.5 — run every domain's tick() in DOMAIN_ORDER against the same
// frozen pre-tick snapshot, collect emitted events, then settle them.
// `registry` defaults to the real `modules` wiring; tests substitute spy
// stubs to observe call order/args without touching production wiring.
export function tick(
  state: GameState,
  opts: { offlineRateMultiplier?: number; isCatchUp?: boolean } = {},
  registry: Registry = modules,
): GameState {
  let next: GameState = { ...state, meta: { ...state.meta, tick: state.meta.tick + 1 } };
  const ctx0 = makeTickContext(state, opts); // prevState = pre-tick snapshot, shared by every domain + the settle pass
  const eventQueue: DomainEvent[] = [];

  for (const domain of DOMAIN_ORDER) {
    const { state: s, events } = runDomainTick(registry, domain, next[domain], ctx0);
    next = withDomain(next, domain, s);
    eventQueue.push(...events);
  }

  return settle(next, eventQueue, ctx0, 1, registry);
}

// arch §2.5 — fan out `queue` to each event's EVENT_OWNER, collect the
// events those applyEvent calls return, and recurse one more pass (depth+1)
// until the queue drains or MAX_SETTLE_DEPTH is exceeded.
function settle(state: GameState, queue: DomainEvent[], ctx: TickContext, depth: number, registry: Registry): GameState {
  if (queue.length === 0) return state;
  if (depth > MAX_SETTLE_DEPTH) {
    throw new Error('settle cascade exceeded MAX_SETTLE_DEPTH — determinism bug');
  }

  let next = state;
  const cascade: DomainEvent[] = [];
  // emission order: DOMAIN_ORDER, then push order within a domain — stable,
  // never Set/Map iteration (arch §2.5) — `queue` is already in that order
  // because tick()/settle() only ever push in DOMAIN_ORDER/push order.
  for (const event of queue) {
    const owner = EVENT_OWNER[event.kind];
    const { state: s, events } = runDomainApplyEvent(registry, owner, next[owner], event, ctx);
    next = withDomain(next, owner, s);
    cascade.push(...events);
  }
  return settle(next, cascade, ctx, depth + 1, registry);
}

// `Action` is a union of every domain's action kinds; each domain ships
// `never` until it appends real variants (F6/contract-deltas.md), so
// `Action` itself is exactly `never` today. Direct `action.kind` access on a
// `never`-typed parameter is a compile error (`never` has no properties),
// but `never` IS assignable to any shape without a cast (it's TS's bottom
// type) — re-typing through this structural shape first lets `.kind` be
// read generically both today (an unreachable branch that still
// type-checks, yielding `never`) and once real action kinds land (every
// variant's `kind` really does satisfy this shape), so `apply()` never
// needs an edit as domains append kinds (brief requirement).
function actionKind(action: Action): Action['kind'] {
  const typed: { readonly kind: Action['kind'] } = action;
  return typed.kind;
}

// arch §2.5 — route via ACTION_OWNER to exactly one domain's applyAction,
// then settle whatever events it returns through the identical settle()
// pass tick() uses. Written generically over Action['kind'] (no per-domain
// branching) so it needs no edits as domains append real action kinds —
// ACTION_OWNER's mapped type is what keeps this exhaustive at compile time.
export function apply(state: GameState, action: Action, registry: Registry = modules): GameState {
  const owner = ACTION_OWNER[actionKind(action)];
  const ctx = makeTickContext(state);
  const { state: s, events } = runDomainApplyAction(registry, owner, state[owner], action, ctx);
  const next = withDomain(state, owner, s);
  return settle(next, events, ctx, 1, registry);
}

interface GameStateDiff {
  readonly domain: DomainKey;
  readonly path: string;
  readonly before: unknown;
  readonly after: unknown;
}

// Depth-first walk that stops at the first leaf (non-object, or object
// reference equality already ruled out) where `a`/`b` diverge, building a
// dot-path as it descends. Object.is short-circuits whole equal subtrees
// (including reference-equal ones) without walking them.
function findFirstDivergentLeaf(a: unknown, b: unknown, path: string): { path: string; before: unknown; after: unknown } | null {
  if (Object.is(a, b)) return null;

  const aIsRecord = typeof a === 'object' && a !== null;
  const bIsRecord = typeof b === 'object' && b !== null;

  if (aIsRecord && bIsRecord) {
    const aRecord = a as Record<string, unknown>;
    const bRecord = b as Record<string, unknown>;
    const keys = [...new Set([...Object.keys(aRecord), ...Object.keys(bRecord)])].sort();
    for (const key of keys) {
      const childPath = path === '' ? key : `${path}.${key}`;
      const diff = findFirstDivergentLeaf(aRecord[key], bRecord[key], childPath);
      if (diff) return diff;
    }
    return null;
  }

  return { path, before: a, after: b };
}

// arch §5 — dev/troubleshooting utility: given two GameStates produced from
// the same seed + action script (the replay-test scenario, §8.4 of the
// design spec), pinpoint which domain's *write* diverged and where, without
// needing to understand the other twelve domains. At most one entry per
// domain — the first differing leaf, not every difference.
export function diffGameState(a: GameState, b: GameState): GameStateDiff[] {
  const diffs: GameStateDiff[] = [];
  for (const domain of DOMAIN_ORDER) {
    const diff = findFirstDivergentLeaf(a[domain], b[domain], '');
    if (diff) diffs.push({ domain, ...diff });
  }
  return diffs;
}
