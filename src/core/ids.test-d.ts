import { expectTypeOf, test } from 'vitest';
import type { RackId, SiteId } from '@core/ids';

test('branded id types are nominally distinct', () => {
  expectTypeOf<RackId>().not.toExtend<SiteId>();
  expectTypeOf<SiteId>().not.toExtend<RackId>();
});

test('a function taking SiteId rejects a raw string', () => {
  const takesSiteId = (id: SiteId): SiteId => id;
  // @ts-expect-error a raw string is not assignable to a branded SiteId
  takesSiteId('raw-string');
});

declare const rackId: RackId;

test('a function taking SiteId rejects a RackId', () => {
  const takesSiteId = (id: SiteId): SiteId => id;
  // @ts-expect-error a RackId is not assignable to a SiteId
  takesSiteId(rackId);
});
