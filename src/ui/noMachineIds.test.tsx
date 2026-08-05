// The no-machine-IDs gate (task-B6.0-brief.md): the owner rejected the
// live alpha UI specifically because it rendered raw machine ids
// (`site-pdx-1-room-1-row-1-slot-2`, `contract-offer-...`), raw event-kind
// strings (`thermal.overTempsite-pdx-1-room-1`), and other debug-harness
// text directly into the DOM. This test is the regression gate: it mounts
// every primary panel against the midgame fixture (real, cross-referenced
// topology/assets/contracts/incidents — not a bare-bones stub) and asserts
// the rendered document TEXT never matches the machine-id vocabulary.
//
// data-testid/key attributes are exempt by construction — container/
// screen.getByText reads visible text nodes, not HTML attributes — so
// components may (and do) keep raw ids in their testids for other tests
// to target; only visible copy is graded here.
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/preact';
import type { AwayReport } from '@core/catchup';
import { generateAnchorOffer } from '@core/domains/contracts';
import { RACK_AC1_1 } from '@core/domains/__fixtures__/assets.realistic';
import { SITE_PDX_1 } from '@core/domains/__fixtures__/topology.realistic';
import { FIXTURE_JOB_INSTALL_ID, FIXTURE_JOB_REPAIR_PENDING_ID, FIXTURE_SITE_ID } from '@core/domains/__fixtures__/workforce.realistic';
import { gameStateMidgame } from '@core/fixtures/gameState.midgame';
import { incidentId, staffId } from '@core/ids';
import type { GameState } from '@core/types';
import { AwayReportModal } from './AwayReportModal';
import { createStore } from './store/GameStore';
import { App } from './App';

// design spec's own cited examples plus the general shape of every id
// scheme in play (@core/ids.ts): site/room/row/slot composites, contract/
// offer ids, a raw dotted event-kind + "Entered" suffix pattern, and
// staff ids (`staff-founder`, `staff-technician-1`, ... — workforce.ts's
// real staff.hire mints `${purpose}-${suffix}`, purpose 'staff'). This last
// alternative is what B6.1's review round caught missing: without it, a
// StaffMember.name leak (workforce.ts's real hires are named
// `${ROLE_LABEL[role]} ${id}`, embedding the raw id) rendered anywhere —
// e.g. WorkOrderPanel's claimed-by column — would pass this gate
// vacuously. Checked against every role label this task's own copy
// produces ("Technician"/"Electrician"/"PM"/"Founder") to confirm no
// false positive.
const MACHINE_ID_PATTERN = /site-pdx|contract-offer|rack-ac1|-row-\d|-slot-\d|\w+\.\w+Entered|staff-\w+/;

describe('no-machine-IDs gate', () => {
  it('Scene view (default stage) shows no machine ids', () => {
    createStore(gameStateMidgame);
    const { container } = render(<App />);
    expect(container.textContent).not.toMatch(MACHINE_ID_PATTERN);
  });

  it('Table view shows no machine ids', () => {
    createStore(gameStateMidgame);
    const { container } = render(<App />);
    fireEvent.click(screen.getByRole('tab', { name: 'Table' }));
    expect(container.textContent).not.toMatch(MACHINE_ID_PATTERN);
  });

  it('the Contract Board (default right-rail tab) shows no machine ids', () => {
    createStore(gameStateMidgame);
    const { container } = render(<App />);
    expect(container.querySelector('.vg-contract-board')).toBeTruthy();
    expect(container.textContent).not.toMatch(MACHINE_ID_PATTERN);
  });

  it('the Work Orders tab shows no machine ids', () => {
    createStore(gameStateMidgame);
    const { container } = render(<App />);
    fireEvent.click(screen.getByRole('tab', { name: 'Work Orders' }));
    expect(container.textContent).not.toMatch(MACHINE_ID_PATTERN);
  });

  // B6.1 fix round 1 (coordinator finding): the founder-only midgame
  // fixture's own claimed jobs (name: 'Founder', a hand-authored readable
  // name) never exercised the REAL leak — workforce.ts's actual staff.hire
  // action names a hire `${ROLE_LABEL[role]} ${id}`, embedding the raw
  // staff id. A hired (non-founder) staff member who has CLAIMED a work
  // order is the one state that would have caught WorkOrderPanel's
  // claimed-by column rendering `StaffMember.name` directly.
  it('the Work Orders tab shows no machine ids when a hired (non-founder) staff member has claimed a job', () => {
    const hiredTechnicianId = staffId('staff-technician-claimed-1');
    const withHiredClaimant: GameState = {
      ...gameStateMidgame,
      workforce: {
        ...gameStateMidgame.workforce,
        staff: {
          ...gameStateMidgame.workforce.staff,
          [hiredTechnicianId]: {
            id: hiredTechnicianId,
            name: `Technician ${hiredTechnicianId}`, // matches workforce.ts's real staff.hire naming verbatim
            role: 'technician',
            skill: 1,
            siteId: FIXTURE_SITE_ID,
            salaryPerDayCents: 40_000,
            jobsCompleted: 0,
          },
        },
        queue: gameStateMidgame.workforce.queue.map((order) =>
          order.id === FIXTURE_JOB_INSTALL_ID ? { ...order, claimedBy: hiredTechnicianId } : order,
        ),
      },
    };
    createStore(withHiredClaimant);
    const { container } = render(<App />);

    fireEvent.click(screen.getByRole('tab', { name: 'Work Orders' }));
    // precondition: the claim actually rendered as human copy, not blank/absent
    expect(screen.getByTestId(`work-order-claimed-${FIXTURE_JOB_INSTALL_ID}`).textContent).toBe('Technician');
    expect(container.textContent).not.toMatch(MACHINE_ID_PATTERN);
  });

  it('the Asset Ledger destination shows no machine ids', () => {
    createStore(gameStateMidgame);
    const { container } = render(<App />);
    fireEvent.click(screen.getByTestId('nav-asset-ledger'));
    expect(container.textContent).not.toMatch(MACHINE_ID_PATTERN);
  });

  it('the Budget Panel destination shows no machine ids', () => {
    createStore(gameStateMidgame);
    const { container } = render(<App />);
    fireEvent.click(screen.getByTestId('nav-budget-panel'));
    expect(container.textContent).not.toMatch(MACHINE_ID_PATTERN);
  });

  it('the NowPanel + AlertFeed strip show no machine ids', () => {
    createStore(gameStateMidgame);
    render(<App />);
    const nowPanel = screen.getByTestId('now-panel-slot');
    const alertFeed = screen.getByTestId('alert-feed-slot');
    expect(nowPanel.textContent).not.toMatch(MACHINE_ID_PATTERN);
    expect(alertFeed.textContent).not.toMatch(MACHINE_ID_PATTERN);
  });

  // Beta B6.3 fix round 1 (coordinator finding): gameStateMidgame never
  // fires a generation launch, so the refresh-queue tab, NowPanel's
  // refresh-queue item, and AlertFeed's launch notice were never actually
  // exercised by this gate — a derived fixture variant (NOT a mutation of
  // the shared gameStateMidgame) with G2 fired puts all three on-screen at
  // once: AlertFeed/NowPanel via their always-visible slots, the ledger's
  // refresh-queue view via an explicit nav + tab click.
  it('the refresh-queue view, NowPanel item, and AlertFeed launch notice show no machine ids once a generation launch has fired', () => {
    const withLaunch: GameState = {
      ...gameStateMidgame,
      assets: { ...gameStateMidgame.assets, generationLaunches: { fired: ['G2'] } },
    };
    createStore(withLaunch);
    const { container } = render(<App />);

    // AlertFeed's launch notice + NowPanel's refresh-queue count item are
    // always-visible slots — no navigation needed to put them on-screen.
    const nowPanel = screen.getByTestId('now-panel-slot');
    const alertFeed = screen.getByTestId('alert-feed-slot');
    expect(screen.getByTestId('refresh-queue-item')).toBeTruthy(); // precondition: the item is actually present
    expect(screen.getByTestId(/^alert-entry-assets\.generationLaunched/)).toBeTruthy(); // precondition: the notice is actually present
    expect(nowPanel.textContent).not.toMatch(MACHINE_ID_PATTERN);
    expect(alertFeed.textContent).not.toMatch(MACHINE_ID_PATTERN);

    // Drive into the Asset Ledger's Refresh queue view too.
    fireEvent.click(screen.getByTestId('nav-asset-ledger'));
    fireEvent.click(screen.getByTestId('asset-ledger-view-refresh-queue'));
    expect(screen.getByTestId('asset-ledger-view-refresh-queue')).toBeTruthy(); // precondition: the tab rendered at all
    expect(container.textContent).not.toMatch(MACHINE_ID_PATTERN);
  });

  // task-B6.2-brief.md: the new RoomAcquisitionDialog — both the
  // compare (Lease/Buy/Build) step and the Build-only crew-assignment step.
  it('the room acquisition dialog (compare step) shows no machine ids', () => {
    createStore(gameStateMidgame);
    const { container } = render(<App />);
    fireEvent.click(screen.getByTestId(`add-room-${SITE_PDX_1}`));
    expect(screen.getByRole('dialog', { name: 'Acquire a room' })).toBeTruthy();
    expect(container.textContent).not.toMatch(MACHINE_ID_PATTERN);
  });

  it('the room acquisition dialog (crew-assignment step, after Build) shows no machine ids', () => {
    createStore(gameStateMidgame);
    const { container } = render(<App />);
    fireEvent.click(screen.getByTestId(`add-room-${SITE_PDX_1}`));
    fireEvent.click(screen.getByTestId('acquire-option-build'));
    fireEvent.click(screen.getByTestId('acquire-confirm'));
    expect(screen.getByRole('dialog', { name: 'Assign construction crew' })).toBeTruthy();
    expect(container.textContent).not.toMatch(MACHINE_ID_PATTERN);
  });

  // Beta B6.1 (StaffPanel goes live, task-B6.1-brief.md): the Staff tab is
  // now reachable from a fresh game (disclosure.ts's showStaffPanel no
  // longer waits for a first hire) — a roster WITH a real hired staff
  // member must be graded, not just the alpha fixture's founder-only
  // roster. workforce.ts's real staff.hire action names a hire
  // `${ROLE_LABEL[role]} ${id}` — that raw id would leak into the DOM if
  // StaffPanel ever rendered `member.name` directly, which is exactly the
  // regression this case guards against (StaffPanel instead renders role/
  // skill/salary/progress copy, never the raw name field).
  it('the Staff tab shows no machine ids, including a roster with a real hired (non-founder) staff member', () => {
    const hiredTechnicianId = staffId('staff-technician-hired-1');
    const withHire: GameState = {
      ...gameStateMidgame,
      workforce: {
        ...gameStateMidgame.workforce,
        staff: {
          ...gameStateMidgame.workforce.staff,
          [hiredTechnicianId]: {
            id: hiredTechnicianId,
            name: `Technician ${hiredTechnicianId}`, // matches workforce.ts's real staff.hire naming verbatim
            role: 'technician',
            skill: 1,
            siteId: FIXTURE_SITE_ID,
            salaryPerDayCents: 40_000,
            jobsCompleted: 3,
          },
        },
      },
    };
    createStore(withHire);
    const { container } = render(<App />);

    fireEvent.click(screen.getByRole('tab', { name: 'Staff' }));
    expect(screen.getByTestId(`staff-row-${hiredTechnicianId}`)).toBeTruthy(); // precondition: the hire actually rendered
    expect(container.textContent).not.toMatch(MACHINE_ID_PATTERN);
  });

  // Beta B6.1 (ToolsPanel, task-B6.1-brief.md): always-mounted left-rail
  // surface (no nav needed) — the midgame fixture already owns a
  // diagnosticKit at its one site, so the default render exercises both
  // the owned and not-yet-owned states at once.
  it('the Tools shop shows no machine ids, in both owned and not-yet-owned states', () => {
    createStore(gameStateMidgame);
    render(<App />);

    expect(screen.getByTestId('tool-owned-diagnosticKit')).toBeTruthy(); // precondition: an owned tool is actually present
    expect(screen.getByTestId('buy-tool-serverLift').hasAttribute('disabled')).toBe(false); // precondition: a purchasable tool is actually present
    const toolsPanel = screen.getByRole('region', { name: 'Tools' });
    expect(toolsPanel.textContent).not.toMatch(MACHINE_ID_PATTERN);
  });

  // Beta B6.5 (task-B6.5-brief.md): PartsPanel — always-mounted left-rail
  // surface (no nav needed), same shape as ToolsPanel above.
  it('the Parts panel shows no machine ids, including a pending freight order', () => {
    const withPending: GameState = {
      ...gameStateMidgame,
      workforce: {
        ...gameStateMidgame.workforce,
        parts: { [FIXTURE_SITE_ID]: { stock: 2, pending: [{ qty: 5, arrivesAtTick: gameStateMidgame.meta.tick + 14_400 }], autoRestock: true, restockThreshold: 2 } },
      },
    };
    createStore(withPending);
    render(<App />);

    expect(screen.getByTestId('parts-pending-0')).toBeTruthy(); // precondition: the pending order actually rendered
    const partsPanel = screen.getByRole('region', { name: 'Parts' });
    expect(partsPanel.textContent).not.toMatch(MACHINE_ID_PATTERN);
  });

  // Beta B6.5: AlertFeed's scheduled-DR warning — a DrInterval on the
  // midgame fixture's own site, telegraphed but not yet started.
  it('AlertFeed shows no machine ids for a scheduled (not-yet-started) DR interval', () => {
    const withDr: GameState = {
      ...gameStateMidgame,
      power: {
        ...gameStateMidgame.power,
        drCurtailment: [
          {
            id: 'dr-interval-midgame-1',
            siteId: SITE_PDX_1,
            startTick: gameStateMidgame.meta.tick + 5_000,
            durationTicks: 3_600,
            curtailFraction: 0.5,
            paymentCentsPerMWhAvoided: 12_000,
          },
        ],
      },
    };
    createStore(withDr);
    const { container } = render(<App />);

    expect(screen.getByTestId('alert-entry-power.drScheduled:dr-interval-midgame-1')).toBeTruthy(); // precondition
    expect(container.textContent).not.toMatch(MACHINE_ID_PATTERN);
  });

  // Beta B6.5: NowPanel's parts-stockout item — a real 'repair' work order
  // in the midgame queue with partsBlocked true.
  it('NowPanel shows no machine ids for a parts-stockout state', () => {
    const withStockout: GameState = {
      ...gameStateMidgame,
      workforce: {
        ...gameStateMidgame.workforce,
        queue: gameStateMidgame.workforce.queue.map((order) => (order.id === FIXTURE_JOB_REPAIR_PENDING_ID ? { ...order, partsBlocked: true } : order)),
      },
    };
    createStore(withStockout);
    render(<App />);

    expect(screen.getByTestId('parts-stockout-item')).toBeTruthy(); // precondition: the item actually rendered
    const nowPanel = screen.getByTestId('now-panel-slot');
    expect(nowPanel.textContent).not.toMatch(MACHINE_ID_PATTERN);
  });

  // Beta B6.4 (task-B6.4-brief.md): ContractBoard's new anchor offer card —
  // real Offer copy (offerLabel/durationFmt, same functions the regular
  // board rows already use), never a raw offer/rack id.
  it('the anchor offer card shows no machine ids', () => {
    const offer = generateAnchorOffer(SITE_PDX_1, 'G1', gameStateMidgame.meta.tick);
    const withAnchorOffer: GameState = {
      ...gameStateMidgame,
      contracts: {
        ...gameStateMidgame.contracts,
        board: { ...gameStateMidgame.contracts.board, [offer.id]: offer },
        anchorOfferState: { ...gameStateMidgame.contracts.anchorOfferState, [SITE_PDX_1]: { eligibleSinceTick: 0, offeredAtTick: gameStateMidgame.meta.tick } },
      },
    };
    createStore(withAnchorOffer);
    const { container } = render(<App />);

    expect(screen.getByTestId(`anchor-offer-${offer.id}`)).toBeTruthy(); // precondition: the card actually rendered
    expect(container.textContent).not.toMatch(MACHINE_ID_PATTERN);
  });

  // Beta B6.4: MonitoringPanel's tier-3 automation toggles — real
  // envelopeCategoryLabel copy for every contractor-escalate row, never the
  // raw EnvelopeCategory string leaking (they happen to already read as
  // plain English words, but this is graded the same as every other panel).
  it('the tier-3 automation toggles show no machine ids, with parts auto-restock and one contractor category both enabled', () => {
    const withOrchestration: GameState = {
      ...gameStateMidgame,
      verdigris: { ...gameStateMidgame.verdigris, perSite: { ...gameStateMidgame.verdigris.perSite, [SITE_PDX_1]: { tier: 3, trial: null } } },
      workforce: {
        ...gameStateMidgame.workforce,
        parts: { ...gameStateMidgame.workforce.parts, [FIXTURE_SITE_ID]: { stock: 10, pending: [], autoRestock: true, restockThreshold: 5 } },
        contractorAutoEscalate: { ...gameStateMidgame.workforce.contractorAutoEscalate, repairs: true },
      },
    };
    createStore(withOrchestration);
    const { container } = render(<App />);

    expect(screen.getByTestId('toggle-parts-auto-restock')).toBeTruthy(); // precondition: the toggles section actually rendered
    expect(container.textContent).not.toMatch(MACHINE_ID_PATTERN);
  });

  // Whole-branch review finding (item B.1/E.7): AwayReportModal.tsx
  // interpolated a raw `entry.rackId` and a raw incident-kind string
  // directly into visible JSX text — exactly the leak class this gate
  // exists to catch, but the gate itself never caught it, because
  // AwayReportModal is mounted only by the separate Boot/AppRoot wrapper
  // (App.tsx's AppRoot, main.tsx's boot()) — NOT by <App/> itself, which is
  // all every case above ever renders. Direct component render (not the
  // <App/> path) is the correct fix here, not a workaround: AppRoot's own
  // away-report state is module-level-registration-driven (App.tsx's
  // awayReportSetter), populated only by main.tsx's boot()/
  // handleVisibilityChange — neither of which this gate's <App/>-only
  // render sweep goes through, and routing a real boot() call through this
  // suite would pull in localStorage/timer/audio wiring this gate has no
  // business depending on. Rendering AwayReportModal directly, against a
  // fixture AwayReport carrying real rack-incident data (RACK_AC1_1, a real
  // rack in gameStateMidgame's own composed fixtures), is the narrowest
  // correct way to put this leak under the gate's watch permanently.
  it('the AwayReportModal (Boot-mounted, not reachable via <App/>) shows no machine ids for a report with rack incidents and saves/misses', () => {
    createStore(gameStateMidgame);
    const fixtureReport: AwayReport = {
      awaySeconds: 7_200,
      simulatedSeconds: 7_200,
      netCashDeltaCents: -50_000,
      contractsCompleted: 0,
      contractsExpired: 0,
      incidents: [
        {
          id: incidentId('incident-gate-rack-failed'),
          kind: 'rack.failed',
          siteId: SITE_PDX_1,
          refId: RACK_AC1_1,
          severity: 'breach',
          atTick: gameStateMidgame.meta.tick,
          status: 'active',
          snoozedUntil: null,
          resolvedAtTick: null,
        },
      ],
      savesAndMisses: [{ rackId: RACK_AC1_1, outcome: 'missed', responder: 'Founder' }],
      severity: 'breach',
    };

    const { container } = render(<AwayReportModal report={fixtureReport} awayState={gameStateMidgame} onClose={() => undefined} />);

    // Preconditions: the incident/save rows actually rendered (not a vacuous
    // pass from an empty list).
    expect(screen.getByTestId('away-incident-0')).toBeTruthy();
    expect(screen.getByTestId(`away-save-${RACK_AC1_1}`)).toBeTruthy();
    expect(container.textContent).not.toMatch(MACHINE_ID_PATTERN);
    // MACHINE_ID_PATTERN's id-shaped vocabulary (site-pdx/-row-\d/etc.)
    // catches the raw rackId leak (RACK_AC1_1 == 'rack-ac1-1' matches its
    // `rack-ac1` clause) but NOT a bare raw event-kind string with no
    // id-shaped substring — 'rack.failed' alone matches none of that
    // regex's clauses. Asserted directly so this case red-proofs BOTH of
    // the original finding's two leaks (raw rackId AND raw incident-kind),
    // not only the one the shared pattern happens to also catch.
    expect(container.textContent).not.toContain('rack.failed');
  });
});
