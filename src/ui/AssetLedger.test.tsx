import { describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { BALANCE } from '@core/balance';
import { ALL_HARDWARE_TIERS, COOLING_REPAIR_COST_CENTS } from '@core/domains/assets';
import {
  assetsRealisticFixture,
  COOLING_UNIT_1,
  RACK_AC1_1,
  RACK_G1_1,
  TOOL_DIAGNOSTIC_KIT,
} from '@core/domains/__fixtures__/assets.realistic';
import { realisticTopologyFixture, SITE_PDX_1 } from '@core/domains/__fixtures__/topology.realistic';
import { rackId, siteId } from '@core/ids';
import type { GameState } from '@core/types';
import { createStore } from './store/GameStore';
import { buildTestState } from './testFixtures';
import { AssetLedger, ROW_HEIGHT_PX } from './AssetLedger';

const BULK_SITE = siteId('site-bulk');

function manyRacksState(count: number): GameState {
  const racks: GameState['assets']['racks'] = {};
  for (let i = 0; i < count; i++) {
    const id = rackId(`rack-bulk-${String(i).padStart(4, '0')}`);
    racks[id] = {
      id,
      tier: 'AC1',
      condition: 90,
      ageTicks: 1_000,
      purchaseCents: 800_000,
      purchasedAtTick: 0,
      location: { kind: 'storage', siteId: BULK_SITE },
      online: false,
      scheduledFailure: null,
      history: [],
    };
  }
  return buildTestState({ assets: { ...assetsRealisticFixture, racks } });
}

describe('AssetLedger virtualization', () => {
  it('renders far fewer than 2000 rows for a 2000-rack fleet (viewport + overscan only)', () => {
    createStore(manyRacksState(2_000));
    const { container } = render(<AssetLedger activeSiteId={SITE_PDX_1} viewportHeightPx={480} />);

    const rendered = container.querySelectorAll('[data-testid^="asset-row-"]');
    // 480px viewport / ROW_HEIGHT_PX rows visible, plus overscan on both
    // edges — nowhere close to all 2000.
    expect(rendered.length).toBeLessThan(60);
    expect(rendered.length).toBeGreaterThan(0);
  });

  it('shifts which rows are rendered when scrolled', () => {
    createStore(manyRacksState(2_000));
    const { container } = render(<AssetLedger activeSiteId={SITE_PDX_1} viewportHeightPx={480} />);

    const scroller = screen.getByTestId('asset-ledger-scroll');
    const firstBatch = [...container.querySelectorAll('[data-testid^="asset-row-"]')].map((el) => el.getAttribute('data-testid'));

    fireEvent.scroll(scroller, { target: { scrollTop: 1_000 * ROW_HEIGHT_PX } });

    const secondBatch = [...container.querySelectorAll('[data-testid^="asset-row-"]')].map((el) => el.getAttribute('data-testid'));
    expect(secondBatch).not.toEqual(firstBatch);
    expect(secondBatch[0]).not.toBe(firstBatch[0]);
  });
});

describe('AssetLedger columns', () => {
  it('renders id, tier, state-colored condition, age, location, and mono book value', () => {
    createStore(buildTestState({ topology: realisticTopologyFixture, assets: assetsRealisticFixture }));
    render(<AssetLedger activeSiteId={SITE_PDX_1} viewportHeightPx={480} />);

    const row = screen.getByTestId(`asset-row-${RACK_AC1_1}`);
    expect(row.textContent).toContain('AC1');
    expect(screen.getByTestId(`asset-condition-${RACK_AC1_1}`).className).toContain('vg-state-ok');
    expect(screen.getByTestId(`asset-age-${RACK_AC1_1}`).textContent).toBe('43200');
    // Human copy (task-B6.0-brief.md), never the raw slot id: rack-ac1-1
    // sits in row 1's first slot -> "Row 1 · Slot 1" (format.ts's slotLabel).
    expect(screen.getByTestId(`asset-location-${RACK_AC1_1}`).textContent).toBe('Row 1 · Slot 1');
    expect(screen.getByTestId(`asset-location-${RACK_AC1_1}`).textContent).not.toContain('slot-row-pdx');
    const bookValue = screen.getByTestId(`asset-book-value-${RACK_AC1_1}`);
    expect(bookValue.className).toContain('vg-mono');
    expect(bookValue.textContent).toBe('$4000.00'); // purchaseCents 800_000 * 0.5 (currentGen book value) = 400_000c
  });

  // Same fix as RoomTable (task-I7-brief.md finding, applied here on review):
  // condition decays via a continuous per-tick float subtraction (assets.ts),
  // so raw values pick up floating-point noise — 99.99999061018525% was
  // observed live on the deployed site. Rendered to 1 decimal place, not the
  // raw float.
  it('formats rack and cooling condition to 1 decimal place, not the raw float', () => {
    const rackWithFloatNoise = { ...assetsRealisticFixture.racks[RACK_AC1_1], condition: 99.99999061018525 };
    const coolingWithFloatNoise = { ...assetsRealisticFixture.coolingUnits[COOLING_UNIT_1], condition: 84.30000000000001 };
    createStore(buildTestState({
      topology: realisticTopologyFixture,
      assets: {
        ...assetsRealisticFixture,
        racks: { ...assetsRealisticFixture.racks, [RACK_AC1_1]: rackWithFloatNoise },
        coolingUnits: { ...assetsRealisticFixture.coolingUnits, [COOLING_UNIT_1]: coolingWithFloatNoise },
      },
    }));
    render(<AssetLedger activeSiteId={SITE_PDX_1} viewportHeightPx={480} />);

    expect(screen.getByTestId(`asset-condition-${RACK_AC1_1}`).textContent).toBe('100.0%');
    expect(screen.getByTestId(`asset-condition-${RACK_AC1_1}`).textContent).not.toContain('99.99999061018525');
    expect(screen.getByTestId(`asset-condition-${COOLING_UNIT_1}`).textContent).toBe('84.3%');
  });
});

describe('AssetLedger bulk actions', () => {
  it('bulk Maintain dispatches one job.enqueue maintenance per selected rack', () => {
    const store = createStore(buildTestState({ topology: realisticTopologyFixture, assets: assetsRealisticFixture }));
    render(<AssetLedger activeSiteId={SITE_PDX_1} viewportHeightPx={480} />);
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    fireEvent.click(screen.getByTestId(`select-${RACK_AC1_1}`));
    fireEvent.click(screen.getByTestId(`select-${RACK_G1_1}`));
    fireEvent.click(screen.getByTestId('bulk-maintain'));

    expect(dispatchSpy).toHaveBeenCalledTimes(2);
    expect(dispatchSpy).toHaveBeenCalledWith({
      kind: 'job.enqueue',
      siteId: SITE_PDX_1,
      payload: { kind: 'maintenance', targetAssetId: RACK_AC1_1 },
    });
    expect(dispatchSpy).toHaveBeenCalledWith({
      kind: 'job.enqueue',
      siteId: SITE_PDX_1,
      payload: { kind: 'maintenance', targetAssetId: RACK_G1_1 },
    });
  });

  it('bulk Repair dispatches one job.enqueue repair per selected rack with the correct tier cost', () => {
    const store = createStore(buildTestState({ topology: realisticTopologyFixture, assets: assetsRealisticFixture }));
    render(<AssetLedger activeSiteId={SITE_PDX_1} viewportHeightPx={480} />);
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    fireEvent.click(screen.getByTestId(`select-${RACK_AC1_1}`));
    fireEvent.click(screen.getByTestId('bulk-repair'));

    expect(dispatchSpy).toHaveBeenCalledTimes(1);
    expect(dispatchSpy).toHaveBeenCalledWith({
      kind: 'job.enqueue',
      siteId: SITE_PDX_1,
      payload: { kind: 'repair', targetAssetId: RACK_AC1_1, costCents: 80_000 },
    });
  });

  it('bulk Resell dispatches one rack.resell per selected rack', () => {
    const store = createStore(buildTestState({ topology: realisticTopologyFixture, assets: assetsRealisticFixture }));
    render(<AssetLedger activeSiteId={SITE_PDX_1} viewportHeightPx={480} />);
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    fireEvent.click(screen.getByTestId(`select-${RACK_AC1_1}`));
    fireEvent.click(screen.getByTestId(`select-${RACK_G1_1}`));
    fireEvent.click(screen.getByTestId('bulk-resell'));

    expect(dispatchSpy).toHaveBeenCalledTimes(2);
    expect(dispatchSpy).toHaveBeenCalledWith({ kind: 'rack.resell', rackId: RACK_AC1_1 });
    expect(dispatchSpy).toHaveBeenCalledWith({ kind: 'rack.resell', rackId: RACK_G1_1 });
  });

  it('bulk action buttons are disabled with nothing selected', () => {
    createStore(buildTestState({ topology: realisticTopologyFixture, assets: assetsRealisticFixture }));
    render(<AssetLedger activeSiteId={SITE_PDX_1} viewportHeightPx={480} />);

    expect(screen.getByTestId('bulk-maintain').hasAttribute('disabled')).toBe(true);
    expect(screen.getByTestId('bulk-repair').hasAttribute('disabled')).toBe(true);
    expect(screen.getByTestId('bulk-resell').hasAttribute('disabled')).toBe(true);
  });
});

describe('AssetLedger saved views', () => {
  it('has exactly one "All assets" view and no refresh-queue view before any generation launch has fired (progressive disclosure)', () => {
    createStore(buildTestState());
    render(<AssetLedger activeSiteId={SITE_PDX_1} viewportHeightPx={480} />);

    expect(screen.getByTestId('asset-ledger-view-all')).toBeTruthy();
    expect(screen.queryByTestId('asset-ledger-view-refresh-queue')).toBeNull();
  });

  it('shows the refresh-queue view once a generation launch has fired, listing exactly the superseded racks with 25% book value', () => {
    const assets = { ...assetsRealisticFixture, generationLaunches: { fired: ['G2' as const] } };
    createStore(buildTestState({ topology: realisticTopologyFixture, assets }));
    render(<AssetLedger activeSiteId={SITE_PDX_1} viewportHeightPx={480} />);

    fireEvent.click(screen.getByTestId('asset-ledger-view-refresh-queue'));

    // RACK_AC1_1 (AC1 tier) is superseded once G2 has launched — purchaseCents
    // from the fixture priced at BALANCE.bookValue.superseded (25%), not the
    // 50% currentGen rate the "All assets" view would have shown pre-launch.
    const supersededRack = assetsRealisticFixture.racks[RACK_AC1_1];
    if (!supersededRack) throw new Error('fixture missing RACK_AC1_1');
    const expectedBookValue = Math.round(supersededRack.purchaseCents * 0.25);
    expect(screen.getByTestId(`asset-row-${RACK_AC1_1}`)).toBeTruthy();
    expect(screen.getByTestId(`asset-book-value-${RACK_AC1_1}`).textContent).toBe(`$${(expectedBookValue / 100).toFixed(2)}`);

    // G1-tier racks are ALSO superseded once G2 launches — RACK_G1_1 stays
    // in the refresh-queue view too, not just AC1.
    expect(screen.getByTestId(`asset-row-${RACK_G1_1}`)).toBeTruthy();

    // Cooling units/tools can never be superseded (no HardwareTier) — the
    // refresh-queue view excludes them even though "All assets" shows them.
    expect(screen.queryByTestId(`asset-row-${COOLING_UNIT_1}`)).toBeNull();
    expect(screen.queryByTestId(`asset-row-${TOOL_DIAGNOSTIC_KIT}`)).toBeNull();
  });

  // Fix round 1 (coordinator finding): the original version of this test
  // only asserted the dispatched ACTION shape, which is identical whether
  // the domain credits at 25% or 50% — it couldn't actually catch the
  // applyRackResell bug this task's report flags (the fix is in
  // core/domains/assets.ts, verified directly by assets.test.ts, but this
  // is the UI-level regression guard: the refresh-queue bulk Resell button
  // really does end up crediting the superseded rate end-to-end). vi.spyOn
  // wraps store.dispatch, it doesn't replace it, so the click below runs
  // the REAL reducer — asserting the actual post-dispatch cash delta on
  // store.getState() proves the credit, not just the call shape.
  it('bulk Resell from the refresh-queue view credits cash at the superseded (25%) rate, not currentGen (50%)', () => {
    const assets = { ...assetsRealisticFixture, generationLaunches: { fired: ['G2' as const] } };
    const store = createStore(buildTestState({ topology: realisticTopologyFixture, assets }));
    render(<AssetLedger activeSiteId={SITE_PDX_1} viewportHeightPx={480} />);

    const supersededRack = assetsRealisticFixture.racks[RACK_AC1_1];
    if (!supersededRack) throw new Error('fixture missing RACK_AC1_1');
    const expectedCreditCents = Math.round(supersededRack.purchaseCents * 0.25);
    const cashBefore = store.getState().economy.cashCents;

    fireEvent.click(screen.getByTestId('asset-ledger-view-refresh-queue'));
    fireEvent.click(screen.getByTestId(`select-${RACK_AC1_1}`));
    fireEvent.click(screen.getByTestId('bulk-resell'));

    const cashAfter = store.getState().economy.cashCents;
    expect(cashAfter - cashBefore).toBe(expectedCreditCents);
    // Negative control: NOT the 50% currentGen rate a pre-fix domain would
    // have credited.
    expect(cashAfter - cashBefore).not.toBe(Math.round(supersededRack.purchaseCents * 0.5));
  });

  it('switching back to "All assets" restores every asset kind', () => {
    const assets = { ...assetsRealisticFixture, generationLaunches: { fired: ['G2' as const] } };
    createStore(buildTestState({ topology: realisticTopologyFixture, assets }));
    render(<AssetLedger activeSiteId={SITE_PDX_1} viewportHeightPx={480} />);

    fireEvent.click(screen.getByTestId('asset-ledger-view-refresh-queue'));
    expect(screen.queryByTestId(`asset-row-${COOLING_UNIT_1}`)).toBeNull();

    fireEvent.click(screen.getByTestId('asset-ledger-view-all'));
    expect(screen.getByTestId(`asset-row-${COOLING_UNIT_1}`)).toBeTruthy();
  });
});

// T6.7-review-fix-1 (alpha scope correction): design §5.5/arch §6 scope
// racks + cooling units + tools, not racks alone.
describe('AssetLedger asset scope (racks + cooling + tools)', () => {
  it('renders a Type-labeled row for a cooling unit and a tool alongside racks', () => {
    createStore(buildTestState({ topology: realisticTopologyFixture, assets: assetsRealisticFixture }));
    render(<AssetLedger activeSiteId={SITE_PDX_1} viewportHeightPx={480} />);

    expect(screen.getByTestId(`asset-type-${RACK_AC1_1}`).textContent).toBe('Rack');
    expect(screen.getByTestId(`asset-type-${COOLING_UNIT_1}`).textContent).toBe('Cooling');
    expect(screen.getByTestId(`asset-type-${TOOL_DIAGNOSTIC_KIT}`).textContent).toBe('Tool');
  });

  it('shows a cooling unit\'s rating and condition, with no age/book-value (rendered as "—")', () => {
    createStore(buildTestState({ topology: realisticTopologyFixture, assets: assetsRealisticFixture }));
    render(<AssetLedger activeSiteId={SITE_PDX_1} viewportHeightPx={480} />);

    const row = screen.getByTestId(`asset-row-${COOLING_UNIT_1}`);
    expect(row.textContent).toContain('8MW');
    expect(screen.getByTestId(`asset-condition-${COOLING_UNIT_1}`).textContent).toBe('90.0%');
    expect(screen.getByTestId(`asset-age-${COOLING_UNIT_1}`).textContent).toBe('—');
    expect(screen.getByTestId(`asset-book-value-${COOLING_UNIT_1}`).textContent).toBe('—');
  });

  it('shows a tool\'s speed multiplier, display-only — no condition/age/book-value, no select checkbox', () => {
    createStore(buildTestState({ topology: realisticTopologyFixture, assets: assetsRealisticFixture }));
    render(<AssetLedger activeSiteId={SITE_PDX_1} viewportHeightPx={480} />);

    const row = screen.getByTestId(`asset-row-${TOOL_DIAGNOSTIC_KIT}`);
    expect(row.textContent).toContain('1.25x');
    expect(screen.getByTestId(`asset-condition-${TOOL_DIAGNOSTIC_KIT}`).textContent).toBe('—');
    expect(screen.getByTestId(`asset-age-${TOOL_DIAGNOSTIC_KIT}`).textContent).toBe('—');
    expect(screen.getByTestId(`asset-book-value-${TOOL_DIAGNOSTIC_KIT}`).textContent).toBe('—');
    expect(screen.queryByTestId(`select-${TOOL_DIAGNOSTIC_KIT}`)).toBeNull();
  });

  it('the type filter narrows rows to the selected kind (All/Racks/Cooling/Tools)', () => {
    createStore(buildTestState({ topology: realisticTopologyFixture, assets: assetsRealisticFixture }));
    render(<AssetLedger activeSiteId={SITE_PDX_1} viewportHeightPx={480} />);

    fireEvent.change(screen.getByTestId('asset-ledger-type-filter'), { target: { value: 'cooling' } });

    expect(screen.getByTestId(`asset-row-${COOLING_UNIT_1}`)).toBeTruthy();
    expect(screen.queryByTestId(`asset-row-${RACK_AC1_1}`)).toBeNull();
    expect(screen.queryByTestId(`asset-row-${TOOL_DIAGNOSTIC_KIT}`)).toBeNull();

    fireEvent.change(screen.getByTestId('asset-ledger-type-filter'), { target: { value: 'tool' } });

    expect(screen.getByTestId(`asset-row-${TOOL_DIAGNOSTIC_KIT}`)).toBeTruthy();
    expect(screen.queryByTestId(`asset-row-${COOLING_UNIT_1}`)).toBeNull();

    fireEvent.change(screen.getByTestId('asset-ledger-type-filter'), { target: { value: 'all' } });

    expect(screen.getByTestId(`asset-row-${RACK_AC1_1}`)).toBeTruthy();
    expect(screen.getByTestId(`asset-row-${COOLING_UNIT_1}`)).toBeTruthy();
    expect(screen.getByTestId(`asset-row-${TOOL_DIAGNOSTIC_KIT}`)).toBeTruthy();
  });

  it('bulk Maintain dispatches for a selected cooling unit too, resolving its site via the room', () => {
    const store = createStore(buildTestState({ topology: realisticTopologyFixture, assets: assetsRealisticFixture }));
    render(<AssetLedger activeSiteId={SITE_PDX_1} viewportHeightPx={480} />);
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    fireEvent.click(screen.getByTestId(`select-${COOLING_UNIT_1}`));
    fireEvent.click(screen.getByTestId('bulk-maintain'));

    expect(dispatchSpy).toHaveBeenCalledWith({
      kind: 'job.enqueue',
      siteId: SITE_PDX_1,
      payload: { kind: 'maintenance', targetAssetId: COOLING_UNIT_1 },
    });
  });

  // T6.7-review-fix-2: the domain fully supports cooling repair
  // (WorkOrderPayload's repair variant is `targetAssetId: RackId |
  // CoolingUnitId`; cooling.failed itself emits a real
  // workforce.repairJobRequested costed at COOLING_REPAIR_COST_CENTS) —
  // bulk Repair must dispatch for a selected cooling unit, not skip it.
  it('bulk Repair dispatches for a selected cooling unit too, at COOLING_REPAIR_COST_CENTS', () => {
    const store = createStore(buildTestState({ topology: realisticTopologyFixture, assets: assetsRealisticFixture }));
    render(<AssetLedger activeSiteId={SITE_PDX_1} viewportHeightPx={480} />);
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    fireEvent.click(screen.getByTestId(`select-${COOLING_UNIT_1}`));
    fireEvent.click(screen.getByTestId('bulk-repair'));

    expect(dispatchSpy).toHaveBeenCalledTimes(1);
    expect(dispatchSpy).toHaveBeenCalledWith({
      kind: 'job.enqueue',
      siteId: SITE_PDX_1,
      payload: { kind: 'repair', targetAssetId: COOLING_UNIT_1, costCents: COOLING_REPAIR_COST_CENTS },
    });
  });

  it('bulk Repair over a mixed rack+cooling selection dispatches both kinds with correct costs', () => {
    const store = createStore(buildTestState({ topology: realisticTopologyFixture, assets: assetsRealisticFixture }));
    render(<AssetLedger activeSiteId={SITE_PDX_1} viewportHeightPx={480} />);
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    fireEvent.click(screen.getByTestId(`select-${RACK_AC1_1}`));
    fireEvent.click(screen.getByTestId(`select-${COOLING_UNIT_1}`));
    fireEvent.click(screen.getByTestId('bulk-repair'));

    expect(dispatchSpy).toHaveBeenCalledTimes(2);
    expect(dispatchSpy).toHaveBeenCalledWith({
      kind: 'job.enqueue',
      siteId: SITE_PDX_1,
      payload: { kind: 'repair', targetAssetId: RACK_AC1_1, costCents: 80_000 },
    });
    expect(dispatchSpy).toHaveBeenCalledWith({
      kind: 'job.enqueue',
      siteId: SITE_PDX_1,
      payload: { kind: 'repair', targetAssetId: COOLING_UNIT_1, costCents: COOLING_REPAIR_COST_CENTS },
    });
  });

  // Resell has no cooling equivalent (no `rack.resell`-like action exists
  // for cooling units in the domain) — still correctly skipped.
  it('bulk Resell silently skips a selected cooling unit — no cooling equivalent exists', () => {
    const store = createStore(buildTestState({ topology: realisticTopologyFixture, assets: assetsRealisticFixture }));
    render(<AssetLedger activeSiteId={SITE_PDX_1} viewportHeightPx={480} />);
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    fireEvent.click(screen.getByTestId(`select-${COOLING_UNIT_1}`));
    fireEvent.click(screen.getByTestId('bulk-resell'));

    expect(dispatchSpy).not.toHaveBeenCalled();
  });

  it('the Repair cost display sums racks (tier cost) and cooling (COOLING_REPAIR_COST_CENTS) in the current selection', () => {
    createStore(buildTestState({ topology: realisticTopologyFixture, assets: assetsRealisticFixture }));
    render(<AssetLedger activeSiteId={SITE_PDX_1} viewportHeightPx={480} />);

    expect(screen.getByTestId('bulk-repair-total-cost').textContent).toBe('$0.00');

    fireEvent.click(screen.getByTestId(`select-${RACK_AC1_1}`)); // AC1 tier repair cost: 80_000c
    fireEvent.click(screen.getByTestId(`select-${COOLING_UNIT_1}`)); // + COOLING_REPAIR_COST_CENTS

    const expectedTotal = 80_000 + COOLING_REPAIR_COST_CENTS;
    expect(screen.getByTestId('bulk-repair-total-cost').textContent).toBe(`$${(expectedTotal / 100).toFixed(2)}`);
  });
});

// Verification-finding fix: rack.purchase (src/core/domains/assets.ts:125)
// was real, alpha-tested at the domain level, and dispatched by the
// bot-sim — but had zero UI call sites anywhere, so a human player had no
// way to buy any rack beyond the free starter AC1. The Asset Ledger is the
// natural home (see AssetLedger.tsx's own header comment on the section).
describe('AssetLedger Buy Hardware', () => {
  // assetsRealisticFixture.unlockedTiers is only ['AC1', 'G1'] (a pre-Beta
  // fixture value, task-T1.3-brief.md) — Beta's actual new-game/migration
  // both seed all four (assets.ts's ALL_HARDWARE_TIERS), so this widens
  // just that one field to exercise the real Beta shape without touching
  // the shared fixture other tests in this file depend on.
  function allTiersUnlockedState(cashCents?: number): GameState {
    const base = buildTestState({
      topology: realisticTopologyFixture,
      assets: { ...assetsRealisticFixture, unlockedTiers: ALL_HARDWARE_TIERS },
    });
    return cashCents === undefined ? base : { ...base, economy: { ...base.economy, cashCents } };
  }

  it('renders one row per unlocked tier with its exact name, specs, and price', () => {
    createStore(allTiersUnlockedState());
    render(<AssetLedger activeSiteId={SITE_PDX_1} viewportHeightPx={480} />);

    expect(screen.getByTestId('rack-tier-row-AC1').textContent).toContain('AC1');
    expect(screen.getByTestId('rack-tier-row-AC1').textContent).toContain('4 compute slots · 1.0MW max draw');
    expect(screen.getByTestId('rack-tier-row-AC1').textContent).toContain('$8,000');

    expect(screen.getByTestId('rack-tier-row-G1').textContent).toContain('4 compute slots · 2.5MW max draw');
    expect(screen.getByTestId('rack-tier-row-G1').textContent).toContain('$21,000');

    expect(screen.getByTestId('rack-tier-row-G2').textContent).toContain('6 compute slots · 4.0MW max draw');
    expect(screen.getByTestId('rack-tier-row-G2').textContent).toContain('$90,000');

    expect(screen.getByTestId('rack-tier-row-L1').textContent).toContain('8 compute slots · 6.0MW max draw');
    expect(screen.getByTestId('rack-tier-row-L1').textContent).toContain('$220,000');
  });

  it('shows only the tiers actually in state.assets.unlockedTiers, never one the domain would reject', () => {
    createStore(buildTestState({ topology: realisticTopologyFixture, assets: assetsRealisticFixture })); // unlockedTiers: ['AC1', 'G1']
    render(<AssetLedger activeSiteId={SITE_PDX_1} viewportHeightPx={480} />);

    expect(screen.getByTestId('rack-tier-row-AC1')).toBeTruthy();
    expect(screen.getByTestId('rack-tier-row-G1')).toBeTruthy();
    expect(screen.queryByTestId('rack-tier-row-G2')).toBeNull();
    expect(screen.queryByTestId('rack-tier-row-L1')).toBeNull();
  });

  it('dispatches rack.purchase with the exact {tier, siteId} payload when affordable', () => {
    const store = createStore(allTiersUnlockedState());
    render(<AssetLedger activeSiteId={SITE_PDX_1} viewportHeightPx={480} />);
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    fireEvent.click(screen.getByTestId('buy-rack-AC1'));

    expect(dispatchSpy).toHaveBeenCalledWith({ kind: 'rack.purchase', tier: 'AC1', siteId: SITE_PDX_1 });
  });

  it('is disabled and does not dispatch when cash is short of the tier price (the domain does not check cash, so the UI must)', () => {
    const store = createStore(allTiersUnlockedState(BALANCE.tiers.G2.costCents - 1));
    render(<AssetLedger activeSiteId={SITE_PDX_1} viewportHeightPx={480} />);
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    const button = screen.getByTestId('buy-rack-G2');
    expect(button.hasAttribute('disabled')).toBe(true);

    fireEvent.click(button);
    expect(dispatchSpy).not.toHaveBeenCalled();
  });

  it('is enabled at exactly the tier price (>= not >)', () => {
    createStore(allTiersUnlockedState(BALANCE.tiers.G2.costCents));
    render(<AssetLedger activeSiteId={SITE_PDX_1} viewportHeightPx={480} />);

    expect(screen.getByTestId('buy-rack-G2').hasAttribute('disabled')).toBe(false);
  });

  it('is disabled when no site is active, and a synthetic click does not dispatch', () => {
    const store = createStore(allTiersUnlockedState());
    render(<AssetLedger activeSiteId={null} viewportHeightPx={480} />);
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    const button = screen.getByTestId('buy-rack-AC1');
    expect(button.hasAttribute('disabled')).toBe(true);

    fireEvent.click(button);
    expect(dispatchSpy).not.toHaveBeenCalled();
  });

  it('dispatches on both Enter and Space (panel-local keyboard path)', () => {
    for (const key of ['Enter', ' ']) {
      const store = createStore(allTiersUnlockedState());
      render(<AssetLedger activeSiteId={SITE_PDX_1} viewportHeightPx={480} />);
      const dispatchSpy = vi.spyOn(store, 'dispatch');
      const button = screen.getByTestId('buy-rack-G1');

      button.focus();
      fireEvent.keyDown(button, { key });

      expect(dispatchSpy).toHaveBeenCalledTimes(1);
      expect(dispatchSpy).toHaveBeenCalledWith({ kind: 'rack.purchase', tier: 'G1', siteId: SITE_PDX_1 });

      cleanup(); // no afterEach between loop iterations
    }
  });

  // Real store, not a mocked dispatch — proves the purchased rack actually
  // lands where this same panel already displays storage racks
  // (rackLocationText's 'storage (site name)' branch), and that cash is
  // really deducted, not just that the right action shape was dispatched.
  it('purchasing (real store) lands the new rack in storage and deducts cash', () => {
    const store = createStore(allTiersUnlockedState());
    const idsBefore = new Set(Object.keys(store.getState().assets.racks));
    const cashBefore = store.getState().economy.cashCents;
    render(<AssetLedger activeSiteId={SITE_PDX_1} viewportHeightPx={480} />);

    fireEvent.click(screen.getByTestId('buy-rack-G1'));

    const stateAfter = store.getState();
    expect(stateAfter.economy.cashCents).toBe(cashBefore - BALANCE.tiers.G1.costCents);

    const newRackId = Object.keys(stateAfter.assets.racks).find((id) => !idsBefore.has(id));
    expect(newRackId).toBeDefined();
    const newRack = newRackId ? stateAfter.assets.racks[newRackId as keyof typeof stateAfter.assets.racks] : undefined;
    expect(newRack?.tier).toBe('G1');
    expect(newRack?.location).toEqual({ kind: 'storage', siteId: SITE_PDX_1 });

    // The same ledger, re-rendered off the real store, now shows the new
    // rack sitting in storage — not just present in state.
    if (!newRackId) throw new Error('purchase did not create a new rack');
    expect(screen.getByTestId(`asset-row-${newRackId}`)).toBeTruthy();
    expect(screen.getByTestId(`asset-location-${newRackId}`).textContent).toBe('Storage (PDX-1)');
  });
});
