// GameState composition (arch §2.1). Composes, does not define, domain
// internals — each domain's state type is defined in that domain's own
// file and type-only-imported here (R15), which is what lets 13 domain
// owners work without touching a shared file after this one-line append.
import type { AssetsAction, AssetsState } from './domains/assets';
import type { ConstructionAction, ConstructionState } from './domains/construction';
import type { ContractsAction, ContractsState } from './domains/contracts';
import type { EconomyAction, EconomyState } from './domains/economy';
import type { EventsAction, EventsState } from './domains/events';
import type { IncidentsAction, IncidentsState } from './domains/incidents';
import type { NetworkAction, NetworkState } from './domains/network';
import type { PowerAction, PowerState } from './domains/power';
import type { ProgressionAction, ProgressionState } from './domains/progression';
import type { ThermalAction, ThermalState } from './domains/thermal';
import type { TopologyAction, TopologyState } from './domains/topology';
import type { VerdigrisAction, VerdigrisState } from './domains/verdigris';
import type { WorkforceAction, WorkforceState } from './domains/workforce';

export interface MetaState {
  seed: string;
  saveVersion: number;
  tick: number; // authoritative sim clock — 1 tick = 1 sim second
}

export interface GameState {
  meta: MetaState;
  topology: TopologyState;
  assets: AssetsState;
  power: PowerState;
  thermal: ThermalState;
  workforce: WorkforceState;
  construction: ConstructionState;
  contracts: ContractsState;
  economy: EconomyState;
  network: NetworkState; // real from 1.0; stub state through Beta
  events: EventsState; // real from 1.0; stub state through Beta
  verdigris: VerdigrisState;
  incidents: IncidentsState;
  progression: ProgressionState;
}

// Union of every domain's action variants. Every domain's Action is `never`
// as of F6 (see each domains/<d>.ts) — tracks append real kinds additively
// as their reducers land, and this union grows with them automatically.
// The all-`never` union below trips strict-type-checked's duplicate/redundant-
// constituent rules today (13 identical `never` members); that's an accurate
// read of F6's day-1 state, not a bug, and resolves itself as soon as any
// domain appends a real action kind.
/* eslint-disable @typescript-eslint/no-duplicate-type-constituents, @typescript-eslint/no-redundant-type-constituents */
export type Action =
  | TopologyAction
  | AssetsAction
  | PowerAction
  | ThermalAction
  | WorkforceAction
  | ConstructionAction
  | ContractsAction
  | EconomyAction
  | NetworkAction
  | EventsAction
  | VerdigrisAction
  | IncidentsAction
  | ProgressionAction;
/* eslint-enable @typescript-eslint/no-duplicate-type-constituents, @typescript-eslint/no-redundant-type-constituents */

export type DomainKey = Exclude<keyof GameState, 'meta'>;
