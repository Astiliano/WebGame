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
import type { VerdigrisTier } from '@core/domain-types';
import type { SiteId } from '@core/ids';
import { selectCashCents } from '@core/selectors/economy';
import { selectTier } from '@core/selectors/verdigris';
import { TICKS_PER_MINUTE } from '@core/sim-time';
import type { GameState } from '@core/types';
import { playUiClick } from '@audio/sfx';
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

function formatWholeDollars(cents: number): string {
  return `$${(cents / 100).toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
}

interface MonitoringPanelData {
  tier: VerdigrisTier;
  trialRemainingTicks: number | null; // null = no trial running (never granted, expired, or superseded)
  cashCents: number;
}

function selectMonitoringPanelData(s: GameState, siteId: SiteId | null): MonitoringPanelData {
  if (siteId === null) return { tier: 0, trialRemainingTicks: null, cashCents: selectCashCents(s) };
  return {
    tier: selectTier(s, siteId),
    trialRemainingTicks: s.verdigris.perSite[siteId]?.trial?.remainingTicks ?? null,
    cashCents: selectCashCents(s),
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
          Buy EV2 — {formatWholeDollars(ev2CostCents)}
        </button>
        <button type="button" data-testid="buy-signals" disabled={!canBuySignals} onClick={buySignals} onKeyDown={onActivateKey(buySignals)}>
          Buy Signals — {formatWholeDollars(signalsCostCents)}
        </button>
        {/* No Orchestration button — alpha-unreachable (arch §6): nothing
            in alpha's scope has Orchestration's real feature surface
            (auto-placement/auto-restart) to unlock, so a purchasable
            button here would let a player spend real money for a tier
            with zero alpha-visible effect. verdigris.ts's own domain
            logic fully supports tier 3 (purchasable via a direct
            store.dispatch({ kind: 'verdigris.purchaseTier', tier: 3 }),
            e.g. from a test or the console — DebugPanel itself is
            read-only, log viewer/state dump/replay download only, it
            dispatches nothing) — this is a UI-only omission, not a
            missing capability. */}
      </div>
    </section>
  );
}
