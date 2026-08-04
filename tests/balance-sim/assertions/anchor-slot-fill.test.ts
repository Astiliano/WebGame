// I5 assertion (⛔ gated) — anchor-slot fill-within-window (board's
// guaranteed-offer floor fills the anchor slot within a bounded window,
// across seeds, 2nd/3rd sites too, design §3.7). See
// tests/assertions/manifest.md for the full row.
//
// Gate reason: same root cause as anchor-beat-window.test.ts (no real
// anchor-offer board generation — `Offer.anchor` is never set `true` by
// either board generator function) PLUS this assertion explicitly names
// 2nd/3rd sites, which need `room.build`/second-site unlock (Beta/1.0
// stubs through alpha, arch §9.1 module table).
import { describe } from 'vitest';

describe.todo('anchor-slot fill-within-window, across seeds + 2nd/3rd sites (design §3.7) — gated: no real anchor-offer board generation + multi-site is Beta/1.0, see manifest.md');
