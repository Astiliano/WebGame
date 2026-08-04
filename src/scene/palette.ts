// Canvas fillStyle/strokeStyle need literal color strings — a 2D context
// has no var(--x) indirection, and render() is deliberately DOM-free/pure
// (testable against a plain mock ctx, design §6.2), so these can't be read
// via getComputedStyle() either. These literals mirror src/ui/tokens.css's
// brand tokens exactly; palette.test.ts parses tokens.css and asserts they
// stay in sync so the two can't silently drift apart.
export const SCENE_COLORS = {
  teal: '#0fc8c3',
  alert: '#d946ef',
  financial: '#f5a623',
  surface1: '#18181b',
  surface2: '#27272a',
  border: '#3f3f46',
} as const;
