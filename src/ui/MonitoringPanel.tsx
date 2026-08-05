// Verdigris monitoring + purchase surface (design §3.10/§9.1: "EV2
// metering → Signals → Orchestration" IS the in-game progression that
// makes Verdigris the brand-central mechanic, §1's own pillar 3 —
// task-I7-brief.md). Closes an alpha-blocking gap: no prior track ever
// assigned this surface to a panel task, so nothing dispatched
// verdigris.purchaseTier at all — design §2's first-10-minutes beat
// "Buy EV2 metering for real" was unreachable.
//
// Left rail, under SitePanel's own nav (App.tsx mounts it as a sibling,
// not nested inside SitePanel.tsx itself — kept as its own component per
// the brief's own file list).
import { useCallback } from 'preact/hooks';
import { BALANCE } from '@core/balance';
import type { EnvelopeCategory, VerdigrisTier } from '@core/domain-types';
import type { SiteId } from '@core/ids';
import { selectCashCents } from '@core/selectors/economy';
import { selectTier } from '@core/selectors/verdigris';
import { selectContractorPolicy, selectPartsAutoRestock } from '@core/selectors/workforce';
import { TICKS_PER_MINUTE } from '@core/sim-time';
import type { GameState } from '@core/types';
import { playUiClick } from '@audio/sfx';
import { envelopeCategoryLabel, moneyFmt } from './format';
import { onActivateKey } from './keyboardActivation';
import { useGameSelector, useGameStore } from './store/GameStore';

const TIER_NAME: Record<VerdigrisTier, string> = {
  0: 'None',
  1: 'EV2',
  2: 'Signals',
  3: 'Orchestration',
};

function formatMMSS(ticks: number): string {
  // 1 tick = 1 sim second (core/sim-time.ts) — remainingTicks IS seconds.
  const totalSeconds = Math.max(0, Math.floor(ticks));
  const minutes = Math.floor(totalSeconds / TICKS_PER_MINUTE);
  const seconds = totalSeconds % TICKS_PER_MINUTE;
  return `${String(minutes)}:${String(seconds).padStart(2, '0')}`;
}

// Beta B6.4 (§4.4/§4.7): the full EnvelopeCategory enumeration, same literal
// list as BudgetPanel.tsx's own module-local CATEGORIES const — workforce.ts
// keys contractorAutoEscalate by every category (allFalseAutoEscalate seeds
// all 6 false), even though only 'repairs' jobs can actually participate
// today (workforce.ts's own envelopeCategoryForOrder comment) — the toggle
// registry itself is general-purpose, so the panel shows one row per
// category rather than special-casing 'repairs' alone.
const CONTRACTOR_ESCALATE_CATEGORIES: EnvelopeCategory[] = ['repairs', 'maintenance', 'freight', 'contractors', 'capex', 'salaries'];

interface MonitoringPanelData {
  tier: VerdigrisTier;
  trialRemainingTicks: number | null; // null = no trial running (never granted, expired, or superseded)
  cashCents: number;
  // Tier-3 (Orchestration) automation toggles' current state — real
  // regardless of tier (workforce.ts's own domain doesn't gate on
  // verdigris), but only rendered once data.tier === 3 (below).
  partsAutoRestock: boolean;
  contractorAutoEscalate: Record<EnvelopeCategory, boolean>;
}

function selectContractorAutoEscalate(s: GameState): Record<EnvelopeCategory, boolean> {
  const result = {} as Record<EnvelopeCategory, boolean>;
  for (const category of CONTRACTOR_ESCALATE_CATEGORIES) result[category] = selectContractorPolicy(s, category);
  return result;
}

function selectMonitoringPanelData(s: GameState, siteId: SiteId | null): MonitoringPanelData {
  const contractorAutoEscalate = selectContractorAutoEscalate(s);
  if (siteId === null) {
    return { tier: 0, trialRemainingTicks: null, cashCents: selectCashCents(s), partsAutoRestock: false, contractorAutoEscalate };
  }
  return {
    tier: selectTier(s, siteId),
    trialRemainingTicks: s.verdigris.perSite[siteId]?.trial?.remainingTicks ?? null,
    cashCents: selectCashCents(s),
    partsAutoRestock: selectPartsAutoRestock(s, siteId).enabled,
    contractorAutoEscalate,
  };
}

function tierStatusText(data: MonitoringPanelData): string {
  if (data.tier === 0 && data.trialRemainingTicks !== null) {
    return `Trial EV2 active — ${formatMMSS(data.trialRemainingTicks)}`;
  }
  return TIER_NAME[data.tier];
}

export function MonitoringPanel({ activeSiteId }: { activeSiteId: SiteId | null }) {
  const store = useGameStore();
  const data = useGameSelector(useCallback((s: GameState) => selectMonitoringPanelData(s, activeSiteId), [activeSiteId]));

  const ev2CostCents = BALANCE.verdigrisTierCents.ev2;
  const signalsCostCents = BALANCE.verdigrisTierCents.signals;
  const orchestrationCostCents = BALANCE.verdigrisTierCents.orchestration;

  // "Disabled when cash < price ... or when tier already >=" (I7 dispatch)
  // — read as `data.tier === <prerequisite>` rather than two separate
  // checks: verdigris.ts's own applyAction silently no-ops any purchase
  // where `tier !== current.tier + 1` (design §3.10's strict-sequence
  // rule), so a button enabled at the WRONG current tier (either already
  // past it, or not yet at its prerequisite) would let the player click
  // something that dispatches and does visibly nothing — this is the one
  // condition that rules out both failure modes at once.
  const canBuyEv2 = activeSiteId !== null && data.tier === 0 && data.cashCents >= ev2CostCents;
  const canBuySignals = activeSiteId !== null && data.tier === 1 && data.cashCents >= signalsCostCents;
  // Beta B6.4 (§3.10/§9.1): Orchestration is now real UI-reachable surface
  // (auto-assign, tier-3 automation toggles below) — same strict-sequence
  // rule as EV2/Signals (tier 2 -> tier 3 exactly, never skippable).
  const canBuyOrchestration = activeSiteId !== null && data.tier === 2 && data.cashCents >= orchestrationCostCents;

  // Each handler re-checks its own `canBuyX` before dispatching, not just
  // relying on the <button disabled> attribute: the `disabled` HTML
  // attribute blocks a REAL pointer/keyboard click, but a synthetic
  // dispatch (a testing-library `fireEvent.click`, or any other path that
  // invokes the handler directly) does not go through that native check.
  // Caught by this file's own tests during development — the domain
  // itself doesn't check cash (verdigris.ts's own header comment), so
  // this handler is genuinely the last line of defense against a
  // negative-cash purchase, not merely a visual affordance.
  // canBuyEv2/canBuySignals both include `activeSiteId !== null` as a
  // conjunct — TypeScript's control-flow analysis of aliased conditions
  // (4.4+) narrows `activeSiteId` to non-null from `if (!canBuyX) return`
  // alone, so a second explicit null check here would be dead code
  // (confirmed by @typescript-eslint/no-unnecessary-condition).
  const buyEv2 = (): void => {
    if (!canBuyEv2) return;
    playUiClick();
    store.dispatch({ kind: 'verdigris.purchaseTier', siteId: activeSiteId, tier: 1 });
  };
  const buySignals = (): void => {
    if (!canBuySignals) return;
    playUiClick();
    store.dispatch({ kind: 'verdigris.purchaseTier', siteId: activeSiteId, tier: 2 });
  };
  const buyOrchestration = (): void => {
    if (!canBuyOrchestration) return;
    playUiClick();
    store.dispatch({ kind: 'verdigris.purchaseTier', siteId: activeSiteId, tier: 3 });
  };

  // Tier-3 automation toggles (§3.10/§4.4/§4.7) — parts.setAutoRestock is
  // per-SITE (this panel's own activeSiteId); contractor.setAutoEscalate is
  // fleet-wide per category (workforce.ts's own design, matching economy's
  // fleet-wide envelope shares). Both dispatch the exact real action —
  // neither domain reducer checks verdigris tier itself (same "UI is the
  // gate" pattern as canBuyEv2/canBuySignals above), so these handlers are
  // only ever wired up inside the tier === 3 render branch below, never
  // reachable at a lower tier regardless of a synthetic dispatch.
  const togglePartsAutoRestock = (): void => {
    if (activeSiteId === null) return;
    playUiClick();
    store.dispatch({ kind: 'parts.setAutoRestock', siteId: activeSiteId, enabled: !data.partsAutoRestock });
  };
  const toggleContractorAutoEscalate = (category: EnvelopeCategory) => (): void => {
    playUiClick();
    store.dispatch({ kind: 'contractor.setAutoEscalate', category, enabled: !data.contractorAutoEscalate[category] });
  };

  return (
    <section class="vg-monitoring-panel" aria-label="Verdigris monitoring">
      <h2>Verdigris</h2>
      <p class="vg-monitoring-status">
        <span class="vg-stat-label">Tier</span>
        <span class="vg-mono" data-testid="verdigris-tier-status">
          {tierStatusText(data)}
        </span>
      </p>
      <div class="vg-monitoring-purchases">
        <button type="button" data-testid="buy-ev2" disabled={!canBuyEv2} onClick={buyEv2} onKeyDown={onActivateKey(buyEv2)}>
          Buy EV2 — {moneyFmt(ev2CostCents, { decimals: false })}
        </button>
        <button type="button" data-testid="buy-signals" disabled={!canBuySignals} onClick={buySignals} onKeyDown={onActivateKey(buySignals)}>
          Buy Signals — {moneyFmt(signalsCostCents, { decimals: false })}
        </button>
        {/* Beta B6.4 (§3.10/§9.1): Orchestration's real feature surface
            (auto-assign, contract auto-escalation, parts auto-restock) is
            now UI-reachable, so this button is real — same disabled/
            keyboard/re-check-on-dispatch pattern as Buy EV2/Buy Signals
            above (verdigris.ts's own applyAction still silently no-ops any
            purchase where tier !== current.tier + 1, so this is the one
            condition that rules out both "already past tier 2" and "not
            yet at tier 2" at once). */}
        <button
          type="button"
          data-testid="buy-orchestration"
          disabled={!canBuyOrchestration}
          onClick={buyOrchestration}
          onKeyDown={onActivateKey(buyOrchestration)}
        >
          Buy Orchestration — {moneyFmt(orchestrationCostCents, { decimals: false })}
        </button>
      </div>
      {data.tier === 3 && (
        <div class="vg-automation-toggles" aria-label="Orchestration automation">
          <h3>Automation</h3>
          <button
            type="button"
            class="vg-toggle"
            data-testid="toggle-parts-auto-restock"
            aria-pressed={data.partsAutoRestock}
            onClick={togglePartsAutoRestock}
            onKeyDown={onActivateKey(togglePartsAutoRestock)}
          >
            Auto-restock parts — {data.partsAutoRestock ? 'On' : 'Off'}
          </button>
          <ul class="vg-contractor-escalate-list">
            {CONTRACTOR_ESCALATE_CATEGORIES.map((category) => {
              const enabled = data.contractorAutoEscalate[category];
              const toggle = toggleContractorAutoEscalate(category);
              return (
                <li key={category}>
                  <button
                    type="button"
                    class="vg-toggle"
                    data-testid={`toggle-contractor-escalate-${category}`}
                    aria-pressed={enabled}
                    onClick={toggle}
                    onKeyDown={onActivateKey(toggle)}
                  >
                    {envelopeCategoryLabel(category)} auto-escalate to contractor — {enabled ? 'On' : 'Off'}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
