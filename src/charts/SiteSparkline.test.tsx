import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/preact';
import { siteId } from '@core/ids';
import { SiteSparkline } from './SiteSparkline';

const destroySpy = vi.fn();

vi.mock('uplot', () => ({
  default: vi.fn(function MockUPlot() {
    return { destroy: destroySpy, setData: vi.fn(), root: document.createElement('div') };
  }),
}));

const SITE = siteId('site-sparkline-1');

describe('SiteSparkline', () => {
  it('destroys the uPlot instance on unmount', () => {
    const { unmount } = render(<SiteSparkline siteId={SITE} points={[10, 20, 15]} />);
    expect(destroySpy).not.toHaveBeenCalled();

    unmount();

    expect(destroySpy).toHaveBeenCalledTimes(1);
  });

  it('renders current/peak values as DOM text alongside the chart (design §6.7 text-equivalent)', () => {
    render(<SiteSparkline siteId={SITE} points={[10, 20, 15]} />);

    expect(screen.getByTestId(`site-sparkline-current-${SITE}`).textContent).toBe('15');
    expect(screen.getByTestId(`site-sparkline-peak-${SITE}`).textContent).toBe('20');
  });

  it('renders 0/0 with no points, without crashing', () => {
    expect(() => render(<SiteSparkline siteId={SITE} points={[]} />)).not.toThrow();
    expect(screen.getByTestId(`site-sparkline-current-${SITE}`).textContent).toBe('0');
    expect(screen.getByTestId(`site-sparkline-peak-${SITE}`).textContent).toBe('0');
  });
});
