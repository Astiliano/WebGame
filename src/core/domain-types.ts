/**
 * Shared cross-domain value vocabularies (task-F6-brief.md). Every domain's
 * ESLint allow-list includes this file — it exists specifically to break
 * what would otherwise be illegal domain→domain type imports for value
 * types that legitimately belong to no single domain (a hardware tier, an
 * incident kind, a milestone). Data-shape only, no logic.
 */

export type HardwareTier = 'AC1' | 'G1' | 'G2' | 'L1';

export type Archetype = 'inference' | 'batch' | 'training' | 'researchCpu';

export type WorkloadClass = 'cpu' | 'gpu';

export type EnvelopeCategory = 'repairs' | 'maintenance' | 'freight' | 'contractors' | 'capex' | 'salaries';

// 'cooling.failed' is a plan-level addition to arch §2.10's enumerated 5: design §3.5/§3.8 make
// cooling units first-class failable assets, and §6.5's away report lists "failures" generically —
// same depth-1 companion-event + paired-resolution mechanics as 'rack.failed'.
// 'power.brownout' is the same kind of plan-level addition (task-T2.2-brief.md): §3.4 requires a
// site-brownout incident when site draw exceeds feed capacity, and none of the original 5 kinds
// fit — it is its own depth-1 tick-emission alongside power's primary state change, same as
// 'breaker.tripped'. Corrected (T2.2 review round 1 / contract-deltas.md): it DOES auto-clear via
// a paired incident.resolved, fired by power's own tick() on the exact tick the 60-tick
// siteBrownoutUntilTick window expires — not a bare state-expiry with no companion event, as this
// comment previously (incorrectly) said.
export type IncidentKind =
  | 'rack.failed'
  | 'cooling.failed'
  | 'breaker.tripped'
  | 'power.brownout'
  | 'contract.slaBreached'
  | 'budget.breach'
  | 'link.cut';

// Source-of-truth runtime vocabulary (task-T4.4-brief.md, same pattern as
// domain-events.ts's KNOWN_EVENT_KINDS) — incidents.ts's companion-event
// static test iterates this list (never a hardcoded count) so it can't
// drift as IncidentKind grows; also used to seed IncidentsState.aggregates'
// zeroed starting record.
export const KNOWN_INCIDENT_KINDS = [
  'rack.failed',
  'cooling.failed',
  'breaker.tripped',
  'power.brownout',
  'contract.slaBreached',
  'budget.breach',
  'link.cut',
] as const satisfies readonly IncidentKind[];

// Trivial and final (task-F9-brief.md contract-deltas.md exception) — not a
// placeholder. Track 1's verdigris reducer is the source of truth for what
// each tier unlocks; the tier numbering itself is fixed by design.
export type VerdigrisTier = 0 | 1 | 2 | 3;

export type MilestoneKind =
  | 'firstContractRevenue'
  | 'firstRackPost'
  | 'firstPreventedFailure'
  | 'firstMillionMonth'
  | 'firstMegawatt'
  | 'fiveNines'
  | 'threeSites'
  | 'firstSiteConstruction'
  // 1.0 C0.2 (task-C0.2-brief.md's milestones1_0 table row) — append-only;
  // detection for all 4 is C6.6's, not this task's (see progression.ts's
  // MILESTONE_CHECKS entries, mirroring the firstSiteConstruction
  // hardcoded-false precedent above until C6.6 lands the real checks).
  | 'secondSiteOnline'
  | 'firstFiberLink'
  | 'firstDistributedContract'
  | 'fleetCommandUnlocked';
