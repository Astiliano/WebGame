// Room acquisition dialog (design §5.2, task-B6.2-brief.md): compares
// Lease ($150/day, instant, ongoing rent) / Buy ($27k, instant, no rent) /
// Build ($16k + a crew-dependent timer), then — for Build only — prompts
// crew assignment (1-4, defaulting to 2, task-B6.2-brief.md's recorded
// design decision) before enqueuing that many construction work orders.
//
// Two-step confirm flow, same convention as SettingsPanel's destructive
// reset (select -> explicit confirm/cancel, not a single-click dispatch):
// here "select" is choosing one of the three acquisition options, and
// "confirm" commits it. Lease/Buy close the dialog immediately on confirm
// (both are real, instant topology actions); Build's confirm instead
// transitions to the crew-assignment step, since room.build alone only
// creates the underConstruction room — nothing works it without a crew.
//
// Affordability-gated per MonitoringPanel's own pattern: neither
// topology.ts's room.purchase/room.build nor economy's online spend path
// checks cash before authorizing a spend (economy.ts: "Online, always
// authorized... cash CAN go negative if the UI ever lets this dispatch
// through when unaffordable") — the UI is genuinely the only thing
// standing between an unaffordable purchase and negative cash, so Buy/
// Build are disabled outright (not just their Confirm click) whenever cash
// is short. Lease has no upfront cost (only the ongoing per-day rent,
// already tallied by economy's daily upkeep pass) — always selectable.
import { useState } from 'preact/hooks';
import { BALANCE } from '@core/balance';
import { computeRequiredEffectiveTicks } from '@core/domains/construction';
import type { RoomId, SiteId } from '@core/ids';
import { selectCashCents } from '@core/selectors/economy';
import { selectRoomsForSite } from '@core/selectors/topology';
import { playUiClick } from '@audio/sfx';
import { crewOptionLabel, moneyFmt, roomPaybackCopy } from './format';
import { onActivateKey } from './keyboardActivation';
import { useGameSelector, useGameStore } from './store/GameStore';

type AcquisitionOption = 'lease' | 'buy' | 'build';
const CREW_OPTIONS = [1, 2, 3, 4] as const;
type CrewCount = (typeof CREW_OPTIONS)[number];
const DEFAULT_CREW_COUNT: CrewCount = 2;
// The Build option's timer preview in the COMPARE step (before crew is
// actually chosen) shows the default crew count's projection — the same
// default the crew-assignment step itself starts on.
const COMPARE_STEP_PREVIEW_CREW: CrewCount = DEFAULT_CREW_COUNT;

export function RoomAcquisitionDialog({ siteId, onClose }: { siteId: SiteId; onClose: () => void }) {
  const store = useGameStore();
  const cashCents = useGameSelector(selectCashCents);
  const [selectedOption, setSelectedOption] = useState<AcquisitionOption | null>(null);
  // Set once room.build has actually been dispatched — non-null flips the
  // dialog to the crew-assignment step. The new room's id is derived by
  // diffing selectRoomsForSite before/after the dispatch (topology.ts's
  // nextRoomId derivation isn't exported — this reads the real post-dispatch
  // state instead of re-deriving that internal id scheme here).
  const [pendingRoomId, setPendingRoomId] = useState<RoomId | null>(null);
  const [crewCount, setCrewCount] = useState<CrewCount>(DEFAULT_CREW_COUNT);

  const canAffordBuy = cashCents >= BALANCE.roomPurchaseCents;
  const canAffordBuild = cashCents >= BALANCE.roomBuildCents;

  const selectOption = (option: AcquisitionOption) => () => {
    playUiClick();
    setSelectedOption(option);
  };

  const canConfirm =
    selectedOption === 'lease' || (selectedOption === 'buy' && canAffordBuy) || (selectedOption === 'build' && canAffordBuild);

  const confirm = (): void => {
    if (!canConfirm) return;
    playUiClick();
    if (selectedOption === 'lease') {
      store.dispatch({ kind: 'room.lease', siteId });
      onClose();
      return;
    }
    if (selectedOption === 'buy') {
      store.dispatch({ kind: 'room.purchase', siteId });
      onClose();
      return;
    }
    // 'build': dispatch, then diff the site's rooms before/after to find the
    // newly created underConstruction room and move to crew assignment.
    const before = new Set(selectRoomsForSite(store.getState(), siteId).map((room) => room.id));
    store.dispatch({ kind: 'room.build', siteId });
    const after = selectRoomsForSite(store.getState(), siteId);
    const created = after.find((room) => !before.has(room.id));
    if (created) setPendingRoomId(created.id);
  };

  const cancel = (): void => {
    playUiClick();
    onClose();
  };

  const selectCrew = (count: CrewCount) => () => {
    playUiClick();
    setCrewCount(count);
  };

  const confirmCrew = (): void => {
    if (pendingRoomId === null) return;
    playUiClick();
    // N separate job.enqueue calls (design decision, task-B6.2-brief.md) —
    // construction.ts's crew-scaling formula reads crew SIZE as the count of
    // claimed 'construction'-kind orders targeting this room
    // (selectConstructionCrew), not a single order with a crew-count field.
    // targetId is the ROOM id, not a Build id (verified against B3.1's own
    // pairwise integration test, tests/integration/pairwise/
    // construction-topology.build.test.ts) — Build creation itself is a
    // separate next-tick poll (construction.ts) keyed off the room's status,
    // not something this dialog ever needs to derive or reference directly.
    for (let i = 0; i < crewCount; i++) {
      store.dispatch({
        kind: 'job.enqueue',
        siteId,
        payload: { kind: 'construction', targetKind: 'room', targetId: pendingRoomId },
        priorityBand: 1,
      });
    }
    onClose();
  };

  if (pendingRoomId !== null) {
    return (
      <div class="vg-room-acquisition-dialog" role="dialog" aria-modal="true" aria-label="Assign construction crew">
        <h2>Assign construction crew</h2>
        <p>Choose how many crew to put on this build. Founders can crew a build like any technician.</p>
        <div class="vg-crew-options" role="radiogroup" aria-label="Crew size">
          {CREW_OPTIONS.map((count) => {
            const ticks = computeRequiredEffectiveTicks(BALANCE.roomBuildBaselineTicks, count);
            return (
              <button
                type="button"
                key={count}
                class="vg-btn"
                data-testid={`crew-count-${String(count)}`}
                aria-pressed={crewCount === count}
                onClick={selectCrew(count)}
                onKeyDown={onActivateKey(selectCrew(count))}
              >
                {crewOptionLabel(count, ticks)}
              </button>
            );
          })}
        </div>
        <div class="vg-room-acquisition-actions">
          <button
            type="button"
            class="vg-btn vg-btn-primary"
            data-testid="crew-assign-confirm"
            onClick={confirmCrew}
            onKeyDown={onActivateKey(confirmCrew)}
          >
            Assign Crew
          </button>
        </div>
      </div>
    );
  }

  const previewTicks = computeRequiredEffectiveTicks(BALANCE.roomBuildBaselineTicks, COMPARE_STEP_PREVIEW_CREW);

  return (
    <div class="vg-room-acquisition-dialog" role="dialog" aria-modal="true" aria-label="Acquire a room">
      <h2>Acquire a room</h2>
      <div class="vg-room-acquisition-options" role="radiogroup" aria-label="Acquisition method">
        <button
          type="button"
          class="vg-btn"
          data-testid="acquire-option-lease"
          aria-pressed={selectedOption === 'lease'}
          onClick={selectOption('lease')}
          onKeyDown={onActivateKey(selectOption('lease'))}
        >
          Lease — {moneyFmt(BALANCE.roomLeasePerDayCents)}/day
        </button>

        <button
          type="button"
          class="vg-btn"
          data-testid="acquire-option-buy"
          aria-pressed={selectedOption === 'buy'}
          disabled={!canAffordBuy}
          onClick={selectOption('buy')}
          onKeyDown={onActivateKey(selectOption('buy'))}
        >
          Buy — {moneyFmt(BALANCE.roomPurchaseCents, { decimals: false })}
        </button>
        <p data-testid="acquire-payback-copy">{roomPaybackCopy(BALANCE.roomPurchaseCents, BALANCE.roomLeasePerDayCents)}</p>

        <button
          type="button"
          class="vg-btn"
          data-testid="acquire-option-build"
          aria-pressed={selectedOption === 'build'}
          disabled={!canAffordBuild}
          onClick={selectOption('build')}
          onKeyDown={onActivateKey(selectOption('build'))}
        >
          Build — {moneyFmt(BALANCE.roomBuildCents, { decimals: false })} + {crewOptionLabel(COMPARE_STEP_PREVIEW_CREW, previewTicks)}
        </button>
      </div>

      <div class="vg-room-acquisition-actions">
        <button
          type="button"
          class="vg-btn vg-btn-primary"
          data-testid="acquire-confirm"
          disabled={!canConfirm}
          onClick={confirm}
          onKeyDown={onActivateKey(confirm)}
        >
          Confirm
        </button>
        <button type="button" class="vg-btn" data-testid="acquire-cancel" onClick={cancel} onKeyDown={onActivateKey(cancel)}>
          Cancel
        </button>
      </div>
    </div>
  );
}
