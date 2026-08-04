# Round 7 — Anchor-Mechanism Findings & Binding Resolutions

Two-lens attack on §5.1 anchor-tenant premium contracts (Revision 6). Confirmed non-degenerate: "never take non-anchor contracts" bounded by the 2-rack cap. Seven findings, resolved:

1. **[HIGH] Generation obsolescence vs "top tier"** → "Top unlocked tier" gates **signing only**; existing anchors are permanently grandfathered on signing-time tier. Upgrades are voluntary via the normal migrate-with-downtime path (player's risk call).
2. **[HIGH] Reputation scope** → Reputation is **per-site**, mirroring the per-site Verdigris-tier pattern: each new site rebuilds its own rep arc (no day-one anchor on a fresh site). Top-bar chip shows the active site's rep; Fleet Command shows all sites side-by-side. §8.4 "anchor-slot fill-within-window" assertion explicitly covers second/third sites (their windows start at site opening).
3. **[HIGH] Auto-router exemption** → Threshold-independent rule: anchor contracts always require **manual signing and manual placement** — never eligible for Fleet Command auto-routing or Orchestration auto-assign, regardless of thresholds.
4. **[MED-HIGH] Offline concentration risk** → Anchor placements get elevated standing in the work-order priority bands (offline and online); new bot-sim case: single-anchor-rack failure while unstaffed must not cascade to anchor cancellation under a Signals+staffed site.
5. **[MED] Envelope floor vs late-game repair costs** → Repairs/maintenance floor indexed: `max($3k, 1× the site's current top-tier repair cost)` — scales automatically (G2 site → $9k floor, L1 site → $22k).
6. **[MED] Windfall cliff / no agency** → Anchor signing offers **two variants** (decision-shaped): *Premium* (full bonus step, tighter SLA uptime target) vs *Standard* (−0.2× bonus, standard SLA). Step bonuses retained otherwise.
7. **[LOW-MED] Geo-redundant ambiguity** → v2.0 anchors are always the **local** Inference variant; geo-redundant anchors are explicit future work.

Gate: apply to spec (Revision 7), anchor-check re-verifies, pacing verifier accounts for #6's variant spread.
