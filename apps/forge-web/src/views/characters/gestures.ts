import { pinchZoomFactor, wheelZoomFactor, type EngineHandle } from '@eco/engine';

/** Ce qu'un geste sur le visage fait. Les distances sont en pixels depuis le premier contact. */
export interface FacePull {
  /** Un doigt se pose : vrai s'il a attrapé une partie du visage (sinon, il fait tourner la vue). */
  start(x: number, y: number): boolean;
  pull(dx: number, dy: number): void;
  /** Fini ; `undo` : un deuxième doigt arrive, c'était pour zoomer. */
  end(undo: boolean): void;
}

/**
 * Un doigt sur le visage le modèle ; à côté, il fait tourner la vue ; deux doigts zooment. La souris fait pareil, avec
 * la molette pour zoomer. Renvoie la fonction qui retire ces gestes.
 */
export function attachFaceGestures(engine: Pick<EngineHandle, 'orbit' | 'zoom'>, target: HTMLElement, face: FacePull): () => void {
  const pointers = new Map<number, { x: number; y: number }>();
  let pulling: { id: number; x: number; y: number } | null = null;
  const spread = () => {
    const [a, b] = [...pointers.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };
  const down = (e: PointerEvent) => {
    if (e.button > 0) return;
    if (pulling) {
      pulling = null;
      face.end(true);
    } else if (pointers.size === 0) {
      const box = target.getBoundingClientRect();
      if (face.start(((e.clientX - box.left) / box.width) * 2 - 1, 1 - ((e.clientY - box.top) / box.height) * 2)) pulling = { id: e.pointerId, x: e.clientX, y: e.clientY };
    }
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    target.setPointerCapture?.(e.pointerId);
  };
  const move = (e: PointerEvent) => {
    const last = pointers.get(e.pointerId);
    if (!last) return;
    const before = spread();
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pulling) {
      if (pulling.id === e.pointerId) face.pull(e.clientX - pulling.x, e.clientY - pulling.y);
    } else if (pointers.size === 1) engine.orbit(e.clientX - last.x, e.clientY - last.y);
    else if (pointers.size === 2) engine.zoom(pinchZoomFactor(before, spread()));
  };
  const up = (e: PointerEvent) => {
    pointers.delete(e.pointerId);
    if (pulling?.id !== e.pointerId) return;
    pulling = null;
    face.end(false);
  };
  const wheel = (e: WheelEvent) => {
    if (engine.zoom(wheelZoomFactor(e.deltaY))) e.preventDefault();
  };
  target.addEventListener('pointerdown', down);
  target.addEventListener('pointermove', move);
  target.addEventListener('pointerup', up);
  target.addEventListener('pointercancel', up);
  target.addEventListener('wheel', wheel, { passive: false });
  return () => {
    target.removeEventListener('pointerdown', down);
    target.removeEventListener('pointermove', move);
    target.removeEventListener('pointerup', up);
    target.removeEventListener('pointercancel', up);
    target.removeEventListener('wheel', wheel);
  };
}
