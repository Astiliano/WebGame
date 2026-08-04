/**
 * SelectorBag (arch §1.3, task-F9-brief.md) — the frozen, namespace-import
 * composition of all 13 domains' selector modules. `TickContext.selectors`
 * (core/domain-module.ts) type-imports this; `reducer.ts`'s
 * `makeTickContext` passes the real `selectorBag` singleton. Owning tracks
 * replace selector BODIES in their own domain's file — this barrel and its
 * shape do not change as tracks land.
 */
import * as assets from './assets';
import * as construction from './construction';
import * as contracts from './contracts';
import * as economy from './economy';
import * as events from './events';
import * as incidents from './incidents';
import * as network from './network';
import * as power from './power';
import * as progression from './progression';
import * as thermal from './thermal';
import * as topology from './topology';
import * as verdigris from './verdigris';
import * as workforce from './workforce';

export interface SelectorBag {
  readonly topology: typeof topology;
  readonly verdigris: typeof verdigris;
  readonly assets: typeof assets;
  readonly power: typeof power;
  readonly thermal: typeof thermal;
  readonly workforce: typeof workforce;
  readonly construction: typeof construction;
  readonly contracts: typeof contracts;
  readonly economy: typeof economy;
  readonly network: typeof network;
  readonly events: typeof events;
  readonly progression: typeof progression;
  readonly incidents: typeof incidents;
}

// Key order mirrors reducer.ts's DOMAIN_ORDER (arch §2.5).
export const selectorBag: SelectorBag = Object.freeze({
  topology,
  verdigris,
  assets,
  power,
  thermal,
  workforce,
  construction,
  contracts,
  economy,
  network,
  events,
  progression,
  incidents,
});
