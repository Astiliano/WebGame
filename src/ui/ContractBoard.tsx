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
import { usedComputeSlotsOnRack } from '@core/domains/contracts';
import type { ActiveContract, Offer } from '@core/domains/contracts';
import type { ContractId, OfferId, RackId, RoomId, SiteId } from '@core/ids';
import { rackId } from '@core/ids';
import { selectorBag } from '@core/selectors';
import { selectOnlineRacksAtSiteByTier, selectOnlineRacksInRoom } from '@core/selectors/assets';
import { selectAnchorOffer, selectAnchorRenewalEligible, selectAssignmentSuggestion, selectBoardOffers } from '@core/selectors/contracts';
import { selectCashCents } from '@core/selectors/economy';
import { selectAllSiteIds } from '@core/selectors/topology';
import { selectPowerVisible } from '@core/selectors/verdigris';
import { TICKS_PER_DAY, TICKS_PER_HOUR } from '@core/sim-time';
import type { GameState } from '@core/types';
import { buildScene } from '@scene/renderer';
import { hitTest, toCanvasCoords } from './dnd/canvas-hit-test';
import { attachDrag } from './dnd/pointer-drag';
import { contractBuyoutLabel, contractLabel, durationFmt, offerLabel, rackLabel } from './format';
import { onActivateKey } from './keyboardActivation';
import type { SceneAction } from './RoomTable';
import { useGameSelector, useGameStore } from './store/GameStore';

// Whole-branch review finding, zero-UI trio: contract.buyout
// (contracts.ts:1154) — costed at BALANCE.buyout.costMultipleOfDailyRevenue
// × the contract's own daily revenue (rate × 24h/day), mirrored here purely
// to SHOW the price before dispatch; the reducer itself computes the real
// charge independently (this is display-only, never trusted for the actual
// spend).
function buyoutCostCents(offer: Pick<Offer, 'ratePerHourCents'>): number {
  const dailyRevenueCents = offer.ratePerHourCents * (TICKS_PER_DAY / TICKS_PER_HOUR);
  return Math.round(dailyRevenueCents * BALANCE.buyout.costMultipleOfDailyRevenue);
}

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
  // --- Beta B6.4 additions (task-B6.4-brief.md) ---
  siteId: SiteId | null;
  // The site's currently-surfaced anchor board offer (selectAnchorOffer),
  // or null — never included in `offers` above (filtered out there), since
  // its Accept-style row belongs to the dedicated anchor card, not the
  // regular list (contract.accept itself no-ops on an anchor offer).
  anchorOffer: Offer | null;
  // "Dedicated-capable" racks (online, at the anchor offer's requiredTier,
  // currently carrying 0 assigned compute slots) at this site — the exact
  // same predicate domains/contracts.ts's own dedicatedCapableRackCount
  // checks for eligibility. The first 2 (sorted, deterministic) are what
  // anchor.sign actually commits; fewer than 2 here (a legal state can
  // change between the offer surfacing and the player clicking) disables
  // both variant buttons, same defensive re-check pattern as
  // MonitoringPanel's canBuyX.
  anchorDedicatedRackIds: RackId[];
  // anchor.renew's own gate (selectAnchorRenewalEligible), per active
  // contract id — only ever true for a signed anchor contract.
  renewalEligible: Record<ContractId, boolean>;
  // selectAssignmentSuggestion's answer per active contract id (null for
  // any contract it isn't eligible for — already placed, cancelled, or an
  // anchor — same as that selector's own eligibility gate).
  assignmentSuggestions: Record<ContractId, RackId | null>;
  // Zero-UI trio: contract.buyout affordability gating — same "the UI is
  // the only affordability check" pattern as every other purchase control
  // in this app (economy.ts never checks cash before authorizing a spend).
  cashCents: number;
}

function byContractId(a: ActiveContract, b: ActiveContract): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function selectContractBoardData(s: GameState, roomId: RoomId): ContractBoardData {
  const activeSiteId = selectAllSiteIds(s)[0] ?? null;
  const onlineRackIds = selectOnlineRacksInRoom(s, roomId);
  const activeContracts = Object.values(s.contracts.active).sort(byContractId);

  const anchorOffer = activeSiteId !== null ? selectAnchorOffer(s, activeSiteId) : null;
  const anchorDedicatedRackIds =
    anchorOffer !== null && activeSiteId !== null
      ? selectOnlineRacksAtSiteByTier(s, activeSiteId, anchorOffer.requiredTier).filter((id) => usedComputeSlotsOnRack(s.contracts, id) === 0)
      : [];

  const renewalEligible: Record<ContractId, boolean> = {};
  const assignmentSuggestions: Record<ContractId, RackId | null> = {};
  for (const contract of activeContracts) {
    renewalEligible[contract.id] = selectAnchorRenewalEligible(s, contract.id);
    assignmentSuggestions[contract.id] = selectAssignmentSuggestion(s, contract.id);
  }

  // rackLabels covers every online rack in THIS room (the assign/migrate
  // select's own option list) plus any suggested rack outside it —
  // selectAssignmentSuggestion ranks over the WHOLE fleet (selectAllRackIds),
  // not just this room, so the suggestion chip needs its own label even for
  // a rack this room's select never lists.
  const rackLabels: Record<RackId, string> = Object.fromEntries(onlineRackIds.map((id) => [id, rackLabel(s, id)]));
  for (const suggestedRackId of Object.values(assignmentSuggestions)) {
    if (suggestedRackId !== null && !(suggestedRackId in rackLabels)) rackLabels[suggestedRackId] = rackLabel(s, suggestedRackId);
  }

  return {
    offers: selectBoardOffers(s).filter((offer) => !offer.anchor),
    activeContracts,
    onlineRackIds,
    rackLabels,
    currentTick: s.meta.tick,
    powerVisible: activeSiteId === null ? false : selectPowerVisible(s, activeSiteId),
    siteId: activeSiteId,
    anchorOffer,
    anchorDedicatedRackIds,
    renewalEligible,
    assignmentSuggestions,
    cashCents: selectCashCents(s),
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
  // contract.buyout's confirm step (destructive — same select-then-confirm/
  // cancel convention as SettingsPanel's reset). Per-contract, not a single
  // boolean: unlike RoomTable (one room rendered at a time), this component
  // renders every active contract at once, so only ONE can be mid-confirm.
  const [confirmingBuyoutId, setConfirmingBuyoutId] = useState<ContractId | null>(null);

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

  // Beta B6.4 (§5.1): both variants dispatch anchor.sign with the same
  // (siteId, rackIds) pair the button was rendered with — only `variant`
  // differs. Re-checks siteId/rackIds availability at click time (not just
  // via the button's `disabled` attribute) — same defensive precedent as
  // MonitoringPanel's buyEv2/buySignals, since a synthetic dispatch bypasses
  // the native disabled check.
  const signAnchor = (variant: 'premium' | 'standard') => (): void => {
    const [rackA, rackB] = data.anchorDedicatedRackIds;
    if (data.siteId === null || rackA === undefined || rackB === undefined) return;
    store.dispatch({ kind: 'anchor.sign', siteId: data.siteId, variant, rackIds: [rackA, rackB] });
  };

  const renewAnchor = (contractId: ContractId) => (): void => {
    store.dispatch({ kind: 'anchor.renew', contractId });
  };

  // Zero-UI trio: contract.buyout — destructive (permanently closes the
  // contract, costs real cash, and costs reputation — contracts.ts's own
  // repPointsLost deduction), hence a two-step confirm rather than a
  // single-click dispatch.
  const startBuyout = (contractId: ContractId, costCents: number) => (): void => {
    if (data.cashCents < costCents) return;
    setConfirmingBuyoutId(contractId);
  };
  const cancelBuyout = (): void => {
    setConfirmingBuyoutId(null);
  };
  // Re-checks affordability itself (economy never checks cash before
  // authorizing a spend, same pattern as every other purchase control in
  // this app) — a buyout can genuinely push cash negative otherwise, same
  // risk RoomAcquisitionDialog's Buy/Build guard against.
  const confirmBuyout = (contractId: ContractId, costCents: number) => (): void => {
    if (data.cashCents < costCents) return;
    store.dispatch({ kind: 'contract.buyout', contractId });
    setConfirmingBuyoutId(null);
  };

  return (
    <section class="vg-contract-board" aria-label="Contract board">
      {data.anchorOffer && (
        <div class="vg-anchor-offer-card" data-testid={`anchor-offer-${data.anchorOffer.id}`}>
          <h2>Anchor Contract Available</h2>
          <span>{offerLabel(data.anchorOffer)}</span>
          <span class="vg-mono" data-testid={`anchor-offer-expiry-${data.anchorOffer.id}`}>
            {durationFmt(data.anchorOffer.expiresAtTick - data.currentTick)} left
          </span>
          <div class="vg-anchor-variant-buttons">
            <button
              type="button"
              class="vg-btn vg-btn-primary"
              data-testid="anchor-sign-premium"
              disabled={data.anchorDedicatedRackIds.length < 2}
              onClick={signAnchor('premium')}
              onKeyDown={onActivateKey(signAnchor('premium'))}
            >
              Premium
            </button>
            <button
              type="button"
              class="vg-btn"
              data-testid="anchor-sign-standard"
              disabled={data.anchorDedicatedRackIds.length < 2}
              onClick={signAnchor('standard')}
              onKeyDown={onActivateKey(signAnchor('standard'))}
            >
              Standard
            </button>
          </div>
        </div>
      )}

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
            const suggestedRackId = data.assignmentSuggestions[contract.id] ?? null;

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
                {!isPlaced && suggestedRackId !== null && (
                  <span class="vg-mono vg-suggestion-chip" data-testid={`assignment-suggestion-${contract.id}`}>
                    Suggested: {data.rackLabels[suggestedRackId] ?? 'Rack'}
                  </span>
                )}
                {data.renewalEligible[contract.id] && (
                  <button
                    type="button"
                    class="vg-btn vg-btn-primary"
                    data-testid={`anchor-renew-${contract.id}`}
                    onClick={renewAnchor(contract.id)}
                    onKeyDown={onActivateKey(renewAnchor(contract.id))}
                  >
                    Renew
                  </button>
                )}
                {!contract.cancelled &&
                  (() => {
                    const costCents = buyoutCostCents(contract.offer);
                    const canAfford = data.cashCents >= costCents;
                    return confirmingBuyoutId !== contract.id ? (
                      <button
                        type="button"
                        class="vg-btn"
                        data-testid={`buyout-${contract.id}`}
                        disabled={!canAfford}
                        onClick={startBuyout(contract.id, costCents)}
                        onKeyDown={onActivateKey(startBuyout(contract.id, costCents))}
                      >
                        {contractBuyoutLabel(costCents)}
                      </button>
                    ) : (
                      <div role="alertdialog" aria-label="Confirm contract buyout" data-testid={`buyout-confirm-${contract.id}`}>
                        <p>Buy out this contract for {contractBuyoutLabel(costCents)}? This closes it immediately and cannot be undone.</p>
                        <button
                          type="button"
                          class="vg-btn vg-btn-primary"
                          data-testid={`buyout-confirm-yes-${contract.id}`}
                          disabled={!canAfford}
                          onClick={confirmBuyout(contract.id, costCents)}
                          onKeyDown={onActivateKey(confirmBuyout(contract.id, costCents))}
                        >
                          Confirm Buy Out
                        </button>
                        <button
                          type="button"
                          class="vg-btn"
                          data-testid={`buyout-cancel-${contract.id}`}
                          onClick={cancelBuyout}
                          onKeyDown={onActivateKey(cancelBuyout)}
                        >
                          Cancel
                        </button>
                      </div>
                    );
                  })()}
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
