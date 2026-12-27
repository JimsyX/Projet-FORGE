import {
  AXES,
  build,
  checkLibrary,
  describeSize,
  familyPlan,
  LibraryError,
  LIBRARY_FORMAT,
  LIBRARY_VERSION,
  MATERIALS,
  PART_MOVES,
  SHAPE_LABELS,
  SHAPES,
  toGlb,
  type Axis,
  type FamilyDef,
  type FormulaSource,
  type Library,
  type ParamDef,
  type PartDef,
  type PartMove,
  type RoleDef,
  type ShapeId,
} from '@eco/architect';
import type { AssetFile } from '@eco/engine';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Badge } from '../components/ui.tsx';
import { countFamilyCreations, purgeFamilyCreations } from './conception/collection.ts';
import { downloadFile } from './conception/download.ts';
import { checkFamily, duplicateFamily, EDITOR_LIMITS, importLibrary, isBuiltIn, libraryFile, loadMyFamilies, MAX_IMPORT_BYTES, mergeLibrary, saveMyFamilies, takenIds, tidyFamily, wordClashes, wordOf, type MyFamily } from './conception/library.ts';
import { forgetFamily, loadMemory, saveMemory } from './conception/memory.ts';
import { Viewer } from './conception/Viewer.tsx';
import { href, navigate } from '../router.ts';

type Note = { ok: boolean; text: string; details?: string[] };

const AXIS_LABELS: Record<Axis, string> = { hauteur: 'Hauteur', largeur: 'Largeur', longueur: 'Longueur', profondeur: 'Profondeur', diametre: 'Diamètre' };
const KIND_LABELS: Record<ParamDef['kind'], string> = { length: 'Longueur (cm)', count: 'Nombre', toggle: 'Option (oui/non)' };
const MIRRORS: { id: '' | NonNullable<PartDef['mirror']>; label: string }[] = [
  { id: '', label: '—' },
  { id: 'x', label: 'Gauche et droite' },
  { id: 'z', label: 'Avant et arrière' },
  { id: 'xz', label: 'Quatre coins' },
];
const XYZ = ['X', 'Y', 'Z'] as const;

const fileName = (base: string) => `${base.replace(/[^a-z0-9-]+/gi, '-').slice(0, 40) || 'bibliotheque'}.forge-formes.json`;
const exportFamilies = (defs: readonly FamilyDef[], name: string) => void downloadFile(fileName(name), `${JSON.stringify(libraryFile(defs), null, 2)}\n`, 'application/json');

/* ------------------------------------------------------------------------------------------ */
/* Petits champs                                                                               */
/* ------------------------------------------------------------------------------------------ */

/** « 12.5 » → « 12,5 ». */
const fr = (n: number) => String(n).replace('.', ',');

/** Un nombre : la valeur part dès qu'elle est lisible (aperçu en direct) ; sinon le champ le dit. */
function NumField({ value, onChange, label, testId }: { value: number; onChange: (n: number) => void; label: string; testId?: string }) {
  const [text, setText] = useState(fr(value));
  const parse = (t: string) => (t.trim() === '' ? NaN : Number(t.trim().replace(',', '.')));
  useEffect(() => setText((t) => (parse(t) === value ? t : fr(value))), [value]);
  const bad = !Number.isFinite(parse(text));
  return (
    <input
      className="shape-num"
      inputMode="decimal"
      aria-label={label}
      aria-invalid={bad || undefined}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        const n = parse(e.target.value);
        if (Number.isFinite(n)) onChange(n);
      }}
      onBlur={() => bad && setText(fr(value))}
      data-testid={testId}
    />
  );
}

/** Une formule (ou un nombre), lue par le calculateur borné de l'architecte. */
function FormulaField({ value, onChange, label, placeholder }: { value: FormulaSource | undefined; onChange: (v: string) => void; label: string; placeholder?: string }) {
  return <input className="shape-formula" spellCheck={false} autoCapitalize="off" autoComplete="off" aria-label={label} placeholder={placeholder} title={value === undefined ? undefined : String(value)} value={value === undefined ? '' : String(value)} onChange={(e) => onChange(e.target.value)} />;
}

/** Une liste de mots séparés par des virgules. */
function WordsField({ value, onChange, label, testId }: { value: readonly string[]; onChange: (words: string[]) => void; label: string; testId?: string }) {
  const [text, setText] = useState(value.join(', '));
  const split = (t: string) =>
    t
      .split(',')
      .map((w) => w.trim())
      .filter(Boolean);
  useEffect(() => setText((t) => (split(t).join('|') === value.join('|') ? t : value.join(', '))), [value]);
  return (
    <input
      aria-label={label}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        onChange(split(e.target.value));
      }}
      data-testid={testId}
    />
  );
}

function Section({ title, count, max, children, open = true }: { title: string; count: number; max: number; children: ReactNode; open?: boolean }) {
  return (
    <details className="conception-panel shape-section" open={open}>
      <summary>
        {title}{' '}
        <small className="muted">
          ({count} / {max})
        </small>
      </summary>
      {children}
    </details>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* L'éditeur d'une famille                                                                     */
/* ------------------------------------------------------------------------------------------ */

const nextId = (base: string, taken: Iterable<string>) => {
  const used = new Set(taken);
  let n = 1;
  while (used.has(`${base}${n}`)) n++;
  return `${base}${n}`;
};

/** L'aperçu d'une famille : son plan par défaut, construit et mis en .glb. */
function previewOf(def: FamilyDef): { file: AssetFile; size: string } | { error: string } {
  try {
    const library = checkLibrary({ format: LIBRARY_FORMAT, version: LIBRARY_VERSION, families: [def] });
    const plan = familyPlan(library, def.id);
    if (!plan) return { error: 'famille illisible' };
    const model = build(plan, library);
    return { file: { name: `${def.name}.glb`, bytes: toGlb(model) }, size: describeSize(model.size) };
  } catch (e) {
    return { error: e instanceof LibraryError ? e.issues.join(' ; ') : e instanceof Error ? e.message : String(e) };
  }
}

function FamilyEditor({ initial, readOnly, library, onSave, onDuplicate }: { initial: FamilyDef; readOnly: boolean; library: Library; onSave: (def: FamilyDef) => boolean; onDuplicate: () => void }) {
  const opening = useRef(initial);
  const [draft, setDraft] = useState<FamilyDef>(() => structuredClone(initial));
  const [saved, setSaved] = useState<FamilyDef>(initial);
  const [refused, setRefused] = useState(false);
  const issues = useMemo(() => checkFamily(draft), [draft]);
  const preview = useMemo(() => (issues.length ? null : previewOf(draft)), [draft, issues]);
  // Le dernier aperçu réussi reste affiché pendant qu'on corrige.
  const [shown, setShown] = useState<{ file: AssetFile; size: string } | null>(null);
  useEffect(() => {
    if (preview && 'file' in preview) setShown(preview);
  }, [preview]);
  const problems = issues.length ? issues : preview && 'error' in preview ? [preview.error] : [];
  const clashes = useMemo(() => wordClashes(draft, library), [draft, library]);

  // Une famille acceptée est gardée toute seule (regroupé : pas à chaque lettre).
  useEffect(() => {
    if (readOnly || problems.length || draft === saved) return;
    const timer = setTimeout(() => {
      const tidy = tidyFamily(draft);
      if (onSave(tidy)) {
        setSaved(draft);
        setRefused(false);
      } else setRefused(true);
    }, 400);
    return () => clearTimeout(timer);
  }, [draft, saved, problems.length, readOnly, onSave]);

  const edit = (change: (d: FamilyDef) => void) =>
    setDraft((d) => {
      const next = structuredClone(d);
      change(next);
      return next;
    });
  const params = draft.params ?? [];
  const lets = draft.lets ?? [];
  const roles = draft.roles ?? [];
  const parts = draft.parts ?? [];
  const lengths = params.filter((p) => p.kind === 'length');
  const names = [...params.map((p) => p.id), ...lets.map((l) => l.id)];

  const setParam = (i: number, change: (p: ParamDef) => void) => edit((d) => change(d.params[i]!));
  const setKind = (i: number, kind: ParamDef['kind']) =>
    setParam(i, (p) => {
      p.kind = kind;
      if (kind === 'toggle') Object.assign(p, { min: 0, max: 1, default: p.default >= 0.5 ? 1 : 0 });
      if (kind === 'count') {
        const lo = Math.max(0, Math.round(p.min));
        const hi = Math.min(50, Math.max(lo, Math.round(p.max)));
        Object.assign(p, { min: lo, max: hi, default: Math.min(hi, Math.max(lo, Math.round(p.default))) });
      }
      if (kind === 'length' && p.min <= 0) Object.assign(p, { min: 1, default: Math.max(1, p.default), max: Math.max(1, p.max) });
    });
  const setPart = (i: number, change: (p: PartDef) => void) => edit((d) => change(d.parts[i]!));
  const setTriple = (i: number, key: 'at' | 'size' | 'rotate', axis: number, v: string) =>
    setPart(i, (p) => {
      const t = [...(p[key] ?? [0, 0, 0])] as [FormulaSource, FormulaSource, FormulaSource];
      t[axis] = v;
      if (key === 'rotate' && t.every((x) => String(x).trim() === '' || String(x).trim() === '0')) delete p.rotate;
      else p[key] = t.map((x) => (key === 'rotate' && String(x).trim() === '' ? 0 : x)) as [FormulaSource, FormulaSource, FormulaSource];
    });
  const setOptional = (i: number, key: 'repeat' | 'when', v: string) =>
    setPart(i, (p) => {
      if (v.trim() === '') delete p[key];
      else p[key] = v;
    });

  const status = readOnly ? null : problems.length ? (
    <p className="status-warn" role="status" data-testid="shape-status">
      ⚠ Pas encore gardé : {problems.length} chose{problems.length > 1 ? 's' : ''} à corriger.
    </p>
  ) : refused ? (
    <p className="status-warn" role="alert" data-testid="shape-status">
      ⚠ Le stockage de cet appareil refuse de garder la famille (plein, ou navigation privée).
    </p>
  ) : draft === saved || JSON.stringify(tidyFamily(draft)) === JSON.stringify(tidyFamily(saved)) ? (
    <p className="status-ok" role="status" data-testid="shape-status">
      ✔ Gardée sur cet appareil.
    </p>
  ) : (
    <p className="muted" role="status" data-testid="shape-status">
      Enregistrement…
    </p>
  );

  return (
    <div className="shape-editor" data-testid="shape-editor" data-family={draft.id}>
      <div className="shape-top">
        <div className="conception-stage">
          <Viewer file={shown?.file ?? null} effect="aucun" intensity={1} />
          {shown && (
            <p className="conception-size" data-testid="shape-size">
              {shown.size}
            </p>
          )}
        </div>
        <div className="conception-side">
          {readOnly ? (
            <div className="alert alert-info">
              <p>Famille de départ : elle ne se modifie pas. Duplique-la pour créer la tienne.</p>
              <div className="row">
                <button className="btn btn-primary btn-small" onClick={onDuplicate} data-testid="shape-duplicate-this">
                  Dupliquer pour la modifier
                </button>
              </div>
            </div>
          ) : (
            status
          )}
          {problems.length > 0 && (
            <ul className="shape-issues" data-testid="shape-issues">
              {problems.slice(0, 8).map((p) => (
                <li key={p}>{p}</li>
              ))}
              {problems.length > 8 && <li>… et {problems.length - 8} autre(s).</li>}
            </ul>
          )}
          {clashes.length > 0 && (
            <p className="status-warn" data-testid="shape-clashes">
              <small>
                {clashes.map((c) => `« ${c.word} » désigne déjà « ${c.family} »`).join(' ; ')} : cette famille-là passera d’abord. Choisis un mot à elle seule (par exemple son nom en entier).
              </small>
            </p>
          )}
          <fieldset className="shape-fields" disabled={readOnly}>
            <div className="shape-field">
              <label htmlFor="shape-name">Nom</label>
              <input
                id="shape-name"
                value={draft.name ?? ''}
                maxLength={60}
                onChange={(e) => {
                  const name = e.target.value;
                  // Tant que le mot suit le nom, il change avec lui.
                  edit((d) => {
                    const follows = d.words?.length === 1 && d.words[0] === wordOf(d.name ?? '');
                    d.name = name;
                    if (follows && wordOf(name)) d.words = [wordOf(name)];
                  });
                }}
                data-testid="shape-name"
              />
            </div>
            <div className="shape-field shape-field-icon">
              <label htmlFor="shape-icon">Icône</label>
              <input id="shape-icon" value={draft.icon ?? ''} maxLength={8} onChange={({ target: { value } }) => edit((d) => (value ? (d.icon = value) : delete d.icon))} data-testid="shape-icon" />
            </div>
            <div className="shape-field shape-field-wide">
              <label htmlFor="shape-words">Mots pour la demander</label>
              <WordsField value={draft.words ?? []} onChange={(words) => edit((d) => (d.words = words))} label="Mots pour la demander, séparés par des virgules" testId="shape-words" />
              <small className="muted">Séparés par des virgules : « chaise de comptoir, chaise de bar ».</small>
            </div>
            <div className="shape-field shape-field-wide">
              <span className="shape-label">Mesures dans une phrase</span>
              <div className="shape-axes">
                {AXES.map((axis) => (
                  <label key={axis}>
                    <span>{AXIS_LABELS[axis]}</span>
                    <select value={draft.axes?.[axis] ?? ''} onChange={({ target: { value } }) => edit((d) => (value ? (d.axes[axis] = value) : delete d.axes[axis]))}>
                      <option value="">—</option>
                      {lengths.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
                <label>
                  <span>Sans précision</span>
                  <select value={draft.main} onChange={({ target: { value } }) => edit((d) => (d.main = value as Axis))} aria-label="Mesure comprise sans précision (« une lampe de 50 cm »)">
                    {AXES.filter((a) => draft.axes?.[a]).map((a) => (
                      <option key={a} value={a}>
                        {AXIS_LABELS[a]}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </div>
          </fieldset>
          {!readOnly && (
            <div className="row">
              <button className="btn btn-small" onClick={() => setDraft(structuredClone(opening.current))} disabled={JSON.stringify(draft) === JSON.stringify(opening.current)} data-testid="shape-revert">
                Annuler mes changements
              </button>
              <button className="btn btn-small" onClick={() => exportFamilies([tidyFamily(draft)], draft.id)} disabled={problems.length > 0} data-testid="shape-export">
                Exporter cette famille
              </button>
            </div>
          )}
        </div>
      </div>

      <fieldset className="shape-fields shape-tables" disabled={readOnly}>
        <Section title="Cotes" count={params.length} max={EDITOR_LIMITS.params}>
          <p className="muted">
            <small>Les mesures réglables, en centimètres. Les pièces s’en servent par leur nom (« hauteur », « largeur / 2 »).</small>
          </p>
          <div className="table-scroll">
            <table className="shape-table">
              <thead>
                <tr>
                  <th>Nom</th>
                  <th>Libellé</th>
                  <th>Sorte</th>
                  <th>Par défaut</th>
                  <th>Min</th>
                  <th>Max</th>
                  <th>
                    <span className="visually-hidden">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {params.map((p, i) => (
                  <tr key={i} data-testid="param-row" data-param={p.id}>
                    <td>
                      <input className="shape-id" spellCheck={false} aria-label="Nom de la cote" value={p.id} onChange={({ target: { value } }) => setParam(i, (x) => (x.id = value))} />
                    </td>
                    <td>
                      <input aria-label="Libellé" value={p.label} onChange={({ target: { value } }) => setParam(i, (x) => (x.label = value))} />
                    </td>
                    <td>
                      <select aria-label="Sorte" value={p.kind} onChange={(e) => setKind(i, e.target.value as ParamDef['kind'])}>
                        {(Object.keys(KIND_LABELS) as ParamDef['kind'][]).map((k) => (
                          <option key={k} value={k}>
                            {KIND_LABELS[k]}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <NumField label="Par défaut" value={p.default} onChange={(n) => setParam(i, (x) => (x.default = n))} />
                    </td>
                    <td>
                      <NumField label="Minimum" value={p.min} onChange={(n) => setParam(i, (x) => (x.min = n))} />
                    </td>
                    <td>
                      <NumField label="Maximum" value={p.max} onChange={(n) => setParam(i, (x) => (x.max = n))} />
                    </td>
                    <td>
                      <button className="btn btn-small btn-ghost" onClick={() => edit((d) => d.params.splice(i, 1))} aria-label={`Supprimer la cote « ${p.label} »`}>
                        ✕
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button
            className="btn btn-small"
            disabled={params.length >= EDITOR_LIMITS.params}
            onClick={() => edit((d) => d.params.push({ id: nextId('cote', names), label: 'Nouvelle cote', kind: 'length', default: 10, min: 1, max: 100 }))}
            data-testid="add-param"
          >
            + Ajouter une cote
          </button>
        </Section>

        <Section title="Valeurs calculées" count={lets.length} max={EDITOR_LIMITS.lets} open={lets.length > 0}>
          <p className="muted">
            <small>Des formules réutilisées par les pièces (« legH = hauteurAssise - epaisseur »). Une valeur peut se servir des cotes et des valeurs au-dessus d’elle.</small>
          </p>
          <div className="table-scroll">
            <table className="shape-table">
              <thead>
                <tr>
                  <th>Nom</th>
                  <th>Formule</th>
                  <th>
                    <span className="visually-hidden">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {lets.map((l, i) => (
                  <tr key={i} data-testid="let-row">
                    <td>
                      <input className="shape-id" spellCheck={false} aria-label="Nom de la valeur" value={l.id} onChange={({ target: { value } }) => edit((d) => (d.lets![i]!.id = value))} />
                    </td>
                    <td>
                      <FormulaField label="Formule" value={l.expr} onChange={(v) => edit((d) => (d.lets![i]!.expr = v))} />
                    </td>
                    <td>
                      <button className="btn btn-small btn-ghost" onClick={() => edit((d) => d.lets!.splice(i, 1))} aria-label={`Supprimer la valeur « ${l.id} »`}>
                        ✕
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button className="btn btn-small" disabled={lets.length >= EDITOR_LIMITS.lets} onClick={() => edit((d) => (d.lets ??= []).push({ id: nextId('valeur', names), expr: '0' }))}>
            + Ajouter une valeur
          </button>
        </Section>

        <Section title="Parties" count={roles.length} max={EDITOR_LIMITS.roles}>
          <p className="muted">
            <small>Chaque pièce appartient à une partie, qui a sa matière. Une matière dite sans partie (« en bois ») va aux parties principales.</small>
          </p>
          <div className="table-scroll">
            <table className="shape-table">
              <thead>
                <tr>
                  <th>Nom</th>
                  <th>Libellé</th>
                  <th>Mots</th>
                  <th>Matière</th>
                  <th>Couleur</th>
                  <th>Principale</th>
                  <th>
                    <span className="visually-hidden">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {roles.map((r, i) => (
                  <tr key={i} data-testid="role-row">
                    <td>
                      <input className="shape-id" spellCheck={false} aria-label="Nom de la partie" value={r.id} onChange={({ target: { value } }) => edit((d) => (d.roles[i]!.id = value))} />
                    </td>
                    <td>
                      <input aria-label="Libellé" value={r.label} onChange={({ target: { value } }) => edit((d) => (d.roles[i]!.label = value))} />
                    </td>
                    <td>
                      <WordsField label="Mots de la partie" value={r.words} onChange={(words) => edit((d) => (d.roles[i]!.words = words))} />
                    </td>
                    <td>
                      <select aria-label="Matière" value={r.material} onChange={({ target: { value } }) => edit((d) => (d.roles[i]!.material = value))}>
                        {MATERIALS.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <input
                        type="color"
                        aria-label="Couleur"
                        value={r.color ?? MATERIALS.find((m) => m.id === r.material)?.color ?? '#888888'}
                        onChange={({ target: { value } }) => edit((d) => (d.roles[i]!.color = value.toLowerCase()))}
                      />
                    </td>
                    <td>
                      <input type="checkbox" aria-label="Partie principale" checked={Boolean(r.main)} onChange={({ target: { checked } }) => edit((d) => (checked ? (d.roles[i]!.main = true) : delete d.roles[i]!.main))} />
                    </td>
                    <td>
                      <button className="btn btn-small btn-ghost" onClick={() => edit((d) => d.roles.splice(i, 1))} aria-label={`Supprimer la partie « ${r.label} »`}>
                        ✕
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button
            className="btn btn-small"
            disabled={roles.length >= EDITOR_LIMITS.roles}
            onClick={() => edit((d) => d.roles.push({ id: nextId('partie', roles.map((r) => r.id)), label: 'Nouvelle partie', words: [], material: 'bois' } satisfies RoleDef))}
          >
            + Ajouter une partie
          </button>
        </Section>

        <Section title="Pièces" count={parts.length} max={EDITOR_LIMITS.parts}>
          <p className="muted">
            <small>
              Des formes simples, placées par leur <strong>centre</strong> (le sol sous l’objet est à 0, Y monte, l’avant regarde vers Z). Formules permises : + − × ÷, min, max, abs, round, floor, sin, cos, si(condition, oui, non) ; « i » compte
              les copies.
            </small>
          </p>
          <p className="muted">
            <small>
              « Bouge comme » : dis ce qui bouge quand l’objet avance dans un jeu (une jambe, une aile, une roue…). Forge trouve l’articulation tout seul ; mets le même choix aux pièces qui bougent ensemble (la jambe et sa chaussure), puis touche{' '}
              <strong>▶ Voir bouger</strong>.
            </small>
          </p>
          <div className="table-scroll">
            <table className="shape-table shape-parts">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Nom</th>
                  <th>Forme</th>
                  <th>Partie</th>
                  <th>Symétrie</th>
                  <th>Copies</th>
                  <th>Si</th>
                  <th>
                    <span className="visually-hidden">Actions</span>
                  </th>
                </tr>
              </thead>
              {parts.map((p, i) => (
                <tbody key={i} className="shape-part" data-testid="part-row" aria-label={`Pièce ${i + 1} : ${p.name}`}>
                  <tr>
                    <td className="shape-part-number">{i + 1}</td>
                    <td>
                      <input aria-label="Nom de la pièce" value={p.name} onChange={({ target: { value } }) => setPart(i, (x) => (x.name = value))} />
                    </td>
                    <td>
                      <select aria-label="Forme" value={p.shape} onChange={({ target: { value } }) => setPart(i, (x) => (x.shape = value as ShapeId))}>
                        {SHAPES.map((s) => (
                          <option key={s} value={s}>
                            {SHAPE_LABELS[s]}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <select aria-label="Partie" value={p.role} onChange={({ target: { value } }) => setPart(i, (x) => (x.role = value))}>
                        {!roles.some((r) => r.id === p.role) && <option value={p.role}>{p.role} (inconnue)</option>}
                        {roles.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <select aria-label="Symétrie" value={p.mirror ?? ''} onChange={({ target: { value } }) => setPart(i, (x) => (value ? (x.mirror = value as PartDef['mirror']) : delete x.mirror))}>
                        {MIRRORS.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <FormulaField label="Copies" placeholder="1" value={p.repeat} onChange={(v) => setOptional(i, 'repeat', v)} />
                    </td>
                    <td>
                      <FormulaField label="Condition" placeholder="toujours" value={p.when} onChange={(v) => setOptional(i, 'when', v)} />
                    </td>
                    <td>
                      <div className="shape-row-actions">
                        <button className="btn btn-small btn-ghost" disabled={parts.length >= EDITOR_LIMITS.parts} onClick={() => edit((d) => d.parts.splice(i + 1, 0, structuredClone(d.parts[i]!)))} aria-label={`Dupliquer la pièce « ${p.name} »`}>
                          ⧉
                        </button>
                        <button className="btn btn-small btn-ghost" onClick={() => edit((d) => d.parts.splice(i, 1))} aria-label={`Supprimer la pièce « ${p.name} »`}>
                          ✕
                        </button>
                      </div>
                    </td>
                  </tr>
                  <tr>
                    <td />
                    <td colSpan={7}>
                      <div className="shape-geometry">
                        {(['at', 'size', 'rotate'] as const).map((key) => {
                          const title = key === 'at' ? 'Position' : key === 'size' ? 'Taille' : 'Rotation';
                          return (
                            <div key={key} className="shape-triple" role="group" aria-label={title}>
                              <span className="shape-triple-label">{key === 'rotate' ? `${title} (°)` : `${title} (cm)`}</span>
                              {XYZ.map((axis, a) => (
                                <FormulaField key={axis} label={`${title} ${axis}`} value={p[key]?.[a]} placeholder={key === 'rotate' ? '0' : axis} onChange={(v) => setTriple(i, key, a, v)} />
                              ))}
                            </div>
                          );
                        })}
                        <label className="shape-triple">
                          <span className="shape-triple-label">Bouge comme</span>
                          <select value={p.move ?? ''} onChange={({ target: { value } }) => setPart(i, (x) => (value ? (x.move = value as PartMove) : delete x.move))} aria-label="Bouge comme" data-testid="part-move">
                            <option value="">Automatique</option>
                            {PART_MOVES.map((m) => (
                              <option key={m.id} value={m.id}>
                                {m.label}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                    </td>
                  </tr>
                </tbody>
              ))}
            </table>
          </div>
          <button
            className="btn btn-small"
            disabled={parts.length >= EDITOR_LIMITS.parts || roles.length === 0}
            onClick={() => edit((d) => d.parts.push({ name: 'Nouvelle pièce', shape: 'box', role: d.roles[0]!.id, at: [0, 5, 0], size: [10, 10, 10] }))}
            data-testid="add-part"
          >
            + Ajouter une pièce
          </button>
        </Section>
      </fieldset>
    </div>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* La page                                                                                     */
/* ------------------------------------------------------------------------------------------ */

/**
 * La bibliothèque de formes de la Conception 3D (14f-3) : les familles de départ, et les tiennes.
 * Duplique une famille, change ses cotes, ses parties et ses pièces dans des tableaux, avec
 * l'aperçu 3D en direct ; importe ou exporte des familles en JSON. Tout reste sur l'appareil.
 */
export default function ShapeLibrary({ family }: { family?: string }) {
  const [mine, setMine] = useState<MyFamily[]>(() => loadMyFamilies());
  const library = useMemo(() => mergeLibrary(mine), [mine]);
  const [note, setNote] = useState<Note>();
  const [naming, setNaming] = useState<{ source: string; name: string } | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const importer = useRef<HTMLInputElement>(null);
  const builtIns = library.families.filter((f) => isBuiltIn(f.def.id));
  const latest = useRef(mine);
  latest.current = mine;

  // Ouvrir une autre famille efface le message de la précédente.
  useEffect(() => {
    setNote(undefined);
    setNaming(null);
    setConfirming(null);
  }, [family]);

  /** Garde tes familles tout de suite (l'éditeur, lui, regroupe ses changements). */
  const commit = (next: MyFamily[]): boolean => {
    if (!saveMyFamilies(next)) {
      setNote({ ok: false, text: 'Le stockage de cet appareil refuse de garder la bibliothèque (plein, ou navigation privée).' });
      return false;
    }
    latest.current = next;
    setMine(next);
    return true;
  };

  const saveFamily = useMemo(
    () => (def: FamilyDef) => {
      const next = latest.current.map((f) => (f.def.id === def.id ? { def, issues: [] } : f));
      if (!saveMyFamilies(next)) return false;
      latest.current = next;
      setMine(next);
      return true;
    },
    [],
  );

  const duplicate = (sourceId: string, name: string) => {
    const source = library.family(sourceId)?.def ?? mine.find((f) => f.def.id === sourceId)?.def;
    if (!source) return;
    if (!wordOf(name)) {
      setNote({ ok: false, text: 'Donne un nom avec des lettres : il sert aussi de mot pour demander la famille.' });
      return;
    }
    const def = duplicateFamily(source, name, takenIds(mine));
    if (commit([...mine, { def, issues: checkFamily(def) }])) {
      setNaming(null);
      navigate({ name: 'formes', family: def.id });
    }
  };

  const remove = (id: string) => {
    if (!purgeFamilyCreations(id)) {
      setNote({ ok: false, text: 'Le stockage de cet appareil refuse le changement : rien n’a été supprimé.' });
      return;
    }
    saveMemory(forgetFamily(loadMemory(), id));
    const gone = mine.find((f) => f.def.id === id);
    if (commit(mine.filter((f) => f.def.id !== id))) {
      setConfirming(null);
      setNote({ ok: true, text: `« ${gone?.def.name ?? id} » est supprimée.` });
      if (family === id) navigate({ name: 'formes' });
    }
  };

  const importFile = async (file: File) => {
    setNote(undefined);
    if (file.size > MAX_IMPORT_BYTES) {
      setNote({ ok: false, text: `Ce fichier est trop gros (plus de ${MAX_IMPORT_BYTES / 1_000_000} Mo).` });
      return;
    }
    try {
      const { families, notes } = importLibrary(await file.text(), mine);
      if (commit([...mine, ...families.map((def) => ({ def, issues: [] }))])) {
        setNote({ ok: true, text: `${families.length} famille${families.length > 1 ? 's' : ''} importée${families.length > 1 ? 's' : ''} : ${families.map((f) => f.name).join(', ')}.`, details: notes });
      }
    } catch (e) {
      const issues = e instanceof LibraryError ? e.issues : [e instanceof Error ? e.message : String(e)];
      setNote({ ok: false, text: 'Ce fichier n’a pas été importé :', details: issues.slice(0, 8) });
    }
  };

  const noteView = note && (
    <div className={note.ok ? 'status-ok' : 'status-warn'} role={note.ok ? 'status' : 'alert'} data-testid="shape-note">
      <p>
        {note.ok ? '✔ ' : '⚠ '}
        {note.text}
      </p>
      {note.details && note.details.length > 0 && (
        <ul>
          {note.details.map((d) => (
            <li key={d}>{d}</li>
          ))}
        </ul>
      )}
    </div>
  );

  // Une famille ouverte.
  if (family) {
    const own = mine.find((f) => f.def.id === family);
    const start = isBuiltIn(family) ? library.family(family)?.def : undefined;
    const def = own?.def ?? start;
    return (
      <div className="page conception shape-library">
        <header className="page-head">
          <div>
            <p className="eyebrow">
              <a href={href({ name: 'formes' })}>Bibliothèque de formes</a>
            </p>
            <h1>
              {def?.icon} {def?.name ?? 'Famille introuvable'}
            </h1>
          </div>
          <div className="page-head-actions">
            {own && <Badge tone="accent">à toi</Badge>}
            {start && <Badge tone="neutral">de départ</Badge>}
          </div>
        </header>
        {noteView}
        {!def ? (
          <p>
            Cette famille n’existe pas (ou plus). <a href={href({ name: 'formes' })}>Revenir à la bibliothèque</a>
          </p>
        ) : naming ? (
          <NameForm naming={naming} setNaming={setNaming} onDone={duplicate} />
        ) : (
          <FamilyEditor key={def.id} initial={def} readOnly={!own} library={library} onSave={saveFamily} onDuplicate={() => setNaming({ source: def.id, name: `${def.name} à moi` })} />
        )}
      </div>
    );
  }

  const card = (def: FamilyDef, actions: ReactNode, extra?: ReactNode) => (
    <li key={def.id} className="shape-card" data-family={def.id} data-testid="shape-card">
      <span className="creation-icon" aria-hidden="true">
        {def.icon ?? '📦'}
      </span>
      <div className="shape-card-text">
        <strong>{def.name}</strong>
        <small className="muted">
          {Array.isArray(def.parts) ? `${def.parts.length} pièce${def.parts.length > 1 ? 's' : ''}` : ''}
          {Array.isArray(def.words) && def.words.length ? ` · « ${def.words.slice(0, 3).join(' », « ')} »` : ''}
        </small>
        {extra}
      </div>
      <div className="shape-card-actions">{actions}</div>
    </li>
  );

  return (
    <div className="page conception shape-library">
      <header className="page-head">
        <div>
          <p className="eyebrow">
            <a href={href({ name: 'conception' })}>Conception 3D</a>
          </p>
          <h1>Bibliothèque de formes</h1>
          <p className="lead">Chaque famille d’objets est décrite par des données : des cotes, des parties et des pièces simples. Duplique une famille pour créer la tienne ; tout reste sur cet appareil.</p>
        </div>
        <div className="page-head-actions">
          <button className="btn btn-small" onClick={() => importer.current?.click()} data-testid="shape-import">
            Importer (.json)
          </button>
          <input
            ref={importer}
            type="file"
            accept=".json,application/json"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void importFile(file);
            }}
            data-testid="shape-import-file"
          />
          <button className="btn btn-small" disabled={!mine.some((f) => f.issues.length === 0)} onClick={() => exportFamilies(mine.filter((f) => f.issues.length === 0).map((f) => f.def), 'mes-familles')} data-testid="shape-export-all">
            Exporter mes familles
          </button>
        </div>
      </header>
      {noteView}

      <section aria-labelledby="mine-title">
        <h2 id="mine-title" className="shape-heading">
          Mes familles <Badge tone="neutral">{mine.length}</Badge>
        </h2>
        {mine.length === 0 ? (
          <p className="muted">Pas encore de famille à toi. Duplique une famille de départ ci-dessous : tu pourras changer ses mesures, ses parties et ses pièces.</p>
        ) : (
          <ul className="shape-cards" data-testid="shape-mine">
            {mine.map((f) =>
              card(
                f.def,
                confirming === f.def.id ? (
                  <>
                    <button className="btn btn-small btn-danger" onClick={() => remove(f.def.id)} data-testid="shape-confirm-delete">
                      Confirmer
                    </button>
                    <button className="btn btn-small btn-ghost" onClick={() => setConfirming(null)}>
                      Garder
                    </button>
                  </>
                ) : (
                  <>
                    <a className="btn btn-small" href={href({ name: 'formes', family: f.def.id })} data-testid="shape-edit">
                      Modifier
                    </a>
                    <button className="btn btn-small btn-ghost" onClick={() => setConfirming(f.def.id)} data-testid="shape-delete">
                      Supprimer
                    </button>
                  </>
                ),
                <>
                  {f.issues.length > 0 && (
                    <small className="status-warn" data-testid="shape-refused">
                      ⚠ Refusée : {f.issues[0]}
                      {f.issues.length > 1 ? ` (et ${f.issues.length - 1} autre(s))` : ''}
                    </small>
                  )}
                  {confirming === f.def.id && (
                    <small className="status-warn" data-testid="shape-delete-warning">
                      {(() => {
                        const n = countFamilyCreations(f.def.id);
                        return `Supprimer « ${f.def.name} »${n ? ` et ${n === 1 ? 'la création qui l’utilise' : `les ${n} créations qui l’utilisent`}` : ''} ? Ce qu’elle a appris est oublié aussi.`;
                      })()}
                    </small>
                  )}
                </>,
              ),
            )}
          </ul>
        )}
      </section>

      <section aria-labelledby="start-title">
        <h2 id="start-title" className="shape-heading">
          Familles de départ <Badge tone="neutral">{builtIns.length}</Badge>
        </h2>
        <ul className="shape-cards" data-testid="shape-built-in">
          {builtIns.map((f) =>
            card(
              f.def,
              <>
                <a className="btn btn-small btn-ghost" href={href({ name: 'formes', family: f.def.id })} data-testid="shape-view">
                  Voir
                </a>
                <button className="btn btn-small" onClick={() => setNaming({ source: f.def.id, name: '' })} data-testid="shape-duplicate">
                  Dupliquer
                </button>
              </>,
              naming?.source === f.def.id && <NameForm naming={naming} setNaming={setNaming} onDone={duplicate} />,
            ),
          )}
        </ul>
      </section>
    </div>
  );
}

/** Le nom d'une nouvelle famille (il sert aussi de mot pour la demander). */
function NameForm({ naming, setNaming, onDone }: { naming: { source: string; name: string }; setNaming: (n: { source: string; name: string } | null) => void; onDone: (source: string, name: string) => void }) {
  return (
    <form
      className="shape-name-form"
      onSubmit={(e) => {
        e.preventDefault();
        onDone(naming.source, naming.name);
      }}
      data-testid="shape-name-form"
    >
      <label htmlFor="shape-new-name">
        <strong>Nom de ta nouvelle famille</strong> <small className="muted">(copie de « {naming.source} ») : il sert aussi de mot pour la demander.</small>
      </label>
      <div className="conception-ask">
        <input id="shape-new-name" autoFocus maxLength={60} value={naming.name} placeholder="Par exemple : Chaise de comptoir" onChange={(e) => setNaming({ ...naming, name: e.target.value })} data-testid="shape-new-name" />
        <button className="btn btn-primary" type="submit" disabled={!naming.name.trim()} data-testid="shape-create">
          Créer
        </button>
        <button className="btn" type="button" onClick={() => setNaming(null)}>
          Annuler
        </button>
      </div>
    </form>
  );
}
