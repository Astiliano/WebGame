import { describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/preact';
import { PatternPreview } from './PatternPreview';

const destroySpy = vi.fn();

vi.mock('uplot', () => ({
  default: vi.fn(function MockUPlot() {
    return { destroy: destroySpy, setData: vi.fn(), root: document.createElement('div') };
  }),
}));

describe('PatternPreview', () => {
  it('destroys the uPlot instance on unmount', () => {
    const { unmount } = render(<PatternPreview archetype="inference" maxDrawMW={1.0} />);
    expect(destroySpy).not.toHaveBeenCalled();

    unmount();

    expect(destroySpy).toHaveBeenCalledTimes(1);
  });

  it('renders current(first-step)/peak values as DOM text alongside the chart (design §6.7 text-equivalent)', () => {
    const { getByTestId } = render(<PatternPreview archetype="inference" maxDrawMW={1.0} />);

    const current = getByTestId('pattern-preview-current');
    const peak = getByTestId('pattern-preview-peak');
    expect(Number(current.textContent)).toBeGreaterThanOrEqual(0);
    expect(Number(peak.textContent)).toBeGreaterThan(0);
    expect(Number(peak.textContent)).toBeGreaterThanOrEqual(Number(current.textContent));
  });

  it('falls back to the inference curve for archetypes with no dedicated pattern (training/researchCpu — alpha scope)', () => {
    expect(() => render(<PatternPreview archetype="training" maxDrawMW={1.0} />)).not.toThrow();
  });

  it('scales peak linearly with maxDrawMW', () => {
    const { getByTestId, unmount } = render(<PatternPreview archetype="batch" maxDrawMW={1.0} />);
    const peakAt1 = Number(getByTestId('pattern-preview-peak').textContent);
    unmount();

    const { getByTestId: getByTestId2 } = render(<PatternPreview archetype="batch" maxDrawMW={2.0} />);
    const peakAt2 = Number(getByTestId2('pattern-preview-peak').textContent);

    expect(peakAt2).toBeCloseTo(peakAt1 * 2, 5);
  });
});
