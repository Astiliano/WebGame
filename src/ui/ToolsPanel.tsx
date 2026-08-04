// Tools shop (design §4.1, task-B6.1-brief.md): lists the BALANCE.tools
// catalog (serverLift/palletJack/diagnosticKit/electricalToolset) with
// owned-state per site, purchase dispatching B1.2's tool.purchase. Left
// rail, alongside MonitoringPanel (App.tsx) — same "site-scoped purchase
// surface, no room needed" shape, so it needs no right-rail tab of its own.
//
// Purchase buttons follow MonitoringPanel's exact affordability-gated
// dispatch-handler pattern (task-B6.1-brief.md: "copy it exactly") — the
// handler re-checks affordability AND already-owned itself, not just via
// the <button disabled> attribute, since a synthetic dispatch bypasses that
// native check.
import { useCallback } from 'preact/hooks';
import { BALANCE } from '@core/balance';
import type { ToolCatalogKey } from '@core/domains/assets';
import type { SiteId } from '@core/ids';
import { selectCashCents } from '@core/selectors/economy';
import type { GameState } from '@core/types';
import { playUiClick } from '@audio/sfx';
import { moneyFmt, toolEffectCopy, toolLabel } from './format';
import { onActivateKey } from './keyboardActivation';
import { useGameSelector, useGameStore } from './store/GameStore';

// BALANCE.tools' own key order (serverLift, palletJack, diagnosticKit,
// electricalToolset) — a fixed display contract, not incidental
// Object.keys() iteration order (which happens to match, but this array is
// what's actually relied on).
const CATALOG_KEYS: readonly ToolCatalogKey[] = ['serverLift', 'palletJack', 'diagnosticKit', 'electricalToolset'];

interface ToolsPanelData {
  ownedKeys: ReadonlySet<ToolCatalogKey>;
  cashCents: number;
}

function selectToolsPanelData(s: GameState, siteId: SiteId): ToolsPanelData {
  const ownedKeys = new Set<ToolCatalogKey>();
  for (const tool of Object.values(s.assets.tools)) {
    if (tool.siteId === siteId) ownedKeys.add(tool.catalogKey);
  }
  return { ownedKeys, cashCents: selectCashCents(s) };
}

export function ToolsPanel({ siteId }: { siteId: SiteId }) {
  const data = useGameSelector(useCallback((s: GameState) => selectToolsPanelData(s, siteId), [siteId]));
  const store = useGameStore();

  return (
    <section class="vg-tools-panel" aria-label="Tools">
      <h2>Tools</h2>
      <ul class="vg-tools-list">
        {CATALOG_KEYS.map((key) => {
          const catalogEntry = BALANCE.tools[key];
          const owned = data.ownedKeys.has(key);
          const canAfford = !owned && data.cashCents >= catalogEntry.costCents;
          // Re-checked inside the handler itself — assets.ts's
          // applyToolPurchase already rejects a duplicate purchase
          // server-side (silently no-ops), but it does NOT check cash
          // (same gap MonitoringPanel's own header comment documents for
          // verdigris.purchaseTier), so this handler is the last line of
          // defense against a negative-cash purchase.
          const purchase = (): void => {
            if (!canAfford) return;
            playUiClick();
            store.dispatch({ kind: 'tool.purchase', siteId, tool: key });
          };
          return (
            <li key={key} class="vg-tool-card" data-testid={`tool-row-${key}`}>
              <span>{toolLabel(key)}</span>
              <span class="vg-mono">{toolEffectCopy(key)}</span>
              {owned && (
                <span class="vg-owned-marker" data-testid={`tool-owned-${key}`}>
                  Owned
                </span>
              )}
              <button
                type="button"
                class="vg-btn vg-btn-primary"
                data-testid={`buy-tool-${key}`}
                disabled={owned || !canAfford}
                onClick={purchase}
                onKeyDown={onActivateKey(purchase)}
              >
                {owned ? 'Owned' : `Buy — ${moneyFmt(catalogEntry.costCents, { decimals: false })}`}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
