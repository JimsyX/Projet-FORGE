import { BLOCK_KINDS, blockLabel, isEmptyBlock, type Site } from '@eco/site';
import { useRef, useState } from 'react';

export const blockIcon = (kind: string): string => BLOCK_KINDS.find((k) => k.kind === kind)?.icon ?? '';

/** Les blocs de la page, dans l'ordre : en choisir un, ou le glisser à sa place par sa poignée. */
export function BlockList({ site, chosen, onChoose, onMove }: { site: Site; chosen: string | undefined; onChoose: (id: string) => void; onMove: (id: string, to: number) => void }) {
  const list = useRef<HTMLOListElement>(null);
  const [drag, setDrag] = useState<{ id: string; from: number; to: number }>();

  /** La ligne sous le doigt ; au-dessus de la première, la première ; sous la dernière, la dernière. */
  const rowAt = (y: number) => {
    const rows = [...list.current!.children].map((r) => r.getBoundingClientRect());
    const at = rows.findIndex((r) => y < r.bottom);
    return at < 0 ? rows.length - 1 : at;
  };

  return (
    <ol className="site-blocks" ref={list}>
      {site.blocks.map((b, i) => {
        const place = drag && drag.to === i && drag.to !== drag.from ? (drag.to > drag.from ? ' drop-after' : ' drop-before') : '';
        return (
          <li key={b.id} className={`${b.id === chosen ? 'selected' : ''}${place}${drag?.id === b.id ? ' dragged' : ''}`}>
            <span
              className="grip"
              title="Glisser pour ranger ce bloc"
              aria-hidden
              data-testid={`site-grip-${b.id}`}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                e.preventDefault();
                e.currentTarget.setPointerCapture(e.pointerId);
                setDrag({ id: b.id, from: i, to: i });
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
            <button className="pick" aria-current={b.id === chosen ? 'true' : undefined} onClick={() => onChoose(b.id)}>
              <span aria-hidden>{blockIcon(b.kind)}</span> {blockLabel(b.kind)}
              <small>{isEmptyBlock(b) ? 'vide' : b.title}</small>
            </button>
          </li>
        );
      })}
    </ol>
  );
}
