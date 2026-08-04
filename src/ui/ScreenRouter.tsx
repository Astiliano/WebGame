// Center stage (design §6.1): swaps between views of the same room. Scene
// (canvas2d digital twin, task T6.3+) and Table (the accessibility floor —
// every Scene action must also be reachable here) are the two alpha views;
// MapView/FleetCommandPanel are later center-stage states (post-alpha).
// Both panes are placeholder content for this task — T6.3/T6.4 replace
// them with the real renderer/table.
import { useState } from 'preact/hooks';

type StageView = 'scene' | 'table';

export function ScreenRouter() {
  const [view, setView] = useState<StageView>('scene');

  return (
    <section class="vg-stage" aria-label="Center stage">
      <div class="vg-stage-toggle" role="tablist" aria-label="Stage view">
        <button
          type="button"
          role="tab"
          aria-selected={view === 'scene'}
          onClick={() => {
            setView('scene');
          }}
        >
          Scene
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={view === 'table'}
          onClick={() => {
            setView('table');
          }}
        >
          Table
        </button>
      </div>
      {view === 'scene' ? (
        <div class="vg-stage-pane" data-testid="scene-view">
          {/* Scene renderer (task T6.3): hand-rolled canvas2d digital twin. */}
        </div>
      ) : (
        <div class="vg-stage-pane" data-testid="table-view">
          {/* Table view (task T6.4): dense data table, the accessibility floor. */}
        </div>
      )}
    </section>
  );
}
