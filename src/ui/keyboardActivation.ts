// Explicit keyboard-activation helper (task-T6.5-brief.md, design §6.1's
// accessibility floor). Native <button> elements fire a click on Enter/
// Space in real browsers via UA behavior — but jsdom does NOT synthesize
// that translation on a plain fireEvent.keyDown (verified empirically),
// and this repo has no @testing-library/user-event dependency to emulate
// it. Every actionable control in RoomTable/ContractBoard pairs
// onClick={handler} with onKeyDown={onActivateKey(handler)} so the
// keyboard path is real and independently testable via fireEvent.keyDown,
// not an assumption about browser/jsdom native behavior.
export function onActivateKey(handler: () => void): (event: KeyboardEvent) => void {
  return (event: KeyboardEvent) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    handler();
  };
}
