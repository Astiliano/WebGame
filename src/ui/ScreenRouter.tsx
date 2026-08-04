// Center stage (design §6.1): swaps between views of the same room. Scene
// (canvas2d digital twin, task T6.3) and Table (the accessibility floor —
// every Scene action must also be reachable here, task T6.5) are the two
// alpha views; MapView/FleetCommandPanel are later center-stage states
// (post-alpha). `roomId === null` (no room selected/exists yet — e.g. a
// save with no topology at all) renders neither pane rather than crashing
// RoomScene/RoomTable against a nonexistent room.
import { useState } from 'preact/hooks';
import type { RoomId } from '@core/ids';
import { onActivateKey } from './keyboardActivation';
import { playUiClick } from '@audio/sfx';
import { RoomScene } from './RoomScene';
import { RoomTable } from './RoomTable';

type StageView = 'scene' | 'table';

export function ScreenRouter({ roomId }: { roomId: RoomId | null }) {
  const [view, setView] = useState<StageView>('scene');

  const selectScene = (): void => {
    playUiClick();
    setView('scene');
  };
  const selectTable = (): void => {
    playUiClick();
    setView('table');
  };

  return (
    <section class="vg-stage" aria-label="Center stage">
      <div class="vg-stage-toggle" role="tablist" aria-label="Stage view">
        <button type="button" role="tab" aria-selected={view === 'scene'} onClick={selectScene} onKeyDown={onActivateKey(selectScene)}>
          Scene
        </button>
        <button type="button" role="tab" aria-selected={view === 'table'} onClick={selectTable} onKeyDown={onActivateKey(selectTable)}>
          Table
        </button>
      </div>
      {roomId === null ? null : view === 'scene' ? (
        <div class="vg-stage-pane" data-testid="scene-view">
          <RoomScene roomId={roomId} />
        </div>
      ) : (
        <div class="vg-stage-pane" data-testid="table-view">
          <RoomTable roomId={roomId} />
        </div>
      )}
    </section>
  );
}
