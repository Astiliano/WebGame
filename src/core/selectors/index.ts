/**
 * Placeholder for the SelectorBag composed from core/selectors/<domain>.ts
 * (arch §1.3's selectors/index.ts barrel). F9 owns the real composition —
 * this empty-but-real interface exists only so core/domain-module.ts's
 * TickContext (F6) has something concrete to type `selectors` against
 * without a forward reference to a module that doesn't exist yet. F9
 * replaces the body of this file; it does not change TickContext's shape.
 */
export interface SelectorBag {
  readonly __placeholder?: never;
}
