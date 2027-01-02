/**
 * La carte d'un jeu, dessinée au doigt : des pièces, des blocs, des portes et des fenêtres sur un plan vu de
 * dessus, et la 3D qui suit en direct au-dessus. Un geste est une étape à annuler. Le moteur tire les murs du plan.
 */
import { applyMapFrame, MAP_HEIGHT, MAP_OPENINGS, MAP_STARTERS, toEditorError, type EngineHandle, type MapOp, type MapOpening, type MapPlan, type MapStarter } from '@eco/engine';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { around, cellAt, paintPlan, SPANS, START_WINDOW, toPlan, valueAt, wallNear, within, zoomed, type MapWindow, type PlanPoint } from './plan.ts';

type Brush = 'room' | 'block' | 'erase' | 'paint' | 'pan' | MapOpening;
const BRUSHES: readonly { id: Brush; icon: string; label: string; hint: string }[] = [
  { id: 'room', icon: '⬛', label: 'Pièce', hint: 'Glisse pour dessiner une pièce. Commence dans une pièce pour l’agrandir.' },
  { id: 'block', icon: '🧱', label: 'Bloc', hint: 'Glisse pour poser un bloc plein : un pilier, un abri, un gros mur.' },
  { id: 'erase', icon: '🧽', label: 'Gomme', hint: 'Glisse pour effacer.' },
  ...MAP_OPENINGS.map((o) => ({ ...o, icon: { door: '🚪', window: '🪟', gap: '↔️' }[o.id], hint: `${o.hint} Retouche au même endroit pour l’enlever.` })),
  { id: 'paint', icon: '🎨', label: 'Couleurs', hint: 'Touche une pièce, puis choisis son sol et ses murs.' },
  { id: 'pan', icon: '✋', label: 'Glisser', hint: 'Déplace le plan, sans rien dessiner.' },
];
const HEIGHTS = [
  { mm: 1000, label: 'Muret (1 m)' },
  { mm: 2500, label: 'Normale (2,5 m)' },
  { mm: 4000, label: 'Haute (4 m)' },
  { mm: 6000, label: 'Très haute (6 m)' },
];

interface Props {
  engine: EngineHandle;
  /** La carte du document : elle change après « Annuler », ou quand une autre scène s'ouvre. */
  map: string | null;
  /** Le jeu a de la gravité : sans elle, les murs n'arrêtent personne. */
  gravity: boolean;
  hero: boolean;
  onGravity: () => void;
  onHero: () => void;
  onProblem: (message: string) => void;
  /** Un geste est fini : la scène est à relire et à garder. */
  onDone: () => void;
  onClose: () => void;
  playHref?: string;
}

export default function MapPanel({ engine, map, gravity, hero, onGravity, onHero, onProblem, onDone, onClose, playHref }: Props) {
  const api = engine.editor.map;
  const [brush, setBrush] = useState<Brush>('room');
  const [plan, setPlan] = useState<MapPlan | null>(() => api.plan());
  const [view, setView] = useState<MapWindow>(() => around(api.plan()?.bounds));
  const [low, setLow] = useState(true);
  const [room, setRoom] = useState<number | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [side, setSide] = useState(0);
  /** Le geste en cours : d'où il part, et le dernier ordre envoyé. */
  const stroke = useRef<{ pointer: number; from: PlanPoint; view: MapWindow; last: string; op?: MapOp } | null>(null);

  useEffect(() => setPlan(api.plan()), [api, map]);
  // En dessinant, on regarde dans les pièces ; en quittant la carte, seuls les murs qui gênent se coupent.
  useEffect(() => {
    api.lowWalls(low);
    return () => api.lowWalls(false);
  }, [api, low]);
  // À l'ouverture : toute la carte dans l'image.
  useEffect(() => applyMapFrame(engine), [engine]);

  useLayoutEffect(() => {
    const target = canvas.current;
    if (!target) return;
    const measure = () => setSide(target.clientWidth);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(target);
    return () => watch.disconnect();
  }, []);
  const chosen = brush === 'paint' && room !== null && plan && room <= plan.rooms.length ? room : null;
  useLayoutEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx || side === 0) return;
    const ratio = globalThis.devicePixelRatio || 1;
    canvas.current!.width = canvas.current!.height = Math.round(side * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    paintPlan(ctx, side, view, plan, chosen);
  }, [side, view, plan, chosen]);

  /** Envoie un ordre ; un refus est expliqué, et rien ne change. */
  const send = useCallback(
    (run: () => unknown, done: boolean) => {
      let problem = '';
      try {
        run();
      } catch (e) {
        problem = toEditorError(e).message;
      }
      setPlan(api.plan());
      // `onDone` efface le message d'avant : le refus se dit après.
      if (done) onDone();
      if (problem) onProblem(problem);
    },
    [api, onDone, onProblem],
  );

  const point = (e: ReactPointerEvent, w = view): PlanPoint => {
    const box = canvas.current!.getBoundingClientRect();
    return toPlan(w, (e.clientX - box.left) / box.width, (e.clientY - box.top) / box.height);
  };
  const down = (e: ReactPointerEvent) => {
    if (stroke.current || e.button !== 0) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    stroke.current = { pointer: e.pointerId, from: point(e), view, last: '' };
    draw(e);
  };
  /** Le rectangle suit le doigt : chaque case franchie remplace le tracé d'avant. */
  const draw = (e: ReactPointerEvent) => {
    const s = stroke.current;
    if (!s || s.pointer !== e.pointerId) return;
    if (brush === 'pan') {
      const now = point(e, s.view);
      setView(within({ ...s.view, x: s.view.x + s.from.x - now.x, z: s.view.z + s.from.z - now.z }));
      return;
    }
    if (brush !== 'room' && brush !== 'block' && brush !== 'erase') return;
    const op: MapOp = { kind: brush, from: cellAt(s.from), to: cellAt(point(e)) };
    const key = op.to.join();
    if (key === s.last) return;
    s.last = key;
    s.op = op;
    send(() => api.draw(op, true), false);
  };
  const up = (e: ReactPointerEvent) => {
    const s = stroke.current;
    if (!s || s.pointer !== e.pointerId) return;
    draw(e);
    stroke.current = null;
    if (s.op) return send(() => api.draw(s.op!), true);
    if (brush === 'paint') {
      const [x, z] = cellAt(point(e));
      const v = plan ? valueAt(plan.cells, x, z) : 0;
      return setRoom(plan && v >= 1 && v <= plan.rooms.length ? v : null);
    }
    if (brush === 'pan') return;
    const opening = brush as MapOpening;
    const edge = plan && wallNear(plan.cells, point(e));
    if (!edge) return onProblem('Il n’y a pas de mur ici : touche une ligne claire, entre deux pièces ou autour de l’une d’elles.');
    const same = plan.openings.some((o) => o.upright === edge.upright && o.x === edge.x && o.z === edge.z && o.opening === opening);
    send(() => api.draw({ kind: 'open', ...edge, ...(same ? {} : { opening }) }), true);
  };
  const cancel = (e: ReactPointerEvent) => {
    if (stroke.current?.pointer !== e.pointerId) return;
    stroke.current = null;
    send(() => api.cancel(), true);
  };

  const start = (id: MapStarter | null) => {
    setRoom(null);
    send(() => api.starter(id), true);
    setView(id ? around(api.plan()?.bounds) : START_WINDOW);
    applyMapFrame(engine);
  };
  const colors = chosen !== null ? plan!.rooms[chosen - 1]! : null;
  const paint = (part: Partial<{ floor: string; wall: string }>, more: boolean) => colors && send(() => api.draw({ kind: 'paint', room: chosen!, ...colors, ...part }, more), !more);
  const heights = plan && !HEIGHTS.some((h) => h.mm === plan.height) ? [...HEIGHTS, { mm: plan.height, label: `${String(plan.height / 1000).replace('.', ',')} m` }] : HEIGHTS;

  return (
    <section className="map-lab" aria-label="Carte" data-testid="map-panel" data-map-rooms={plan?.rooms.length ?? 0} data-map-openings={plan?.openings.length ?? 0}>
      <div className="map-head">
        <h3>🗺️ Ta carte</h3>
        <div className="editor-tools" role="group" aria-label="Commencer avec une carte prête">
          {MAP_STARTERS.map((s) => (
            <button key={s.id} className="btn btn-small" title={s.hint} onClick={() => start(s.id)} data-testid={`map-start-${s.id}`}>
              {s.label}
            </button>
          ))}
        </div>
        <button className="btn btn-small btn-ghost" onClick={onClose} data-testid="map-close">
          Fermer
        </button>
      </div>
      <div className="map-body">
        <div className="map-stage">
          <canvas ref={canvas} className="map-plan" style={{ cursor: brush === 'pan' ? 'grab' : 'crosshair' }} role="img" aria-label="Le plan vu de dessus : glisse pour dessiner" onPointerDown={down} onPointerMove={draw} onPointerUp={up} onPointerCancel={cancel} data-testid="map-plan" data-window={`${view.x},${view.z},${view.span}`} />
          <div className="map-zoom" role="group" aria-label="Zoom du plan">
            <button className="btn btn-small" onClick={() => setView(zoomed(view, -1))} disabled={view.span === SPANS[0]} aria-label="Voir de plus près" data-testid="map-closer">
              ＋
            </button>
            <button className="btn btn-small" onClick={() => setView(zoomed(view, 1))} disabled={view.span === SPANS.at(-1)} aria-label="Voir de plus loin" data-testid="map-farther">
              －
            </button>
            <button className="btn btn-small" onClick={() => setView(around(plan?.bounds))} data-testid="map-whole">
              Toute la carte
            </button>
          </div>
        </div>
        <div className="map-side">
          <div className="map-brushes" role="group" aria-label="Dessiner">
            {BRUSHES.map((b) => (
              <button key={b.id} className={brush === b.id ? 'btn btn-small btn-primary' : 'btn btn-small'} aria-pressed={brush === b.id} title={b.hint} onClick={() => setBrush(b.id)} data-testid={`map-brush-${b.id}`}>
                <span aria-hidden="true">{b.icon}</span> {b.label}
              </button>
            ))}
          </div>
          <p className="muted" role="status">
            <small>{BRUSHES.find((b) => b.id === brush)!.hint} Une case fait 1 m.</small>
          </p>
          {colors && (
            <div className="editor-group">
              <ColorPick key={`sol-${chosen}`} label="Sol" value={colors.floor} onPick={(floor, more) => paint({ floor }, more)} testId="map-floor" />
              <ColorPick key={`mur-${chosen}`} label="Murs" value={colors.wall} onPick={(wall, more) => paint({ wall }, more)} testId="map-wall" />
            </div>
          )}
          <label className="editor-field">
            <span>Hauteur des murs</span>
            <select value={plan?.height ?? 2500} disabled={!plan} onChange={(e) => send(() => api.draw({ kind: 'height', height: Math.min(MAP_HEIGHT.max, Math.max(MAP_HEIGHT.min, Number(e.target.value))) }), true)} data-testid="map-height">
              {heights.map((h) => (
                <option key={h.mm} value={h.mm}>
                  {h.label}
                </option>
              ))}
            </select>
          </label>
          <label className="check">
            <input type="checkbox" checked={low} onChange={(e) => setLow(e.target.checked)} data-testid="map-low" />
            <span>
              Murs bas pendant que je dessine <small className="muted">(pour voir dedans ; dans le jeu, ils ont leur vraie hauteur)</small>
            </span>
          </label>
          {plan && (
            <div className="map-next">
              {!hero && (
                <p>
                  Personne ne peut encore s’y promener.{' '}
                  <button className="btn btn-small" onClick={onHero} data-testid="map-hero">
                    🧍 Ajouter un héros
                  </button>
                </p>
              )}
              {hero && !gravity && (
                <p>
                  Sans gravité, on passe à travers les murs.{' '}
                  <button className="btn btn-small" onClick={onGravity} data-testid="map-gravity">
                    Allumer la gravité
                  </button>
                </p>
              )}
              {hero && gravity && playHref && (
                <a className="btn btn-small btn-primary" href={playHref} data-testid="map-play">
                  ▶ Jouer
                </a>
              )}
              <button className="btn btn-small btn-ghost" onClick={() => start(null)} title="« Annuler » la ramène" data-testid="map-remove">
                Enlever la carte
              </button>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

/** Une couleur : la 3D suit pendant qu'on la cherche, et elle n'est gardée (une étape) qu'une fois choisie. */
function ColorPick({ label, value, onPick, testId }: { label: string; value: string; onPick: (color: string, more: boolean) => void; testId: string }) {
  const input = useRef<HTMLInputElement>(null);
  const pick = useRef(onPick);
  pick.current = onPick;
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    const live = () => pick.current(el.value.toLowerCase(), true);
    const done = () => pick.current(el.value.toLowerCase(), false);
    el.addEventListener('input', live);
    el.addEventListener('change', done);
    return () => {
      el.removeEventListener('input', live);
      el.removeEventListener('change', done);
    };
  }, []);
  useEffect(() => {
    if (input.current) input.current.value = value;
  }, [value]);
  return (
    <label className="editor-field">
      <span>{label}</span>
      <input ref={input} type="color" defaultValue={value} data-testid={testId} />
    </label>
  );
}
