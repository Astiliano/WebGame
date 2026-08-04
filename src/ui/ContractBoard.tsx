// Contract board (design §6.1/§6.3, task-T6.5-brief.md): board offers with
// expiry countdown + Accept (contract.accept), and an Assign/Migrate
// control per active contract — the SAME control and dispatched action
// (contract.assign) serves both SCENE_ACTIONS entries: 'assign' for a
// contract with no placements yet, 'migrate' for one already placed
// (design doesn't distinguish these at the Action-type level, only by the
// contract's prior state). Also the drag SOURCE for contract->rack
// (design §6.3): dragging an active-contract row and dropping over a rack
// entity resolves the drop via the SAME buildScene()+hitTest() RoomScene
// itself uses (found via its canvas's data-testid), then dispatches
// contract.assign — "RoomScene's hit-test provides the target."
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { BALANCE } from '@core/balance';
import type { ActiveContract, Offer } from '@core/domains/contracts';
import type { ContractId, OfferId, RackId, RoomId } from '@core/ids';
import { rackId } from '@core/ids';
import { selectorBag } from '@core/selectors';
import { selectOnlineRacksInRoom } from '@core/selectors/assets';
import { selectBoardOffers } from '@core/selectors/contracts';
import { selectAllSiteIds } from '@core/selectors/topology';
import { selectPowerVisible } from '@core/selectors/verdigris';
import type { GameState } from '@core/types';
import { buildScene } from '@scene/renderer';
import { hitTest, toCanvasCoords } from './dnd/canvas-hit-test';
import { attachDrag } from './dnd/pointer-drag';
import { contractLabel, durationFmt, offerLabel, rackLabel } from './format';
import { onActivateKey } from './keyboardActivation';
import type { SceneAction } from './RoomTable';
import { useGameSelector, useGameStore } from './store/GameStore';

interface ContractBoardData {
  offers: Offer[];
  activeContracts: ActiveContract[];
  onlineRackIds: RackId[];
  // Precomputed here (selection time, full GameState in scope) rather than
  // re-derived per render — rackLabel needs topology/asset joins format.ts
  // functions expect a full state for.
  rackLabels: Record<RackId, string>;
  currentTick: number;
  powerVisible: boolean;
}

function byContractId(a: ActiveContract, b: ActiveContract): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function selectContractBoardData(s: GameState, roomId: RoomId): ContractBoardData {
  const activeSiteId = selectAllSiteIds(s)[0] ?? null;
  const onlineRackIds = selectOnlineRacksInRoom(s, roomId);
  return {
    offers: selectBoardOffers(s),
    activeContracts: Object.values(s.contracts.active).sort(byContractId),
    onlineRackIds,
    rackLabels: Object.fromEntries(onlineRackIds.map((id) => [id, rackLabel(s, id)])),
    currentTick: s.meta.tick,
    powerVisible: activeSiteId === null ? false : selectPowerVisible(s, activeSiteId),
  };
}

function patternForArchetype(archetype: Offer['archetype']): readonly number[] {
  return archetype === 'batch' ? BALANCE.patterns.batch : BALANCE.patterns.inference;
}

// Numeric pattern peek (chart stub — the real chart lands T6.7): first 5
// steps of the offer's power-draw pattern, in MW.
function patternPeekText(offer: Offer): string {
  const pattern = patternForArchetype(offer.archetype);
  const peek = pattern.slice(0, 5).map((step) => (step * offer.maxDrawMW).toFixed(2));
  return `${peek.join(', ')} MW`;
}

const ROOM_SCENE_CANVAS_SELECTOR = '[data-testid="room-scene-canvas"]';

export function ContractBoard({ roomId }: { roomId: RoomId }) {
  const data = useGameSelector(useCallback((s: GameState) => selectContractBoardData(s, roomId), [roomId]));
  const store = useGameStore();

  const [hoveredOfferId, setHoveredOfferId] = useState<OfferId | null>(null);
  const [selectedRackByContract, setSelectedRackByContract] = useState<Partial<Record<ContractId, RackId>>>({});
  const dragSourceRefs = useRef(new Map<ContractId, HTMLElement>());

  useEffect(() => {
    const cleanups: (() => void)[] = [];
    for (const contract of data.activeContracts) {
      const el = dragSourceRefs.current.get(contract.id);
      if (!el) continue;

      cleanups.push(
        attachDrag(el, {
          onStart: () => undefined,
          onMove: () => undefined,
          onDrop: (point) => {
            const canvas = document.querySelector<HTMLCanvasElement>(ROOM_SCENE_CANVAS_SELECTOR);
            if (canvas === null) return;
            const { x, y } = toCanvasCoords(canvas, point.clientX, point.clientY);
            const entities = buildScene(store.getState(), roomId, selectorBag);
            const hit = hitTest(entities, x, y);
            if (hit?.kind !== 'rack') return;
            store.dispatch({ kind: 'contract.assign', contractId: contract.id, rackId: rackId(hit.id) });
          },
          onCancel: () => undefined,
        }),
      );
    }
    return () => {
      for (const cleanup of cleanups) cleanup();
    };
  }, [data.activeContracts, roomId, store]);

  return (
    <section class="vg-contract-board" aria-label="Contract board">
      <h2>Board Offers</h2>
      {data.offers.length === 0 ? (
        <p class="vg-empty-state">No offers on the board right now — check back soon.</p>
      ) : (
        <ul class="vg-offer-list">
          {data.offers.map((offer) => {
            const acceptOffer = () => {
              store.dispatch({ kind: 'contract.accept', offerId: offer.id });
            };
            return (
              <li
                key={offer.id}
                class="vg-offer-card"
                data-testid={`offer-row-${offer.id}`}
                onMouseEnter={() => {
                  setHoveredOfferId(offer.id);
                }}
                onMouseLeave={() => {
                  setHoveredOfferId(null);
                }}
                onFocus={() => {
                  setHoveredOfferId(offer.id);
                }}
                onBlur={() => {
                  setHoveredOfferId(null);
                }}
              >
                <span>{offerLabel(offer)}</span>
                <span class="vg-mono" data-testid={`offer-expiry-${offer.id}`}>
                  {durationFmt(offer.expiresAtTick - data.currentTick)} left
                </span>
                <button type="button" class="vg-btn vg-btn-primary" data-testid={`accept-${offer.id}`} onClick={acceptOffer} onKeyDown={onActivateKey(acceptOffer)}>
                  Accept
                </button>
                {data.powerVisible && hoveredOfferId === offer.id && (
                  <p class="vg-mono" data-testid={`offer-pattern-${offer.id}`}>
                    {patternPeekText(offer)}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <h2>Active Contracts</h2>
      {data.activeContracts.length === 0 ? (
        <p class="vg-empty-state">No active contracts yet — accept an offer above to get started.</p>
      ) : (
        <ul class="vg-active-contract-list">
          {data.activeContracts.map((contract, index) => {
            const isPlaced = contract.placements.length > 0;
            const action: SceneAction = isPlaced ? 'migrate' : 'assign';
            const label = isPlaced ? 'Migrate' : 'Assign';
            const selectedRack = selectedRackByContract[contract.id] ?? data.onlineRackIds[0] ?? null;

            const assignToSelectedRack = () => {
              if (selectedRack === null) return;
              store.dispatch({ kind: 'contract.assign', contractId: contract.id, rackId: selectedRack });
            };

            return (
              <li
                key={contract.id}
                class="vg-contract-card"
                data-testid={`drag-source-${contract.id}`}
                ref={(el) => {
                  if (el) dragSourceRefs.current.set(contract.id, el);
                  else dragSourceRefs.current.delete(contract.id);
                }}
              >
                <span>{contractLabel(contract, index + 1)}</span>
                {data.onlineRackIds.length > 0 && selectedRack !== null && (
                  <>
                    <select
                      class="vg-select"
                      data-testid={`assign-target-${contract.id}`}
                      value={selectedRack}
                      onChange={(event) => {
                        const value = rackId(event.currentTarget.value);
                        setSelectedRackByContract((prev) => ({ ...prev, [contract.id]: value }));
                      }}
                    >
                      {data.onlineRackIds.map((id) => (
                        <option key={id} value={id}>
                          {data.rackLabels[id] ?? 'Rack'}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      class="vg-btn"
                      data-scene-action={action}
                      data-testid={`assign-${contract.id}`}
                      onClick={assignToSelectedRack}
                      onKeyDown={onActivateKey(assignToSelectedRack)}
                    >
                      {label}
                    </button>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
