// Hand-authored realistic VerdigrisState fixture (design §3.10,
// task-T1.5-brief.md). Three sites spanning the interesting gating states:
// a starter site mid-trial at tier 0, a site that purchased EV2 (trial
// superseded), and a fully-progressed Orchestration site. Exercises every
// selector's non-default path against concrete, non-empty data.
import { siteId } from '../../ids';
import type { VerdigrisState } from '../verdigris';

export const SITE_TRIAL = siteId('site-pdx-1'); // matches topology.realistic's starter site
export const SITE_EV2 = siteId('site-den-1');
export const SITE_ORCHESTRATION = siteId('site-atl-1');

export const verdigrisRealisticFixture: VerdigrisState = {
  perSite: {
    // Starter site: never purchased anything, but mid-way through its
    // one-time Trial EV2 window — tier 0, power still visible via trial.
    [SITE_TRIAL]: { tier: 0, trial: { remainingTicks: 900 } },
    // Purchased EV2 (tier 1): power visible, warnings/automation still off.
    // The purchase superseded (nulled) whatever trial state preceded it.
    [SITE_EV2]: { tier: 1, trial: null },
    // Fully progressed to Orchestration (tier 3): every gate open.
    [SITE_ORCHESTRATION]: { tier: 3, trial: null },
  },
};
