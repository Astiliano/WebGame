// Hand-authored realistic ConstructionState fixture (arch §4/R14,
// task-T3.3-brief.md) — 1 in-flight room build, roughly a quarter of the
// way through its baseline duration.
import { buildId, roomId } from '../../ids';
import { BALANCE } from '../../balance';
import type { ConstructionState } from '../construction';

export const FIXTURE_ROOM_BUILD_ID = buildId('build-room-2');

export const constructionRealisticFixture: ConstructionState = {
  builds: {
    [FIXTURE_ROOM_BUILD_ID]: {
      id: FIXTURE_ROOM_BUILD_ID,
      targetKind: 'room',
      targetId: roomId('room-2'),
      laborTicksContributed: 3_600,
      baselineTicks: BALANCE.roomBuildBaselineTicks,
      startedAtTick: 7_200,
      status: 'inProgress',
      dueAtTick: 7_200 + BALANCE.roomBuildBaselineTicks + 1, // no crew narrative here — a 1-crew (exponent-neutral) projection is as good a placeholder as any for a fixture that's never ticked
    },
  },
};
