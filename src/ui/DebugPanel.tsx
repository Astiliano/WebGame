// Debug panel (task-T6.7-brief.md, R4): mounts ONLY at ?debug=1. Live
// ring-buffer log viewer (level filter), a collapsed GameState JSON dump,
// and a "Download Replay Bundle" button — { seed, actions } from the
// store's opt-in action log (src/ui/store/GameStore.ts's
// enableActionLog()/getActionLog(), enabled here since DebugPanel is the
// only consumer and only ever mounts under the debug flag).
import { useEffect, useState } from 'preact/hooks';
import type { LogLevel } from '@core/log';
import { logger } from '@core/log';
import type { ReplayBundle } from './replay';
import { isDebugEnabled } from './debugFlag';
import { onActivateKey } from './keyboardActivation';
import { useGameSelector, useGameStore } from './store/GameStore';

const LEVELS: LogLevel[] = ['DEBUG', 'INFO', 'WARN', 'ERROR'];

export function DebugPanel() {
  const store = useGameStore();
  const state = useGameSelector((s) => s);
  const [levelFilter, setLevelFilter] = useState<LogLevel | 'ALL'>('ALL');

  // Enabling is idempotent (GameStore.ts) — safe to call on every render;
  // only ever reached because this component only mounts under ?debug=1.
  useEffect(() => {
    store.enableActionLog();
  }, [store]);

  if (!isDebugEnabled()) return null;

  const entries = logger.query(levelFilter === 'ALL' ? {} : { level: levelFilter });

  const downloadReplayBundle = (): void => {
    const bundle: ReplayBundle = { seed: state.meta.seed, actions: [...store.getActionLog()] };
    const blob = new Blob([JSON.stringify(bundle)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'hyperscale-replay.json';
    anchor.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section class="vg-debug-panel" aria-label="Debug panel" data-testid="debug-panel">
      <h2>Debug</h2>

      <label>
        Level filter
        <select
          data-testid="log-level-filter"
          value={levelFilter}
          onChange={(event) => {
            setLevelFilter(event.currentTarget.value as LogLevel | 'ALL');
          }}
        >
          <option value="ALL">ALL</option>
          {LEVELS.map((level) => (
            <option key={level} value={level}>
              {level}
            </option>
          ))}
        </select>
      </label>

      <ul class="vg-mono" data-testid="log-entries">
        {entries.map((entry, index) => (
          <li key={index} data-testid={`log-entry-${String(index)}`}>
            [{entry.level}] {entry.domain}: {entry.msg} (tick {entry.tick})
          </li>
        ))}
      </ul>

      <details data-testid="gamestate-dump">
        <summary>GameState JSON</summary>
        <pre class="vg-mono">{JSON.stringify(state, null, 2)}</pre>
      </details>

      <button
        type="button"
        data-testid="download-replay-bundle"
        onClick={downloadReplayBundle}
        onKeyDown={onActivateKey(downloadReplayBundle)}
      >
        Download Replay Bundle
      </button>
    </section>
  );
}
