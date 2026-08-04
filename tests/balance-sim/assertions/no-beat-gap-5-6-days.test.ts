// I5 assertion (⛔ gated) — no-beat-gap >5-6 days anywhere pre-Fleet-Command
// (design §2). See tests/assertions/manifest.md for the full row.
//
// Gate reason: the full pacing-table span (day 0-36, through Fleet Command)
// needs construction (site build, room build) and network (fiber links) —
// both no-op stubs through alpha (arch §9.1 module table). Alpha's own
// reachable beats (day 0-18ish, starter site only) are too short a
// sub-span to meaningfully assert a "gap" bound against a beat list that's
// mostly Beta/1.0-only content.
import { describe } from 'vitest';

describe.todo('no-beat-gap >5-6 days anywhere pre-Fleet-Command (design §2) — gated on construction/network real domains (Beta/1.0), see manifest.md');
