import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/preact';
import { jobId, rackId, roomId } from '@core/ids';
import type { WorkOrder } from '@core/domains/workforce';
import {
  FIXTURE_JOB_INSTALL_ID,
  FIXTURE_JOB_MAINTENANCE_ID,
  FIXTURE_JOB_REPAIR_ANCHOR_ID,
  FIXTURE_JOB_REPAIR_PENDING_ID,
  FIXTURE_SITE_ID,
  workforceRealisticFixture,
} from '@core/domains/__fixtures__/workforce.realistic';
import { staffId } from '@core/ids';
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

  // B6.1 fix round 1 (coordinator finding): a HIRED (non-founder) claimant
  // is the case that actually exercises the leak — workforce.ts's real
  // staff.hire action names a hire `${ROLE_LABEL[role]} ${id}`, embedding
  // the raw staff id. The alpha fixture's hand-authored founder ('Founder')
  // never caught this because its name was already human-readable and
  // id-free by construction.
  it('shows human role copy for a claimed job — never the raw StaffMember.name field (which embeds the staff id for real hires)', () => {
    const technicianId = staffId('staff-technician-claimed-1');
    createStore(
      buildTestState({
        workforce: {
          ...workforceRealisticFixture,
          staff: {
            ...workforceRealisticFixture.staff,
            [technicianId]: {
              id: technicianId,
              name: `Technician ${technicianId}`, // matches workforce.ts's real staff.hire naming verbatim
              role: 'technician',
              skill: 1,
              siteId: FIXTURE_SITE_ID,
              salaryPerDayCents: 40_000,
              jobsCompleted: 0,
            },
          },
          queue: workforceRealisticFixture.queue.map((order) =>
            order.id === FIXTURE_JOB_INSTALL_ID ? { ...order, claimedBy: technicianId } : order,
          ),
        },
      }),
    );
    render(<WorkOrderPanel siteId={FIXTURE_SITE_ID} />);

    const claimed = screen.getByTestId(`work-order-claimed-${FIXTURE_JOB_INSTALL_ID}`);
    expect(claimed.textContent).toBe('Technician');
    expect(claimed.textContent).not.toMatch(/staff-technician-claimed-1/);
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

  // Routed finding (B3.3's review round): claimedByName previously keyed
  // only on order.claimedBy, so a contractor job (always claimedBy: null by
  // design, workforce.ts's own job.assignContractor/auto-escalation) read
  // as "Unclaimed" — misleading, since it's actively being worked by
  // external labor. format.ts's workOrderClaimantLabel now branches on
  // order.contractor first.
  it('shows "Contractor" (not "Unclaimed") for a job converted to contractor labor', () => {
    const contractorOrder: WorkOrder = {
      id: jobId('job-contractor-visibility-test'),
      siteId: FIXTURE_SITE_ID,
      payload: { kind: 'repair', targetAssetId: rackId('rack-ac1-1'), costCents: 80_000 },
      priorityBand: 1,
      claimedBy: null,
      progressTicks: 0,
      requiredTicks: 100,
      spendAuth: 'authorized',
      dueAtTick: null,
      spendRequestedAtTick: null,
      contractor: true,
      partsBlocked: false,
    };
    createStore(buildTestState({ workforce: { ...workforceRealisticFixture, queue: [contractorOrder] } }));
    render(<WorkOrderPanel siteId={FIXTURE_SITE_ID} />);

    expect(screen.getByTestId(`work-order-claimed-${contractorOrder.id}`).textContent).toBe('Contractor');
  });

  it('renders nothing for a site with an empty queue, without crashing', () => {
    createStore(buildTestState());
    expect(() => render(<WorkOrderPanel siteId={FIXTURE_SITE_ID} />)).not.toThrow();
    expect(screen.queryAllByTestId(/^work-order-/)).toHaveLength(0);
  });

  // task-B6.2-brief.md: "construction orders visible in WorkOrderPanel" —
  // verify only, per the brief (selectQueueForSite/workOrderKindLabel
  // already handle 'construction'-kind orders like any other WorkOrder
  // payload kind; no WorkOrderPanel.tsx code change was needed for this).
  it('shows a construction work order like any other, labeled "Construction"', () => {
    const constructionOrder: WorkOrder = {
      id: jobId('job-construction-visibility-test'),
      siteId: FIXTURE_SITE_ID,
      payload: { kind: 'construction', targetKind: 'room', targetId: roomId('room-under-construction') },
      priorityBand: 1,
      claimedBy: null,
      progressTicks: 0,
      requiredTicks: 0,
      spendAuth: 'notRequired',
      dueAtTick: null,
      spendRequestedAtTick: null,
      contractor: false,
      partsBlocked: false,
    };
    createStore(buildTestState({ workforce: { ...workforceRealisticFixture, queue: [constructionOrder] } }));
    render(<WorkOrderPanel siteId={FIXTURE_SITE_ID} />);

    expect(screen.getByTestId(`work-order-${constructionOrder.id}`).textContent).toContain('Construction');
    expect(screen.getByTestId(`work-order-spendauth-${constructionOrder.id}`).textContent).toBe('No authorization needed');
  });
});

// Zero-UI trio: manual job.assignContractor — real + fully tested at the
// domain level (workforce.ts:483) with only the contractor.setAutoEscalate
// TOGGLE wired (MonitoringPanel); the manual per-job button never existed.
describe('WorkOrderPanel — manual Assign Contractor (whole-branch review fix wave, zero-UI trio)', () => {
  it('shows the control on an unclaimed, non-contractor, non-construction job', () => {
    createStore(buildTestState({ workforce: workforceRealisticFixture }));
    render(<WorkOrderPanel siteId={FIXTURE_SITE_ID} />);

    expect(screen.getByTestId(`assign-contractor-${FIXTURE_JOB_INSTALL_ID}`)).toBeTruthy();
  });

  it('does not show the control on a claimed job', () => {
    createStore(buildTestState({ workforce: workforceRealisticFixture }));
    render(<WorkOrderPanel siteId={FIXTURE_SITE_ID} />);

    expect(screen.queryByTestId(`assign-contractor-${FIXTURE_JOB_REPAIR_ANCHOR_ID}`)).toBeNull();
  });

  it('reads as no direct cost for a non-repair job (install), and dispatches job.assignContractor via click AND keyboard', () => {
    const store = createStore(buildTestState({ workforce: workforceRealisticFixture }));
    render(<WorkOrderPanel siteId={FIXTURE_SITE_ID} />);
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    const button = screen.getByTestId(`assign-contractor-${FIXTURE_JOB_INSTALL_ID}`);
    expect(button.textContent).toBe('Assign Contractor — no direct cost');
    expect(button.hasAttribute('disabled')).toBe(false);

    fireEvent.click(button);
    expect(dispatchSpy).toHaveBeenCalledWith({ kind: 'job.assignContractor', jobId: FIXTURE_JOB_INSTALL_ID });

    dispatchSpy.mockClear();
    button.focus();
    fireEvent.keyDown(button, { key: ' ' });
    expect(dispatchSpy).toHaveBeenCalledWith({ kind: 'job.assignContractor', jobId: FIXTURE_JOB_INSTALL_ID });
  });

  it('shows the real 2x-multiplied price for a costed (repair) job, and dispatches job.assignContractor', () => {
    const store = createStore(buildTestState({ workforce: workforceRealisticFixture }));
    render(<WorkOrderPanel siteId={FIXTURE_SITE_ID} />);
    const dispatchSpy = vi.spyOn(store, 'dispatch');

    // FIXTURE_JOB_REPAIR_PENDING_ID: repair, costCents 80_000 -> 2x = 160_000.
    const button = screen.getByTestId(`assign-contractor-${FIXTURE_JOB_REPAIR_PENDING_ID}`);
    expect(button.textContent).toBe('Assign Contractor — $1,600 (2x cost)');

    fireEvent.click(button);
    expect(dispatchSpy).toHaveBeenCalledWith({ kind: 'job.assignContractor', jobId: FIXTURE_JOB_REPAIR_PENDING_ID });
  });

  it('disables the control when cash is short of a costed job\'s 2x price', () => {
    createStore(buildTestState({ workforce: workforceRealisticFixture, economy: { ...(buildTestState().economy), cashCents: 0 } }));
    render(<WorkOrderPanel siteId={FIXTURE_SITE_ID} />);

    expect(screen.getByTestId(`assign-contractor-${FIXTURE_JOB_REPAIR_PENDING_ID}`).hasAttribute('disabled')).toBe(true);
    // A $0 job stays enabled regardless of cash — there is nothing to afford.
    expect(screen.getByTestId(`assign-contractor-${FIXTURE_JOB_INSTALL_ID}`).hasAttribute('disabled')).toBe(false);
  });
});
