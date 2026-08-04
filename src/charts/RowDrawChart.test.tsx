import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/preact';
import { rowId } from '@core/ids';
import { RowDrawChart } from './RowDrawChart';

const destroySpy = vi.fn();
const setDataSpy = vi.fn();

// jsdom has no real canvas 2D context (verified in T6.4) — uPlot itself is
// mocked, never actually constructed against it. A `function` (not an
// arrow function) so `new uPlot(...)` in the component under test works —
// vitest's mock factories aren't constructible unless the implementation
// itself is.
vi.mock('uplot', () => ({
  default: vi.fn(function MockUPlot() {
    return { destroy: destroySpy, setData: setDataSpy, root: document.createElement('div') };
  }),
}));

const ROW = rowId('row-chart-1');

describe('RowDrawChart', () => {
  it('destroys the uPlot instance on unmount', () => {
    const { unmount } = render(<RowDrawChart rowId={ROW} points={[1, 2, 3]} limitMW={13} />);
    expect(destroySpy).not.toHaveBeenCalled();

    unmount();

    expect(destroySpy).toHaveBeenCalledTimes(1);
  });

  it('renders current and peak draw values as DOM text alongside the chart (design §6.7 text-equivalent)', () => {
    render(<RowDrawChart rowId={ROW} points={[1, 5, 3]} limitMW={13} />);

    expect(screen.getByTestId(`row-draw-current-${ROW}`).textContent).toBe('3.00');
    expect(screen.getByTestId(`row-draw-peak-${ROW}`).textContent).toBe('5.00');
  });

  it('renders 0.00/0.00 for current/peak with no data points, without crashing', () => {
    expect(() => render(<RowDrawChart rowId={ROW} points={[]} limitMW={13} />)).not.toThrow();
    expect(screen.getByTestId(`row-draw-current-${ROW}`).textContent).toBe('0.00');
    expect(screen.getByTestId(`row-draw-peak-${ROW}`).textContent).toBe('0.00');
  });
});
