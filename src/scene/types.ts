// SceneEntity (task-T6.4-brief.md, design §6.2): the pure-data output of
// buildScene() and input to render()/hitTest(). Split into its own file so
// sprite modules (src/scene/sprites/*) can depend on the shape without a
// runtime circular import against renderer.ts, which imports them.
// renderer.ts re-exports this as its public SceneEntity type per the
// frozen interface.
export interface SceneEntity {
  id: string;
  kind: 'rack' | 'coolingUnit' | 'row' | 'slot' | 'staff';
  x: number;
  y: number;
  w: number;
  h: number;
  state: 'ok' | 'warn' | 'alert' | 'offline' | 'selected' | 'dropTarget';
  progress?: number;
}
