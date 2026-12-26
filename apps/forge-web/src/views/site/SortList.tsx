import { useRef, useState } from 'react';

export interface SortItem {
  id: string;
  icon: string;
  label: string;
  /** En plus petit, à côté. */
  note?: string;
}

/** Une liste à ranger (les blocs d'une page, les pages du site) : choisir une ligne, ou la glisser à sa place par sa poignée. */
export function SortList({ items, chosen, what, onChoose, onMove, testId }: { items: readonly SortItem[]; chosen: string | undefined; /** « ce bloc », « cette page ». */ what: string; onChoose: (id: string) => void; onMove: (id: string, to: number) => void; testId: string }) {
  const list = useRef<HTMLOListElement>(null);
  const [drag, setDrag] = useState<{ id: string; from: number; to: number }>();

  /** La ligne sous le doigt ; au-dessus de la première, la première ; sous la dernière, la dernière. */
  const rowAt = (y: number) => {
    const rows = [...list.current!.children].map((r) => r.getBoundingClientRect());
    const at = rows.findIndex((r) => y < r.bottom);
    return at < 0 ? rows.length - 1 : at;
  };

  return (
    <ol className="site-list" ref={list} data-testid={testId}>
      {items.map((it, i) => {
        const place = drag && drag.to === i && drag.to !== drag.from ? (drag.to > drag.from ? ' drop-after' : ' drop-before') : '';
        return (
          <li key={it.id} className={`${it.id === chosen ? 'selected' : ''}${place}${drag?.id === it.id ? ' dragged' : ''}`}>
            <span
              className="grip"
              title={`Glisser pour ranger ${what}`}
              aria-hidden
              data-testid={`site-grip-${it.id}`}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                e.preventDefault();
                e.currentTarget.setPointerCapture(e.pointerId);
                setDrag({ id: it.id, from: i, to: i });
              }}
              onPointerMove={(e) => drag && setDrag({ ...drag, to: rowAt(e.clientY) })}
              onPointerUp={() => {
                if (drag && drag.to !== drag.from) onMove(drag.id, drag.to);
                setDrag(undefined);
              }}
              onPointerCancel={() => setDrag(undefined)}
            >
              ⠿
            </span>
            <button className="pick" aria-current={it.id === chosen ? 'true' : undefined} onClick={() => onChoose(it.id)}>
              <span aria-hidden>{it.icon}</span> {it.label}
              {it.note && <small>{it.note}</small>}
            </button>
          </li>
        );
      })}
    </ol>
  );
}
