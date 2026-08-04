// I5 assertion (⛔ gated) — tier-window-organic G2->L1 (design §8.4 round-8).
// See tests/assertions/manifest.md for the full row.
//
// Gate reason: G2/L1 unlock is reached (per the design's own bot-sim) only
// via a G1->G2 in-place swap forced by site-1 saturation, which itself
// requires G1 ownership — blocked transitively by the same G1-unreachable
// gap (manifest.md's Finding 1), and G2/L1 tier gating has the identical
// "no unlock code path" problem G1 has (confirmed by the same grep sweep:
// `AssetsState.unlockedTiers` is hardcoded to `['AC1']` for the entire life
// of any save).
import { describe } from 'vitest';

describe.todo('tier-window-organic G2->L1 (design §8.4 round-8) — transitively gated on Finding 1 (G1 unlock unreachable), see manifest.md');
