import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/preact';
import { assetsRealisticFixture, RACK_AC1_1, RACK_G1_1 } from '@core/domains/__fixtures__/assets.realistic';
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
    const { container } = render(<AssetLedger viewportHeightPx={480} />);

    const rendered = container.querySelectorAll('[data-testid^="asset-row-"]');
    // 480px viewport / ROW_HEIGHT_PX rows visible, plus overscan on both
    // edges — nowhere close to all 2000.
    expect(rendered.length).toBeLessThan(60);
    expect(rendered.length).toBeGreaterThan(0);
  });

  it('shifts which rows are rendered when scrolled', () => {
    createStore(manyRacksState(2_000));
    const { container } = render(<AssetLedger viewportHeightPx={480} />);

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
    render(<AssetLedger viewportHeightPx={480} />);

    const row = screen.getByTestId(`asset-row-${RACK_AC1_1}`);
    expect(row.textContent).toContain('AC1');
    expect(screen.getByTestId(`asset-condition-${RACK_AC1_1}`).className).toContain('vg-state-ok');
    expect(screen.getByTestId(`asset-age-${RACK_AC1_1}`).textContent).toBe('43200');
    expect(screen.getByTestId(`asset-location-${RACK_AC1_1}`).textContent).toContain('slot-row-pdx-1-1-1');
    const bookValue = screen.getByTestId(`asset-book-value-${RACK_AC1_1}`);
    expect(bookValue.className).toContain('vg-mono');
    expect(bookValue.textContent).toBe('$4000.00'); // purchaseCents 800_000 * 0.5 (currentGen book value) = 400_000c
  });
});

describe('AssetLedger bulk actions', () => {
  it('bulk Maintain dispatches one job.enqueue maintenance per selected rack', () => {
    const store = createStore(buildTestState({ topology: realisticTopologyFixture, assets: assetsRealisticFixture }));
    render(<AssetLedger viewportHeightPx={480} />);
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
    render(<AssetLedger viewportHeightPx={480} />);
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
    render(<AssetLedger viewportHeightPx={480} />);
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
    render(<AssetLedger viewportHeightPx={480} />);

    expect(screen.getByTestId('bulk-maintain').hasAttribute('disabled')).toBe(true);
    expect(screen.getByTestId('bulk-repair').hasAttribute('disabled')).toBe(true);
    expect(screen.getByTestId('bulk-resell').hasAttribute('disabled')).toBe(true);
  });
});

describe('AssetLedger saved views', () => {
  it('has exactly one "All assets" view and no refresh-queue view (Beta feature — progressive disclosure)', () => {
    createStore(buildTestState());
    render(<AssetLedger viewportHeightPx={480} />);

    expect(screen.getByTestId('asset-ledger-view-all')).toBeTruthy();
    expect(screen.queryByTestId('asset-ledger-view-refresh-queue')).toBeNull();
  });
});
