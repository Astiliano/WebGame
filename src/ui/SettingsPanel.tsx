// Settings panel (task-T6.7-brief.md): debug flag display, export/import
// save, and a destructive reset-game action gated behind an explicit
// confirm step (a custom two-click confirm, not window.confirm() — more
// testable and consistent with this app's own dialog styling, no native
// browser chrome).
import { useState } from 'preact/hooks';
import { SaveMigrationError, clearStorage, exportSave, importSave } from '@core/save';
import { playError } from '@audio/sfx';
import { onActivateKey } from './keyboardActivation';
import { isDebugEnabled } from './debugFlag';
import { useGameStore } from './store/GameStore';

export function SettingsPanel() {
  const store = useGameStore();
  const [importError, setImportError] = useState<string | null>(null);
  const [confirmingReset, setConfirmingReset] = useState(false);

  const exportSaveFile = (): void => {
    const json = exportSave(store.getState());
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'hyperscale-save.json';
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const handleImportFile = (event: Event): void => {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;

    file
      .text()
      .then((text) => {
        const newState = importSave(text);
        store.replaceState(newState);
        setImportError(null);
      })
      .catch((err: unknown) => {
        playError(); // I3 SFX wiring (contract-deltas.md): error cue on a rejected import
        setImportError(err instanceof SaveMigrationError ? err.message : 'Import failed: could not read the selected file');
      });
  };

  const startReset = (): void => {
    setConfirmingReset(true);
  };
  const cancelReset = (): void => {
    setConfirmingReset(false);
  };
  const confirmReset = (): void => {
    clearStorage();
    setConfirmingReset(false);
    window.location.reload();
  };

  return (
    <section class="vg-settings-panel" aria-label="Settings">
      <h2>Settings</h2>

      <p>
        Debug mode: <span data-testid="debug-flag-status">{isDebugEnabled() ? 'on' : 'off'}</span>
      </p>

      <div class="vg-settings-save">
        <button type="button" class="vg-btn" data-testid="export-save" onClick={exportSaveFile} onKeyDown={onActivateKey(exportSaveFile)}>
          Export Save
        </button>

        <label>
          Import Save
          <input type="file" accept="application/json" data-testid="import-save-input" onChange={handleImportFile} />
        </label>
        {importError !== null && (
          <p class="vg-state-alert" role="alert" data-testid="import-error">
            {importError}
          </p>
        )}
      </div>

      <div class="vg-settings-reset">
        {!confirmingReset ? (
          <button type="button" class="vg-btn" data-testid="reset-game" onClick={startReset} onKeyDown={onActivateKey(startReset)}>
            Reset Game
          </button>
        ) : (
          <div role="alertdialog" aria-label="Confirm reset">
            <p>This deletes your save and cannot be undone. Are you sure?</p>
            <button type="button" class="vg-btn" data-testid="reset-game-confirm" onClick={confirmReset} onKeyDown={onActivateKey(confirmReset)}>
              Confirm Reset
            </button>
            <button type="button" class="vg-btn" data-testid="reset-game-cancel" onClick={cancelReset} onKeyDown={onActivateKey(cancelReset)}>
              Cancel
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
