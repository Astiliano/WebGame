// Staff, work-order queue, history, blueprint templates (arch §1.2/§2.9).
// Real interfaces (task-T3.1-brief.md) — WorkOrderPayload/WorkOrder/
// WorkforceState/BlueprintTemplate transcribed verbatim from arch §2.9, plus
// the brief's plan-level extensions: WorkOrder.spendAuth (the T3.2
// authorization handshake's state — costed jobs block while
// pending/rejected), CoolingUnitSpec (arch §2.9 leaves
// BlueprintTemplate.rowSpec's cooling spec undefined), StaffMember,
// WorkOrderHistoryEntry.
import type {
  CoolingUnitId,
  JobId,
  LinkId,
  RackId,
  RoomId,
  RowId,
  SiteId,
  SlotId,
  StaffId,
} from '../ids';
import type { HardwareTier } from '../domain-types';

export type WorkOrderPayload =
  | { kind: 'repair'; targetAssetId: RackId | CoolingUnitId; costCents: number }
  | { kind: 'maintenance'; targetAssetId: RackId | CoolingUnitId }
  | { kind: 'install'; rackId: RackId; slotId: SlotId }
  | { kind: 'move'; rackId: RackId; fromSlotId: SlotId; toSlotId: SlotId; scope: 'inRoom' | 'crossRoom' | 'crossSite' }
  | { kind: 'electricalFitOut'; rowId: RowId }
  | { kind: 'fiberPull'; linkId: LinkId }
  | { kind: 'coolingInstall'; coolingUnitId: CoolingUnitId; roomId: RoomId }
  | { kind: 'construction'; targetKind: 'room' | 'site'; targetId: RoomId | SiteId };
  // ^ each payload kind fans out to its own named, consumer-owned completion
  //   event(s) on finish (arch §2.10) — workforce.ts's own tick/reducer
  //   logic is T3.2 scope, not this task.

export interface WorkOrder {
  id: JobId;
  siteId: SiteId;
  payload: WorkOrderPayload;
  priorityBand: 0 | 1 | 2 | 3; // anchor-rack work orders get band 0 (§4.3)
  claimedBy: StaffId | null; // atomic claim, replay-tested (§4.3)
  progressTicks: number;
  requiredTicks: number; // base labor-hours ÷ (crew rate × tool multipliers), §4
  // Plan-level extension (task-T3.1-brief.md): costed jobs block while
  // pending/rejected — the T3.2 authorization handshake's state.
  spendAuth: 'notRequired' | 'pending' | 'authorized' | 'rejected';
}

// BlueprintTemplate.rowSpec references this; arch §2.9 leaves it undefined.
export interface CoolingUnitSpec {
  ratingMW: number;
  costCents: number;
}

export interface StaffMember {
  id: StaffId;
  name: string;
  role: 'founder' | 'technician' | 'electrician' | 'pm';
  skill: 1 | 2 | 3;
  siteId: SiteId;
  salaryPerDayCents: number; // founder: 0
}

export interface WorkOrderHistoryEntry {
  jobId: JobId;
  siteId: SiteId;
  payloadKind: WorkOrderPayload['kind'];
  completedAtTick: number;
  durationTicks: number;
  executedBy: StaffId;
  costCents: number;
}

// Blueprint stamping (§4.6) — single-owner ruling: workforce.ts owns both
// the template and the stamping action, rather than splitting storage from
// behavior across domains. Pure data referencing topology ENTITY KINDS,
// never live ids — a template is a recipe, not a pointer into a specific
// room.
export interface BlueprintTemplate {
  id: string;
  name: string;
  rowSpec: { rackTier: HardwareTier; coolingUnitSpec: CoolingUnitSpec };
}

export interface WorkforceState {
  staff: Record<StaffId, StaffMember>; // includes the founder as a permanent StaffId, §4.1
  queue: WorkOrder[]; // per-site, priority-band-ordered
  history: Record<SiteId, WorkOrderHistoryEntry[]>; // rolling 200/site + lifetime aggregates, §5.5
  blueprints: BlueprintTemplate[]; // §4.6, coverage fix
}

export function initialWorkforceState(): WorkforceState {
  return { staff: {}, queue: [], history: {}, blueprints: [] };
}

export type WorkforceAction =
  | { kind: 'job.enqueue'; payload: WorkOrderPayload; siteId: SiteId; priorityBand?: 0 | 1 | 2 | 3 }
  | { kind: 'job.cancel'; jobId: JobId }
  | { kind: 'staff.hire'; siteId: SiteId; role: 'technician' } // real; UI-unreachable in alpha
  | { kind: 'blueprint.save'; template: BlueprintTemplate } // real; UI-unreachable until 1.0
  | { kind: 'blueprint.stamp'; templateId: string; targetRoomId: RoomId };
