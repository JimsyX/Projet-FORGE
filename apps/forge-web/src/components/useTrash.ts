import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { LongPress } from './press.ts';

/**
 * La corbeille qui apparaît quand on maintient le doigt sur un élément d'une liste : d'abord les
 * créations 3D (14f), puis les projets. À la souris, c'est aussi le clic droit ; au clavier, Suppr.
 * Toucher ailleurs (ou Échap) la range. L'élément porte `data-trash` avec son numéro, et sa
 * corbeille est dedans.
 */
export function useTrash() {
  const [armed, setArmed] = useState<string | null>(null);
  const pressed = useRef<string | null>(null);
  const press = useMemo(() => new LongPress(() => pressed.current && setArmed(pressed.current)), []);
  const swallowClick = useRef(false);
  useEffect(() => () => press.cancel(), [press]);

  useEffect(() => {
    if (!armed) return;
    const away = (e: PointerEvent) => {
      if (!(e.target instanceof Element) || !e.target.closest(`[data-trash="${CSS.escape(armed)}"]`)) setArmed(null);
    };
    const key = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && setArmed(null);
    document.addEventListener('pointerdown', away);
    window.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', away);
      window.removeEventListener('keydown', key);
    };
  }, [armed]);

  /** Les gestes de la partie qui s'ouvre. Sans `open`, le simple toucher garde son effet (un lien). */
  const hold = (id: string, open?: () => void) => ({
    onPointerDown: (e: ReactPointerEvent) => {
      if (e.button !== 0) return;
      pressed.current = id;
      press.down(e.clientX, e.clientY);
    },
    onPointerMove: (e: ReactPointerEvent) => press.move(e.clientX, e.clientY),
    onPointerUp: () => (swallowClick.current = press.up()),
    onPointerCancel: () => press.cancel(),
    onPointerLeave: () => press.cancel(),
    onContextMenu: (e: MouseEvent) => {
      e.preventDefault();
      setArmed(id);
    },
    onClick: (e: MouseEvent) => {
      const long = swallowClick.current;
      swallowClick.current = false;
      if (long || open) e.preventDefault();
      if (!long) open?.();
    },
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        setArmed(id);
      }
    },
  });

  return { armed, setArmed, hold };
}
