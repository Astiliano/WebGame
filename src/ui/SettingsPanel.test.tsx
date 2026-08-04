import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/preact';
import { exportSave } from '@core/save';
import * as sfx from '@audio/sfx';
import { createStore } from './store/GameStore';
import { buildTestState } from './testFixtures';
import { SettingsPanel } from './SettingsPanel';

function fakeStorage(): { getItem: (k: string) => string | null; setItem: (k: string, v: string) => void; removeItem: (k: string) => void } {
  const store = new Map<string, string>();
  return {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => {
      store.set(k, v);
    },
    removeItem: (k) => {
      store.delete(k);
    },
  };
}

describe('SettingsPanel', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('shows the debug flag as off by default', () => {
    createStore(buildTestState());
    render(<SettingsPanel />);
    expect(screen.getByTestId('debug-flag-status').textContent).toBe('off');
  });

  it('triggers an export-save download when Export Save is clicked', () => {
    const state = buildTestState();
    createStore(state);
    const createObjectURLSpy = vi.fn((_blob: Blob) => 'blob:fake-url');
    vi.stubGlobal('URL', { ...URL, createObjectURL: createObjectURLSpy, revokeObjectURL: vi.fn() });

    render(<SettingsPanel />);
    fireEvent.click(screen.getByTestId('export-save'));

    expect(createObjectURLSpy).toHaveBeenCalledTimes(1);
    const [blob] = createObjectURLSpy.mock.calls[0] ?? [];
    expect(blob?.type).toBe('application/json');
  });

  it('imports a valid save file and replaces store state', async () => {
    const state = buildTestState();
    state.meta.tick = 4_242;
    const store = createStore(buildTestState());
    render(<SettingsPanel />);

    const json = exportSave(state);
    const file = new File([json], 'save.json', { type: 'application/json' });
    const input = screen.getByTestId<HTMLInputElement>('import-save-input');

    Object.defineProperty(input, 'files', { value: [file] });
    fireEvent.change(input);

    await vi.waitFor(() => {
      expect(store.getState().meta.tick).toBe(4_242);
    });
  });

  it('shows an error toast for a malformed save file instead of crashing', async () => {
    createStore(buildTestState());
    render(<SettingsPanel />);

    const file = new File(['not valid json{{{'], 'save.json', { type: 'application/json' });
    const input = screen.getByTestId<HTMLInputElement>('import-save-input');
    Object.defineProperty(input, 'files', { value: [file] });
    fireEvent.change(input);

    await vi.waitFor(() => {
      expect(screen.getByTestId('import-error')).toBeTruthy();
    });
  });

  it('plays the error SFX cue on a rejected import (I3 SFX wiring)', async () => {
    const playErrorSpy = vi.spyOn(sfx, 'playError');
    createStore(buildTestState());
    render(<SettingsPanel />);

    const file = new File(['not valid json{{{'], 'save.json', { type: 'application/json' });
    const input = screen.getByTestId<HTMLInputElement>('import-save-input');
    Object.defineProperty(input, 'files', { value: [file] });
    fireEvent.change(input);

    await vi.waitFor(() => {
      expect(playErrorSpy).toHaveBeenCalledTimes(1);
    });
  });

  it('Reset Game requires confirmation before clearing storage and reloading', () => {
    vi.stubGlobal('localStorage', fakeStorage());
    const reloadSpy = vi.fn();
    vi.stubGlobal('location', { reload: reloadSpy });
    globalThis.localStorage.setItem('hyperscale.save', '{"fake":"save"}');

    createStore(buildTestState());
    render(<SettingsPanel />);

    fireEvent.click(screen.getByTestId('reset-game'));
    // Destructive action requires an explicit confirm step — not yet reloaded.
    expect(reloadSpy).not.toHaveBeenCalled();
    expect(globalThis.localStorage.getItem('hyperscale.save')).not.toBeNull();

    fireEvent.click(screen.getByTestId('reset-game-confirm'));

    expect(globalThis.localStorage.getItem('hyperscale.save')).toBeNull();
    expect(reloadSpy).toHaveBeenCalledTimes(1);
  });

  it('Reset Game cancel leaves storage untouched', () => {
    vi.stubGlobal('localStorage', fakeStorage());
    globalThis.localStorage.setItem('hyperscale.save', '{"fake":"save"}');
    createStore(buildTestState());
    render(<SettingsPanel />);

    fireEvent.click(screen.getByTestId('reset-game'));
    fireEvent.click(screen.getByTestId('reset-game-cancel'));

    expect(globalThis.localStorage.getItem('hyperscale.save')).not.toBeNull();
    expect(screen.queryByTestId('reset-game-confirm')).toBeNull();
  });
});
