// T5.2 perf test (task-T5.2-brief.md: "dedicated file, CI job in I7" — this
// file is written now; wiring a dedicated CI job for it is I7's job). Builds
// a midgame-ish GameState by spreading every domain's realistic fixture
// (T1-T4's __fixtures__) over gameState.stubOnly, then asserts
// catchUp(state, 72h) completes within design §3.2 / arch §1.4's perf
// budget (BALANCE.catchup.perfBudgetMsFor72h = 2000ms).
import { describe, expect, test } from 'vitest';
import { BALANCE } from '@core/balance';
import { stubOnlyState } from '@core/fixtures/gameState.stubOnly';
import { assetsRealisticFixture } from '@core/domains/__fixtures__/assets.realistic';
import { constructionRealisticFixture } from '@core/domains/__fixtures__/construction.realistic';
import { contractsRealisticState } from '@core/domains/__fixtures__/contracts.realistic';
import { powerRealisticFixture } from '@core/domains/__fixtures__/power.realistic';
import { realisticTopologyFixture } from '@core/domains/__fixtures__/topology.realistic';
import { verdigrisRealisticFixture } from '@core/domains/__fixtures__/verdigris.realistic';
import { workforceRealisticFixture } from '@core/domains/__fixtures__/workforce.realistic';
import { catchUp } from '@core/catchup';
import type { GameState } from '@core/types';

// Every domain with a realistic fixture (T1-T4 interface tasks) spread over
// the all-stub baseline; domains without one yet (thermal, economy,
// network, events, incidents, progression) keep their stub initial() state.
// Real *reducer* bodies (as opposed to real *state shapes*) exist today only
// for topology/verdigris (F7/reducer.ts's modules registry) — this fixture
// still exercises the full 13-domain iteration overhead the perf budget is
// actually about, independent of how much business logic each domain
// currently runs.
const midgameState: GameState = {
  ...stubOnlyState,
  topology: realisticTopologyFixture,
  assets: assetsRealisticFixture,
  power: powerRealisticFixture,
  workforce: workforceRealisticFixture,
  contracts: contractsRealisticState,
  construction: constructionRealisticFixture,
  verdigris: verdigrisRealisticFixture,
};

describe('catchUp() perf (design §3.2 / arch §1.4 perf budget)', () => {
  test(`72h offline catch-up completes in < ${String(BALANCE.catchup.perfBudgetMsFor72h)}ms`, () => {
    const start = performance.now();
    const { state, report } = catchUp(midgameState, 72 * 3600);
    const elapsedMs = performance.now() - start;

    // Sanity: the run actually did the full 72h (not short-circuited by a
    // bug that would also, misleadingly, make it fast).
    expect(state.meta.tick - midgameState.meta.tick).toBe(72 * 3600);
    expect(report.simulatedSeconds).toBe(72 * 3600);

    expect(elapsedMs).toBeLessThan(BALANCE.catchup.perfBudgetMsFor72h);
  });
});
