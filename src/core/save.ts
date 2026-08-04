// Versioned saves, migration chain, retention orchestration (arch §2.7).
// `serialize`/`migrate`/`deserialize`/`exportSave`/`importSave` are pure —
// the localStorage adapter at the bottom of this file is the only impure
// code, isolated there deliberately (task-T5.3-brief.md).
import { logger } from './log';
import { DOMAIN_ORDER, modules } from './reducer';
import type { DomainKey, GameState } from './types';
import type { IncidentsState } from './domains/incidents';

export interface SaveFile<V extends number = number> {
  version: V;
  seed: string;
  state: unknown;
}

export const CURRENT_VERSION = 2;

export class SaveMigrationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SaveMigrationError';
  }
}

type Registry = typeof modules;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// arch §2.7: `serialize(state: GameState): SaveFile`. `state.state` carries
// the complete GameState verbatim (plain JSON-serializable data — no
// domain holds a Map/Set/Date/class instance); `seed` is duplicated at the
// top level so a save-file-listing UI can read it without a full
// migrate+deserialize pass.
export function serialize(state: GameState): SaveFile<typeof CURRENT_VERSION> {
  return { version: CURRENT_VERSION, seed: state.meta.seed, state };
}

function validateSaveFileShape(value: unknown): SaveFile {
  if (!isRecord(value)) throw new SaveMigrationError('save is not an object');
  const { version, seed, state } = value;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 0) {
    throw new SaveMigrationError(`invalid save version: ${JSON.stringify(version)}`);
  }
  if (typeof seed !== 'string') {
    throw new SaveMigrationError('save is missing a string seed');
  }
  if (!isRecord(state)) {
    throw new SaveMigrationError('save.state is not an object');
  }
  return { version, seed, state };
}

// Unlike reducer.ts's/catchup.ts's dispatch helpers (T5.1/T5.2), this one
// doesn't need the generic-correlation trick: `DomainModule<S>.migrations`
// (core/domain-module.ts) is typed the same regardless of S (`Record<number,
// (prev: unknown) => unknown> | undefined`), so indexing `registry[key]`
// with a plain `DomainKey`-typed key never hits the union-of-incompatible-
// signatures problem those helpers exist to avoid — there's nothing
// S-dependent here to correlate.
function domainMigration(registry: Registry, key: DomainKey, fromVersion: number): ((prev: unknown) => unknown) | undefined {
  return registry[key].migrations?.[fromVersion];
}

// arch §2.7: "save.ts itself only orchestrates: run each domain's
// applicable migration functions in DOMAIN_ORDER, then its
// retentionPolicy." economy.ts ships the first real `migrations[1]` entry
// (task-B0.2-brief.md, CURRENT_VERSION 1 -> 2); a fresh (already-current)
// save still runs this loop zero iterations and is a pure passthrough.
// `registry` is test-injectable so the chaining mechanism itself can also
// be exercised with a synthetic migration independent of any real domain's
// (task-T5.3-brief.md step 1).
export function migrate(save: SaveFile, registry: Registry = modules): SaveFile<typeof CURRENT_VERSION> {
  if (save.version > CURRENT_VERSION) {
    throw new SaveMigrationError(
      `save version ${String(save.version)} is newer than this build understands (CURRENT_VERSION ${String(CURRENT_VERSION)})`,
    );
  }
  if (!isRecord(save.state)) {
    throw new SaveMigrationError('save.state is not an object');
  }

  let rawState: Record<string, unknown> = save.state;

  for (let version = save.version; version < CURRENT_VERSION; version++) {
    const nextState: Record<string, unknown> = { ...rawState };
    for (const domain of DOMAIN_ORDER) {
      const migration = domainMigration(registry, domain, version);
      if (migration) nextState[domain] = migration(rawState[domain]);
    }
    rawState = nextState;
  }

  const meta = isRecord(rawState.meta) ? rawState.meta : {};
  const migratedState = { ...rawState, meta: { ...meta, saveVersion: CURRENT_VERSION } };

  return { version: CURRENT_VERSION, seed: save.seed, state: migratedState };
}

function validateGameStateShape(value: unknown): GameState {
  if (!isRecord(value)) throw new SaveMigrationError('save.state is not an object');
  if (!isRecord(value.meta)) throw new SaveMigrationError('save.state.meta is missing or not an object');
  for (const domain of DOMAIN_ORDER) {
    if (!isRecord(value[domain])) {
      throw new SaveMigrationError(`save.state.${domain} is missing or not an object`);
    }
  }
  // Structural presence of every required key is validated above; the
  // deep per-domain shape is each domain's own contract (types.ts), not
  // save.ts's to re-validate field-by-field.
  return value as unknown as GameState;
}

function withDomain<K extends DomainKey>(state: GameState, key: K, value: GameState[K]): GameState {
  return { ...state, [key]: value };
}

function applyDomainRetention<K extends DomainKey>(registry: Registry, key: K, state: GameState[K]): GameState[K] {
  return registry[key].retentionPolicy?.(state) ?? state;
}

// Incidents' "snoozed until next session" clearing (design §6.4 alert
// strip / task-T5.3-brief.md) isn't part of the general `DomainModule<S>`
// contract (core/domain-module.ts) — it's specific to incidents.ts's
// session-scoped snooze state. incidents.ts is still F7's stub today (no
// real reducer, no such export) — this is a duck-typed OPTIONAL hook on
// whatever module object `modules.incidents` currently is, checked here
// via an optional call: T4.4 slots the real behavior in by adding a
// `clearSessionSnoozes` property to the real `incidentsRealModule` object
// it wires into reducer.ts's `modules` registry (same own-domain
// stub->real swap allowance topology/verdigris already used, F8), and
// deserialize() picks it up automatically — save.ts needs no edit when
// that lands. Typed via `unknown` first (not `any`): `DomainModule<S>` and
// this extra-property shape don't otherwise overlap enough to cast
// directly.
interface IncidentsModuleWithSnoozeHook {
  clearSessionSnoozes?: (state: IncidentsState) => IncidentsState;
}

function clearIncidentSessionSnoozes(state: GameState, registry: Registry): GameState {
  const incidentsModule = registry.incidents as unknown as IncidentsModuleWithSnoozeHook;
  const cleared = incidentsModule.clearSessionSnoozes?.(state.incidents);
  if (cleared === undefined) return state;
  return withDomain(state, 'incidents', cleared);
}

// arch §2.7: `deserialize(save: SaveFile<typeof CURRENT_VERSION>): GameState`.
// Runs every domain's `retentionPolicy` (§5.5 rolling-window pruning, optional
// per DomainModule<S>) in DOMAIN_ORDER, then incidents' session-snooze
// clearing hook (see above). `registry` is test-injectable for the same
// reason `migrate`'s is — no domain has shipped a real `retentionPolicy`
// yet (workforce/assets/contracts/incidents' pruning is each track's own
// follow-up work; BALANCE.retention already carries the target numbers:
// workOrdersPerSite 200, eventsPerAsset 50, incidents 500, contracts 100),
// so this orchestration is exercised against injected fixtures + fake
// retentionPolicy functions in save.test.ts, not real domain behavior yet.
export function deserialize(save: SaveFile<typeof CURRENT_VERSION>, registry: Registry = modules): GameState {
  // `save.version` is statically the literal CURRENT_VERSION per this
  // function's own signature — but `importSave`'s untyped JSON entry point
  // can hand `migrate()`'s output to callers that don't honor that
  // signature (or a future bug in `migrate()` itself), so this stays a
  // real runtime guard. Widened to `number` first so TS's literal-narrowing
  // doesn't (correctly, for the typed call path, but not for the untyped
  // one) flag the comparison as unreachable.
  const actualVersion: number = save.version;
  if (actualVersion !== CURRENT_VERSION) {
    throw new SaveMigrationError(
      `deserialize expects a save already migrated to version ${String(CURRENT_VERSION)}, got ${String(actualVersion)}`,
    );
  }

  let state = validateGameStateShape(save.state);

  for (const domain of DOMAIN_ORDER) {
    state = withDomain(state, domain, applyDomainRetention(registry, domain, state[domain]));
  }

  return clearIncidentSessionSnoozes(state, registry);
}

// exportSave/importSave (task-T5.3-brief.md) — the string-boundary pair
// callers (localStorage adapter below, a future "download save file"
// button) use. importSave never throws anything but `SaveMigrationError`
// on malformed input — JSON.parse failures are caught and re-thrown typed,
// matching serialize/migrate/deserialize's own typed-error contract.
export function exportSave(state: GameState): string {
  return JSON.stringify(serialize(state));
}

export function importSave(json: string, registry: Registry = modules): GameState {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (err) {
    throw new SaveMigrationError(`malformed save JSON: ${err instanceof Error ? err.message : String(err)}`);
  }

  const save = validateSaveFileShape(parsed);
  const migrated = migrate(save, registry);
  return deserialize(migrated, registry);
}

// --- localStorage adapter — THE ONLY IMPURE CODE IN core/ -----------------
// Everything above this line is a pure function of its arguments. Below:
// direct browser-storage access, wrapped in try/catch (quota exceeded,
// privacy/incognito mode blocking storage, corrupt/foreign save content)
// so a storage failure degrades gracefully (WARN-logged via core/log.ts's
// save-excluded ring buffer, arch §5) instead of crashing app boot or a
// save-triggered autosave. `globalThis.localStorage` (not `window.`) so
// this type-checks under both the 'node' and 'ui'/jsdom vitest projects
// without a DOM-specific global assumption baked into the reference.

const STORAGE_KEY = 'hyperscale.save';

export function saveToStorage(state: GameState): boolean {
  try {
    globalThis.localStorage.setItem(STORAGE_KEY, exportSave(state));
    return true;
  } catch (err) {
    logger.warn(
      'save',
      { reason: err instanceof Error ? err.message : String(err) },
      'saveToStorage failed (quota exceeded or storage unavailable) — save not persisted',
      state.meta.tick,
    );
    return false;
  }
}

// Reset-game support (task-T6.7-brief.md's SettingsPanel): clears the
// persisted save so the next boot starts fresh. Kept here rather than
// exporting STORAGE_KEY itself — save.ts stays the ONLY code that knows
// the literal storage key, per this file's own header contract.
export function clearStorage(): void {
  try {
    globalThis.localStorage.removeItem(STORAGE_KEY);
  } catch (err) {
    logger.warn(
      'save',
      { reason: err instanceof Error ? err.message : String(err) },
      'clearStorage failed (storage unavailable) — nothing to clear or already inaccessible',
      0,
    );
  }
}

// "Last seen" wall-clock marker (task-I3-brief.md, boot §3.2 catch-up):
// a sibling localStorage key, NOT an addition to SaveFile itself —
// SaveFile's shape is validated field-by-field on the way in
// (validateSaveFileShape) and round-tripped through migrate()/deserialize()
// by explicit destructuring, so an extra field tacked onto the object
// written to storage would just be silently dropped on the next load,
// not actually persisted; extending the migration chain to carry a new
// top-level SaveFile field for one boot-glue timestamp was judged more
// invasive than this brief's own documented fallback. Written on every
// save-equivalent moment (autosave interval, backgrounding via
// visibilitychange/pagehide) — main.tsx's boot() computes the offline
// wall-clock delta by reading this back against the current time.
const LAST_SEEN_KEY = 'hyperscale.lastSeen';

export function recordLastSeen(nowMs: number): void {
  try {
    globalThis.localStorage.setItem(LAST_SEEN_KEY, String(nowMs));
  } catch (err) {
    logger.warn(
      'save',
      { reason: err instanceof Error ? err.message : String(err) },
      'recordLastSeen failed (quota exceeded or storage unavailable) — offline catch-up on next boot will see no prior timestamp',
      0,
    );
  }
}

// Returns null when nothing was ever recorded (first-ever boot) or the
// stored value isn't a finite number (corrupt/foreign value) — callers
// treat both the same way: no offline delta to catch up.
export function readLastSeenMs(): number | null {
  try {
    const raw = globalThis.localStorage.getItem(LAST_SEEN_KEY);
    if (raw === null) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : null;
  } catch (err) {
    logger.warn(
      'save',
      { reason: err instanceof Error ? err.message : String(err) },
      'readLastSeenMs failed (storage unavailable or privacy mode) — treating as no prior session',
      0,
    );
    return null;
  }
}

export function loadFromStorage(registry: Registry = modules): GameState | null {
  try {
    const json = globalThis.localStorage.getItem(STORAGE_KEY);
    if (json === null) return null;
    return importSave(json, registry);
  } catch (err) {
    logger.warn(
      'save',
      { reason: err instanceof Error ? err.message : String(err) },
      'loadFromStorage failed (storage unavailable, privacy mode, or corrupt save) — starting fresh',
      0,
    );
    return null;
  }
}

