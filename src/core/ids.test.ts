import { describe, expect, test } from 'vitest';
import {
  buildId,
  contractId,
  coolingUnitId,
  incidentId,
  jobId,
  linkId,
  offerId,
  placementId,
  rackId,
  roomId,
  rowId,
  siteId,
  slotId,
  staffId,
  toolId,
} from '@core/ids';

describe('id constructor helpers', () => {
  test('round-trip: helper returns the same runtime string it was given', () => {
    expect(siteId('PDX-1')).toBe('PDX-1');
    expect(roomId('room-1')).toBe('room-1');
    expect(rowId('row-1')).toBe('row-1');
    expect(slotId('slot-1')).toBe('slot-1');
    expect(rackId('rack-1')).toBe('rack-1');
    expect(coolingUnitId('cu-1')).toBe('cu-1');
    expect(toolId('tool-1')).toBe('tool-1');
    expect(contractId('contract-1')).toBe('contract-1');
    expect(offerId('offer-1')).toBe('offer-1');
    expect(placementId('placement-1')).toBe('placement-1');
    expect(staffId('staff-1')).toBe('staff-1');
    expect(jobId('job-1')).toBe('job-1');
    expect(linkId('link-1')).toBe('link-1');
    expect(incidentId('incident-1')).toBe('incident-1');
    expect(buildId('build-1')).toBe('build-1');
  });
});
