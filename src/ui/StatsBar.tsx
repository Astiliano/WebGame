// Top bar (design §6.1/§6.6): cash, active-site power draw + PUE,
// active-site reputation stars, sim clock. Progressive-disclosure EXEMPT —
// always fully populated regardless of unlock state or how few entities
// exist yet (arch §1.4 test): with no active site at all (activeSiteId
// null — no site created yet), the site-scoped chips render their sane
// defaults (0 MW, PUE 1.00, 0 stars) rather than disappearing.
import { useCallback } from 'preact/hooks';
import type { SiteId } from '@core/ids';
import { selectCashCents } from '@core/selectors/economy';
import { selectRepStars } from '@core/selectors/contracts';
import { selectCurrentRateCentsPerMWh, selectPUE, selectSiteDraw } from '@core/selectors/power';
import { TICKS_PER_DAY, TICKS_PER_HOUR, TICKS_PER_MINUTE, tickToDay } from '@core/sim-time';
import type { GameState } from '@core/types';
import { moneyFmt, rateCopy } from './format';
import { useGameSelector } from './store/GameStore';

function selectTick(s: GameState): number {
  return s.meta.tick;
}

function formatStars(stars: 0 | 1 | 2 | 3 | 4 | 5): string {
  return '★'.repeat(stars) + '☆'.repeat(5 - stars);
}

function formatSimClock(tick: number): string {
  const day = tickToDay(tick);
  const secondsIntoDay = tick % TICKS_PER_DAY;
  const hh = Math.floor(secondsIntoDay / TICKS_PER_HOUR);
  const mm = Math.floor((secondsIntoDay % TICKS_PER_HOUR) / TICKS_PER_MINUTE);
  return `Day ${String(day)}, ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function StatsBar({ activeSiteId }: { activeSiteId: SiteId | null }) {
  const cashCents = useGameSelector(selectCashCents);
  const tick = useGameSelector(selectTick);

  const powerDrawMW = useGameSelector(
    useCallback((s: GameState) => (activeSiteId === null ? 0 : selectSiteDraw(s, activeSiteId)), [activeSiteId]),
  );
  const pue = useGameSelector(
    useCallback((s: GameState) => (activeSiteId === null ? 1 : selectPUE(s, activeSiteId)), [activeSiteId]),
  );
  const repStars = useGameSelector(
    useCallback((s: GameState) => (activeSiteId === null ? 0 : selectRepStars(s, activeSiteId)), [activeSiteId]),
  );
  // Beta B6.5 (§3.4): the active time-of-day band's $/MWh rate. Not
  // site-scoped — selectCurrentRateCentsPerMWh's frozen signature is
  // `(s, tick)`, a pure function of tick/BALANCE only (domains/power.ts's
  // currentRateCentsPerMWh) — so this chip renders identically regardless
  // of activeSiteId, same progressive-disclosure-EXEMPT treatment as every
  // other chip in this always-populated top bar.
  const rateCentsPerMWh = useGameSelector(useCallback((s: GameState) => selectCurrentRateCentsPerMWh(s, s.meta.tick), []));

  return (
    <header class="vg-stats-bar" aria-label="Live stats">
      <div class="vg-stat-chip" data-testid="stat-cash">
        <span class="vg-stat-label">Cash</span>
        <span class="vg-mono" data-testid="stat-cash-value">
          {moneyFmt(cashCents, { decimals: false })}
        </span>
      </div>
      <div class="vg-stat-chip" data-testid="stat-power">
        <span class="vg-stat-label">Power</span>
        <span class="vg-mono" data-testid="stat-power-value">
          {powerDrawMW.toFixed(2)} MW
        </span>
      </div>
      <div class="vg-stat-chip" data-testid="stat-pue">
        <span class="vg-stat-label">PUE</span>
        <span class="vg-mono" data-testid="stat-pue-value">
          {pue.toFixed(2)}
        </span>
      </div>
      <div class="vg-stat-chip" data-testid="stat-rate">
        <span class="vg-stat-label">Rate</span>
        <span class="vg-mono" data-testid="stat-rate-value">
          {rateCopy(rateCentsPerMWh)}
        </span>
      </div>
      <div class="vg-stat-chip" data-testid="stat-rep">
        <span class="vg-stat-label">Reputation</span>
        <span class="vg-mono" data-testid="stat-rep-value">
          {formatStars(repStars)}
        </span>
      </div>
      <div class="vg-stat-chip" data-testid="stat-clock">
        <span class="vg-stat-label">Sim Clock</span>
        <span class="vg-mono" data-testid="stat-clock-value">
          {formatSimClock(tick)}
        </span>
      </div>
    </header>
  );
}
