import { build, checkPlan, describeSize, design, materialById, MATERIALS, toGlb, type CheckedFamily, type Library, type Model, type ParamDef, type Plan } from '@eco/architect';
import { EFFECTS, ENGINE_MESSAGES, followPage, startEngine, type AssetFile, type EffectId, type EngineHandle } from '@eco/engine';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { Icon } from '../components/Icon.tsx';
import { Badge } from '../components/ui.tsx';
import { loadCollection, newCreationId, putCreation, removeCreation, restoreCreation, saveCollection, type Creation, type Removed } from './conception/collection.ts';
import { conceptionLibrary } from './conception/library.ts';
import { forgetWord, isFamilyDefault, keepPrefs, learnWord, loadMemory, resetPrefs, saveMemory, usable, type Memory } from './conception/memory.ts';
import { LongPress } from './conception/press.ts';
import { ModelPreview, type PreviewState } from './conception/preview.ts';
import { glbName, queuePlacement } from './conception/scene-link.ts';
import { attachOrbit, engineBuilt, loadEngine, mobileDevice } from '../engine.ts';
import { navigate } from '../router.ts';

type Note = { ok: boolean; text: string };

/** Exemples proposés sous le champ (tous compris par l'architecte). */
const EXAMPLES = ['une chaise en bois', 'une table ronde en verre de 120 cm', 'un fauteuil en cuir noir', 'une petite maison en briques', 'un sapin de Noël', 'une étagère à 5 tablettes'];
/** Une suppression peut être annulée pendant ce temps. */
export const UNDO_MS = 6000;

/** « 12.5 » → « 12,5 ». */
const fr = (n: number) => String(Math.round(n * 10) / 10).replace('.', ',');

/** Les mesures d'un objet, calculées une fois par plan. */
const sizes = new WeakMap<Plan, string>();
function sizeOf(plan: Plan, library: Library): string {
  let text = sizes.get(plan);
  if (text === undefined) {
    try {
      text = describeSize(build(plan, library).size);
    } catch {
      text = '';
    }
    sizes.set(plan, text);
  }
  return text;
}

/* ------------------------------------------------------------------------------------------ */
/* La vue 3D                                                                                   */
/* ------------------------------------------------------------------------------------------ */

/**
 * La vue 3D de l'objet : le moteur de Forge (scène « ressources ») en orbite, au doigt ou à la
 * souris. Il démarre à la première création et s'arrête quand on quitte la page.
 */
function Viewer({ file, effect, intensity }: { file: AssetFile | null; effect: EffectId; intensity: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [engine, setEngine] = useState<EngineHandle>();
  const [problem, setProblem] = useState<string>(() => (engineBuilt ? '' : ENGINE_MESSAGES['not-built']));
  const [state, setState] = useState<PreviewState>('empty');
  const preview = useRef<ModelPreview>(undefined);
  const started = useRef(false);
  const alive = useRef(true);

  // Démarrage, une seule fois (React rejoue les effets au montage en mode développement).
  useEffect(() => {
    alive.current = true;
    if (!started.current && engineBuilt && canvas.current) {
      started.current = true;
      startEngine(canvas.current, { load: loadEngine, mobile: mobileDevice, onError: (e) => (setProblem(e.message), setEngine(undefined)) }).then(
        (handle) => {
          if (!alive.current) return handle.stop();
          handle.setScene('ressources');
          setEngine(handle);
        },
        (e: unknown) => alive.current && setProblem(e instanceof Error ? e.message : String(e)),
      );
    }
    return () => {
      alive.current = false;
    };
  }, []);

  // Suivi de la page, caméra en orbite, aperçu ; tout s'arrête avec la page.
  useEffect(() => {
    const target = canvas.current;
    if (!engine || !target) return;
    const unfollow = followPage(engine, target);
    const unorbit = attachOrbit(engine, target);
    const shown = new ModelPreview(engine);
    preview.current = shown;
    const timer = setInterval(() => setState(shown.settle()), 150);
    return () => {
      clearInterval(timer);
      unorbit();
      unfollow();
      shown.clear();
      preview.current = undefined;
      engine.stop();
    };
  }, [engine]);

  // Un nouveau fichier (une correction) : il remplace l'ancien dès qu'il est prêt. Les corrections
  // rapprochées (un curseur qu'on fait glisser) sont regroupées.
  useEffect(() => {
    const shown = preview.current;
    if (!engine || !shown || !file) return;
    const timer = setTimeout(() => {
      try {
        setState(shown.show(file));
      } catch (e) {
        setProblem(e instanceof Error ? e.message : String(e));
      }
    }, 60);
    return () => clearTimeout(timer);
  }, [engine, file]);

  useEffect(() => engine?.setEffect(effect, intensity), [engine, effect, intensity]);

  const overlay = problem ? '' : !engine ? 'Démarrage de la vue 3D…' : state === 'pending' || state === 'empty' ? 'Construction…' : '';
  return (
    <div className="engine-view conception-view" data-preview={state} data-testid="conception-view">
      <canvas ref={canvas} className="engine-canvas engine-orbit" aria-label="Vue 3D de l’objet : glisser pour tourner, pincer ou molette pour zoomer" data-engine-api={engine?.info.api ?? ''} />
      {overlay && <div className="engine-overlay">{overlay}</div>}
      {problem && (
        <div className="engine-overlay conception-problem" role="status">
          <p>
            {problem}
            <br />
            <small>Le plan, les mesures et l’export .glb restent disponibles.</small>
          </p>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* Réglages                                                                                    */
/* ------------------------------------------------------------------------------------------ */

/** Un champ numérique qui n'envoie sa valeur qu'à la fin de la saisie. */
function NumberInput({ value, label, onCommit, testId }: { value: number; label: string; onCommit: (n: number) => void; testId: string }) {
  const [draft, setDraft] = useState(fr(value));
  useEffect(() => setDraft(fr(value)), [value]);
  const commit = () => {
    const n = Number(draft.trim().replace(',', '.'));
    if (draft.trim() !== '' && Number.isFinite(n) && n !== value) onCommit(n);
    else setDraft(fr(value));
  };
  return (
    <input
      className="conception-number"
      inputMode="decimal"
      aria-label={label}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
        if (e.key === 'Escape') setDraft(fr(value));
      }}
      data-testid={testId}
    />
  );
}

function ParamControl({ def, value, onChange }: { def: ParamDef; value: number; onChange: (v: number) => void }) {
  if (def.kind === 'toggle') {
    return (
      <label className="check conception-toggle">
        <input type="checkbox" checked={value >= 0.5} onChange={(e) => onChange(e.target.checked ? 1 : 0)} data-testid={`param-${def.id}`} />
        <span>{def.label}</span>
      </label>
    );
  }
  const step = def.kind === 'count' ? 1 : def.max - def.min > 200 ? 1 : 0.5;
  return (
    <div className="conception-param">
      <label htmlFor={`param-${def.id}`}>{def.label}</label>
      <input id={`param-${def.id}`} type="range" min={def.min} max={def.max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} data-testid={`param-${def.id}`} />
      <span className="conception-value">
        <NumberInput value={value} label={`${def.label} (${def.kind === 'count' ? 'nombre' : 'cm'})`} onCommit={onChange} testId={`param-${def.id}-value`} />
        <small className="muted">{def.kind === 'count' ? '' : 'cm'}</small>
      </span>
    </div>
  );
}

function MaterialControl({ role, value, onChange }: { role: CheckedFamily['def']['roles'][number]; value: Plan['materials'][string]; onChange: (m: Plan['materials'][string]) => void }) {
  const color = useRef<HTMLInputElement>(null);
  // La couleur n'est envoyée qu'une fois choisie (« change »), pas à chaque nuance survolée.
  useEffect(() => {
    const input = color.current;
    if (!input || !value) return;
    input.value = value.color;
    const done = () => input.value.toLowerCase() !== value.color && onChange({ ...value, color: input.value.toLowerCase() });
    input.addEventListener('change', done);
    return () => input.removeEventListener('change', done);
  }, [value, onChange]);
  if (!value) return null;
  return (
    <div className="conception-material">
      <label htmlFor={`material-${role.id}`}>{role.label}</label>
      <select id={`material-${role.id}`} value={value.material} onChange={(e) => onChange({ material: e.target.value, color: materialById(e.target.value)?.color ?? value.color })} data-testid={`material-${role.id}`}>
        {MATERIALS.map((m) => (
          <option key={m.id} value={m.id}>
            {m.label.charAt(0).toLocaleUpperCase('fr') + m.label.slice(1)}
          </option>
        ))}
      </select>
      <input ref={color} type="color" defaultValue={value.color} aria-label={`Couleur : ${role.label}`} data-testid={`color-${role.id}`} />
    </div>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* La page                                                                                     */
/* ------------------------------------------------------------------------------------------ */

/**
 * Conception 3D (14f, « ton IA architecte ») : une phrase en français devient un objet 3D à ses
 * vraies dimensions, sans réseau. On le corrige (cotes en cm, matière et couleur de chaque
 * partie, style), on le garde dans sa collection sur l'appareil, on le pose dans sa scène ou on
 * l'exporte en .glb. Tout est calculé ici, par des règles et une bibliothèque de formes.
 */
export default function Conception({ id }: { id?: string }) {
  const library = useMemo(conceptionLibrary, []);
  const [creations, setCreations] = useState<Creation[]>(() => loadCollection(library));
  const [current, setCurrent] = useState<{ id: string; plan: Plan } | null>(() => {
    const found = id ? loadCollection(library).find((c) => c.id === id) : undefined;
    return found ? { id: found.id, plan: found.plan } : null;
  });
  const [text, setText] = useState('');
  const [notes, setNotes] = useState<string[]>([]);
  const [missed, setMissed] = useState<{ phrase: string; suggestions: string[]; newWord: string | null; all: boolean } | null>(null);
  const [memory, setMemory] = useState<Memory>(() => loadMemory());
  const [note, setNote] = useState<Note>();
  const [effect, setEffect] = useState<EffectId>('aucun');
  const [intensity, setIntensity] = useState(1);
  const [removed, setRemoved] = useState<Removed | null>(null);
  const [armed, setArmed] = useState<string | null>(null);

  // La collection est gardée sur l'appareil à chaque changement.
  const firstSave = useRef(true);
  useEffect(() => {
    if (firstSave.current) {
      firstSave.current = false;
      return;
    }
    if (!saveCollection(creations)) setNote({ ok: false, text: 'La collection n’a pas pu être gardée sur cet appareil (stockage plein ou refusé). Exporte tes objets en .glb pour les garder.' });
  }, [creations]);

  // Ce que Forge apprend (mots, réglages par défaut) est gardé de la même façon.
  const firstMemory = useRef(true);
  useEffect(() => {
    if (firstMemory.current) {
      firstMemory.current = false;
      return;
    }
    if (!saveMemory(memory)) setNote({ ok: false, text: 'Ce que Forge vient d’apprendre n’a pas pu être gardé sur cet appareil (stockage plein ou refusé).' });
  }, [memory]);

  // L'adresse suit la création ouverte : #/conception/<id> l'ouvre, #/conception la referme
  // (le bouton « retour » du téléphone ramène à la page vide). Seule l'adresse compte ici.
  const latest = useRef({ creations, current });
  latest.current = { creations, current };
  useEffect(() => {
    const { creations: list, current: open } = latest.current;
    if (!id) {
      if (open) setCurrent(null);
      return;
    }
    if (id === open?.id) return;
    const found = list.find((c) => c.id === id);
    if (found) {
      setCurrent({ id: found.id, plan: found.plan });
      setNotes([]);
    }
  }, [id]);

  // Les corrections sont gardées dans la collection (regroupées, pas à chaque mouvement du curseur).
  useEffect(() => {
    if (!current) return;
    const timer = setTimeout(() => {
      setCreations((prev) => {
        const known = prev.find((c) => c.id === current.id);
        return !known || known.plan === current.plan ? prev : putCreation(prev, current.id, current.plan);
      });
    }, 400);
    return () => clearTimeout(timer);
  }, [current]);

  // La corbeille d'annulation disparaît après quelques secondes.
  useEffect(() => {
    if (!removed) return;
    const timer = setTimeout(() => setRemoved(null), UNDO_MS);
    return () => clearTimeout(timer);
  }, [removed]);

  const model = useMemo<Model | null>(() => {
    if (!current) return null;
    try {
      return build(current.plan, library);
    } catch {
      return null;
    }
  }, [current, library]);
  const file = useMemo<AssetFile | null>(() => (model ? { name: glbName(model.plan), bytes: toGlb(model) } : null), [model]);
  const family = current ? library.family(current.plan.family) : undefined;

  const conceive = (phrase: string, known: Memory = memory, learnt?: string) => {
    const said = phrase.trim();
    if (!said) return;
    setNote(undefined);
    let result: ReturnType<typeof design>;
    try {
      result = design(said, { library, ...usable(known, library) });
    } catch (e) {
      setNote({ ok: false, text: e instanceof Error ? e.message : String(e) });
      return;
    }
    if (!result.plan || !result.model) {
      const u = result.understanding;
      setMissed({ phrase: said, suggestions: u.suggestions, newWord: u.newWord, all: u.suggestions.length === 0 });
      return;
    }
    const creation = newCreationId();
    setMissed(null);
    setNotes(learnt ? [learnt, ...result.notes] : result.notes);
    setText('');
    setCurrent({ id: creation, plan: result.plan });
    setCreations((prev) => putCreation(prev, creation, result.plan!));
    navigate({ name: 'conception', id: creation });
  };

  /** Un objet inconnu : la famille choisie dessine l'objet, et le mot nouveau est retenu. */
  const pick = (fid: string) => {
    const f = library.family(fid);
    if (!missed || !f) return;
    const word = missed.newWord;
    if (!word) {
      conceive(`${f.def.name} ${missed.phrase}`);
      return;
    }
    const next = learnWord(memory, word, fid);
    setMemory(next);
    conceive(missed.phrase, next, `J’ai retenu que « ${word} » est ${f.def.name.toLocaleLowerCase('fr') === word ? 'un objet connu' : `une sorte de « ${f.def.name.toLocaleLowerCase('fr')} »`} : la prochaine fois, je le dessinerai tout de suite.`);
  };

  /** Une correction : le plan est revérifié (cotes ramenées dans leurs limites). */
  const change = useCallback(
    (edit: (plan: Plan) => Plan) =>
      setCurrent((c) => {
        if (!c) return c;
        try {
          return { id: c.id, plan: checkPlan(edit(c.plan), library) };
        } catch {
          return c;
        }
      }),
    [library],
  );
  const setParam = (pid: string, v: number) => change((p) => ({ ...p, params: { ...p.params, [pid]: v } }));
  const setMaterial = useCallback((role: string, m: Plan['materials'][string]) => change((p) => ({ ...p, materials: { ...p.materials, [role]: m } })), [change]);

  const open = (c: Creation) => {
    setArmed(null);
    setCurrent({ id: c.id, plan: c.plan });
    setNotes([]);
    setMissed(null);
    navigate({ name: 'conception', id: c.id });
  };
  const close = () => {
    setCurrent(null);
    navigate({ name: 'conception' });
  };

  const remove = (cid: string) => {
    const { creations: next, removed: gone } = removeCreation(creations, cid);
    setArmed(null);
    if (!gone) return;
    // Au clavier, le focus passe à la création voisine (il ne se perd pas avec la corbeille).
    const keyboard = document.activeElement instanceof HTMLElement && document.activeElement.classList.contains('creation-trash');
    setCreations(next);
    setRemoved(gone);
    if (current?.id === cid) close();
    if (keyboard)
      requestAnimationFrame(() => {
        const cards = document.querySelectorAll<HTMLElement>('.creation-open');
        cards[Math.min(gone.index, cards.length - 1)]?.focus();
      });
  };
  const undo = () => {
    if (!removed) return;
    setCreations((prev) => restoreCreation(prev, removed));
    setRemoved(null);
  };

  const place = () => {
    if (!current) return;
    if (!queuePlacement(current.plan)) {
      setNote({ ok: false, text: 'Le stockage de cet appareil refuse d’enregistrer l’objet : il n’a pas pu être envoyé vers la scène.' });
      return;
    }
    navigate({ name: 'moteur' });
  };

  const exportGlb = () => {
    if (!file) return;
    const url = URL.createObjectURL(new Blob([file.bytes as BlobPart], { type: 'model/gltf-binary' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = file.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setNote({ ok: true, text: `Objet exporté dans le fichier ${file.name}.` });
  };

  // L'appui long sur une création fait apparaître sa corbeille.
  const pressed = useRef<string | null>(null);
  const press = useMemo(() => new LongPress(() => pressed.current && setArmed(pressed.current)), []);
  const swallowClick = useRef(false);
  useEffect(() => () => press.cancel(), [press]);
  // Toucher ailleurs (ou Échap) range la corbeille.
  useEffect(() => {
    if (!armed) return;
    const away = (e: PointerEvent) => {
      if (!(e.target instanceof Element) || !e.target.closest(`[data-creation="${CSS.escape(armed)}"]`)) setArmed(null);
    };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setArmed(null);
    document.addEventListener('pointerdown', away);
    window.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', away);
      window.removeEventListener('keydown', key);
    };
  }, [armed]);

  const cardEvents = (c: Creation) => ({
    onPointerDown: (e: ReactPointerEvent) => {
      if (e.button !== 0) return;
      pressed.current = c.id;
      press.down(e.clientX, e.clientY);
    },
    onPointerMove: (e: ReactPointerEvent) => press.move(e.clientX, e.clientY),
    onPointerUp: () => (swallowClick.current = press.up()),
    onPointerCancel: () => press.cancel(),
    onPointerLeave: () => press.cancel(),
    onContextMenu: (e: ReactMouseEvent) => {
      e.preventDefault();
      setArmed(c.id);
    },
    onClick: (e: ReactMouseEvent) => {
      e.preventDefault();
      if (swallowClick.current) {
        swallowClick.current = false;
        return;
      }
      open(c);
    },
    onKeyDown: (e: ReactKeyboardEvent) => {
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        setArmed(c.id);
      }
    },
  });

  // Un objet qu'on vient d'ouvrir est amené à l'écran (sur téléphone, il commence sous le champ).
  const objectRef = useRef<HTMLElement>(null);
  const openId = current?.id;
  useEffect(() => {
    const el = objectRef.current;
    if (!openId || !el || typeof el.scrollIntoView !== 'function') return;
    if (el.getBoundingClientRect().top > window.innerHeight * 0.6) {
      const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      el.scrollIntoView({ block: 'start', behavior: still ? 'auto' : 'smooth' });
    }
  }, [openId]);

  const size = model ? model.size : null;
  return (
    <div className="page conception">
      <header className="page-head">
        <div>
          <p className="eyebrow">Ton IA architecte</p>
          <h1>Conception 3D</h1>
          <p className="lead">Décris un objet en français : Forge le dessine en 3D, à ses vraies dimensions. Tout est calculé sur cet appareil, rien n’est envoyé.</p>
        </div>
        <Badge tone="info">prototype</Badge>
      </header>

      <form
        className="conception-ask"
        onSubmit={(e) => {
          e.preventDefault();
          conceive(text);
        }}
      >
        <label htmlFor="conception-phrase" className="visually-hidden">
          Décris ton objet
        </label>
        <input id="conception-phrase" value={text} maxLength={300} onChange={(e) => setText(e.target.value)} placeholder="Par exemple : une table basse en chêne de 110 cm" autoComplete="off" data-testid="conception-phrase" />
        <button className="btn btn-primary" type="submit" disabled={!text.trim()} data-testid="conception-go">
          Concevoir
        </button>
      </form>
      <div className="chips conception-examples" aria-label="Exemples">
        {EXAMPLES.map((ex) => (
          <button key={ex} type="button" className="chip" onClick={() => conceive(ex)}>
            {ex}
          </button>
        ))}
      </div>

      {missed && (
        <div className="alert alert-info conception-missed" role="status" data-testid="conception-missed">
          <p>
            Je ne sais pas encore dessiner « {missed.phrase} ». {missed.all ? 'Voici ce que je sais dessiner :' : 'Voulais-tu dire :'}
            {missed.newWord && (
              <>
                <br />
                <small>
                  Choisis l’objet le plus proche : je retiendrai ce que veut dire « <strong data-testid="conception-new-word">{missed.newWord}</strong> ».
                </small>
              </>
            )}
          </p>
          <div className="chips">
            {(missed.all ? library.families.map((f) => f.def.id) : missed.suggestions).map((fid) => {
              const f = library.family(fid);
              return (
                f && (
                  <button key={fid} type="button" className="chip" onClick={() => pick(fid)} data-testid={`suggestion-${fid}`}>
                    {f.def.icon} {f.def.name}
                  </button>
                )
              );
            })}
            {!missed.all && (
              <button type="button" className="chip chip-ghost" onClick={() => setMissed({ ...missed, all: true })} data-testid="suggestion-all">
                Autre objet…
              </button>
            )}
          </div>
        </div>
      )}

      {note && (
        <p className={note.ok ? 'status-ok' : 'status-warn'} role={note.ok ? 'status' : 'alert'} data-testid="conception-note">
          {note.ok ? '✔ ' : '⚠ '}
          {note.text}
        </p>
      )}

      {current && family && (
        <section ref={objectRef} className="conception-object" aria-label={`Objet : ${current.plan.name}`} data-testid="conception-object" data-family={current.plan.family} data-size={size ? size.join(' ') : ''}>
          <div className="conception-stage">
            <Viewer file={file} effect={effect} intensity={intensity} />
            {size && (
              <p className="conception-size" data-testid="conception-size">
                {describeSize(size)}
              </p>
            )}
          </div>

          <div className="conception-side">
            <div className="conception-title">
              <span className="conception-icon" aria-hidden="true">
                {family.def.icon}
              </span>
              <input
                className="conception-name"
                value={current.plan.name}
                maxLength={60}
                aria-label="Nom de l’objet"
                onChange={(e) => {
                  const name = e.target.value;
                  setCurrent((c) => (c ? { ...c, plan: { ...c.plan, name } } : c));
                }}
                onBlur={() => change((p) => p)}
                data-testid="conception-name"
              />
            </div>
            {current.plan.phrase && <p className="muted conception-phrase">« {current.plan.phrase} »</p>}
            {notes.length > 0 && (
              <ul className="conception-notes" data-testid="conception-notes">
                {notes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            )}
            {size && (
              <dl className="conception-dims" aria-label="Dimensions">
                <div>
                  <dt>Largeur</dt>
                  <dd data-testid="dim-largeur">{fr(size[0])} cm</dd>
                </div>
                <div>
                  <dt>Profondeur</dt>
                  <dd data-testid="dim-profondeur">{fr(size[2])} cm</dd>
                </div>
                <div>
                  <dt>Hauteur</dt>
                  <dd data-testid="dim-hauteur">{fr(size[1])} cm</dd>
                </div>
              </dl>
            )}
            <div className="row conception-actions">
              <button className="btn btn-primary" onClick={place} disabled={!model} data-testid="conception-place">
                Placer dans ma scène
              </button>
              <button className="btn" onClick={exportGlb} disabled={!file} data-testid="conception-export">
                Exporter .glb
              </button>
              <button className="btn" onClick={close} data-testid="conception-close">
                Nouvel objet
              </button>
            </div>

            <details className="conception-panel" open>
              <summary>Réglages</summary>
              {family.def.params.map((p) => (
                <ParamControl key={p.id} def={p} value={current.plan.params[p.id] ?? p.default} onChange={(v) => setParam(p.id, v)} />
              ))}
            </details>
            <div className="conception-defaults">
              {isFamilyDefault(current.plan, memory, library) ? (
                <p className="muted" data-testid="conception-is-default">
                  <small>
                    {Object.hasOwn(memory.prefs, family.def.id) ? '✔ Ce sont tes réglages par défaut pour cette famille.' : 'Ce sont les réglages d’origine de cette famille.'}
                  </small>
                </p>
              ) : (
                <button
                  className="btn btn-small"
                  onClick={() => {
                    setMemory((m) => keepPrefs(m, current.plan, library));
                    setNote({ ok: true, text: `Les prochaines créations « ${family.def.name} » commenceront avec ces mesures et ces matières. La phrase garde le dernier mot.` });
                  }}
                  data-testid="conception-keep"
                >
                  Garder ces réglages par défaut
                </button>
              )}
              {Object.hasOwn(memory.prefs, family.def.id) && (
                <button
                  className="btn btn-small btn-ghost"
                  onClick={() => {
                    setMemory((m) => resetPrefs(m, family.def.id));
                    setNote({ ok: true, text: `Les créations « ${family.def.name} » reprennent les réglages d’origine.` });
                  }}
                  data-testid="conception-reset-prefs"
                >
                  Réglages d’origine
                </button>
              )}
            </div>
            <details className="conception-panel">
              <summary>Matières et couleurs</summary>
              {family.def.roles.map((r) => (
                <MaterialControl key={r.id} role={r} value={current.plan.materials[r.id]!} onChange={(m) => setMaterial(r.id, m)} />
              ))}
            </details>
            <details className="conception-panel">
              <summary>Style</summary>
              <div className="conception-param">
                <label htmlFor="conception-style">Style de l’image</label>
                <select id="conception-style" value={effect} onChange={(e) => setEffect(e.target.value as EffectId)} data-testid="conception-style">
                  {EFFECTS.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </div>
              {effect !== 'aucun' && (
                <div className="conception-param">
                  <label htmlFor="conception-intensity">Intensité : {Math.round(intensity * 100)} %</label>
                  <input id="conception-intensity" type="range" min={0} max={1} step={0.05} value={intensity} onChange={(e) => setIntensity(Number(e.target.value))} data-testid="conception-intensity" />
                </div>
              )}
              <p className="muted">
                <small>Le style change l’image, pas l’objet. D’autres styles (animé, crayonné, comics, réaliste…) arriveront avec l’étape 14k.</small>
              </p>
            </details>
          </div>
        </section>
      )}

      <section className="conception-collection" aria-labelledby="conception-collection-title">
        <h2 id="conception-collection-title">
          Ma collection <Badge tone="neutral">{creations.length}</Badge>
        </h2>
        {creations.length === 0 ? (
          <p className="muted">Tes créations apparaîtront ici. Elles sont gardées sur cet appareil.</p>
        ) : (
          <>
            <p className="muted" id="conception-hint">
              <small>Touche une création pour l’ouvrir. Maintiens le doigt dessus (ou appuie sur Suppr) pour faire apparaître la corbeille.</small>
            </p>
            <ul className="creations" data-testid="conception-collection">
              {creations.map((c) => {
                const f = library.family(c.plan.family);
                return (
                  <li key={c.id} className={`creation${armed === c.id ? ' armed' : ''}${current?.id === c.id ? ' current' : ''}`} data-creation={c.id}>
                    <button type="button" className="creation-open" aria-current={current?.id === c.id ? 'true' : undefined} aria-describedby="conception-hint" {...cardEvents(c)} data-testid="creation">
                      <span className="creation-icon" aria-hidden="true">
                        {f?.def.icon ?? '📦'}
                      </span>
                      <strong>{c.plan.name}</strong>
                      <small className="muted">{sizeOf(c.plan, library)}</small>
                    </button>
                    {armed === c.id && (
                      <button className="creation-trash" onClick={() => remove(c.id)} aria-label={`Supprimer « ${c.plan.name} »`} autoFocus data-testid="creation-trash">
                        <Icon name="trash" size={20} />
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </section>

      {(Object.keys(memory.words).length > 0 || Object.keys(memory.prefs).length > 0) && (
        <section className="conception-memory" aria-labelledby="conception-memory-title" data-testid="conception-memory">
          <h2 id="conception-memory-title">Ce que Forge a appris</h2>
          <p className="muted">
            <small>Gardé sur cet appareil. Oublie un mot ou des réglages quand tu veux.</small>
          </p>
          <ul className="memory-list">
            {Object.entries(memory.words)
              .reverse()
              .map(([word, fid]) => {
                const f = library.family(fid);
                return (
                  <li key={`w-${word}`} data-word={word}>
                    <span>
                      « {word} » → {f ? `${f.def.icon ?? ''} ${f.def.name}` : <em className="muted">famille absente</em>}
                    </span>
                    <button className="btn btn-small btn-ghost" onClick={() => setMemory((m) => forgetWord(m, word))} aria-label={`Oublier « ${word} »`} data-testid="forget-word">
                      Oublier
                    </button>
                  </li>
                );
              })}
            {Object.keys(memory.prefs).map((fid) => {
              const f = library.family(fid);
              return (
                <li key={`p-${fid}`} data-prefs={fid}>
                  <span>
                    {f ? `${f.def.icon ?? ''} ${f.def.name}` : <em className="muted">{fid} (famille absente)</em>} : tes réglages par défaut
                  </span>
                  <button className="btn btn-small btn-ghost" onClick={() => setMemory((m) => resetPrefs(m, fid))} aria-label={`Réglages d’origine pour « ${f?.def.name ?? fid} »`} data-testid="forget-prefs">
                    Réglages d’origine
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {removed && (
        <div className="toast" role="status" data-testid="conception-undo">
          <span>« {removed.creation.plan.name} » supprimé.</span>
          <button className="btn btn-small" onClick={undo}>
            Annuler
          </button>
        </div>
      )}
    </div>
  );
}
