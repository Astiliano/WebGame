// I5 assertion (⛔ gated) — anchor-beat window (3-star rep crossed day
// 12-15, anchor signed within a 3-day board lag, design §2). See
// tests/assertions/manifest.md for the full row.
//
// Gate reason: `anchor.sign`/`anchor.renew` (contracts.ts) are real and
// unit-tested, but per contract-deltas.md are explicitly "UI-withheld in
// alpha" — reachable via direct `apply()` in a sim, BUT the board's own
// 3-day "anchor offer surfaces" lag this specific window bakes in is a
// scripted narrative beat (design §2's trace), not a real board-generation
// mechanic: `generateHashedOffer`/`guaranteedFillableOffer` (contracts.ts)
// never generate an `anchor: true` offer (`Offer.anchor`'s own comment:
// "board never generates anchor offers in alpha UI scope"). The window
// bound can't be measured against a board event that doesn't exist.
import { describe } from 'vitest';

describe.todo('anchor-beat window (3-star rep day 12-15, anchor signed within 3-day board lag, design §2) — gated: board never generates real anchor offers in alpha, see manifest.md');
