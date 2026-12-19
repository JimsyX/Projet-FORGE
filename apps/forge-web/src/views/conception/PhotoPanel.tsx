import type { FamilyPrefs, Library } from '@eco/architect';
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { autoFrame, clampFrame, mainColors, planFromPhoto, readPhoto, type Frame, type Pixels, type PhotoPlan } from './photo.ts';

export interface Photo {
  /** L'image affichée (une copie réduite, en adresse `data:`). */
  url: string;
  pixels: Pixels;
}

const pct = (v: number) => `${Math.round(v * 1000) / 10}%`;

/**
 * Concevoir depuis une photo : on choisit la famille, on cadre l'objet (cadre proposé, à
 * redessiner du doigt ou à la souris), on peut donner sa vraie hauteur. La photo reste ici :
 * elle n'est ni gardée ni envoyée.
 */
export function PhotoPanel({ photo, library, family: initialFamily, prefs, onDone, onCancel }: { photo: Photo; library: Library; family: string; prefs: Readonly<Record<string, FamilyPrefs>>; onDone: (result: PhotoPlan) => void; onCancel: () => void }) {
  const proposed = useMemo(() => autoFrame(photo.pixels), [photo]);
  const [frame, setFrame] = useState<Frame>(proposed);
  const [family, setFamily] = useState(library.family(initialFamily) ? initialFamily : (library.families[0]?.def.id ?? ''));
  const [height, setHeight] = useState('');
  const [problem, setProblem] = useState('');
  const stage = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; id: number } | null>(null);
  const colors = useMemo(() => mainColors(photo.pixels, frame), [photo, frame]);
  useEffect(() => setFrame(proposed), [proposed]);

  const point = (e: ReactPointerEvent) => {
    const r = stage.current!.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
  };
  const draw = (e: ReactPointerEvent) => {
    const start = drag.current;
    if (!start || start.id !== e.pointerId) return;
    const p = point(e);
    if (Math.abs(p.x - start.x) < 0.02 && Math.abs(p.y - start.y) < 0.02) return;
    setFrame(clampFrame({ x: Math.min(start.x, p.x), y: Math.min(start.y, p.y), w: Math.abs(p.x - start.x), h: Math.abs(p.y - start.y) }));
  };

  const parsedHeight = height.trim() === '' ? undefined : Number(height.trim().replace(',', '.'));
  const heightBad = parsedHeight !== undefined && !(Number.isFinite(parsedHeight) && parsedHeight > 0);
  const go = () => {
    setProblem('');
    try {
      const result = planFromPhoto(library, family, readPhoto(photo.pixels, frame), { height: parsedHeight, prefs });
      if (!result) setProblem('Cette famille n’existe pas (ou plus).');
      else onDone(result);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <section className="conception-photo card" aria-labelledby="photo-title" data-testid="conception-photo">
      <h2 id="photo-title">Concevoir depuis une photo</h2>
      <div className="photo-layout">
        <div>
          <div
            ref={stage}
            className="photo-stage"
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              drag.current = { ...point(e), id: e.pointerId };
            }}
            onPointerMove={draw}
            onPointerUp={(e) => {
              draw(e);
              drag.current = null;
            }}
            onPointerCancel={() => (drag.current = null)}
            data-testid="photo-stage"
            data-frame={[frame.x, frame.y, frame.w, frame.h].map((v) => v.toFixed(3)).join(' ')}
          >
            <img src={photo.url} alt="Ta photo" draggable={false} />
            <div className="photo-frame" style={{ left: pct(frame.x), top: pct(frame.y), width: pct(frame.w), height: pct(frame.h) }} aria-hidden="true" />
          </div>
          <p className="muted">
            <small>J’ai proposé un cadre autour de l’objet. Glisse sur la photo pour le redessiner : il doit toucher le sol et le haut de l’objet.</small>
          </p>
          <div className="row photo-frame-actions">
            <button type="button" className="btn btn-small" onClick={() => setFrame(proposed)} data-testid="photo-auto">
              Cadre proposé
            </button>
            <button type="button" className="btn btn-small" onClick={() => setFrame({ x: 0, y: 0, w: 1, h: 1 })}>
              Toute la photo
            </button>
          </div>
        </div>
        <div className="photo-side">
          <div className="conception-param">
            <label htmlFor="photo-family">C’est…</label>
            <select id="photo-family" value={family} onChange={(e) => setFamily(e.target.value)} data-testid="photo-family">
              {library.families.map((f) => (
                <option key={f.def.id} value={f.def.id}>
                  {f.def.icon ? `${f.def.icon} ` : ''}
                  {f.def.name}
                </option>
              ))}
            </select>
          </div>
          <div className="conception-param">
            <label htmlFor="photo-height">Sa vraie hauteur (facultatif)</label>
            <span className="conception-value">
              <input id="photo-height" className="conception-number" inputMode="decimal" value={height} aria-invalid={heightBad || undefined} onChange={(e) => setHeight(e.target.value)} placeholder="—" data-testid="photo-height" />
              <small className="muted">cm</small>
            </span>
          </div>
          <div>
            <span className="muted">
              <small>Couleurs dans le cadre :</small>
            </span>
            <div className="photo-colors" data-testid="photo-colors">
              {colors.length === 0 ? (
                <small className="muted">aucune nette</small>
              ) : (
                colors.map((c) => <span key={c.color} className="photo-swatch" style={{ background: c.color, flexGrow: Math.max(0.15, c.share) }} title={`${c.color} (${Math.round(c.share * 100)} %)`} />)
              )}
            </div>
          </div>
          {problem && (
            <p className="status-warn" role="alert">
              ⚠ {problem}
            </p>
          )}
          <div className="row">
            <button type="button" className="btn btn-primary" onClick={go} disabled={!family || heightBad} data-testid="photo-go">
              Concevoir depuis la photo
            </button>
            <button type="button" className="btn" onClick={onCancel} data-testid="photo-cancel">
              Annuler
            </button>
          </div>
          <p className="muted">
            <small>La photo reste sur cet appareil : elle n’est ni gardée ni envoyée. Seul l’objet conçu rejoint ta collection.</small>
          </p>
        </div>
      </div>
    </section>
  );
}
