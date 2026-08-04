declare const brand: unique symbol;

export type Brand<T, B extends string> = T & { readonly [brand]: B };

export type SiteId = Brand<string, 'SiteId'>;
export type RoomId = Brand<string, 'RoomId'>;
export type RowId = Brand<string, 'RowId'>;
export type SlotId = Brand<string, 'SlotId'>;
export type RackId = Brand<string, 'RackId'>;
export type CoolingUnitId = Brand<string, 'CoolingUnitId'>;
export type ToolId = Brand<string, 'ToolId'>;
export type ContractId = Brand<string, 'ContractId'>;
export type OfferId = Brand<string, 'OfferId'>;
export type PlacementId = Brand<string, 'PlacementId'>;
export type StaffId = Brand<string, 'StaffId'>;
export type JobId = Brand<string, 'JobId'>;
export type LinkId = Brand<string, 'LinkId'>;
export type IncidentId = Brand<string, 'IncidentId'>;
export type BuildId = Brand<string, 'BuildId'>;

export const siteId = (s: string): SiteId => s as SiteId;
export const roomId = (s: string): RoomId => s as RoomId;
export const rowId = (s: string): RowId => s as RowId;
export const slotId = (s: string): SlotId => s as SlotId;
export const rackId = (s: string): RackId => s as RackId;
export const coolingUnitId = (s: string): CoolingUnitId => s as CoolingUnitId;
export const toolId = (s: string): ToolId => s as ToolId;
export const contractId = (s: string): ContractId => s as ContractId;
export const offerId = (s: string): OfferId => s as OfferId;
export const placementId = (s: string): PlacementId => s as PlacementId;
export const staffId = (s: string): StaffId => s as StaffId;
export const jobId = (s: string): JobId => s as JobId;
export const linkId = (s: string): LinkId => s as LinkId;
export const incidentId = (s: string): IncidentId => s as IncidentId;
export const buildId = (s: string): BuildId => s as BuildId;
