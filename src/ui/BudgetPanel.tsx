// Budget panel (design §6.1/§5.4, task-T6.7-brief.md): envelope shares
// editor (sum-to-100% constraint mirrors economy.ts's own
// `Math.abs(sum - 1.0) > 1e-9` validation — applyAction silently rejects
// an invalid sum, so the UI must never let that dispatch happen),
// effective-cap + floor display, forecast-vs-envelope warnings, and a
// monthly re-allocation prompt.
//
// "Monthly re-allocation prompt when economy's flag is set" (dispatch
// note): EconomyState has no such flag — design §7.1 describes the NEED
// for periodic re-allocation, not a literal implemented signal. Derived
// here instead from plHistory.length's own transitions (a real field:
// economy.ts's own doc comments confirm it grows by one entry each time
// closeMonth() finalizes a month) — local state tracks the last-seen
// count; a live count greater than that is a month-close transition.
import { useCallback, useState } from 'preact/hooks';
import type { EnvelopeCategory } from '@core/domain-types';
import { selectEffectiveEnvelopeCap, selectEnvelopeBreached } from '@core/selectors/economy';
import type { GameState } from '@core/types';
import { onActivateKey } from './keyboardActivation';
import { useGameSelector, useGameStore } from './store/GameStore';

const CATEGORIES: EnvelopeCategory[] = ['repairs', 'maintenance', 'freight', 'contractors', 'capex', 'salaries'];
const SUM_TOLERANCE = 1e-9; // matches economy.ts's own applyAction validation exactly

interface BudgetPanelData {
  shares: Record<EnvelopeCategory, number>;
  floorCents: Record<EnvelopeCategory, number>;
  effectiveCapCents: Record<EnvelopeCategory, number>;
  breached: Record<EnvelopeCategory, boolean>;
  monthCount: number;
}

function selectBudgetPanelData(s: GameState): BudgetPanelData {
  const shares = {} as Record<EnvelopeCategory, number>;
  const floorCents = {} as Record<EnvelopeCategory, number>;
  const effectiveCapCents = {} as Record<EnvelopeCategory, number>;
  const breached = {} as Record<EnvelopeCategory, boolean>;
  for (const category of CATEGORIES) {
    shares[category] = s.economy.envelopes[category].shareOfFleetTrailing30dRevenue;
    floorCents[category] = s.economy.envelopes[category].floorCents;
    effectiveCapCents[category] = selectEffectiveEnvelopeCap(s, category);
    breached[category] = selectEnvelopeBreached(s, category);
  }
  return { shares, floorCents, effectiveCapCents, breached, monthCount: s.economy.plHistory.length };
}

function formatCents(cents: number): string {
  return `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function BudgetPanel() {
  const data = useGameSelector(useCallback((s: GameState) => selectBudgetPanelData(s), []));
  const store = useGameStore();

  const [draftPercents, setDraftPercents] = useState<Record<EnvelopeCategory, number> | null>(null);
  const percents = draftPercents ?? Object.fromEntries(CATEGORIES.map((c) => [c, data.shares[c] * 100])) as Record<EnvelopeCategory, number>;

  // Prompt shows whenever the live month count has grown past whatever
  // count was last acknowledged (mount, or the last Dismiss click) —
  // exactly one flag, re-derived during render (no effect needed).
  const [acknowledgedMonthCount, setAcknowledgedMonthCount] = useState(data.monthCount);
  const showReallocationPrompt = data.monthCount > acknowledgedMonthCount;

  const sum = CATEGORIES.reduce((total, c) => total + percents[c], 0);
  // T6.7-review-fix-1: this was `<= SUM_TOLERANCE * 100`, which — since
  // `sum / 100` already converts the percent-scale sum back to the
  // fraction scale economy.ts validates against — left the *effective*
  // tolerance at 1e-7 (100x looser than economy.ts's own `1e-9`), not
  // matching it as the comment above claimed. Comparing directly against
  // SUM_TOLERANCE (no `* 100`) makes this exact.
  const isValid = Math.abs(sum / 100 - 1.0) <= SUM_TOLERANCE;

  const setPercent = (category: EnvelopeCategory) => (event: Event) => {
    const value = Number((event.currentTarget as HTMLInputElement).value);
    setDraftPercents({ ...percents, [category]: value });
  };

  const apply = (): void => {
    if (!isValid) return;
    const shares = Object.fromEntries(CATEGORIES.map((c) => [c, percents[c] / 100])) as Record<EnvelopeCategory, number>;
    store.dispatch({ kind: 'budget.setEnvelope', shares });
    setDraftPercents(null);
  };

  const dismissPrompt = (): void => {
    setAcknowledgedMonthCount(data.monthCount);
  };

  return (
    <section class="vg-budget-panel" aria-label="Budget envelopes">
      <h2>Budget envelopes</h2>

      {showReallocationPrompt && (
        <div class="vg-state-warn" data-testid="reallocation-prompt" role="status">
          <span>A new month closed — review your envelope allocation?</span>
          <button type="button" class="vg-btn" data-testid="dismiss-reallocation-prompt" onClick={dismissPrompt} onKeyDown={onActivateKey(dismissPrompt)}>
            Dismiss
          </button>
        </div>
      )}

      <table class="vg-budget-envelope-table">
        <thead>
          <tr>
            <th scope="col">Category</th>
            <th scope="col">Share %</th>
            <th scope="col">Floor</th>
            <th scope="col">Effective cap</th>
          </tr>
        </thead>
        <tbody>
          {CATEGORIES.map((category) => (
            <tr key={category}>
              <th scope="row">{category}</th>
              <td>
                <input
                  type="number"
                  data-testid={`share-input-${category}`}
                  value={percents[category]}
                  onInput={setPercent(category)}
                />
              </td>
              <td class="vg-mono" data-testid={`floor-${category}`}>
                {formatCents(data.floorCents[category])}
              </td>
              <td class="vg-mono" data-testid={`effective-cap-${category}`}>
                {formatCents(data.effectiveCapCents[category])}
              </td>
              <td>
                {data.breached[category] && (
                  <span class="vg-state-alert" data-testid={`forecast-warning-${category}`} role="status">
                    Over cap
                  </span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <button type="button" class="vg-btn vg-btn-primary" data-testid="apply-envelopes" disabled={!isValid} onClick={apply} onKeyDown={onActivateKey(apply)}>
        Apply
      </button>
    </section>
  );
}
