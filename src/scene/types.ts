// SceneEntity (task-T6.4-brief.md, design §6.2): the pure-data output of
// buildScene() and input to render()/hitTest(). Split into its own file so
// sprite modules (src/scene/sprites/*) can depend on the shape without a
// runtime circular import against renderer.ts, which imports them.
// renderer.ts re-exports this as its public SceneEntity type per the
// frozen interface.
export interface SceneEntity {
  id: string;
  // 'construction' (task-B6.2-brief.md): the single placeholder entity
  // buildScene emits for a room whose status is 'underConstruction' — there
  // are no racks/rows/slots to draw yet (row.leaseOpen requires an 'active'
  // room), so without it an under-construction room would render as a
  // totally blank canvas.
  kind: 'rack' | 'coolingUnit' | 'row' | 'slot' | 'staff' | 'construction';
  x: number;
  y: number;
  w: number;
  h: number;
  state: 'ok' | 'warn' | 'alert' | 'offline' | 'selected' | 'dropTarget';
  progress?: number;
}
