import {
  applyLook,
  ASSET_ACCEPT,
  AssetLoadError,
  checkRecipe,
  cleanName,
  CUSTOM_SETTINGS,
  customMatter,
  EDITOR_BODIES,
  EDITOR_LIMITS,
  EDITOR_SHAPES,
  EDITOR_TOOLS,
  EditorGestures,
  EFFECTS,
  GAME_EXTENSION,
  GAME_LIMITS,
  GameAudio,
  GameFileError,
  gameFileName,
  hasPlay,
  isMatterId,
  loadLocalSceneData,
  lookOf,
  matterInfo,
  MATTERS,
  newRecipe,
  PLAY_MOODS,
  playProblems,
  readScene,
  RECIPE_LIMITS,
  RECIPE_TEMPLATES,
  saveLocalScene,
  SCENE_FILE_EXTENSION,
  SCENE_FILE_MAX_BYTES,
  SCENE_STORAGE_KEY,
  splitImport,
  toEditorError,
  usedSettings,
  usualMatter,
  writeSceneFile,
  type AssetInfo,
  type EditorObject,
  type EditorState,
  type EditorBody,
  type EditorTool,
  type EffectId,
  type EngineHandle,
  type GameFile,
  type GameRecord,
  type GestureTarget,
  type Matter,
  type MatterSetting,
  type PlaySetup,
  type PointerInput,
  type Recipe,
  type SceneLook,
  type SoundSamples,
  type ViewAngle,
} from '@eco/engine';
import { describeSize, type Plan } from '@eco/architect';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from 'react';
import { Badge } from '../components/ui.tsx';
import { saveBytes } from '../platform.ts';
import { href } from '../router.ts';
import { conceptionLibrary } from './conception/library.ts';
import { generateCharacterFile } from './characters/generate.ts';
import { loadCharacters, stampOf, takeCharacter, type Character } from './characters/shelf.ts';
import { glbFile, rememberSceneModel, sceneModelPlan, takePlacement } from './conception/scene-link.ts';
import { coverFromPhoto, exportGame, importGame, soundLabel, type OpenedGame } from './engine/game-export.ts';
import type { LevelScene } from './engine/levels.ts';
import { LISTING_SHAPES } from './engine/listing.ts';
import Publish from './Publish.tsx';
import { humanFile, READY_HUMANS, type ReadyHuman } from './engine/humans.ts';
import { modelShelf } from './engine/models.ts';
import { motionChoices, motionHint, withAlive, withMood, withMotion } from './engine/motion.ts';
import { loadWithSource, sourceOf } from './engine/sources.ts';
import RulesEditor from './engine/RulesEditor.tsx';
import { DEFAULT_AROUND, DEFAULT_HERO_SPEED, EARTH, EMPTY_PLAY, movesLike, NEW_PLAY, sceneGroups, type SoundChoice } from './engine/rules.ts';
import { EDITOR_VIEWS, editorAim, fillsView } from './engine/view.ts';
import { cellMiddle, startCell } from './map/plan.ts';
import { setMode, useMode } from './project/mode.ts';

const MatterGraph = lazy(() => import('./engine/MatterGraph.tsx'));
const MapPanel = lazy(() => import('./map/MapPanel.tsx'));

type Note = { ok: boolean; text: string };
/** Un modèle à placer dès qu'il sera prêt ; `plan` : un objet de la Conception 3D, posé à sa vraie taille. */
type Placing = { id: number; plan?: Plan };

const KIND_ICONS: Record<string, string> = { cube: '🟦', sphere: '⚪', cylinder: '🛢️', plane: '⬜', ramp: '📐', stairs: '🪜', asset: '🏠' };
/** Un modèle qui bouge est un personnage (14q). */
const iconOf = (o: EditorObject) => (o.motion ? '🧍' : KIND_ICONS[o.kind]);

/** Le nom et la version du jeu que la scène devient (« 🎮 Exporter le jeu »). */
export interface SceneGame {
  name: string;
  version: string;
  /** Le projet de la scène : il donne à l'application Android son identifiant (14h). */
  projectId?: string;
}
const LAB_GAME: SceneGame = { name: 'Ma scène', version: '0.1.0' };

/** Où la scène est gardée : un niveau d'un projet (14n-1), ou la scène du Laboratoire. */
export interface SceneKeeper {
  /** La scène gardée ; lève une erreur si elle est illisible. */
  load(): LevelScene;
  /** `false` si l'appareil refuse (stockage plein). */
  save(scene: LevelScene): boolean | Promise<boolean>;
}
const LAB_SCENE: SceneKeeper = {
  load: () => loadLocalSceneData(),
  save: ({ objects, play, look, matters, map }) => saveLocalScene(objects, undefined, SCENE_STORAGE_KEY, play, look, matters, map),
};

/** Ce que la scène demande au projet dont elle est un niveau (14n-1, voir ProjectScene). */
export interface SceneLevels {
  /** Le projet a plusieurs niveaux. */
  several: boolean;
  /** Comment on bouge et marche dans les autres niveaux (14p-4, 14q-4) : un niveau neuf fera comme eux. */
  others: Pick<PlaySetup, 'lively' | 'gait'> | undefined;
  /** « ▶ Jouer ce niveau ». */
  playHref: string;
  /** Les octets du jeu entier, tous niveaux compris. */
  makeGame(version: string, cover?: Uint8Array): Promise<Uint8Array>;
  /** Reçoit les niveaux d'un jeu qui en a plusieurs. */
  openGame(opened: OpenedGame): Promise<void>;
  /** Un jeu d'un seul niveau vient d'être ouvert dans ce niveau : son record (14n-2), s'il en a un. */
  openRecord(record: GameRecord | undefined): Promise<void>;
}

/** Octets → « 3,4 Mo ». */
const mb = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} Mo`;

/** Millimètres → centimètres affichés (« 12,5 »). */
const cm = (mm: number) => String(mm / 10).replace('.', ',');
/** Texte saisi en centimètres → millimètres entiers (ou `null` s'il n'est pas lisible). */
function parseCm(text: string): number | null {
  const n = Number(text.trim().replace(',', '.'));
  return Number.isFinite(n) && text.trim() !== '' ? Math.round(n * 10) : null;
}

/** Un champ numérique qui n'envoie sa valeur qu'à la fin de la saisie (une seule étape d'historique). */
function NumberField({ label, value, unit, onCommit, testId }: { label: string; value: string; unit: string; onCommit: (text: string) => void; testId: string }) {
  // `null` : rien en cours de saisie, le champ montre la valeur de l'objet. Une saisie refusée (ou
  // illisible) y revient ; une saisie gardée s'y voit aussitôt (pas l'ancienne valeur un instant,
  // qu'un champ quitté juste après aurait remise).
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    if (draft !== value) onCommit(draft);
    setDraft(null);
  };
  return (
    <label className="editor-field">
      <span>{label}</span>
      <span className="editor-input">
        <input
          inputMode="decimal"
          value={draft ?? value}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit();
            if (e.key === 'Escape') setDraft(null);
          }}
          data-testid={testId}
        />
        <small className="muted">{unit}</small>
      </span>
    </label>
  );
}

/** Le panneau des propriétés de l'objet choisi : nom, groupe, position, rotation, taille, couleur. */
function Properties({ object, asset, character, groups, onChange, own }: { object: EditorObject; asset?: AssetInfo; character?: string; groups: readonly string[]; onChange: (next: EditorObject) => void; own: OwnMatters }) {
  const [name, setName] = useState(object.name);
  useEffect(() => setName(object.name), [object.name]);
  const [group, setGroup] = useState(object.group ?? '');
  useEffect(() => setGroup(object.group ?? ''), [object.group]);
  const color = useRef<HTMLInputElement>(null);
  // La couleur n'est envoyée qu'une fois choisie (événement « change »), pas à chaque nuance survolée.
  useEffect(() => {
    const input = color.current;
    if (!input) return;
    input.value = object.color;
    const done = () => {
      if (input.value.toLowerCase() !== object.color) onChange({ ...object, color: input.value.toLowerCase() });
    };
    input.addEventListener('change', done);
    return () => input.removeEventListener('change', done);
  }, [object, onChange]);

  const axis = (field: 'position' | 'size', i: 0 | 1 | 2) => (text: string) => {
    const mm = parseCm(text);
    if (mm === null) return;
    const next = [...object[field]] as [number, number, number];
    next[i] = mm;
    onChange({ ...object, [field]: next });
  };
  const commitName = () => {
    if (name.trim() && name !== object.name) onChange({ ...object, name: name.trim() });
    else setName(object.name);
  };
  // Le groupe (14i) : les objets d'un même groupe obéissent ensemble à une règle. Vide : aucun.
  const commitGroup = () => {
    const next = group.trim();
    if (next === (object.group ?? '')) return setGroup(next);
    if (next === '') {
      const { group: _gone, ...rest } = object;
      onChange(rest);
    } else if (cleanName(next, EDITOR_LIMITS.maxGroupChars)) onChange({ ...object, group: next });
    else setGroup(object.group ?? '');
  };
  return (
    <div className="editor-props" data-testid="editor-properties" data-object-id={object.id}>
      <label className="editor-field editor-wide">
        <span>Nom</span>
        <input value={name} maxLength={EDITOR_LIMITS.maxNameChars} onChange={(e) => setName(e.target.value)} onBlur={commitName} onKeyDown={(e) => e.key === 'Enter' && commitName()} data-testid="editor-name" />
      </label>
      <label className="editor-field editor-wide">
        <span>
          Groupe <small className="muted">(une règle vise tout le groupe : « Pièce », « Mur »…)</small>
        </span>
        <input value={group} list="editor-groups" placeholder="aucun" maxLength={EDITOR_LIMITS.maxGroupChars} onChange={(e) => setGroup(e.target.value)} onBlur={commitGroup} onKeyDown={(e) => e.key === 'Enter' && commitGroup()} data-testid="editor-group" />
        <datalist id="editor-groups">
          {groups.map((g) => (
            <option key={g} value={g} />
          ))}
        </datalist>
      </label>
      <fieldset className="editor-group">
        <legend>Position</legend>
        <NumberField label="X" unit="cm" value={cm(object.position[0])} onCommit={axis('position', 0)} testId="editor-pos-x" />
        <NumberField label="Hauteur" unit="cm" value={cm(object.position[1])} onCommit={axis('position', 1)} testId="editor-pos-y" />
        <NumberField label="Z" unit="cm" value={cm(object.position[2])} onCommit={axis('position', 2)} testId="editor-pos-z" />
      </fieldset>
      <fieldset className="editor-group">
        <legend>Taille</legend>
        <NumberField label="Largeur" unit="cm" value={cm(object.size[0])} onCommit={axis('size', 0)} testId="editor-size-x" />
        <NumberField label="Hauteur" unit="cm" value={cm(object.size[1])} onCommit={axis('size', 1)} testId="editor-size-y" />
        <NumberField label="Profondeur" unit="cm" value={cm(object.size[2])} onCommit={axis('size', 2)} testId="editor-size-z" />
      </fieldset>
      <div className="editor-group">
        <NumberField
          label="Rotation"
          unit="°"
          value={String(object.yaw)}
          onCommit={(text) => {
            const n = Number(text.trim().replace(',', '.'));
            if (Number.isFinite(n) && text.trim() !== '') onChange({ ...object, yaw: ((Math.round(n) % 360) + 360) % 360 });
          }}
          testId="editor-yaw"
        />
        <label className="editor-field">
          <span>Couleur</span>
          <input ref={color} type="color" defaultValue={object.color} data-testid="editor-color" />
        </label>
      </div>
      {character && (
        <a className="btn btn-small editor-wide" href={href({ name: 'personnages', id: character })} data-testid="editor-edit-character">
          ✏️ Modifier ce personnage
        </a>
      )}
      {asset && <MotionPanel object={object} asset={asset} onChange={onChange} />}
      <MatterPanel object={object} onChange={onChange} own={own} />
      <fieldset className="editor-group">
        <legend>
          Physique <small className="muted">(si le jeu a une gravité)</small>
        </legend>
        <label className="editor-field">
          <span>Corps</span>
          <select
            value={object.body ?? 'fixed'}
            onChange={(e) => {
              const body = e.target.value as EditorBody;
              const { body: _gone, ...rest } = object;
              onChange(body === 'fixed' ? rest : { ...rest, body });
            }}
            title={EDITOR_BODIES.find((b) => b.id === (object.body ?? 'fixed'))?.hint}
            data-testid="editor-body"
          >
            {EDITOR_BODIES.map((b) => (
              <option key={b.id} value={b.id}>
                {b.label}
              </option>
            ))}
          </select>
        </label>
        <NumberField
          label="Rebond"
          unit="%"
          value={String(object.bounce ?? 0)}
          onCommit={(text) => {
            const n = Number(text.trim().replace(',', '.'));
            if (!Number.isFinite(n) || text.trim() === '') return;
            const bounce = Math.min(EDITOR_LIMITS.maxBounce, Math.max(0, Math.round(n)));
            const { bounce: _gone, ...rest } = object;
            onChange(bounce === 0 ? rest : { ...rest, bounce });
          }}
          testId="editor-bounce"
        />
        <small className="muted editor-wide" data-testid="editor-body-hint">
          {EDITOR_BODIES.find((b) => b.id === (object.body ?? 'fixed'))?.hint}
        </small>
      </fieldset>
    </div>
  );
}

/** Ce qui fait bouger un personnage à squelette (14q) : Forge, les mouvements de son fichier, ou rien. */
function MotionPanel({ object, asset, onChange }: { object: EditorObject; asset: AssetInfo; onChange: (next: EditorObject) => void }) {
  if (asset.stiff) {
    return (
      <p className="muted editor-wide" data-testid="editor-motion-stiff">
        <small>🦴 Ce modèle a un squelette, mais Forge ne sait pas le faire bouger ({asset.stiff}). Il reste comme une statue ; tout le reste marche.</small>
      </p>
    );
  }
  if (!asset.rig) return null;
  const { usual, clips } = motionChoices(asset.rig);
  const known = [...usual, ...clips].some((c) => c.value === (object.motion ?? ''));
  return (
    <fieldset className="editor-group" data-testid="editor-motion-panel">
      <legend>Mouvements</legend>
      <label className="editor-field editor-wide">
        <span>Qu’est-ce qui le fait bouger ?</span>
        <select value={object.motion ?? ''} onChange={(e) => onChange(withMotion(object, e.target.value))} data-testid="editor-motion">
          {usual.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
          {clips.length > 0 && (
            <optgroup label="Un mouvement de son fichier, en boucle">
              {clips.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </optgroup>
          )}
          {!known && <option value={object.motion}>{object.motion} (absent du fichier)</option>}
        </select>
      </label>
      <small className="muted editor-wide" data-testid="editor-motion-hint">
        {motionHint(asset.rig, object.motion)} On le voit avec « ▶ Jouer ».
      </small>
      {object.motion !== undefined && asset.face && <FaceFields object={object} onChange={onChange} />}
      {object.motion !== undefined && !asset.face && asset.rig.human && (
        <small className="muted editor-wide" data-testid="editor-no-face">
          🙂 Son fichier n’a pas d’expressions : il bouge, mais son visage reste immobile.
        </small>
      )}
    </fieldset>
  );
}

/** Son visage (14q-2) : l'expression du départ, et s'il vit tout seul. */
function FaceFields({ object, onChange }: { object: EditorObject; onChange: (next: EditorObject) => void }) {
  return (
    <>
      <label className="editor-field editor-wide">
        <span>Son expression au départ</span>
        <select value={object.mood ?? ''} onChange={(e) => onChange(withMood(object, e.target.value))} data-testid="editor-mood">
          <option value="">😐 Calme</option>
          {PLAY_MOODS.map((m) => (
            <option key={m.id} value={m.id}>
              {m.face} {m.short}
            </option>
          ))}
        </select>
      </label>
      <label className="check editor-wide">
        <input type="checkbox" checked={object.alive === true} onChange={(e) => onChange(withAlive(object, e.target.checked))} data-testid="editor-alive" />
        <span>Son visage vit : il cligne des yeux, respire, et regarde le héros tout proche</span>
      </label>
      <small className="muted editor-wide">Pour le faire sourire ou parler pendant le jeu : « Règles du jeu », puis « exprimer une émotion » ou « afficher un texte, ou faire parler ».</small>
    </>
  );
}

/**
 * Un réglage d'une matière, de 0 à 100. La barre glisse librement ; la valeur n'est envoyée au moteur
 * qu'une fois relâchée (événement « change ») : une seule étape à annuler.
 */
function MatterSlider({ setting, value, onCommit, testId }: { setting: MatterSetting; value: number; onCommit: (value: number) => void; testId: string }) {
  const range = useRef<HTMLInputElement>(null);
  const [shown, setShown] = useState(value);
  useEffect(() => setShown(value), [value]);
  useEffect(() => {
    const input = range.current;
    if (!input) return;
    const done = () => {
      if (Number(input.value) !== value) onCommit(Number(input.value));
    };
    input.addEventListener('change', done);
    return () => input.removeEventListener('change', done);
  }, [value, onCommit]);
  return (
    <label className="editor-field">
      <span>
        {setting.label} : {shown} %{' '}
        <small className="muted">
          ({setting.low} → {setting.high})
        </small>
      </span>
      <input ref={range} type="range" min={0} max={100} step={5} value={shown} onChange={(e) => setShown(Number(e.target.value))} data-testid={testId} />
    </label>
  );
}

/** Les matières faites soi-même de la scène, et de quoi en créer ou en modifier une. */
interface OwnMatters {
  recipes: readonly Recipe[];
  /** Crée une matière d'après un modèle, la donne à cet objet et l'ouvre. */
  create: (templateId: string, object: EditorObject) => void;
  edit: (recipeId: number) => void;
}
/** Dans la liste des matières, « recette:3 » désigne la recette n° 3. */
const OWN = 'recette:';

/**
 * La matière vivante d'un objet (14k-3) : eau, lave, hologramme, métal, et ses trois réglages. La
 * choisir lui donne aussi sa couleur habituelle, dans la même étape (« Annuler » rend l'ancienne).
 *
 * 14k-3b : les matières faites soi-même (« Mes matières ») se choisissent dans la même liste ; les
 * fabriquer et les modifier est réservé au mode Expert.
 */
function MatterPanel({ object, onChange, own }: { object: EditorObject; onChange: (next: EditorObject) => void; own: OwnMatters }) {
  const expert = useMode() === 'expert';
  const [picking, setPicking] = useState(false);
  const matter = object.matter;
  const recipe = matter?.kind === 'custom' ? own.recipes.find((r) => r.id === matter.recipe) : undefined;
  const info = matter && matter.kind !== 'custom' ? matterInfo(matter.kind) : undefined;
  const used = recipe && usedSettings(recipe);
  // Une matière faite soi-même ne montre que les barres dont elle se sert.
  const bars = info?.settings.map((setting, n) => ({ setting, n })) ?? CUSTOM_SETTINGS.map((setting, n) => ({ setting, n })).filter(({ n }) => used?.[n]);
  const choose = (id: string) => {
    const { matter: _gone, ...rest } = object;
    if (id.startsWith(OWN)) onChange({ ...rest, matter: customMatter(Number(id.slice(OWN.length))) });
    else onChange(isMatterId(id) ? { ...rest, matter: usualMatter(id), color: matterInfo(id).color } : rest);
  };
  const set = useCallback(
    (n: number, value: number) => {
      if (!matter) return;
      const settings = [...matter.settings] as Matter['settings'];
      settings[n] = value;
      onChange({ ...object, matter: { ...matter, settings } });
    },
    [matter, object, onChange],
  );
  return (
    <fieldset className="editor-group editor-matter" data-testid="editor-matter-panel">
      <legend>Matière</legend>
      <label className="editor-field editor-wide">
        <span>De quoi est-il fait ?</span>
        <select value={recipe ? `${OWN}${recipe.id}` : (info?.id ?? '')} onChange={(e) => choose(e.target.value)} data-testid="editor-matter">
          <option value="">Simple (sa couleur)</option>
          {MATTERS.map((m) => (
            <option key={m.id} value={m.id}>
              {m.icon} {m.label}
            </option>
          ))}
          {own.recipes.length > 0 && (
            <optgroup label="Mes matières">
              {own.recipes.map((r) => (
                <option key={r.id} value={`${OWN}${r.id}`}>
                  🧪 {r.name}
                </option>
              ))}
            </optgroup>
          )}
        </select>
      </label>
      {matter && (info || recipe) && bars.map(({ setting, n }) => <MatterSlider key={`${info?.id ?? recipe?.id}-${setting.label}`} setting={setting} value={matter.settings[n]!} onCommit={(value) => set(n, value)} testId={`editor-matter-${n + 1}`} />)}
      <small className="muted editor-wide" data-testid="editor-matter-hint">
        {info?.hint ?? (recipe ? 'Une matière que tu as faite : plusieurs objets peuvent s’en servir, et la modifier les change tous.' : 'Eau, lave, hologramme ou métal : choisis, puis règle. La couleur se change aussi.')}
      </small>
      {expert ? (
        <div className="editor-wide editor-tools">
          {recipe && (
            <button className="btn btn-small btn-primary" onClick={() => own.edit(recipe.id)} data-testid="editor-matter-edit">
              🧪 Modifier « {recipe.name} »
            </button>
          )}
          <button className="btn btn-small" onClick={() => setPicking(!picking)} aria-expanded={picking} disabled={own.recipes.length >= RECIPE_LIMITS.maxRecipes} data-testid="editor-matter-new">
            🧪 Créer une matière…
          </button>
          {picking &&
            RECIPE_TEMPLATES.map((t) => (
              <button
                key={t.id}
                className="btn btn-small"
                title={t.hint}
                onClick={() => {
                  setPicking(false);
                  own.create(t.id, object);
                }}
                data-testid={`editor-matter-from-${t.id}`}
              >
                <span aria-hidden="true">{t.icon}</span> D’après « {t.label} »
              </button>
            ))}
        </div>
      ) : (
        <small className="muted editor-wide">
          Fabriquer tes propres matières fait partie du mode Expert.
          <button className="link" onClick={() => setMode('expert')} data-testid="editor-matter-expert">
            Passer en mode Expert
          </button>
        </small>
      )}
    </fieldset>
  );
}

/**
 * Le style graphique du jeu (14k-2) : une liste, une intensité et une phrase d'explication. La vue
 * de l'éditeur le montre tout de suite ; `keep` : à garder avec la scène (la barre d'intensité ne
 * l'est qu'une fois relâchée, la vue suit pendant qu'elle glisse).
 */
function LookPanel({ look, onChange }: { look: SceneLook | undefined; onChange: (next: SceneLook | undefined, keep: boolean) => void }) {
  const range = useRef<HTMLInputElement>(null);
  // La dernière intensité choisie est reprise quand on change de style.
  const [percent, setPercent] = useState(look?.intensity ?? 100);
  useEffect(() => {
    if (look) setPercent(look.intensity);
  }, [look]);
  useEffect(() => {
    const input = range.current;
    if (!input || !look) return;
    const done = () => onChange(lookOf(look.style, Number(input.value)), true);
    input.addEventListener('change', done);
    return () => input.removeEventListener('change', done);
  }, [look, onChange]);
  const style = look?.style ?? 'aucun';
  return (
    <section className="editor-look" aria-label="Style du jeu" data-testid="editor-look">
      <label className="editor-field">
        <span>🎨 Style du jeu</span>
        <select value={style} onChange={(e) => onChange(lookOf(e.target.value as EffectId, percent), true)} data-testid="editor-style">
          {EFFECTS.map((f) => (
            <option key={f.id} value={f.id}>
              {f.label}
            </option>
          ))}
        </select>
      </label>
      {look && (
        <label className="editor-field">
          <span>Intensité : {look.intensity} %</span>
          <input ref={range} type="range" min={5} max={100} step={5} value={look.intensity} onChange={(e) => onChange(lookOf(look.style, Number(e.target.value)), false)} data-testid="editor-style-intensity" />
        </label>
      )}
      <small className="muted" data-testid="editor-style-hint">
        {EFFECTS.find((f) => f.id === style)?.hint} {look ? 'Gardé avec la scène : le même dans ▶ Jouer, dans la ludothèque BoréalFX et dans l’application Android.' : 'Choisis un style : il suivra ton jeu partout.'}
      </small>
    </section>
  );
}

/** Attend qu'une ressource soit lue par le moteur (prête ou refusée). */
async function settled(engine: EngineHandle, id: number) {
  for (let i = 0; i < 600; i++) {
    const info = engine.assetInfo(id);
    if (!info || info.status === 'ready' || info.status === 'failed') return info;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return engine.assetInfo(id);
}

/**
 * Décode un son avec le moteur (14j) : il vérifie le fichier (WAV ou Ogg, durée, fréquence) et
 * donne sa clé de contenu et ses échantillons ; puis le moteur l'oublie.
 */
async function decodeSound(engine: EngineHandle, file: GameFile): Promise<{ key: string; samples: SoundSamples; seconds: number }> {
  const id = engine.loadAsset(file);
  try {
    const info = await settled(engine, id);
    const samples = info?.status === 'ready' && info.kind === 'sound' ? engine.assetSound(id) : null;
    if (!info || !samples) throw new Error(info?.error?.message ?? 'Ce fichier n’est pas un son lisible (WAV ou Ogg).');
    return { key: info.key, samples, seconds: info.seconds ?? 0 };
  } finally {
    engine.releaseAsset(id);
  }
}

/** Le clavier sert à écrire dans ce champ : pas de raccourci de l'éditeur. */
const isEditable = (el: EventTarget | null) => el instanceof HTMLElement && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));

/**
 * L'éditeur de scène (phase 14e) : la barre d'outils, la liste des objets et les propriétés. Les
 * gestes sur le canvas passent par {@link EditorGestures} : souris, doigt et stylet donnent les
 * mêmes ordres au moteur. La scène est gardée sur l'appareil à chaque étape (par `keeper` : un niveau
 * d'un projet, ou la scène du Laboratoire), et peut être enregistrée dans un fichier ou rouverte.
 *
 * 14g : chaque modèle placé est gardé sur l'appareil (il revient à la réouverture), et la scène
 * peut devenir un jeu `.forgejeu`, que la ludothèque sait lancer.
 *
 * 14i : les règles du jeu (héros, compteurs, « Quand … alors … ») sont gardées avec la scène. Elles
 * ne sont pas dans l'historique des objets : supprimer un objet visé par une règle ne la supprime
 * pas, l'éditeur dit ce qu'il faut y reprendre (et « Annuler » rend l'objet, donc la règle marche).
 *
 * 14k-2 : le style graphique du jeu est gardé avec la scène, comme les règles (hors historique).
 *
 * 14k-3b : les matières faites soi-même aussi. Leur atelier (MatterGraph, mode Expert) a son propre
 * « Annuler ».
 *
 * 14p-3 : la scène se regarde de biais, de côté ou de dessus. L'éditeur prend la vue du jeu, et on en
 * change quand on veut : cela ne change pas le jeu.
 */
export default function SceneEditor({
  engine,
  canvas,
  assets,
  keeper = LAB_SCENE,
  game = LAB_GAME,
  playHref,
  levels,
  onAdd,
}: {
  engine: EngineHandle;
  canvas: RefObject<HTMLCanvasElement | null>;
  assets: AssetInfo[];
  /** Où garder la scène ; le même tant que l'éditeur est ouvert. */
  keeper?: SceneKeeper;
  game?: SceneGame;
  /** L'adresse de « ▶ Jouer » : la scène, ou le jeu entier (14g, 14n-1). */
  playHref?: string;
  levels?: SceneLevels;
  /** On ajoute quelque chose : l'image reprend si elle était en pause, sinon il ne se chargerait et ne se verrait pas. */
  onAdd?: () => void;
}) {
  const editor = engine.editor;
  const shelf = modelShelf();
  const [shelfUsage, setShelfUsage] = useState(() => shelf.usage());
  const [busy, setBusy] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [state, setState] = useState<EditorState>(() => editor.state());
  const [tool, setTool] = useState<EditorTool>('move');
  const [note, setNote] = useState<Note>();
  const [sheetOpen, setSheetOpen] = useState(true);
  /** Le modèle à placer : son numéro dans le moteur, ou sa clé s'il est seulement gardé sur l'appareil. */
  const [model, setModel] = useState<number | string>();
  const [play, setPlayState] = useState<PlaySetup>(NEW_PLAY);
  // Les sons de l'appareil (14j), à jouer dans les règles ; ceux déjà décodés, pour les écouter.
  const shelfSounds = (): SoundChoice[] => shelf.sounds().map((e) => ({ key: e.key, name: soundLabel(e.name) }));
  const [sounds, setSounds] = useState<SoundChoice[]>(shelfSounds);
  const decoded = useRef(new Map<string, SoundSamples>());
  const listening = useRef<GameAudio | null>(null);
  const playRef = useRef(play);
  const [look, setLookState] = useState<SceneLook>();
  const lookRef = useRef<SceneLook>(undefined);
  const [matters, setMattersState] = useState<readonly Recipe[]>([]);
  const mattersRef = useRef<readonly Recipe[]>([]);
  /** La matière ouverte dans l'atelier. */
  const [workshop, setWorkshop] = useState<number>();
  const toolRef = useRef(tool);
  toolRef.current = tool;
  /** « Plusieurs » : chaque toucher ajoute un objet au choix, ou l'en retire. */
  const [several, setSeveral] = useState(false);
  const severalRef = useRef(several);
  severalRef.current = several;
  const [mapping, setMapping] = useState(false);
  const [view, setView] = useState<ViewAngle>(engine.view);
  const savedRevision = useRef<number>(-1);
  const pendingModel = useRef<Placing>(undefined);
  const sceneInput = useRef<HTMLInputElement>(null);
  const modelInput = useRef<HTMLInputElement>(null);
  const mounted = useRef(true);
  /** À l'ouverture, les modèles gardés sur l'appareil reviennent un par un : d'ici là, aucun n'est « introuvable ». */
  const [restoring, setRestoring] = useState(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      listening.current?.close();
      listening.current = null;
    };
  }, []);

  /** Garde la scène, ses règles, son style et ses matières sur l'appareil. */
  const keepScene = useCallback(
    (objects: readonly EditorObject[], rules: PlaySetup, map = editor.state().map) => {
      // Un autre niveau est ouvert (14n-1) : ce qui est dans le moteur n'est plus cette scène.
      if (!mounted.current) return;
      const scene = { objects: [...objects], play: rules, ...(lookRef.current ? { look: lookRef.current } : {}), ...(mattersRef.current.length ? { matters: [...mattersRef.current] } : {}), ...(map ? { map } : {}) };
      void Promise.resolve(keeper.save(scene)).then((kept) => {
        if (!kept && mounted.current) setNote({ ok: false, text: 'La scène n’a pas pu être gardée sur cet appareil (stockage plein ou refusé). Enregistre-la dans un fichier.' });
      });
    },
    [keeper, editor],
  );

  /** Relit l'état du moteur et garde la scène sur l'appareil si elle a changé. */
  const refresh = useCallback(() => {
    const next = editor.state();
    setState(next);
    if (!next.gesture && next.revision !== savedRevision.current) {
      savedRevision.current = next.revision;
      keepScene(next.objects, playRef.current, next.map);
    }
  }, [editor, keepScene]);

  /** Regarde la scène de là (14p-3) : autour de l'objet choisi, sinon du héros. */
  const lookFrom = useCallback(
    (angle: ViewAngle) => {
      const { objects, selection } = editor.state();
      const { at, width } = editorAim(objects, playRef.current, selection);
      // De biais, la vue garde sa distance : c'est celle d'avant, on tourne autour comme on veut.
      if (engine.aim(...at) && engine.lookFrom(angle) && angle !== 'slant') engine.showWidth(width);
      setView(engine.view);
    },
    [engine, editor],
  );

  /** Change les règles du jeu (14i) et les garde tout de suite avec la scène. */
  const setPlay = useCallback(
    (next: PlaySetup, keep = true) => {
      // La vue du jeu a changé (ou un autre jeu est ouvert) : l'éditeur la prend aussi.
      const angle = next.angle ?? 'slant';
      const turned = keep ? angle !== (playRef.current.angle ?? 'slant') : angle !== engine.view;
      playRef.current = next;
      setPlayState(next);
      if (turned) lookFrom(angle);
      if (keep) keepScene(editor.state().objects, next);
    },
    [engine, editor, keepScene, lookFrom],
  );

  /** Une scène sans jeu en reçoit un neuf (14p-4) : on y bouge et on y marche comme dans les autres niveaux du projet. */
  const { lively, gait } = levels?.others ?? NEW_PLAY;
  const newPlay = useMemo(() => movesLike(EMPTY_PLAY, { lively, gait }), [lively, gait]);
  useEffect(() => {
    if (!hasPlay(playRef.current)) setPlay(movesLike(playRef.current, newPlay), false);
  }, [newPlay, setPlay]);

  /** Change le style graphique du jeu (14k-2) : le moteur le montre aussitôt. */
  const setLook = useCallback(
    (next: SceneLook | undefined, keep = true) => {
      lookRef.current = next;
      setLookState(next);
      applyLook(engine, next);
      if (keep) keepScene(editor.state().objects, playRef.current);
    },
    [engine, editor, keepScene],
  );

  /** Change les matières faites soi-même (14k-3b) ; `false` si le moteur les refuse (rien ne change alors). */
  const setMatters = useCallback(
    (next: readonly Recipe[], keep = true): boolean => {
      try {
        engine.setRecipes(next);
      } catch (e) {
        setNote({ ok: false, text: `Cette matière n’a pas pu être dessinée : ${e instanceof Error ? e.message : String(e)}.` });
        return false;
      }
      mattersRef.current = next;
      setMattersState(next);
      if (keep) keepScene(editor.state().objects, playRef.current);
      return true;
    },
    [engine, editor, keepScene],
  );

  /** Lance un ordre ; un refus du moteur devient un message clair. */
  const act = useCallback(
    <T,>(run: () => T): T | undefined => {
      try {
        const out = run();
        setNote(undefined);
        return out;
      } catch (e) {
        setNote({ ok: false, text: toEditorError(e).message });
        return undefined;
      } finally {
        refresh();
      }
    },
    [refresh],
  );

  // Au premier passage : la scène gardée sur l'appareil revient, avec ses modèles gardés (14g). Un
  // objet de la Conception 3D dont le modèle manque est reconstruit d'après son plan ; puis l'objet
  // qui attend d'être placé est posé.
  const firstPass = useRef(true);
  useEffect(() => {
    if (!firstPass.current) return;
    firstPass.current = false;
    try {
      // Les règles reviennent comme un brouillon : une règle à reprendre ne fait rien perdre.
      const saved = keeper.load();
      // Avant tout : la vue prend le style du jeu (et quitte celui d'une autre scène d'essai).
      setLook(saved.look, false);
      setMatters(saved.matters ?? [], false);
      // Le moteur peut encore montrer un autre niveau (14n-1) : même vide, la scène gardée le remplace.
      const showing = editor.state();
      if (showing.objects.length || showing.map || saved.objects.length || saved.map) editor.load(saved.objects, saved.map);
      setPlay(saved.play ?? newPlay, false);
    } catch (e) {
      setLook(undefined, false);
      setMatters([], false);
      if (editor.state().objects.length || editor.state().map) editor.load([]);
      setNote({ ok: false, text: `La scène gardée n’a pas pu être rouverte : ${toEditorError(e).message}` });
    }
    const library = conceptionLibrary();
    const now = editor.state();
    savedRevision.current = now.revision;
    setState(now);
    const plan = takePlacement(library);
    if (plan) {
      try {
        placeModel(loadWithSource(engine, { files: [glbFile(plan, library)], plan }), plan);
      } catch (e) {
        setNote({ ok: false, text: e instanceof Error ? e.message : String(e) });
      }
    }
    const character = takeCharacter();
    if (character) void placeCharacter(character);
    void restoreModels(now.missing, library);
    // Une seule fois, au premier passage (le moteur ne change pas tant que l’éditeur est ouvert).
  }, [editor]);

  /** Recharge les modèles qui manquent : d'abord ceux gardés sur l'appareil, sinon d'après leur plan. */
  const restoreModels = async (missing: readonly string[], library = conceptionLibrary()) => {
    for (const key of missing) {
      const kept = await shelf.get(key);
      if (!mounted.current) return;
      try {
        if (kept) {
          loadWithSource(engine, kept);
          continue;
        }
        const plan = sceneModelPlan(key, library);
        if (!plan) continue;
        const id = loadWithSource(engine, { files: [glbFile(plan, library)], plan });
        // Le même plan donne le même fichier : s'il retrouve bien sa clé, il est gardé pour la suite.
        if (engine.assetInfo(id)?.key === key) void keepModel(id);
      } catch {
        // Le modèle reste en boîte grise ; le message « introuvable » le dit.
      }
    }
    if (!mounted.current) return;
    setRestoring(false);
    refresh();
  };

  /** Garde sur l'appareil les fichiers d'origine du modèle `id` (s'ils sont connus). */
  const keepModel = async (id: number): Promise<string | undefined> => {
    const { key, extent } = engine.assetInfo(id) ?? {};
    const source = sourceOf(engine, id);
    if (!key || !source) return undefined;
    const result = await shelf.keep({ key, files: source.files, ...(source.plan !== undefined ? { plan: source.plan } : {}), ...(source.character && extent ? { character: { ...source.character, extent } } : {}) });
    if (mounted.current) setShelfUsage(shelf.usage());
    if (result === 'full') return `Il n’y a plus de place pour garder ce modèle sur l’appareil (${mb(shelf.usage().bytes)} déjà pris) : il sera en boîte grise à la réouverture. « Retirer ceux qui ne servent plus » libère de la place.`;
    if (result === 'failed') return 'Ce modèle n’a pas pu être gardé sur l’appareil (stockage refusé) : il sera en boîte grise à la réouverture.';
    return undefined;
  };

  // Les gestes sur le canvas.
  useEffect(() => {
    const target = canvas.current;
    if (!target) return;
    // Un ordre refusé pendant un geste (objet supprimé entre-temps…) ne doit pas casser la page.
    const guard =
      <A extends unknown[], R>(run: (...args: A) => R, fallback: R) =>
      (...args: A): R => {
        try {
          return run(...args);
        } catch (e) {
          setNote({ ok: false, text: toEditorError(e).message });
          return fallback;
        }
      };
    const safe: GestureTarget = {
      pick: guard(editor.pick, null),
      select: guard((id) => void (severalRef.current || shift ? id !== null && editor.toggle(id) : editor.select(id)), undefined),
      // De côté et de dessus (14p-3), glisser sur un décor qui remplit le fond fait glisser la vue.
      begin: guard((id, tool, p) => {
        const backdrop = engine.view !== 'slant' && editor.selection() !== id && editor.state().objects.find((o) => o.id === id);
        return !(backdrop && fillsView(editor, backdrop)) && editor.begin(id, tool, p);
      }, false),
      drag: guard(editor.drag, undefined),
      resizeBy: guard(editor.resizeBy, undefined),
      end: guard(editor.end, undefined),
      cancel: guard(editor.cancel, undefined),
      orbit: guard((dx, dy) => void (engine.view === 'slant' ? editor.orbit(dx, dy) : engine.slide(dx, dy)), undefined),
      zoom: guard(editor.zoom, undefined),
      selection: guard(editor.selection, null),
    };
    const gestures = new EditorGestures(safe, () => ({ width: target.clientWidth, height: target.clientHeight }), () => toolRef.current);
    /** Maj à la souris : comme « Plusieurs », le temps d'un clic. */
    let shift = false;
    const input = (e: PointerEvent): PointerInput => {
      const box = target.getBoundingClientRect();
      return { id: e.pointerId, x: e.clientX - box.left, y: e.clientY - box.top, button: e.button };
    };
    const down = (e: PointerEvent) => {
      target.setPointerCapture?.(e.pointerId);
      shift = e.shiftKey;
      gestures.down(input(e));
    };
    const move = (e: PointerEvent) => gestures.move(input(e));
    const up = (e: PointerEvent) => {
      gestures.up(input(e));
      refresh();
    };
    const cancel = (e: PointerEvent) => {
      gestures.cancel(input(e));
      refresh();
    };
    const wheel = (e: WheelEvent) => {
      if (gestures.wheel(e.deltaY, e.shiftKey)) e.preventDefault();
      if (e.shiftKey) refresh();
    };
    const menu = (e: Event) => e.preventDefault();
    target.addEventListener('pointerdown', down);
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
    target.addEventListener('pointercancel', cancel);
    target.addEventListener('wheel', wheel, { passive: false });
    target.addEventListener('contextmenu', menu);
    return () => {
      target.removeEventListener('pointerdown', down);
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', up);
      target.removeEventListener('pointercancel', cancel);
      target.removeEventListener('wheel', wheel);
      target.removeEventListener('contextmenu', menu);
      editor.cancel();
    };
  }, [canvas, engine, editor, refresh]);

  const selected = state.objects.find((o) => o.id === state.selection);
  const models = assets.filter((a) => a.kind === 'model' && a.status === 'ready');
  const faces = new Map(models.map((m) => [m.key, m.face === true]));
  // Ceux gardés sur l'appareil, mais pas dans cette scène : un héros d'un autre niveau, par exemple (14n-1).
  const kept = shelf.list().filter((e) => e.kind !== 'sound' && !assets.some((a) => a.key === e.key));
  const chosenModel = model !== undefined && (models.some((m) => m.id === model) || kept.some((e) => e.key === model)) ? model : (models[0]?.id ?? kept[0]?.key);
  const groups = useMemo(() => sceneGroups(state.objects), [state.objects]);
  const characters = useMemo(() => loadCharacters(), []);
  /** Le personnage de « Mes personnages » d'où vient cet objet, s'il existe encore (14q-3b). */
  const characterOf = (object: EditorObject) => {
    const from = object.asset === undefined ? undefined : shelf.list().find((e) => e.key === object.asset)?.character?.id;
    return characters.some((c) => c.id === from) ? from : undefined;
  };
  const problems = useMemo(() => playProblems(play, state.objects), [play, state.objects]);

  const remove = () => selected && act(() => editor.removeChosen());
  const duplicate = () => selected && act(() => editor.duplicateChosen());
  const chosen = state.objects.filter((o) => state.chosen.includes(o.id));
  const bound = chosen.some((o) => o.set !== undefined);
  const oneSet = bound && chosen.every((o) => o.set === chosen[0]!.set);

  // Clavier : annuler, rétablir, supprimer, dupliquer, ne plus rien choisir.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (isEditable(e.target)) return;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (mod && k === 'z' && !e.shiftKey) act(() => editor.undo());
      else if (mod && (k === 'y' || (k === 'z' && e.shiftKey))) act(() => editor.redo());
      else if (mod && k === 'd') {
        if (editor.selection() !== null) act(() => editor.duplicateChosen());
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (editor.selection() === null) return;
        act(() => editor.removeChosen());
      } else if (e.key === 'Escape') act(() => (editor.state().gesture ? editor.cancel() : editor.select(null)));
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [act, editor]);

  // Un modèle attendu (boîte grise) est peut-être arrivé avec les ressources : l'état est relu.
  const waiting = state.missing.length > 0;
  useEffect(() => {
    if (waiting) refresh();
  }, [assets, waiting, refresh]);
  // « Introuvable » ne se dit qu'une fois sûr : un modèle que le moteur charge encore va arriver.
  const known = waiting && !restoring ? engine.assets() : [];
  const loading = waiting && (restoring || state.missing.some((key) => known.some((a) => a.key === key && a.status !== 'failed')));

  /**
   * Pose le modèle et le garde sur l'appareil ; un objet de la Conception 3D garde ses vraies
   * dimensions et son plan est retenu.
   */
  const addModel = useCallback(
    ({ id, plan }: Placing) => {
      const placed = editor.addAsset(id, { realSize: Boolean(plan) });
      setModel(id);
      const object = editor.state().objects.find((o) => o.id === placed);
      if (plan && object?.asset) rememberSceneModel(object.asset, plan);
      const size = plan && object ? describeSize([object.size[0] / 10, object.size[1] / 10, object.size[2] / 10]) : '';
      const { rig, face } = (object?.motion && engine.assetInfo(id)) || {};
      if (plan) setNote({ ok: true, text: `« ${plan.name} » est posé dans la scène à sa vraie taille${size ? ` (${size})` : ''}.` });
      else if (rig && object) setNote({ ok: true, text: `« ${object.name} » a un squelette${rig.human || rig.walks ? ' et marchera en avançant dans le jeu' : ' : un mouvement de son fichier peut l’animer'}. ${face ? 'Son visage a des expressions : il cligne déjà des yeux. ' : ''}« Mouvements », dans ses propriétés, change ce choix.` });
      else setNote(undefined);
      void keepModel(id).then((warning) => warning && mounted.current && setNote({ ok: false, text: warning }));
    },
    // keepModel ne lit que le moteur et l'armoire, qui ne changent pas.
    [engine, editor],
  );

  // Un modèle importé (ou l'exemple, ou un objet de la Conception 3D) est placé dès qu'il est prêt.
  useEffect(() => {
    const placing = pendingModel.current;
    if (placing === undefined) return;
    // Le moteur fait foi (la liste `assets` est relue deux fois par seconde seulement).
    const asset = engine.assetInfo(placing.id);
    if (!asset || asset.status === 'failed') {
      pendingModel.current = undefined;
      setNote({ ok: false, text: asset?.error?.message ?? 'Le modèle n’a pas pu être chargé.' });
    } else if (asset.status === 'ready') {
      pendingModel.current = undefined;
      try {
        addModel(placing);
      } catch (e) {
        setNote({ ok: false, text: toEditorError(e).message });
      } finally {
        refresh();
      }
    }
  }, [assets, engine, addModel, refresh]);

  const placeModel = (id: number, plan?: Plan) => {
    onAdd?.();
    try {
      addModel({ id, plan });
      refresh();
    } catch (e) {
      const error = toEditorError(e);
      if (error.code === 'not-ready') {
        pendingModel.current = { id, plan };
        setNote({ ok: true, text: plan ? `« ${plan.name} » se prépare : il sera posé dès qu’il sera prêt.` : 'Le modèle se charge : il sera placé dès qu’il sera prêt.' });
      } else setNote({ ok: false, text: error.message });
    }
  };

  /** Place le modèle choisi ; s'il n'est que gardé sur l'appareil, il est d'abord chargé. */
  const placeChosen = async () => {
    if (typeof chosenModel === 'number') return placeModel(chosenModel);
    const found = chosenModel === undefined ? undefined : await shelf.get(chosenModel);
    if (!mounted.current) return;
    if (!found) return setNote({ ok: false, text: 'Ce modèle n’est plus sur l’appareil : réimporte son fichier.' });
    try {
      placeModel(loadWithSource(engine, found), sceneModelPlan(found.key, conceptionLibrary()) ?? undefined);
    } catch (e) {
      setNote({ ok: false, text: e instanceof Error ? e.message : String(e) });
    }
  };

  /** Place un personnage réaliste rangé dans Forge (14q) : son fichier n'est lu qu'à ce moment-là. */
  const placeHuman = async (human: ReadyHuman) => {
    try {
      const file = await humanFile(human);
      if (mounted.current) placeModel(loadWithSource(engine, { files: [file] }));
    } catch (e) {
      if (mounted.current) setNote({ ok: false, text: e instanceof Error ? e.message : String(e) });
    }
  };

  /** Place un de « Mes personnages » (14q-3b) : son fichier est refait à partir de ses réglages. */
  const placeCharacter = async (character: Character) => {
    setNote({ ok: true, text: `« ${character.name} » s’habille : il sera posé dès qu’il sera prêt.` });
    try {
      const file = await generateCharacterFile(character);
      const { id, print } = stampOf(character, [1, 1, 1]);
      if (mounted.current) placeModel(loadWithSource(engine, { files: [file], character: { id, print } }));
    } catch (e) {
      if (mounted.current) setNote({ ok: false, text: e instanceof Error ? e.message : String(e) });
    }
  };

  const importModel = async (list: FileList | null) => {
    if (!list?.length) return;
    try {
      const picked = splitImport([...list]);
      if (!picked || !/\.(glb|gltf)$/i.test(picked.main.name)) {
        setNote({ ok: false, text: 'Choisis un modèle 3D (.glb, ou .gltf avec ses fichiers .bin et ses images).' });
        return;
      }
      const read = async (f: File) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) });
      placeModel(loadWithSource(engine, { files: [await read(picked.main), ...(await Promise.all(picked.extra.map(read)))] }));
    } catch (e) {
      setNote({ ok: false, text: e instanceof AssetLoadError ? e.message : String(e) });
    } finally {
      if (modelInput.current) modelInput.current.value = '';
    }
  };

  /** Importe des sons (14j) : chacun est vérifié par le moteur, puis gardé sur l'appareil. */
  const importSounds = async (list: FileList | null) => {
    const files = [...(list ?? [])];
    if (!files.length) return;
    const added: string[] = [];
    for (const f of files) {
      if (!/\.(wav|ogg)$/i.test(f.name)) {
        setNote({ ok: false, text: `« ${f.name} » n’est pas un son WAV ou Ogg.` });
        continue;
      }
      try {
        const file = { name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) };
        const { key, samples } = await decodeSound(engine, file);
        const result = await shelf.keep({ key, kind: 'sound', files: [file] });
        if (result === 'full' || result === 'failed') {
          setNote({ ok: false, text: result === 'full' ? `Il n’y a plus de place pour garder ce son sur l’appareil (${mb(shelf.usage().bytes)} déjà pris).` : 'Ce son n’a pas pu être gardé sur l’appareil (stockage refusé).' });
          continue;
        }
        decoded.current.set(key, samples);
        added.push(soundLabel(f.name));
      } catch (e) {
        setNote({ ok: false, text: `« ${f.name} » : ${e instanceof AssetLoadError || e instanceof Error ? e.message : String(e)}` });
      }
    }
    if (!mounted.current) return;
    setSounds(shelfSounds());
    setShelfUsage(shelf.usage());
    if (added.length) setNote({ ok: true, text: `${added.length === 1 ? `Son « ${added[0]} » ajouté` : `${added.length} sons ajoutés`} : choisis « jouer un son » ou « musique de fond » dans une règle.` });
  };

  /** Fait écouter un son du jeu (le décode d'abord s'il ne l'est pas encore). */
  const listen = async (key: string) => {
    const audio = (listening.current ??= new GameAudio({ storage: null }));
    // Le clic est le geste qui permet au navigateur de faire du son.
    audio.unlock();
    if (!audio.has(key)) {
      let samples = decoded.current.get(key);
      if (!samples) {
        const kept = await shelf.get(key);
        if (!kept?.files[0]) {
          setNote({ ok: false, text: 'Ce son n’est plus sur l’appareil.' });
          return;
        }
        try {
          samples = (await decodeSound(engine, kept.files[0])).samples;
        } catch (e) {
          setNote({ ok: false, text: e instanceof Error ? e.message : String(e) });
          return;
        }
        decoded.current.set(key, samples);
      }
      audio.add(key, samples);
    }
    if (!audio.preview(key)) setNote({ ok: false, text: 'Ce son ne peut pas être joué sur cet appareil.' });
  };

  const sample = () => {
    try {
      placeModel(loadWithSource(engine, { files: [engine.sampleModel()] }));
    } catch (e) {
      setNote({ ok: false, text: e instanceof Error ? e.message : String(e) });
    }
  };

  // Ouvrir ou vider remplace la scène et son historique : on demande d'abord.
  const confirmReplace = (what: string) =>
    (state.objects.length === 0 && !state.map && !hasPlay(play) && matters.length === 0) || window.confirm(`${what} ${levels?.several ? 'Le contenu de ce niveau' : 'La scène actuelle'} (${state.objects.length} objet(s)${state.map ? ', une carte' : ''}${hasPlay(play) ? `, ${play.rules.length} règle(s)` : ''}) sera ${levels?.several ? 'remplacé' : 'remplacée'}, et l’historique effacé.`);

  const saveFile = async () => {
    const name = `scene${SCENE_FILE_EXTENSION}`;
    try {
      if (await saveBytes(name, writeSceneFile(state.objects, play, look, matters, state.map ?? undefined), 'application/json')) setNote({ ok: true, text: `Scène enregistrée dans le fichier ${name}${hasPlay(play) ? ', avec ses règles' : ''}.` });
    } catch (e) {
      setNote({ ok: false, text: `La scène n’a pas pu être enregistrée : ${e instanceof Error ? e.message : String(e)}` });
    }
  };

  /** Les octets du jeu `.forgejeu` : la scène, ses modèles et une image de couverture (la vue actuelle). */
  const gameBytes = async (version = game.version) => {
    act(() => editor.select(null));
    const cover = await engine
      .capture(480, 270)
      .then(coverFromPhoto)
      .catch(() => undefined);
    if (levels) return levels.makeGame(version, cover);
    const { objects, map } = editor.state();
    return exportGame({ name: game.name, version, objects, ...(map ? { map } : {}), ...(hasPlay(playRef.current) ? { play: playRef.current } : {}), ...(lookRef.current ? { look: lookRef.current } : {}), ...(mattersRef.current.length ? { matters: mattersRef.current } : {}), ...(cover ? { cover } : {}) });
  };

  /** La vue actuelle en grand, sans rien de choisi : pour l'icône et la bannière de la fiche (14l-3b). */
  const viewPhoto = () => {
    act(() => editor.select(null));
    return engine.capture(LISTING_SHAPES[0].width, LISTING_SHAPES[0].height);
  };

  /** La scène devient un jeu `.forgejeu` : la scène, ses modèles et une image de couverture. */
  const exportGameFile = async () => {
    setBusy(true);
    try {
      const bytes = await gameBytes();
      const name = gameFileName(game.name);
      if (await saveBytes(name, bytes, 'application/zip')) setNote({ ok: true, text: `Jeu enregistré dans ${name} (${mb(bytes.length)}). Ajoute ce fichier dans la ludothèque BoréalFX pour y jouer ; sa couverture est la vue actuelle de la scène.` });
    } catch (e) {
      setNote({ ok: false, text: e instanceof GameFileError ? e.message : `Le jeu n’a pas pu être fait : ${e instanceof Error ? e.message : String(e)}` });
    } finally {
      if (mounted.current) setBusy(false);
    }
  };

  /** Les matières d'une autre scène remplacent celles-ci : l'atelier se ferme. */
  const replaceMatters = (next: readonly Recipe[]) => {
    setWorkshop(undefined);
    setMatters(next, false);
  };

  /** Ouvre un jeu `.forgejeu` : ses modèles sont gardés sur l'appareil, puis sa scène est chargée. */
  const openGame = async (file: File) => {
    if (file.size > GAME_LIMITS.maxBytes) {
      setNote({ ok: false, text: 'Ce jeu est trop lourd pour être ouvert ici.' });
      return;
    }
    let opened: Awaited<ReturnType<typeof importGame>>;
    try {
      opened = await importGame(new Uint8Array(await file.arrayBuffer()), shelf);
    } catch (e) {
      setNote({ ok: false, text: e instanceof GameFileError ? e.message : `Ce jeu n’a pas pu être ouvert : ${e instanceof Error ? e.message : String(e)}` });
      return;
    }
    setShelfUsage(shelf.usage());
    const several = opened.game.scenes.length > 1;
    if (several && levels) return levels.openGame(opened);
    if (!confirmReplace(`Ouvrir le jeu « ${opened.game.name} » ?`)) return;
    setSounds(shelfSounds());
    for (const asset of opened.game.assets) {
      if (asset.kind !== 'model') continue;
      try {
        loadWithSource(engine, { files: asset.files, ...(asset.plan !== undefined ? { plan: asset.plan } : {}) });
      } catch {
        // Le modèle refusé par le moteur reste en boîte grise ; le message « introuvable » le dit.
      }
    }
    const n = act(() => editor.load(opened.objects, opened.map));
    if (n === undefined) return;
    setLook(opened.look, false);
    replaceMatters(opened.matters ?? []);
    setPlay(opened.play ?? newPlay);
    void levels?.openRecord(opened.game.record);
    setNote(
      opened.refused
        ? { ok: false, text: `${n} objet(s) ouverts depuis ${file.name}, mais ${opened.refused} modèle(s) n’ont pas pu être gardés sur l’appareil (place ou stockage).` }
        : { ok: true, text: `Jeu « ${opened.game.name} » ouvert : ${n} objet(s).${several ? ` Il a ${opened.game.scenes.length} niveaux ; le Laboratoire n’ouvre que le premier. Pour les avoir tous, ouvre-le dans la scène d’un projet.` : ''}` },
    );
  };

  const openFile = async (list: FileList | null) => {
    const file = list?.[0];
    if (sceneInput.current) sceneInput.current.value = '';
    if (!file) return;
    if (file.name.toLowerCase().endsWith(GAME_EXTENSION)) return openGame(file);
    if (file.size > SCENE_FILE_MAX_BYTES) {
      setNote({ ok: false, text: 'Ce fichier est trop lourd pour être une scène.' });
      return;
    }
    let opened: LevelScene;
    try {
      opened = readScene(await file.text(), { strict: false });
    } catch (e) {
      setNote({ ok: false, text: toEditorError(e).message });
      return;
    }
    if (!confirmReplace('Ouvrir ce fichier ?')) return;
    const n = act(() => editor.load(opened.objects, opened.map));
    if (n === undefined) return;
    setLook(opened.look, false);
    replaceMatters(opened.matters ?? []);
    setPlay(opened.play ?? newPlay);
    setNote({ ok: true, text: `${n} objet(s) ouvert(s) depuis ${file.name}${opened.play ? `, et ${opened.play.rules.length} règle(s)` : ''}.` });
  };

  const clear = () => {
    if (!confirmReplace(levels?.several ? 'Vider ce niveau ?' : 'Commencer une nouvelle scène ?')) return;
    act(() => editor.load([]));
    setLook(undefined, false);
    replaceMatters([]);
    setPlay(newPlay);
  };

  const tidy = async () => {
    if (!window.confirm('Retirer de cet appareil les modèles et les sons qu’aucune scène gardée n’utilise ? Ceux de tes scènes restent.')) return;
    let n: number;
    try {
      n = await shelf.tidy();
    } catch {
      // Une scène gardée est illisible : on ne sait pas quels modèles elle utilise.
      setNote({ ok: false, text: 'Une scène gardée sur l’appareil est illisible : aucun modèle n’a été retiré, pour ne rien perdre.' });
      return;
    }
    if (!mounted.current) return;
    setShelfUsage(shelf.usage());
    setSounds(shelfSounds());
    setNote({ ok: true, text: n ? `${n} modèle(s) ou son(s) retiré(s) de l’appareil.` : 'Tous les modèles et sons gardés servent encore.' });
  };

  const mapDone = useCallback(() => void act(() => undefined), [act]);
  const commit = useCallback((next: EditorObject) => act(() => editor.update(next)), [act, editor]);

  const own: OwnMatters = {
    recipes: matters,
    create: (templateId, object) => {
      let made: Recipe;
      try {
        made = newRecipe(matters, templateId);
      } catch (e) {
        setNote({ ok: false, text: `Matière impossible à créer : ${e instanceof Error ? e.message : String(e)}.` });
        return;
      }
      if (!setMatters([...matters, made], false)) return;
      const color = RECIPE_TEMPLATES.find((t) => t.id === templateId)?.color ?? object.color;
      commit({ ...object, color, matter: customMatter(made.id) });
      setWorkshop(made.id);
    },
    edit: setWorkshop,
  };
  const opened = matters.find((r) => r.id === workshop);
  const changeRecipe = (next: Recipe, keep: boolean) => setMatters(matters.map((r) => (r.id === next.id ? checkRecipe(next) : r)), keep);
  const removeRecipe = (recipe: Recipe) => {
    const users = state.objects.filter((o) => o.matter?.kind === 'custom' && o.matter.recipe === recipe.id);
    const effect = users.length ? ` ${users.length === 1 ? `L’objet « ${users[0]!.name} » redeviendra simple` : `${users.length} objets redeviendront simples`}.` : '';
    if (!window.confirm(`Supprimer la matière « ${recipe.name} » ?${effect}`)) return;
    act(() => {
      for (const { matter: _gone, ...plain } of users) editor.update(plain);
    });
    setMatters(matters.filter((r) => r.id !== recipe.id));
    setWorkshop(undefined);
  };

  const listKey = (e: ReactKeyboardEvent, id: number) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      act(() => (several ? editor.toggle(id) : editor.select(id)));
    }
  };

  /** Rien à jouer ici ; avec plusieurs niveaux, les autres peuvent suffire (sinon le message dit lequel est vide). */
  const nothing = state.objects.length === 0 && !state.map && !levels?.several;
  /** Un héros tout simple au milieu de la première pièce, qui marche et que les murs arrêtent. */
  const addHero = () => {
    const plan = editor.map.plan();
    const cell = plan && startCell(plan);
    onAdd?.();
    const id = act(() => {
      const made = editor.add('cylinder');
      const object = editor.state().objects.find((o) => o.id === made)!;
      editor.update({ ...object, name: 'Héros', position: cell ? cellMiddle(cell) : object.position, size: [500, 1600, 500], color: '#ff8a3d' });
      return made;
    });
    if (id === undefined) return;
    const now = playRef.current;
    setPlay({ ...now, hero: { object: id, speed: DEFAULT_HERO_SPEED, turn: true }, ...(now.view === undefined ? { around: now.around ?? DEFAULT_AROUND } : {}), physics: now.physics ?? EARTH });
    setNote({ ok: true, text: 'Ton héros est dans la carte : ▶ Jouer pour t’y promener. Tu peux le remplacer par un de tes personnages dans les règles du jeu.' });
  };
  const toolHint = EDITOR_TOOLS.find((t) => t.id === tool)?.hint;
  return (
    <div className="editor" aria-label="Éditeur de scène" data-testid="editor" data-editor-objects={state.objects.length} data-editor-selection={state.selection ?? ''} data-editor-revision={state.revision} data-editor-chosen={state.chosen.length}>
      <div className="editor-bar" role="toolbar" aria-label="Outils">
        <div className="editor-tools" role="group" aria-label="Glisser un objet pour…">
          {EDITOR_TOOLS.map((t) => (
            <button key={t.id} className={tool === t.id ? 'btn btn-small btn-primary' : 'btn btn-small'} aria-pressed={tool === t.id} title={t.hint} onClick={() => setTool(t.id)} data-testid={`editor-tool-${t.id}`}>
              {t.label}
            </button>
          ))}
        </div>
        <div className="editor-tools" role="group" aria-label="Regarder la scène">
          {EDITOR_VIEWS.map((v) => (
            <button key={v.id} className={view === v.id ? 'btn btn-small btn-primary' : 'btn btn-small'} aria-pressed={view === v.id} title={v.hint} onClick={() => lookFrom(v.id)} data-testid={`editor-view-${v.id}`}>
              <span aria-hidden="true">{v.icon}</span> {v.label}
            </button>
          ))}
        </div>
        <div className="editor-tools" role="group" aria-label="Historique et objet choisi">
          <button className="btn btn-small" onClick={() => act(() => editor.undo())} disabled={!state.canUndo} title="Annuler (Ctrl+Z)" data-testid="editor-undo">
            ↶ Annuler
          </button>
          <button className="btn btn-small" onClick={() => act(() => editor.redo())} disabled={!state.canRedo} title="Rétablir (Ctrl+Y)" data-testid="editor-redo">
            ↷ Rétablir
          </button>
          <button className="btn btn-small" onClick={duplicate} disabled={!selected} title="Dupliquer (Ctrl+D)" data-testid="editor-duplicate">
            Dupliquer
          </button>
          <button className="btn btn-small" onClick={remove} disabled={!selected} title="Supprimer (Suppr)" data-testid="editor-delete">
            Supprimer
          </button>
          <button className={several ? 'btn btn-small btn-primary' : 'btn btn-small'} aria-pressed={several} onClick={() => setSeveral(!several)} title="Toucher plusieurs objets pour les choisir ensemble (ou Maj + clic)" data-testid="editor-several">
            Plusieurs
          </button>
          {(chosen.length > 1 || bound) && (
            <button className="btn btn-small" onClick={() => act(() => editor.bind(!oneSet))} title={oneSet ? 'Chaque objet redevient libre' : 'Ils bougeront toujours ensemble'} data-testid="editor-bind">
              {oneSet ? 'Séparer' : `🔗 Grouper (${chosen.length})`}
            </button>
          )}
          <label className="check editor-snap">
            <input type="checkbox" checked={state.snap} onChange={(e) => act(() => editor.setSnap(e.target.checked))} data-testid="editor-snap" />
            <span>Aimantation <small className="muted">(10 cm, 15°)</small></span>
          </label>
        </div>
      </div>
      <p className="muted editor-hint">
        <small>
          {toolHint} Toucher un objet le choisit ; glisser sur le vide {view === 'slant' ? 'tourne la vue' : 'fait glisser la vue (un décor qui remplit l’image ne bouge que s’il est choisi)'} ; pincer (ou molette) zoome, et pincer un objet change sa taille (Maj + molette à la souris).
        </small>
      </p>

      <div className="editor-add" role="group" aria-label="Ajouter">
        <span className="muted">Ajouter :</span>
        <button className={mapping ? 'btn btn-small btn-primary' : 'btn btn-small'} aria-pressed={mapping} onClick={() => (onAdd?.(), setMapping(!mapping))} title="Dessiner des pièces et des arènes sur un plan" data-testid="editor-map">
          🗺️ {state.map ? 'Modifier la carte' : 'Une carte'}
        </button>
        {EDITOR_SHAPES.map((s) => (
          <button key={s.id} className="btn btn-small" onClick={() => (onAdd?.(), act(() => editor.add(s.id)))} data-testid={`editor-add-${s.id}`}>
            {KIND_ICONS[s.id]} {s.label}
          </button>
        ))}
        {chosenModel !== undefined && (
          <>
            <select value={chosenModel} onChange={(e) => setModel(models.find((m) => String(m.id) === e.target.value)?.id ?? e.target.value)} aria-label="Modèle importé" data-testid="editor-model">
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
              {kept.length > 0 && (
                <optgroup label="Gardés sur l’appareil">
                  {kept.map((e) => (
                    <option key={e.key} value={e.key}>
                      {e.name}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
            <button className="btn btn-small" onClick={() => void placeChosen()} data-testid="editor-add-model">
              {KIND_ICONS.asset} Placer
            </button>
          </>
        )}
        <button className="btn btn-small" onClick={() => modelInput.current?.click()} data-testid="editor-import-model">
          📂 Modèle…
        </button>
        <button className="btn btn-small" onClick={sample} data-testid="editor-sample">
          🏠 Maison
        </button>
        {READY_HUMANS.map((h) => (
          <button key={h.id} className="btn btn-small" onClick={() => void placeHuman(h)} title="Un personnage réaliste, prêt à marcher" data-testid={`editor-human-${h.id}`}>
            🧍 {h.name}
          </button>
        ))}
        {characters.length > 0 ? (
          <select value="" onChange={(e) => void (characters.find((c) => c.id === e.target.value) && placeCharacter(characters.find((c) => c.id === e.target.value)!))} aria-label="Placer un de mes personnages" data-testid="editor-characters">
            <option value="">🧍 Mes personnages…</option>
            {characters.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        ) : (
          <a className="btn btn-small" href={href({ name: 'personnages' })} data-testid="editor-new-character">
            🧍 Créer un personnage
          </a>
        )}
        <input ref={modelInput} type="file" multiple accept={ASSET_ACCEPT} hidden onChange={(e) => void importModel(e.target.files)} data-testid="editor-model-input" />
      </div>

      {mapping && (
        <Suspense fallback={<p className="muted">Ouverture du plan…</p>}>
          <MapPanel engine={engine} map={state.map} gravity={Boolean(play.physics?.gravity)} hero={state.objects.some((o) => o.id === play.hero?.object)} onGravity={() => setPlay({ ...play, physics: EARTH })} onHero={addHero} onProblem={(text) => setNote({ ok: false, text })} onDone={mapDone} onClose={() => setMapping(false)} {...(playHref ? { playHref } : {})} />
        </Suspense>
      )}

      <LookPanel look={look} onChange={setLook} />

      {opened && (
        <Suspense fallback={<p className="muted">Ouverture de l’atelier…</p>}>
          <MatterGraph key={opened.id} recipe={opened} onChange={changeRecipe} onRemove={() => removeRecipe(opened)} onClose={() => setWorkshop(undefined)} />
        </Suspense>
      )}

      {note && (
        <p className={note.ok ? 'status-ok' : 'status-warn'} role={note.ok ? 'status' : 'alert'} data-testid="editor-note">
          {note.ok ? '✔ ' : '⚠ '}
          {note.text}
        </p>
      )}
      {loading && (
        <p className="muted" role="status" data-testid="editor-loading">
          Les modèles de la scène se chargent…
        </p>
      )}
      {waiting && !loading && (
        <p className="status-warn" role="status" data-testid="editor-missing">
          ⚠ {state.missing.length === 1 ? 'Un modèle de la scène est introuvable' : `${state.missing.length} modèles de la scène sont introuvables`} sur cet appareil : il apparaît en boîte grise. Réimporte le fichier d’origine pour le
          retrouver.
        </p>
      )}

      <div className="editor-panels">
        <section className="editor-list" aria-label="Objets de la scène">
          <h3>
            Objets <Badge tone="neutral">{state.objects.length}</Badge>
          </h3>
          {state.objects.length === 0 ? (
            <p className="muted">
              <small>La scène est vide : ajoute une forme ou un modèle.</small>
            </p>
          ) : (
            <ul role="listbox" aria-label="Objets" data-testid="editor-objects">
              {state.objects.map((o) => (
                <li key={o.id} role="option" tabIndex={0} aria-selected={state.chosen.includes(o.id)} data-object-id={o.id} onClick={(e) => act(() => (several || e.shiftKey ? editor.toggle(o.id) : editor.select(o.id)))} onKeyDown={(e) => listKey(e, o.id)}>
                  <span aria-hidden="true">{iconOf(o)}</span> {o.name}
                  {o.set !== undefined && <small className="muted"> 🔗</small>}
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className={sheetOpen ? 'editor-sheet open' : 'editor-sheet'} aria-label="Propriétés">
          <button className="editor-sheet-toggle" onClick={() => setSheetOpen(!sheetOpen)} aria-expanded={sheetOpen}>
            {sheetOpen ? '▾' : '▴'} Propriétés{selected ? ` · ${selected.name}` : ''}
          </button>
          <div className="editor-sheet-body">
            <h3>Propriétés</h3>
            {selected ? <Properties key={selected.id} object={selected} asset={selected.asset === undefined ? undefined : models.find((m) => m.key === selected.asset)} character={characterOf(selected)} groups={groups} onChange={commit} own={own} /> : <p className="muted"><small>Touche un objet (ou choisis-le dans la liste) pour voir et changer ses mesures.</small></p>}
          </div>
        </section>
      </div>

      <RulesEditor objects={state.objects} setup={play} problems={problems} onChange={setPlay} sounds={sounds} faces={faces} onImportSounds={(files) => void importSounds(files)} onListen={(key) => void listen(key)} />

      <div className="row editor-files">
        {playHref && !nothing && (
          <a className="btn btn-small btn-primary" href={playHref} onClick={() => act(() => editor.select(null))} data-testid="editor-play">
            {levels?.several ? '▶ Jouer tout le jeu' : '▶ Jouer'}
          </a>
        )}
        {levels?.several && (state.objects.length > 0 || state.map) && (
          <a className="btn btn-small" href={levels.playHref} onClick={() => act(() => editor.select(null))} data-testid="editor-play-level">
            ▶ Jouer ce niveau
          </a>
        )}
        <button className="btn btn-small" onClick={() => void exportGameFile()} disabled={nothing || busy} data-testid="editor-export-game">
          🎮 Exporter le jeu
        </button>
        {game.projectId && (
          <button className="btn btn-small" onClick={() => setPublishing(!publishing)} disabled={nothing} aria-expanded={publishing} data-testid="editor-publish">
            🚀 Publier
          </button>
        )}
        <button className="btn btn-small" onClick={() => void saveFile()} disabled={state.objects.length === 0 && !state.map} data-testid="editor-save">
          💾 Enregistrer
        </button>
        <button className="btn btn-small" onClick={() => sceneInput.current?.click()} data-testid="editor-open">
          📂 Ouvrir
        </button>
        <button className="btn btn-small" onClick={clear} disabled={state.objects.length === 0 && !state.map && !hasPlay(play) && !look && matters.length === 0} data-testid="editor-new">
          {levels?.several ? 'Vider ce niveau' : 'Nouvelle scène'}
        </button>
        <input ref={sceneInput} type="file" accept={`${SCENE_FILE_EXTENSION},.json,application/json,${GAME_EXTENSION}`} hidden onChange={(e) => void openFile(e.target.files)} data-testid="editor-open-input" />
      </div>
      {publishing && game.projectId && !nothing && (
        <Publish name={game.name} version={game.version} projectId={game.projectId} makeGame={gameBytes} viewPhoto={viewPhoto} onClose={() => setPublishing(false)} />
      )}
      <p className="muted">
        <small>
          La scène est gardée sur cet appareil à chaque étape, avec ses modèles, sans jamais être envoyée ailleurs. « Enregistrer » en fait un fichier pour la garder ou la passer à un autre appareil ; « Exporter le jeu » en fait un jeu
          {` ${GAME_EXTENSION}`} qui se lance dans la ludothèque BoréalFX.
        </small>
      </p>
      <p className="muted editor-shelf" data-testid="editor-shelf" data-shelf-count={shelfUsage.count}>
        <small>
          Modèles et sons gardés sur cet appareil : {shelfUsage.count} ({mb(shelfUsage.bytes)}).
        </small>{' '}
        {shelfUsage.count > 0 && (
          <button className="btn btn-small btn-ghost" onClick={() => void tidy()} data-testid="editor-shelf-tidy">
            Retirer ceux qui ne servent plus
          </button>
        )}
      </p>
    </div>
  );
}
