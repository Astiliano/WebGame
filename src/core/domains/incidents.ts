// Persisted, save-schema cross-domain alert/incident history (arch §1.2).
// Real interfaces + reducer (task-T4.4-brief.md). incidents.ts never owns
// primary business state (arch §2.10) — every Incident here is a read
// mirror of a companion `incident.recorded`/`incident.resolved` event some
// OTHER domain emitted alongside its own primary state change.
//
// --- Design notes ---
//
// 1. Dedupe/resolve key is (kind, refId) — an already-ACTIVE (status !==
//    'resolved') incident with the same key is never duplicated by a
//    repeat incident.recorded, and incident.resolved looks a same-key
//    active incident up to resolve. A key can recur across separate
//    "episodes" over time (e.g. a rack fails, gets repaired, fails again
//    later) — the dedupe only blocks WHILE one is still active, never
//    blocks a brand-new episode after the prior one resolved. Incident.id
//    therefore incorporates atTick (kind+refId+atTick) so separate
//    episodes for the same key get distinct ids.
// 2. budget.breach refId data gap (found during T4.4 implementation): the
//    brief says "budget.breach [auto-clears] via selectEnvelopeBreached"
//    (arch §2.10's table), which takes an EnvelopeCategory — but
//    economy.ts's two budget.breach emission sites (the spend-handshake
//    breach and the §5.3 forced-abandonment breach) both set `refId` to a
//    work-order-style refId / a RoomId, never a category (task-T4.3-brief.md
//    predates this task; economy.ts is out of this task's file list). There
//    is no reliable way to recover a specific category from an existing
//    budget.breach incident's refId. Implemented as the safest available
//    degradation: a budget.breach incident auto-clears when NONE of the 6
//    envelope categories are currently breached (selectEnvelopeBreached for
//    every category) — coarser than per-category precision (a specific
//    incident could stay open a bit longer than its own category strictly
//    requires if some OTHER category is still breached), but never
//    incorrectly clears while the fleet's budget situation is genuinely
//    still unhealthy anywhere. Flagged in task-T4.4-report.md; the clean
//    fix is economy.ts passing the category via refId (or a dedicated
//    field), a follow-up for whoever next touches that file.
// 3. power.brownout does NOT get selector-polled here — domain-types.ts's
//    own comment on IncidentKind (T2.2) documents it as a PAIRED
//    resolution (power's own tick() emits incident.resolved when the
//    60-tick brownout window naturally expires, the same depth-1-sibling
//    mechanism breaker.tripped/rack.failed/cooling.failed/link.cut use) —
//    not a continuously-computed level condition the way SLA health/budget
//    breach are. Only contract.slaBreached and budget.breach are selector-
//    polled (arch §2.10's table, rows 4-5); every other kind resolves
//    exclusively via an incoming incident.resolved event.
import { BALANCE } from '../balance';
import type { DomainModule, TickContext } from '../domain-module';
import { KNOWN_INCIDENT_KINDS, type EnvelopeCategory, type IncidentKind } from '../domain-types';
import { contractId, incidentId } from '../ids';
import type { IncidentId, SiteId } from '../ids';

export interface Incident {
  id: IncidentId;
  kind: IncidentKind;
  siteId: SiteId;
  refId: string;
  severity: 'info' | 'warn' | 'breach';
  atTick: number;
  status: 'active' | 'acknowledged' | 'resolved';
  snoozedUntil: { kind: 'tick'; tick: number } | { kind: 'nextSession' } | null;
  resolvedAtTick: number | null;
}

export interface IncidentsState {
  feed: Incident[]; // rolling BALANCE.retention.incidents (500), newest first
  aggregates: Record<IncidentKind, number>; // lifetime count per kind — never pruned by retention
}

function zeroedAggregates(): Record<IncidentKind, number> {
  const aggregates = {} as Record<IncidentKind, number>;
  for (const kind of KNOWN_INCIDENT_KINDS) aggregates[kind] = 0;
  return aggregates;
}

export function initialIncidentsState(): IncidentsState {
  return { feed: [], aggregates: zeroedAggregates() };
}

export type IncidentsAction =
  | { kind: 'incident.acknowledge'; incidentId: IncidentId }
  | { kind: 'incident.snooze'; incidentId: IncidentId; until: 'hour' | 'nextSession' };

const SNOOZE_HOUR_TICKS = 3600;

function isActive(incident: Incident): boolean {
  return incident.status !== 'resolved';
}

function findActiveByKey(feed: readonly Incident[], kind: IncidentKind, refId: string): Incident | undefined {
  return feed.find((incident) => incident.kind === kind && incident.refId === refId && isActive(incident));
}

function pruneFeed(feed: Incident[]): Incident[] {
  return feed.length > BALANCE.retention.incidents ? feed.slice(0, BALANCE.retention.incidents) : feed;
}

// Live selector-poll auto-clear for the 2 kinds that are continuously-
// computed level conditions rather than discrete paired-resolution events
// (arch §2.10's table; note 3 above). Pure — never emits events (resolving
// via a poll is incidents' own silent internal bookkeeping, not a fresh
// primary state change another domain needs to react to).
const BUDGET_ENVELOPE_CATEGORIES: readonly EnvelopeCategory[] = ['repairs', 'maintenance', 'freight', 'contractors', 'capex', 'salaries'];

// Returns the SAME incident reference when no auto-clear applies (lets the
// caller detect "nothing changed" via reference comparison, without a
// mutable flag).
function autoClearedOrSame(incident: Incident, ctx: TickContext): Incident {
  if (!isActive(incident)) return incident;

  if (incident.kind === 'contract.slaBreached') {
    const healthy = ctx.selectors.contracts.selectIsSLAHealthy(ctx.prevState, contractId(incident.refId));
    return healthy ? { ...incident, status: 'resolved', resolvedAtTick: ctx.tick } : incident;
  }

  if (incident.kind === 'budget.breach') {
    // See note 2 — no reliable per-category mapping from refId, so this
    // clears once the whole fleet's budget situation has recovered.
    const anyBreached = BUDGET_ENVELOPE_CATEGORIES.some((category) => ctx.selectors.economy.selectEnvelopeBreached(ctx.prevState, category));
    return anyBreached ? incident : { ...incident, status: 'resolved', resolvedAtTick: ctx.tick };
  }

  return incident;
}

function autoClearLevelIncidents(state: IncidentsState, ctx: TickContext): IncidentsState {
  const feed = state.feed.map((incident) => autoClearedOrSame(incident, ctx));
  const unchanged = feed.every((incident, i) => incident === state.feed[i]);
  return unchanged ? state : { ...state, feed };
}

// Duck-typed hook save.ts's deserialize() calls (task-T5.3-brief.md) —
// clears 'nextSession' snoozes at the save/load boundary, letting a
// snoozed-until-next-session incident resurface next time the player
// returns. Exported standalone (unit-testable on its own) AND attached to
// incidentsRealModule below, per save.ts's own duck-typed optional-property
// contract (it never imports this file).
export function clearSessionSnoozes(state: IncidentsState): IncidentsState {
  const feed = state.feed.map((incident) => (incident.snoozedUntil?.kind === 'nextSession' ? { ...incident, snoozedUntil: null } : incident));
  const unchanged = feed.every((incident, i) => incident === state.feed[i]);
  return unchanged ? state : { ...state, feed };
}

function retentionPolicyImpl(state: IncidentsState): IncidentsState {
  const feed = pruneFeed(state.feed);
  return feed === state.feed ? state : { ...state, feed };
}

const incidentsModuleBase: DomainModule<IncidentsState> = {
  initial: initialIncidentsState,

  tick(state, ctx) {
    const next = autoClearLevelIncidents(state, ctx);
    return { state: next, events: [] };
  },

  applyAction(state, action, ctx) {
    switch (action.kind) {
      case 'incident.acknowledge': {
        const index = state.feed.findIndex((incident) => incident.id === action.incidentId);
        if (index === -1) return { state, events: [] };
        const incident = state.feed[index];
        if (!incident || !isActive(incident) || incident.status === 'acknowledged') return { state, events: [] };

        const feed = [...state.feed];
        feed[index] = { ...incident, status: 'acknowledged' };
        return { state: { ...state, feed }, events: [] };
      }

      case 'incident.snooze': {
        const index = state.feed.findIndex((incident) => incident.id === action.incidentId);
        if (index === -1) return { state, events: [] };
        const incident = state.feed[index];
        if (!incident) return { state, events: [] };

        const snoozedUntil: Incident['snoozedUntil'] =
          action.until === 'hour' ? { kind: 'tick', tick: ctx.tick + SNOOZE_HOUR_TICKS } : { kind: 'nextSession' };
        const feed = [...state.feed];
        feed[index] = { ...incident, snoozedUntil };
        return { state: { ...state, feed }, events: [] };
      }

      default:
        return { state, events: [] };
    }
  },

  applyEvent(state, event, ctx) {
    if (event.kind === 'incident.recorded') {
      const existing = findActiveByKey(state.feed, event.incidentKind, event.refId);
      if (existing) return { state, events: [] }; // dedupe — already active under this key

      const incident: Incident = {
        id: incidentId(`${event.incidentKind}-${event.refId}-${String(event.atTick)}`),
        kind: event.incidentKind,
        siteId: event.siteId,
        refId: event.refId,
        severity: event.severity,
        atTick: event.atTick,
        status: 'active',
        snoozedUntil: null,
        resolvedAtTick: null,
      };

      const feed = pruneFeed([incident, ...state.feed]);
      const aggregates = { ...state.aggregates, [event.incidentKind]: state.aggregates[event.incidentKind] + 1 };
      return { state: { ...state, feed, aggregates }, events: [] };
    }

    if (event.kind === 'incident.resolved') {
      const existing = findActiveByKey(state.feed, event.incidentKind, event.refId);
      if (!existing) return { state, events: [] }; // contract-deltas.md: MUST no-op gracefully

      const feed = state.feed.map((incident) =>
        incident.id === existing.id ? { ...incident, status: 'resolved' as const, resolvedAtTick: ctx.tick } : incident,
      );
      return { state: { ...state, feed }, events: [] };
    }

    return { state, events: [] };
  },

  // No stored absolute due-tick anywhere in IncidentsState — snooze expiry
  // is a pure function of (snoozedUntil, tick) evaluated live by
  // selectActiveIncidents, not a discrete transition incidents itself needs
  // to wake up for; the selector-poll auto-clear (tick()) runs every live/
  // catch-up tick unconditionally, needing no scheduling either.
  nextScheduledEventTick: () => null, // task-BI0: (state, now) contract widened; unused params, always null

  // Same selector-poll auto-clear as tick(), safe to run over a bulk-jumped
  // range: it's a pure function of ctx.prevState (the pre-jump snapshot),
  // matching every other domain's advanceContinuous "evaluate once against
  // the frozen snapshot" discipline (economy.ts, contracts.ts).
  advanceContinuous(state, fromTick, toTick, ctx) {
    if (toTick <= fromTick) return state;
    return autoClearLevelIncidents(state, ctx);
  },

  retentionPolicy: retentionPolicyImpl,
};

export const incidentsRealModule: DomainModule<IncidentsState> & { clearSessionSnoozes: typeof clearSessionSnoozes } = {
  ...incidentsModuleBase,
  clearSessionSnoozes,
};
