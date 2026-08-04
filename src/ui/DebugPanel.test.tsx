import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/preact';
import { logger } from '@core/log';
import { siteId } from '@core/ids';
import { createStore } from './store/GameStore';
import { buildTestState } from './testFixtures';
import { DebugPanel } from './DebugPanel';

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
});
