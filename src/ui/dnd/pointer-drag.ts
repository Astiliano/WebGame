// Framework-agnostic pointer-drag gesture recognizer (design §6.3): an 8px
// (default) movement threshold before a drag "starts" (so a plain click
// never fires onStart/onMove), and ESC or right-click cancels an
// in-progress drag. Knows nothing about canvas, hit-testing, or entities —
// callers (RoomScene) layer coordinate conversion/hit-testing on top of
// the raw client-coordinate points this emits.
export interface DragPoint {
  clientX: number;
  clientY: number;
}

export interface DragOptions {
  threshold?: number;
  onStart(point: DragPoint): void;
  onMove(point: DragPoint): void;
  onDrop(point: DragPoint): void;
  onCancel(): void;
}

export function attachDrag(el: HTMLElement, opts: DragOptions): () => void {
  const threshold = opts.threshold ?? 8;

  // `active`: a pointer is down, gesture may or may not have crossed the
  // threshold yet. `dragging`: threshold crossed, onStart has fired.
  let active = false;
  let dragging = false;
  let pointerId: number | null = null;
  let startX = 0;
  let startY = 0;

  function toPoint(event: PointerEvent): DragPoint {
    return { clientX: event.clientX, clientY: event.clientY };
  }

  function distanceFromStart(event: PointerEvent): number {
    return Math.hypot(event.clientX - startX, event.clientY - startY);
  }

  function detach(): void {
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('contextmenu', onContextMenu);
  }

  function reset(): void {
    active = false;
    dragging = false;
    pointerId = null;
    detach();
  }

  function cancelIfDragging(): void {
    const wasDragging = dragging;
    reset();
    if (wasDragging) opts.onCancel();
  }

  function onPointerMove(event: PointerEvent): void {
    if (!active || event.pointerId !== pointerId) return;

    if (!dragging) {
      if (distanceFromStart(event) < threshold) return;
      dragging = true;
      opts.onStart(toPoint(event));
      return;
    }

    opts.onMove(toPoint(event));
  }

  function onPointerUp(event: PointerEvent): void {
    if (!active || event.pointerId !== pointerId) return;
    const wasDragging = dragging;
    const point = toPoint(event);
    reset();
    if (wasDragging) opts.onDrop(point);
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (event.key !== 'Escape') return;
    cancelIfDragging();
  }

  function onContextMenu(event: MouseEvent): void {
    if (!active) return;
    event.preventDefault();
    cancelIfDragging();
  }

  function onPointerDown(event: PointerEvent): void {
    if (event.button !== 0) return; // only the primary button starts a drag gesture
    // No el.setPointerCapture(event.pointerId) here — deliberately.
    // pointermove/pointerup are listened for on `window`, not `el`, so the
    // gesture keeps tracking the pointer even after it leaves `el`'s
    // bounds without needing capture at all.
    active = true;
    dragging = false;
    pointerId = event.pointerId;
    startX = event.clientX;
    startY = event.clientY;
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('contextmenu', onContextMenu);
  }

  el.addEventListener('pointerdown', onPointerDown);

  return () => {
    el.removeEventListener('pointerdown', onPointerDown);
    detach();
  };
}
