/**
 * cyrb53 string hash (bryc, public domain). Produces a 53-bit unsigned
 * integer from a string with good avalanche/distribution properties.
 */
function cyrb53(str: string, seed = 0): number {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

/** Deterministic hash → [0,1). No internal state, no call-count. cyrb53-based. */
export function hashRoll(seed: string, entityId: string, purpose: string, timeIndex: number): number {
  const key = `${seed} ${entityId} ${purpose} ${String(timeIndex)}`;
  return cyrb53(key) / 2 ** 53;
}

/** Convenience: bound ctx.rng factory uses this. */
export function makeRng(seed: string, tick: number): (purpose: string, entityId: string) => number {
  return (purpose: string, entityId: string): number => hashRoll(seed, entityId, purpose, tick);
}
