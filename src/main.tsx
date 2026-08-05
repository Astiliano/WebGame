// Boot sequence (arch §1.5, design §3.2, task-I3-brief.md): loadFromStorage()
// → found ? (already migrated+deserialized by loadFromStorage itself,
// core/save.ts) : fresh initialGameState(seed = crypto.randomUUID()) →
// catchUp(state, wallClockDelta) → AwayReportModal if awaySeconds > 60 →
// createStore → mount <AppRoot/> → startLoop → arm SFX + subscribeSfx →
// autosave every BALANCE.autosaveIntervalSeconds + on visibilitychange/
// pagehide; visibilitychange hidden→visible routes through the SAME
// catch-up path (design §3.2), not a separate mechanism.
//
// `boot()` is exported and takes an explicit root element (+ optional
// injectable overrides) specifically so it's testable end-to-end
// (src/ui/boot.test.tsx) without relying on this module's own
// import-time side effect — the guarded call at the bottom only fires
// when a real `#app` element exists (index.html), which a test's fresh
// jsdom document won't have unless it creates one and calls boot()
// directly.
//
// Offline wall-clock delta: NOT stored on SaveFile itself (save.ts's
// migrate()/deserialize() round-trip only carries fields it explicitly
// knows about — an ad-hoc extra field would be silently dropped, and
// extending the migration chain for one boot-glue timestamp was judged
// more invasive than this brief's own documented fallback). Instead a
// sibling localStorage key (core/save.ts's recordLastSeen/readLastSeenMs,
// 'hyperscale.lastSeen') is written on every save-equivalent moment.
import { render } from 'preact';
import { BALANCE } from '@core/balance';
import { catchUp } from '@core/catchup';
import { initialGameState } from '@core/new-game';
import { loadFromStorage, readLastSeenMs, recordLastSeen, saveToStorage } from '@core/save';
import { armOnFirstGesture, subscribeSfx } from '@audio/sfx';
import { AppRoot, showAwayReport } from '@ui/App';
import { createStore } from '@ui/store/GameStore';
import type { GameStore } from '@ui/store/GameStore';
import { startLoop } from '@ui/store/loop';
import '@ui/tokens.css';

// design §6.5 / boot brief: "AwayReportModal if awaySeconds > 60".
const AWAY_REPORT_THRESHOLD_SECONDS = 60;

export interface BootOptions {
  nowMs?: () => number; // wall-clock ms (Date.now()) — offline-delta + lastSeen bookkeeping
  loopNow?: () => number; // passed through to startLoop (performance.now()-equivalent)
  autosaveIntervalMs?: number;
  newGameSeed?: () => string; // crypto.randomUUID() by default
}

// Returns the created store alongside stop() — deliberate, not just an
// implementation convenience: it's what makes boot() testable end-to-end
// (src/ui/boot.test.tsx asserts on post-boot/post-catch-up game state
// directly, which isn't otherwise observable from outside — the rendered
// DOM alone doesn't surface things like the Verdigris trial grant or the
// exact tick count) and is a reasonable thing to expose in general (e.g.
// a future devtools hook).
export function boot(root: HTMLElement, options: BootOptions = {}): { store: GameStore; stop(): void } {
  const nowMs = options.nowMs ?? (() => Date.now());
  const autosaveIntervalMs = options.autosaveIntervalMs ?? BALANCE.autosaveIntervalSeconds * 1000;
  const newGameSeed = options.newGameSeed ?? (() => crypto.randomUUID());

  const stored = loadFromStorage();
  const lastSeenMs = readLastSeenMs();
  // No prior lastSeen (first-ever boot, or a save imported/restored from
  // outside this browser's own storage) — 0 elapsed, not a crash or a
  // fabricated number; catchUp(state, 0) is a documented no-op.
  const wallClockDeltaSeconds = lastSeenMs === null ? 0 : Math.max(0, Math.floor((nowMs() - lastSeenMs) / 1000));

  const freshState = stored ?? initialGameState(newGameSeed());
  const { state: caughtUpState, report } = catchUp(freshState, wallClockDeltaSeconds);

  // Persist the post-catch-up baseline immediately — every subsequent
  // "last seen" delta (next boot, or a visibilitychange while this
  // session is still open) measures from here, not from a stale
  // pre-catch-up moment.
  saveToStorage(caughtUpState);
  recordLastSeen(nowMs());

  const store = createStore(caughtUpState);

  render(
    <AppRoot initialAwayReport={report.awaySeconds > AWAY_REPORT_THRESHOLD_SECONDS ? { report, state: caughtUpState } : null} />,
    root,
  );

  const loopHandle = startLoop(store, options.loopNow);
  const detachGesture = armOnFirstGesture();
  const unsubscribeSfx = subscribeSfx(store);

  const autosaveHandle = setInterval(() => {
    saveToStorage(store.getState());
    recordLastSeen(nowMs());
  }, autosaveIntervalMs);

  // visibilitychange hidden->visible routes through the SAME catch-up path
  // page load uses (design §3.2) — the elapsed delta is however long the
  // tab was actually backgrounded, read back from the lastSeen marker this
  // same handler (and autosave) keeps refreshing. hidden: save + stamp
  // lastSeen immediately, in case the tab is closed/killed while
  // backgrounded rather than ever becoming visible again.
  //
  // Whole-branch review fix-wave item: this used to discard catchUp()'s
  // `report`, so an already-open tab fast-forwarded state on return with NO
  // away report — only a full reload (boot()'s own `report` above) ever
  // showed the modal. Same >60s threshold as boot, routed to the already-
  // mounted AppRoot via showAwayReport() (App.tsx) instead of a render prop,
  // since this handler has no render() call of its own to pass one through.
  const handleVisibilityChange = (): void => {
    if (document.visibilityState === 'visible') {
      const lastSeen = readLastSeenMs();
      if (lastSeen !== null) {
        const deltaSeconds = Math.max(0, Math.floor((nowMs() - lastSeen) / 1000));
        const { state: next, report } = catchUp(store.getState(), deltaSeconds);
        store.replaceState(next);
        if (report.awaySeconds > AWAY_REPORT_THRESHOLD_SECONDS) {
          showAwayReport({ report, state: next });
        }
      }
      recordLastSeen(nowMs());
      return;
    }
    saveToStorage(store.getState());
    recordLastSeen(nowMs());
  };
  document.addEventListener('visibilitychange', handleVisibilityChange);

  // pagehide: the last reliable "about to actually go away" signal
  // (fires on tab close/navigation, unlike visibilitychange alone on some
  // platforms) — same save + stamp as backgrounding.
  const handlePageHide = (): void => {
    saveToStorage(store.getState());
    recordLastSeen(nowMs());
  };
  window.addEventListener('pagehide', handlePageHide);

  return {
    store,
    stop(): void {
      loopHandle.stop();
      clearInterval(autosaveHandle);
      detachGesture();
      unsubscribeSfx();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
    },
  };
}

const rootElement = document.getElementById('app');
if (rootElement !== null) {
  boot(rootElement);
}
