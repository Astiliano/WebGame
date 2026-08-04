import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/preact';
import {
  FIXTURE_JOB_INSTALL_ID,
  FIXTURE_JOB_MAINTENANCE_ID,
  FIXTURE_JOB_REPAIR_ANCHOR_ID,
  FIXTURE_JOB_REPAIR_PENDING_ID,
  FIXTURE_SITE_ID,
  workforceRealisticFixture,
} from '@core/domains/__fixtures__/workforce.realistic';
import { createStore } from './store/GameStore';
import { buildTestState } from './testFixtures';
import { WorkOrderPanel } from './WorkOrderPanel';

describe('WorkOrderPanel', () => {
  it('renders every queued work order for the site, grouped/ordered by priority band', () => {
    createStore(buildTestState({ workforce: workforceRealisticFixture }));
    const { container } = render(<WorkOrderPanel siteId={FIXTURE_SITE_ID} />);

    // Fixture queue is deliberately NOT band-sorted on insertion (2,1,0,3) —
    // selectQueueForSite re-sorts by band; band 0 must render before band 3.
    // Scoped to <li> (the row itself), not the nested claimed/progress/
    // spendauth spans, which also start with "work-order-".
    const order = [...container.querySelectorAll('li[data-testid^="work-order-"]')].map((el) => el.getAttribute('data-testid'));
    expect(order).toEqual([
      `work-order-${FIXTURE_JOB_REPAIR_ANCHOR_ID}`, // band 0
      `work-order-${FIXTURE_JOB_REPAIR_PENDING_ID}`, // band 1
      `work-order-${FIXTURE_JOB_INSTALL_ID}`, // band 2
      `work-order-${FIXTURE_JOB_MAINTENANCE_ID}`, // band 3
    ]);
  });

  it('shows claimed-by staff name for a claimed job, and "Unclaimed" for one with none', () => {
    createStore(buildTestState({ workforce: workforceRealisticFixture }));
    render(<WorkOrderPanel siteId={FIXTURE_SITE_ID} />);

    expect(screen.getByTestId(`work-order-claimed-${FIXTURE_JOB_REPAIR_ANCHOR_ID}`).textContent).toBe('Founder');
    expect(screen.getByTestId(`work-order-claimed-${FIXTURE_JOB_INSTALL_ID}`).textContent).toBe('Unclaimed');
  });

  it('shows a mono progress readout (progressTicks / requiredTicks)', () => {
    createStore(buildTestState({ workforce: workforceRealisticFixture }));
    render(<WorkOrderPanel siteId={FIXTURE_SITE_ID} />);

    const progress = screen.getByTestId(`work-order-progress-${FIXTURE_JOB_REPAIR_ANCHOR_ID}`);
    expect(progress.textContent).toBe('1800 / 7200');
    expect(progress.className).toContain('vg-mono');
  });

  it('shows a spendAuth badge for every order, in human copy (task-B6.0-brief.md)', () => {
    createStore(buildTestState({ workforce: workforceRealisticFixture }));
    render(<WorkOrderPanel siteId={FIXTURE_SITE_ID} />);

    expect(screen.getByTestId(`work-order-spendauth-${FIXTURE_JOB_REPAIR_PENDING_ID}`).textContent).toBe('Awaiting authorization');
    expect(screen.getByTestId(`work-order-spendauth-${FIXTURE_JOB_REPAIR_ANCHOR_ID}`).textContent).toBe('Authorized');
    expect(screen.getByTestId(`work-order-spendauth-${FIXTURE_JOB_INSTALL_ID}`).textContent).toBe('No authorization needed');
  });

  it('renders nothing for a site with an empty queue, without crashing', () => {
    createStore(buildTestState());
    expect(() => render(<WorkOrderPanel siteId={FIXTURE_SITE_ID} />)).not.toThrow();
    expect(screen.queryAllByTestId(/^work-order-/)).toHaveLength(0);
  });
});
