import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/preact';
import type { Rack } from '@core/domains/assets';
import { rackId, slotId } from '@core/ids';
import { RackCard } from './RackCard';

function makeRack(overrides: Partial<Rack> = {}): Rack {
  return {
    id: rackId('rack-1'),
    tier: 'AC1',
    condition: 92,
    ageTicks: 0,
    purchaseCents: 800_000,
    purchasedAtTick: 0,
    location: { kind: 'slot', slotId: slotId('slot-1') },
    online: true,
    scheduledFailure: null,
    history: [],
    ...overrides,
  };
}

describe('RackCard', () => {
  it('renders a healthy (ok) online rack', () => {
    render(<RackCard rack={makeRack({ condition: 92 })} signalsEnabled={false} />);

    expect(screen.getByTestId('rack-card-state').className).toContain('vg-state-ok');
    expect(screen.getByTestId('rack-card-condition').textContent).toBe('92%');
    expect(screen.getByTestId('rack-card-condition').className).toContain('vg-mono');
  });

  it('renders a hazardous (warn) rack below the condition knee', () => {
    render(<RackCard rack={makeRack({ condition: 40 })} signalsEnabled={false} />);
    expect(screen.getByTestId('rack-card-state').className).toContain('vg-state-warn');
  });

  it('renders an offline rack', () => {
    render(<RackCard rack={makeRack({ online: false })} signalsEnabled={false} />);
    expect(screen.getByTestId('rack-card-state').className).toContain('vg-state-offline');
    expect(screen.getByText('Offline')).toBeTruthy();
  });

  it('shows the Signals scheduled-failure badge only when signalsEnabled is true', () => {
    const rack = makeRack({ scheduledFailure: { dueTick: 5_000, warnAtTick: 4_500 } });

    const withoutSignals = render(<RackCard rack={rack} signalsEnabled={false} />);
    expect(withoutSignals.queryByTestId('rack-card-signals-badge')).toBeNull();
    withoutSignals.unmount();

    render(<RackCard rack={rack} signalsEnabled={true} />);
    expect(screen.getByTestId('rack-card-signals-badge')).toBeTruthy();
    expect(screen.getByTestId('rack-card-state').className).toContain('vg-state-alert');
  });

  it('never shows the Signals badge when there is no scheduled failure, even with signalsEnabled true', () => {
    render(<RackCard rack={makeRack({ scheduledFailure: null })} signalsEnabled={true} />);
    expect(screen.queryByTestId('rack-card-signals-badge')).toBeNull();
  });
});
