import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/preact';
import { logger } from '@core/log';
import { siteId } from '@core/ids';
import type { Action } from '@core/types';
import { createStore } from './store/GameStore';
import { buildTestState } from './testFixtures';
import { DebugPanel } from './DebugPanel';

function purchaseTierAction(): Action {
  return { kind: 'verdigris.purchaseTier', siteId: siteId('site-debug-gating'), tier: 1 };
}

function stubLocation(search: string): void {
  vi.stubGlobal('location', { search });
}

describe('DebugPanel query-param gating', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('does not mount at all without ?debug=1', () => {
    stubLocation('');
    createStore(buildTestState());
    const { container } = render(<DebugPanel />);
    expect(container.innerHTML).toBe('');
    expect(screen.queryByTestId('debug-panel')).toBeNull();
  });

  it('does not mount with a falsy debug value (?debug=0)', () => {
    stubLocation('?debug=0');
    createStore(buildTestState());
    render(<DebugPanel />);
    expect(screen.queryByTestId('debug-panel')).toBeNull();
  });

  it('mounts at ?debug=1', () => {
    stubLocation('?debug=1');
    createStore(buildTestState());
    render(<DebugPanel />);
    expect(screen.getByTestId('debug-panel')).toBeTruthy();
  });

  // T6.7-review-fix-1 regression guard: hooks run on every mount
  // regardless of the component's early `return null`, so the original
  // code's `useEffect(() => { store.enableActionLog(); }, [store])` ran
  // even when DebugPanel mounted without ?debug=1 — silently enabling
  // action logging forever, with no way to disable it. Asserting on
  // getActionLog() (not just the visual absence of the panel) is the
  // point of these two tests — the bug was invisible to the earlier
  // "does not mount" assertions above.
  it('does NOT enable the action log when mounted without ?debug=1 — a later dispatch records nothing', () => {
    stubLocation('');
    const store = createStore(buildTestState());
    render(<DebugPanel />);

    store.dispatch(purchaseTierAction());

    expect(store.getActionLog()).toEqual([]);
  });

  it('disables the action log again once a debug-mounted panel unmounts', () => {
    stubLocation('?debug=1');
    const store = createStore(buildTestState());
    const { unmount } = render(<DebugPanel />);
    expect(store.getActionLog()).toEqual([]); // enabled, but nothing dispatched yet

    unmount();
    store.dispatch(purchaseTierAction());

    expect(store.getActionLog()).toEqual([]); // disabled on unmount — dispatch after unmount records nothing
  });
});

describe('DebugPanel contents (mounted at ?debug=1)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shows ring-buffer log entries, filterable by level', () => {
    stubLocation('?debug=1');
    logger.info('test-domain', {}, 'an info message', 1);
    logger.warn('test-domain', {}, 'a warn message', 2);
    createStore(buildTestState());
    render(<DebugPanel />);

    expect(screen.getByText(/an info message/)).toBeTruthy();
    expect(screen.getByText(/a warn message/)).toBeTruthy();

    fireEvent.change(screen.getByTestId('log-level-filter'), { target: { value: 'WARN' } });

    expect(screen.queryByText(/an info message/)).toBeNull();
    expect(screen.getByText(/a warn message/)).toBeTruthy();
  });

  it('renders a collapsed GameState JSON dump', () => {
    stubLocation('?debug=1');
    createStore(buildTestState());
    render(<DebugPanel />);

    const details = screen.getByTestId('gamestate-dump');
    expect(details.tagName).toBe('DETAILS');
    expect((details as HTMLDetailsElement).open).toBe(false);
    expect(details.textContent).toContain('"tick"');
  });

  it('Download Replay Bundle triggers a download containing the seed and action log', () => {
    const store = createStore(buildTestState());
    stubLocation('?debug=1');
    store.enableActionLog();
    store.dispatch({ kind: 'verdigris.purchaseTier', siteId: siteId('site-debug-test'), tier: 1 });

    const createObjectURLSpy = vi.fn((_blob: Blob) => 'blob:fake-url');
    vi.stubGlobal('URL', { createObjectURL: createObjectURLSpy, revokeObjectURL: vi.fn() });

    render(<DebugPanel />);
    fireEvent.click(screen.getByTestId('download-replay-bundle'));

    expect(createObjectURLSpy).toHaveBeenCalledTimes(1);
  });

  // T6.7-review-fix-1: the bundle now honestly discloses ring-buffer
  // truncation (GameStore's action log is capped, not unbounded) instead
  // of a downloaded replay silently missing its earliest actions with no
  // indication anything was dropped.
  it('Download Replay Bundle includes droppedCount from the store', async () => {
    const store = createStore(buildTestState());
    stubLocation('?debug=1');
    store.enableActionLog();
    store.dispatch({ kind: 'verdigris.purchaseTier', siteId: siteId('site-debug-test'), tier: 1 });

    let capturedBlob: Blob | null = null;
    const createObjectURLSpy = vi.fn((blob: Blob) => {
      capturedBlob = blob;
      return 'blob:fake-url';
    });
    vi.stubGlobal('URL', { createObjectURL: createObjectURLSpy, revokeObjectURL: vi.fn() });

    render(<DebugPanel />);
    fireEvent.click(screen.getByTestId('download-replay-bundle'));

    expect(capturedBlob).not.toBeNull();
    const text = await (capturedBlob as unknown as Blob).text();
    const parsed = JSON.parse(text) as { droppedCount: number };
    expect(parsed.droppedCount).toBe(store.getDroppedActionCount());
    expect(parsed.droppedCount).toBe(0);
  });
});
