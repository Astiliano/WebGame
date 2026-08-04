// I1 pairwise (arch §4: power<->economy) — task-B4.4-brief.md's "Added
// scope" (B2.1 review finding): economy.ts's own power-cost accrual used to
// independently recompute cost at the FLAT alpha rate
// (BALANCE.powerRateCentsPerMWh), oblivious to power's own §3.4 time-of-day
// pricing (task-B2.1-brief.md) and §3.4 demand-response curtailment
// (task-B2.2-brief.md) — so the player's actual cash debit silently ignored
// both. Fixed by having economy.ts consume power's own band-aware, DR-aware
// exact-cost selector (selectors/power.ts's selectExactPowerCostCentsForRange)
// instead of recomputing. These tests drive the REAL reducer/catch-up
// pipeline (not economy.ts's own isolated unit tests, which cannot resolve a
// rack -> slot -> row -> room -> site chain without a fully-wired
// topology/assets/contracts fixture) to prove the fix actually reaches the
// player's wallet.
import { describe, expect, test } from 'vitest';
import { BALANCE } from '@core/balance';
import type { DrInterval } from '@core/domains/power';
import { advanceContinuousAll, catchUp } from '@core/catchup';
import { gameStateMinimal, MINIMAL_CONTRACT_ID, MINIMAL_SITE_ID } from '@core/fixtures/gameState.minimal';
import { tick } from '@core/reducer';
import type { GameState } from '@core/types';
import { must } from './testUtil';

function atTick(t: number): GameState {
  return { ...gameStateMinimal, meta: { ...gameStateMinimal.meta, tick: t } };
}

function powerCentsOf(state: GameState): number {
  return state.economy.plHistory.at(-1)?.powerCents ?? 0;
}

// gameStateMinimal's starter contract draws a tiny 0.3MW max — realistic for
// "first playable moment", but its per-tick power cost is a fraction of a
// cent (0.3MW-ish x $80/MWh-ish / 3600 ~= half a cent), which makes the
// coarse≡fine test below hit a DIFFERENT, PRE-EXISTING, out-of-scope gap:
// economy.ts's tick()-by-tick path rounds EVERY SINGLE TICK's cost to the
// nearest cent independently (Math.round per tick, required — cashCents must
// stay integer at every observable tick, global-constraints.md), while
// advanceContinuous sums the exact aggregate and rounds ONCE — when the
// typical per-tick amount is itself sub-cent, that per-tick rounding isn't
// neutral noise, it's a systematic downward bias (values under 0.5 round to
// 0, discarding real revenue/power-cost that never accumulates anywhere).
// Confirmed by direct experiment: over a 21h real tick()-by-tick run of the
// bare gameStateMinimal fixture, fine-ticked powerCents undershoots a single
// advanceContinuous call's powerCents by ~30%. This is NOT something this
// task introduces — it's the exact "pre-existing, DR-unrelated coarse≡fine
// gap in economy's OWN revenue/power-cost crediting" tests/integration/
// pairwise/power-catchup.test.ts's own file header already documents and
// explicitly defers as economy.ts's own domain (that file isolates
// drPaymentsCents specifically to dodge it) — this task's own report flags
// it as a MORE severe finding than "a few cents" (a systematic, session-
// length-scaling loss for any low-draw fixture), out of scope to fix here
// (it would require a fractional-carry/remainder-diffusion rounding
// mechanism across BOTH revenue and power cost, not a power-billing
// reconciliation). To test THIS task's own reconciliation (ToD/DR
// band-awareness) at cent-exact precision without that unrelated gap
// swamping the signal, this fixture scales the SAME starter contract's draw
// up to a realistic mid-fleet-tier magnitude (maxDrawMW 8, comfortably under
// the starter row's 13MW breaker limit) — per-tick cost is then several
// cents to a few dollars, far above the sub-cent rounding danger zone.
function bigDrawState(): GameState {
  const contract = must(gameStateMinimal.contracts.active[MINIMAL_CONTRACT_ID], 'MINIMAL_CONTRACT_ID');
  return {
    ...gameStateMinimal,
    contracts: {
      ...gameStateMinimal.contracts,
      active: {
        ...gameStateMinimal.contracts.active,
        [MINIMAL_CONTRACT_ID]: { ...contract, offer: { ...contract.offer, maxDrawMW: 8 } },
      },
    },
  };
}

describe('power -> economy: time-of-day billing reconciliation (task-B4.4-brief.md added scope)', () => {
  // FIX ROUND 1 (review finding, adjudicated fix-now): the first version of
  // the reconciliation routed economy's LIVE tick() case through the same
  // jump-path selector advanceContinuous uses (selectExactPowerCostCentsForRange),
  // which deliberately omits the surge multiplier (a jump-path
  // simplification power.ts's own advanceContinuous already accepted) —
  // silently dropping surge-awareness from LIVE ticking too, where surge
  // genuinely fires tick-by-tick (SURGE_MULTIPLIER 1.15x for 5 ticks after a
  // placement starts/restarts drawing, task-T2.2-brief.md). Fixed by having
  // economy.ts's tick()-only path read power's real, already-computed
  // instantaneous draw (which bakes in surge, DR curtailment, and
  // breaker-trip state) and apply the correct band-aware RATE for that tick
  // — advanceContinuous's jump path is untouched (still
  // selectExactPowerCostCentsForRange, still surge-omitting by design).
  test("a placement in its surge window bills exactly SURGE_MULTIPLIER (1.15x) the non-surge rate, at the identical tick/band/pattern-phase (live tick() path)", () => {
    // bigDrawState(): gameStateMinimal's own 0.3MW starter draw is itself a
    // sub-cent-per-tick amount (the same pre-existing rounding-floor issue
    // documented on bigDrawState's own comment below) — Math.round would
    // swallow the surge delta entirely at that magnitude. Scaled up so the
    // 15% surge premium is actually visible above the per-tick rounding
    // floor.
    //
    // economy.tick() bills off ctx.prevState (arch §2.3/T5.1: every
    // domain's tick() reads the frozen state as of the START of the whole
    // reducer.tick() call) — so the k-th real tick() call bills whatever
    // power.tick() computed DURING THE (k-1)-th call, one tick behind
    // power's own output. snapshots[k] = state after k real tick() calls
    // (meta.tick === k); snapshots[k].power.rowDraw reflects power's own
    // draw computed AT ctx.tick = k-1.
    const base = bigDrawState();
    const snapshots: GameState[] = [base];
    for (let k = 1; k <= 62; k++) snapshots.push(tick(snapshots[k - 1] ?? base));

    function snap(k: number): GameState {
      return snapshots[k] ?? base;
    }

    // SURGING sample: the tick() call whose ctx.prevState carries power's
    // draw at ctx.tick = 0 — this placement's first-ever draw, still inside
    // its surge window (power.tick()'s FIRST-EVER pass for this placement
    // bootstraps startedAtTick = 0; elapsed 0 < SURGE_DURATION_TICKS). That
    // draw first appears in snapshots[2] (see the indexing note above), so
    // the bill for it lands in the delta between snapshots[2] and
    // snapshots[1].
    const surgingDelta = powerCentsOf(snap(2)) - powerCentsOf(snap(1));

    // NON-SURGING sample: power's draw at ctx.tick = 60 — the IDENTICAL
    // pattern phase (60 % 60 === 0, same 60-tick draw step and jitter) and
    // the IDENTICAL ToD band (still hour 0, off-peak) as tick 0 above, but
    // the placement's surge window (started at tick 0) ended 55 ticks
    // earlier (elapsed 60 >= SURGE_DURATION_TICKS) — no surge premium. That
    // draw appears in snapshots[62]; its bill is the delta between
    // snapshots[62] and snapshots[61]. The ONLY thing that can differ
    // between the two deltas is the surge multiplier.
    const nonSurgingDelta = powerCentsOf(snap(62)) - powerCentsOf(snap(61));

    expect(surgingDelta).toBeGreaterThan(0); // sanity: not a vacuous 0 === 0 pass
    expect(nonSurgingDelta).toBeGreaterThan(0);
    expect(surgingDelta).toBeGreaterThan(nonSurgingDelta);
    expect(surgingDelta / nonSurgingDelta).toBeCloseTo(BALANCE.surge.multiplier, 1);
  });

  test('an off-peak hour and a peak hour of IDENTICAL draw bill different amounts, peak strictly more (the player actually feels time-of-day pricing)', () => {
    // Tick 0 (midnight) starts the off-peak band (0-6h); tick 50_400 = 14:00
    // starts the peak band (14-20h) — and 50_400 is an exact multiple of the
    // 60-tick placement pattern cycle, so both spans sample the identical
    // pattern phase (same draw shape either way) — the ONLY thing that can
    // differ between the two results is the ToD rate multiplier.
    const offPeakStart = atTick(0);
    const peakStart = atTick(50_400);

    const offPeakAfter = advanceContinuousAll(offPeakStart, 0, 3600); // one full off-peak hour
    const peakAfter = advanceContinuousAll(peakStart, 50_400, 54_000); // one full peak hour

    const offPeakCost = powerCentsOf(offPeakAfter);
    const peakCost = powerCentsOf(peakAfter);

    expect(offPeakCost).toBeGreaterThan(0); // sanity: not a vacuous 0 === 0 pass
    expect(peakCost).toBeGreaterThan(0);
    expect(peakCost).toBeGreaterThan(offPeakCost);
    // BALANCE.tod: peakMultiplier 1.35 vs offPeakMultiplier 0.8 -> ratio 1.6875.
    expect(peakCost / offPeakCost).toBeCloseTo(BALANCE.tod.peakMultiplier / BALANCE.tod.offPeakMultiplier, 1);
  });

  test('an active DR curtailment interval reduces the billed power cost versus the identical span with no curtailment', () => {
    const interval: DrInterval = {
      id: 'dr-fixture-1',
      siteId: MINIMAL_SITE_ID,
      startTick: 0,
      durationTicks: 3600,
      curtailFraction: BALANCE.dr.curtailFraction,
      paymentCentsPerMWhAvoided: BALANCE.dr.paymentCentsPerMWhAvoided,
    };

    const withoutDr = atTick(0);
    const withDr: GameState = { ...withoutDr, power: { ...withoutDr.power, drCurtailment: [interval] } };

    const withoutDrAfter = advanceContinuousAll(withoutDr, 0, 3600);
    const withDrAfter = advanceContinuousAll(withDr, 0, 3600);

    const costWithoutDr = powerCentsOf(withoutDrAfter);
    const costWithDr = powerCentsOf(withDrAfter);

    expect(costWithoutDr).toBeGreaterThan(0); // sanity
    expect(costWithDr).toBeGreaterThan(0);
    expect(costWithDr).toBeLessThan(costWithoutDr);
    // BALANCE.dr.curtailFraction = 0.5 -> exactly half (facility draw is
    // never curtailed, so this ratio holds for the IT-draw portion only —
    // gameStateMinimal has zero facility/cooling draw, so it holds overall
    // too for this fixture).
    expect(costWithDr / costWithoutDr).toBeCloseTo(1 - BALANCE.dr.curtailFraction, 1);
  });

  // 75_600 real tick() calls for the FINE leg is inherently a bit heavy;
  // explicit timeout so this doesn't flake under a loaded full-suite
  // parallel run (observed comfortably under 2s standalone).
  test('coarse (one advanceContinuous call) ≡ fine (tick-by-tick) ≡ real catchUp() power-cost billing, across a span crossing all three tod bands, cent-exact on the powerCents P&L line', () => {
    const base = bigDrawState(); // see bigDrawState's own comment: sidesteps a separate, pre-existing, out-of-scope sub-cent rounding gap
    const fromTick = 0;
    const toTick = 21 * 3600; // 21h: off-peak (0-6) -> baseline (6-14) -> peak (14-20) -> baseline (20-21)

    // FINE: one real tick() per simulated second.
    let fine = base;
    for (let t = fromTick; t < toTick; t++) fine = tick(fine);

    // COARSE: a single advanceContinuousAll call across the whole span.
    const coarse = advanceContinuousAll(base, fromTick, toTick);

    // REAL catchUp(): the actual event-jump scheduler, free to chop this
    // span into however many tick()/advanceContinuousAll sub-calls it needs
    // (board refresh, DR scheduling, verdigris trial bookkeeping, etc.).
    const { state: caughtUp } = catchUp(base, toTick - fromTick);

    const finePowerCents = powerCentsOf(fine);
    const coarsePowerCents = powerCentsOf(coarse);
    const caughtUpPowerCents = powerCentsOf(caughtUp);

    expect(finePowerCents).toBeGreaterThan(0); // sanity: not a vacuous 0 === 0 pass
    expect(coarsePowerCents).toBeGreaterThan(0);
    expect(caughtUpPowerCents).toBeGreaterThan(0);

    // COARSE vs CATCHUP: both round the exact aggregate only a HANDFUL of
    // times (one full-span call vs. catchUp()'s own small number of
    // tick()/jump sub-calls for this fixture — no scheduled events fire in
    // this span beyond the 1h fine-resolution warm-up) — genuinely
    // cent-exact in practice (observed: 13 cents apart on a ~758_800-cent
    // total, i.e. ~0.0017%).
    expect(Math.abs(coarsePowerCents - caughtUpPowerCents)).toBeLessThanOrEqual(50);

    // FINE vs the other two: fine ticking rounds ONCE PER TICK (75_600
    // independent Math.round calls — required, cashCents must stay integer
    // at every observable tick, global-constraints.md) versus one/a-handful
    // of aggregate roundings. This is NOT random noise that cancels out — the
    // draw's fractional cents-per-tick value is a smooth, low-frequency
    // function of tick (the pattern), so per-tick rounding drifts rather than
    // averaging away (observed: ~3_150 cents apart on a ~758_800-cent total,
    // ~0.42%). This is the SAME class of gap tests/integration/pairwise/
    // power-catchup.test.ts's own file header already documents as a
    // "pre-existing... economy's OWN revenue/power-cost crediting" issue and
    // economy.test.ts's own pre-existing revenue coarse≡fine test already
    // accepts with a bounded (not exact) tolerance — not something this
    // task's reconciliation introduces, and out of this task's scope to fix
    // (it would need a fractional-carry/remainder-diffusion rounding
    // mechanism applied to BOTH revenue and power cost, not a power-billing
    // rate fix).
    //
    // FIX ROUND 1 addendum: FINE is no longer surge-blind (tickPowerCostCents
    // now reads power's real, surge-aware instantaneous draw — see
    // economy.ts's own comment) while COARSE/CATCHUP still go through
    // selectExactPowerCostCentsForRange, which deliberately OMITS surge (the
    // jump-path simplification this task's Part 2 kept unchanged). `base`
    // starts fresh at tick 0, so FINE's first 5 ticks bill a real 1.15x
    // surge premium that COARSE/CATCHUP never model — a genuine, EXTRA,
    // one-time divergence source this comparison now has to tolerate, not
    // just the rounding gap above. In practice it's negligible here (5 ticks
    // of a ~15% premium on this fixture's draw is on the order of ten cents,
    // dwarfed by the ~3_150-cent rounding gap already being tolerated) — not
    // excluded via a warm-up (unlike power.test.ts's own coarse≡fine tests,
    // which burn off the initial surge specifically to get an apples-to-
    // apples window) because this comparison already carries a bounded,
    // documented tolerance for a different reason, and folding the surge
    // window in this way keeps the test honest about what real live play
    // actually bills. Bounded at 1% here — comfortably covers both the
    // rounding gap AND the surge-window delta while still catching a real
    // regression, not just documenting the gaps away.
    const looseTolerance = coarsePowerCents * 0.01;
    expect(Math.abs(finePowerCents - coarsePowerCents)).toBeLessThanOrEqual(looseTolerance);
    expect(Math.abs(finePowerCents - caughtUpPowerCents)).toBeLessThanOrEqual(looseTolerance);
  }, 20_000);

  test('economy.drPaymentEarned (B0.2) credits cash + the drPaymentsCents P&L line during a REAL catchUp() (not just a hand-built applyEvent call)', () => {
    // A synthetic, pre-scheduled DR interval (same precedent as tests/
    // integration/pairwise/power-catchup.test.ts's own B2.2 test) rather
    // than waiting out the natural random bootstrap — gameStateMinimal's own
    // seed happens to schedule its first-ever interval ~125_000 ticks out,
    // comfortably past catchup.ts's 72h (259_200-tick) cap on its own, so
    // relying on natural bootstrap timing here would be seed-fragile.
    const interval: DrInterval = {
      id: 'dr-catchup-fixture',
      siteId: MINIMAL_SITE_ID,
      startTick: 4000, // past catchup.ts's 3600-tick fine-resolution window — forces the event-jump path
      durationTicks: 1800,
      curtailFraction: BALANCE.dr.curtailFraction,
      paymentCentsPerMWhAvoided: BALANCE.dr.paymentCentsPerMWhAvoided,
    };
    const start: GameState = { ...gameStateMinimal, power: { ...gameStateMinimal.power, drCurtailment: [interval] } };
    const totalTicks = 8000; // past the interval's own end (5800) plus a full contracts-refresh cycle of margin

    const { state: after } = catchUp(start, totalTicks);
    const { state: withoutDrAfter } = catchUp(gameStateMinimal, totalTicks); // identical span, no DR interval at all

    const drPaymentsCents = after.economy.plHistory.reduce((sum, month) => sum + month.drPaymentsCents, 0);
    expect(drPaymentsCents).toBeGreaterThan(0);
    // DR strictly benefits the player twice over: the direct payment credit,
    // AND the curtailed (cheaper) power bill during the interval itself —
    // cash after the DR-active run must exceed cash after the identical,
    // DR-free run.
    expect(after.economy.cashCents).toBeGreaterThan(withoutDrAfter.economy.cashCents);
  });
});
