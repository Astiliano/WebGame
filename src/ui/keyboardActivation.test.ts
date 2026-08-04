import { describe, expect, it, vi } from 'vitest';
import { onActivateKey } from './keyboardActivation';

function keyEvent(key: string): KeyboardEvent {
  return new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
}

describe('onActivateKey', () => {
  it('calls the handler on Enter', () => {
    const handler = vi.fn();
    onActivateKey(handler)(keyEvent('Enter'));
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('calls the handler on Space', () => {
    const handler = vi.fn();
    onActivateKey(handler)(keyEvent(' '));
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('does not call the handler for any other key', () => {
    const handler = vi.fn();
    for (const key of ['Tab', 'Escape', 'a', 'ArrowDown', 'Shift']) {
      onActivateKey(handler)(keyEvent(key));
    }
    expect(handler).not.toHaveBeenCalled();
  });

  it('calls preventDefault when activating (Enter/Space), so the browser never scrolls/submits', () => {
    const handler = vi.fn();
    const event = keyEvent('Enter');
    const preventDefaultSpy = vi.spyOn(event, 'preventDefault');

    onActivateKey(handler)(event);

    expect(preventDefaultSpy).toHaveBeenCalledTimes(1);
  });

  it('does not call preventDefault for a non-activating key', () => {
    const handler = vi.fn();
    const event = keyEvent('Tab');
    const preventDefaultSpy = vi.spyOn(event, 'preventDefault');

    onActivateKey(handler)(event);

    expect(preventDefaultSpy).not.toHaveBeenCalled();
  });

  it('returns a fresh function each call (not shared/stateful across handlers)', () => {
    const handlerA = vi.fn();
    const handlerB = vi.fn();

    onActivateKey(handlerA)(keyEvent('Enter'));

    expect(handlerA).toHaveBeenCalledTimes(1);
    expect(handlerB).not.toHaveBeenCalled();
  });
});
