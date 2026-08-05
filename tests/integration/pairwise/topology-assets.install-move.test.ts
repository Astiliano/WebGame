// I1 pairwise (arch §4: topology<->assets) — install/move job completions
// must touch BOTH topology's slot occupancy AND the asset's own location,
// through the real settle pass: workforce.tick() completes the job and
// emits the completion's sibling event set; settle() fans those out to
// topology.applyEvent (slot occupancy) and assets.applyEvent (rack
// location/online), all within the SAME tick() call.
//
// Integration tests are not domain files — imports are unrestricted here.
import { describe, expect, test } from 'vitest';
import type { Rack } from '@core/domains/assets';
import type { WorkOrder, WorkforceState } from '@core/domains/workforce';
import {
  MINIMAL_FOUNDER_ID,
  MINIMAL_OCCUPIED_SLOT_ID,
  MINIMAL_RACK_ID,
  MINIMAL_ROOM_ID,
  MINIMAL_ROW_ID,
  MINIMAL_SITE_ID,
  MINIMAL_SLOT_IDS,
  gameStateMinimal,
} from '@core/fixtures/gameState.minimal';
import { jobId, rackId, siteId, slotId } from '@core/ids';
import { tick } from '@core/reducer';
import type { GameState } from '@core/types';
import { must } from './testUtil';

const NEW_RACK_ID = rackId('rack-ac1-new');
const EMPTY_SLOT_ID = MINIMAL_SLOT_IDS[1] ?? slotId('missing-slot'); // 2nd slot in the row — unoccupied in the minimal fixture
const ANOTHER_EMPTY_SLOT_ID = MINIMAL_SLOT_IDS[2] ?? slotId('missing-slot-2');

function storedRack(): Rack {
  return {
    id: NEW_RACK_ID,
    tier: 'AC1',
    condition: 100,
    ageTicks: 0,
    purchaseCents: 800_000,
    purchasedAtTick: 0,
    location: { kind: 'storage', siteId: MINIMAL_SITE_ID },
    online: false,
    scheduledFailure: null,
    history: [],
  };
}

// A claimed job one tick of progress away from completing (founder, full
// rate — not isCatchUp) — the workforce.ts convention every other pairwise
// test in this suite also uses to drive a same-tick completion.
function almostDoneOrder(overrides: Partial<WorkOrder> & Pick<WorkOrder, 'id' | 'payload' | 'requiredTicks'>): WorkOrder {
  return {
    siteId: MINIMAL_SITE_ID,
    priorityBand: 1,
    claimedBy: MINIMAL_FOUNDER_ID,
    progressTicks: overrides.requiredTicks - 1,
    spendAuth: 'notRequired',
    dueAtTick: null,
    spendRequestedAtTick: null,
    contractor: false,
    partsBlocked: false,
    ...overrides,
  };
}

describe('topology <-> assets: install/move job completions (arch §4 pairwise)', () => {
  test('install completion occupies the target slot in topology AND flips the new rack online at that location in assets', () => {
    const order = almostDoneOrder({
      id: jobId('job-install-1'),
      payload: { kind: 'install', rackId: NEW_RACK_ID, slotId: EMPTY_SLOT_ID },
      requiredTicks: 5_400, // BALANCE.laborHours.install(1.5h) * 3600 / skill-3(1.5)
    });
    const workforce: WorkforceState = { ...gameStateMinimal.workforce, queue: [order] };
    const state: GameState = {
      ...gameStateMinimal,
      workforce,
      assets: { ...gameStateMinimal.assets, racks: { ...gameStateMinimal.assets.racks, [NEW_RACK_ID]: storedRack() } },
    };

    const next = tick(state);

    expect(next.topology.slots[EMPTY_SLOT_ID]?.rackId).toBe(NEW_RACK_ID);
    const rack = next.assets.racks[NEW_RACK_ID];
    expect(rack?.online).toBe(true);
    expect(rack?.location).toEqual({ kind: 'slot', slotId: EMPTY_SLOT_ID });
    expect(rack?.history.at(-1)?.kind).toBe('installed');
    expect(next.workforce.queue).toHaveLength(0); // completed, removed from queue
  });

  test('move completion vacates the old slot, occupies the new one, AND updates the rack’s own location/online in assets', () => {
    // MINIMAL_RACK_ID starts installed+online at MINIMAL_OCCUPIED_SLOT_ID
    // (gameStateMinimal) — moving it to another slot in the same row.
    const order = almostDoneOrder({
      id: jobId('job-move-1'),
      payload: { kind: 'move', rackId: MINIMAL_RACK_ID, fromSlotId: MINIMAL_OCCUPIED_SLOT_ID, toSlotId: EMPTY_SLOT_ID, scope: 'inRoom' },
      requiredTicks: 3_600, // BALANCE.laborHours.move(1h) * 3600 / skill-3(1.5) -> 2400, but exact value doesn't matter, only "almost done"
    });
    const workforce: WorkforceState = { ...gameStateMinimal.workforce, queue: [order] };
    const state: GameState = { ...gameStateMinimal, workforce };

    const next = tick(state);

    expect(next.topology.slots[MINIMAL_OCCUPIED_SLOT_ID]?.rackId).toBeNull();
    expect(next.topology.slots[EMPTY_SLOT_ID]?.rackId).toBe(MINIMAL_RACK_ID);

    // The arch contract this pair exists to verify (coordinator's own pair
    // description: "install/move completions touch slot occupancy AND
    // asset location") — the rack's own record in assets.racks must track
    // the move, not just topology's slot pointer.
    const rack = next.assets.racks[MINIMAL_RACK_ID];
    expect(rack?.location).toEqual({ kind: 'slot', slotId: EMPTY_SLOT_ID });
    expect(rack?.online).toBe(true);
  });

  test('a rack mid-move (assets.rack.move already flipped it offline) comes back online at its NEW slot once the job completes — not stranded offline', () => {
    // Simulates the full real flow's first half: an assets.rack.move action
    // already ran (applyRackMove), flipping the rack offline ("online:
    // false while ... being moved") pending the workforce job's completion.
    const midMoveRack: Rack = { ...must(gameStateMinimal.assets.racks[MINIMAL_RACK_ID], 'MINIMAL_RACK_ID'), online: false };
    const order = almostDoneOrder({
      id: jobId('job-move-2'),
      payload: { kind: 'move', rackId: MINIMAL_RACK_ID, fromSlotId: MINIMAL_OCCUPIED_SLOT_ID, toSlotId: ANOTHER_EMPTY_SLOT_ID, scope: 'inRoom' },
      requiredTicks: 3_600,
    });
    const workforce: WorkforceState = { ...gameStateMinimal.workforce, queue: [order] };
    const state: GameState = {
      ...gameStateMinimal,
      workforce,
      assets: { ...gameStateMinimal.assets, racks: { ...gameStateMinimal.assets.racks, [MINIMAL_RACK_ID]: midMoveRack } },
    };

    const next = tick(state);

    const rack = next.assets.racks[MINIMAL_RACK_ID];
    expect(rack?.online).toBe(true); // resumes drawing power at the new location — never left permanently offline
    expect(rack?.location).toEqual({ kind: 'slot', slotId: ANOTHER_EMPTY_SLOT_ID });
  });

  test('sanity: the minimal fixture’s own room/site ids line up (guards against a future fixture drift silently breaking every test above)', () => {
    expect(gameStateMinimal.topology.rows[MINIMAL_ROW_ID]?.roomId).toBe(MINIMAL_ROOM_ID);
    expect(gameStateMinimal.topology.rooms[MINIMAL_ROOM_ID]?.siteId).toBe(MINIMAL_SITE_ID);
    expect(siteId(String(MINIMAL_SITE_ID))).toBe(MINIMAL_SITE_ID);
  });
});
