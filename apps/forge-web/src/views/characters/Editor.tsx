import { BEARDS, BROW_COLORS, BROWS, LASH_COLORS, LIP_COLORS, checkRecipe, dressed, CLOTH_COLORS, EYES, HAIR, HAIR_COLORS, HATS, LASHES, NAIL_COLORS, OUTFITS, printOf, randomRecipe, SHOES, wornOutfit, type Library, type Recipe } from '@boreal/characters-core';
import { applyLook, ENGINE_MESSAGES, followPage, startEngine, type EngineHandle, type NearPart } from '@eco/engine';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../../components/Icon.tsx';
import { attachOrbit, engineBuilt, loadEngine, mobileDevice } from '../../engine.ts';
import { forge, useAsync } from '../../forge.ts';
import { href, navigate } from '../../router.ts';
import { downloadFile } from '../conception/download.ts';
import { isSiteProject } from '../site/store.ts';
import { webGameOf } from '../webgame/about.ts';
import { BODY, BODY_ZONES, canPull, FACE_ZONES, metres, ONE_COLOR, pulled, SIMPLE, SKIN_ZONES, TABS, TRAITS, type SkinZone, type Tab } from './choices.ts';
import { DrawnByNote } from './DrawnByNote.tsx';
import { CharacterSlider, Fine, Picks, Swatches } from './controls.tsx';
import { attachFaceGestures } from './gestures.ts';
import { gamesWith, updateInGame, type GameUse } from './in-games.ts';
import { characterPhotos, cleanCharacterName, keepCharacter, MAX_CHARACTER_NAME, queueCharacter, stampOf, type Character } from './shelf.ts';
import { CharacterStage } from './stage.ts';
import { QUALITIES, qualityNow, saveQuality, type Quality } from './quality.ts';
import { SkinSpeedCheck } from './SkinSpeedCheck.tsx';
import { characterFile, characterLibrary, forgetPictures, picturesFor } from './studio.ts';

type Note = { ok: boolean; text: string };
/** Un réglage qui ne bouge plus depuis ce temps est gardé : un glissement entier s'annule d'un coup. */
const SETTLE_MS = 300;
/** La petite photo attend que l'on s'arrête un peu. */
const PHOTO_MS = 900;
const PHOTO_SIDE = 256;
const MAX_STEPS = 60;
const FULL = 'Les changements n’ont pas pu être gardés : le stockage de cet appareil est plein ou refusé.';

/** Dans les onglets « Corps » et « Peau », ce qu'il porte pour qu'on le voie bien. Son choix de tenue ne change pas. */
const WEARS = { slip: 'En maillot', short: 'En tenue de sport', '': 'Habillé' } as const;
type Wears = keyof typeof WEARS;
/** La lumière d'un studio photo : ciel et sol, soleil et ombres douces, courbe de film. */
const STUDIO_LOOK = { style: 'realiste', intensity: 100 } as const;

const light = (r: Recipe, wears: Wears): Recipe => {
  if (!wears) return r;
  const outfit = wornOutfit({ ...r, outfit: wears, topWear: wears, bottomWear: wears });
  return { ...r, outfit: wears, topWear: outfit, bottomWear: outfit, shoes: '', hat: '' };
};

/** Ce qu'on regarde de près dans cet onglet ; `null` : tout le personnage. */
const nearOf = (tab: Tab, skin: SkinZone): NearPart | null => (tab === 'peau' ? SKIN_ZONES.find((z) => z.id === skin)!.near : tab === 'visage' || tab === 'cheveux' ? 'face' : null);

/** Une photo du moteur, en petite image à garder. */
function toPicture({ width, height, data }: { width: number; height: number; data: Uint8Array }): string | undefined {
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [width, height];
  const context = canvas.getContext('2d');
  if (!context) return undefined;
  context.putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
  return canvas.toDataURL('image/jpeg', 0.85);
}

/**
 * Le créateur (14q-3b) : le personnage en 3D, et ses réglages à côté. On tire sur son visage du doigt, on glisse
 * quelques curseurs ; le reste est plié. Tout changement se voit tout de suite et se garde tout seul.
 */
export default function CharacterEditor({ character }: { character: Character }) {
  const { id } = character;
  const [recipe, setRecipe] = useState(character.recipe);
  const [name, setName] = useState(character.name);
  const [tab, setTab] = useState<Tab>('visage');
  const [quality, setQuality] = useState<Quality>(qualityNow);
  const [controlsOpen, setControlsOpen] = useState(true);
  const [zone, setZone] = useState<string>('visage');
  const [skin, setSkin] = useState<SkinZone>('visage');
  const [wears, setWears] = useState<Wears>('slip');
  const [sliding, setSliding] = useState(false);
  /** Un doigt tient le visage : même s'il s'arrête un instant, le geste n'est pas fini. */
  const [held, setHeld] = useState(false);
  const [note, setNote] = useState<Note>();
  const [problem, setProblem] = useState(() => (engineBuilt ? '' : ENGINE_MESSAGES['not-built']));
  const [library, setLibrary] = useState<Library>();
  const [engine, setEngine] = useState<EngineHandle>();
  const [stage, setStage] = useState<CharacterStage>();
  const [ready, setReady] = useState(false);
  const [height, setHeight] = useState<number>();
  const [counts, setCounts] = useState({ full: 0, light: 0 });
  const canvas = useRef<HTMLCanvasElement>(null);

  // ---- Ce qui est gardé, et ce qu'on peut annuler.
  const history = useRef<{ kept: Recipe; past: Recipe[]; next: Recipe[] }>({ kept: character.recipe, past: [], next: [] });
  const [steps, setSteps] = useState({ past: 0, next: 0 });
  const keep = useCallback(
    (next: Recipe) => {
      const h = history.current;
      h.kept = next;
      setSteps({ past: h.past.length, next: h.next.length });
      if (!keepCharacter(id, { recipe: next })) setNote({ ok: false, text: FULL });
    },
    [id],
  );
  const commit = useCallback(
    (next: Recipe) => {
      const h = history.current;
      if (printOf(next) === printOf(h.kept)) return;
      h.past = [...h.past, h.kept].slice(-MAX_STEPS);
      h.next = [];
      keep(next);
    },
    [keep],
  );
  /** Un choix : gardé tout de suite. */
  const choose = (part: Partial<Recipe>) => {
    const next = checkRecipe({ ...recipe, ...part }, library?.sliders);
    setSliding(false);
    setRecipe(next);
    commit(next);
  };
  /** Un curseur qui glisse : gardé quand il s'arrête. */
  const slide = (part: Partial<Recipe>) => {
    setSliding(true);
    setRecipe((r) => ({ ...r, ...part }));
  };
  const step = (from: 'past' | 'next', to: 'past' | 'next') => {
    const h = history.current;
    const back = h[from].at(-1);
    if (!back) return;
    h[from] = h[from].slice(0, -1);
    h[to] = [...h[to], h.kept];
    setSliding(false);
    setRecipe(back);
    keep(back);
  };
  const latest = useRef(recipe);
  latest.current = recipe;
  useEffect(() => {
    if (!sliding || held) return;
    const timer = setTimeout(() => {
      commit(checkRecipe(recipe, library?.sliders));
      setSliding(false);
    }, SETTLE_MS);
    return () => clearTimeout(timer);
  }, [sliding, held, recipe, library, commit]);
  // Quitter l'écran pendant qu'un curseur glisse ne perd rien.
  useEffect(() => () => commit(checkRecipe(latest.current)), [commit]);

  // ---- Le moteur : démarré une fois, arrêté avec l'écran.
  const started = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    if (!started.current && engineBuilt && canvas.current) {
      started.current = true;
      const failed = (e: unknown) => alive.current && setProblem(e instanceof Error ? e.message : String(e));
      characterLibrary().then((l) => alive.current && setLibrary(l), failed);
      startEngine(canvas.current, { load: loadEngine, mobile: mobileDevice, onError: (e) => (setProblem(e.message), setEngine(undefined)) }).then((handle) => {
        if (!alive.current) return handle.stop();
        applyLook(handle, STUDIO_LOOK);
        setEngine(handle);
      }, failed);
    }
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (!engine || !library) return;
    const made = new CharacterStage(engine, library, picturesFor);
    setStage(made);
    return () => {
      made.close();
      forgetPictures();
      setStage(undefined);
    };
  }, [engine, library, quality]);
  // Après l'effet précédent : en quittant, la scène se ferme avant le moteur. Changer la qualité garde le moteur.
  useEffect(() => {
    const target = canvas.current;
    if (!engine || !target) return;
    const unfollow = followPage(engine, target);
    return () => {
      unfollow();
      engine.stop();
    };
  }, [engine]);

  // ---- Montrer ce que l'on règle.
  // De près, la peau se règle toujours sans vêtement qui la cache.
  const seen = tab === 'corps' ? wears : tab === 'peau' ? wears || 'slip' : '';
  const fitted = seen !== '';
  const shown = useMemo(() => light(recipe, seen), [seen, recipe]);
  const nameNow = useRef(name);
  nameNow.current = name;
  useEffect(() => {
    if (!stage) return;
    let current = true;
    stage.show({ recipe: shown, name: nameNow.current, sliding }).then(
      () => {
        if (!current) return;
        setReady(true);
        setHeight(stage.height);
        setCounts({ ...stage.counts });
      },
      (e: unknown) => current && setProblem(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      current = false;
    };
  }, [stage, shown, sliding]);
  const near = nearOf(tab, skin);
  const face = useCallback(() => engine?.closeAsset(near), [engine, near]);
  useEffect(() => {
    if (ready) face();
  }, [ready, face]);

  // Sa petite photo, dans la vraie tenue, quand on s'arrête un instant.
  useEffect(() => {
    if (!engine || !ready || sliding || fitted) return;
    const timer = setTimeout(() => {
      if (engine.assetMoving) return;
      engine.portraitAsset(PHOTO_SIDE).then(
        (photo) => {
          const url = toPicture(photo);
          if (url) void characterPhotos().put(id, url).catch(() => undefined);
        },
        () => undefined,
      );
    }, PHOTO_MS);
    return () => clearTimeout(timer);
  }, [engine, ready, sliding, fitted, recipe, id]);

  // ---- Le doigt : tirer sur le visage, ou tourner autour.
  const slideRef = useRef(slide);
  slideRef.current = slide;
  useEffect(() => {
    const target = canvas.current;
    if (!engine || !stage || !target) return;
    if (tab !== 'visage') return attachOrbit(engine, target);
    let from: { recipe: Recipe; zone: string; side: 1 | -1 } | null = null;
    const detach = attachFaceGestures(engine, target, {
      start: (x, y) => {
        const touched = stage.touch(x, y);
        if (!canPull(touched)) return false;
        from = { recipe: latest.current, zone: touched, side: x < 0 ? -1 : 1 };
        setZone(touched);
        setHeld(true);
        return true;
      },
      pull: (dx, dy) => from && slideRef.current({ fine: pulled(from.recipe, from.zone, from.side, dx, dy).fine }),
      end: (undo) => {
        if (undo && from) slideRef.current({ fine: from.recipe.fine });
        from = null;
        setHeld(false);
      },
    });
    return () => {
      detach();
      setHeld(false);
    };
  }, [engine, stage, tab]);

  /** Il marche, saute et salue ; puis la vue revient. */
  const walking = useRef<ReturnType<typeof setInterval>>(undefined);
  useEffect(() => () => clearInterval(walking.current), []);
  const nearNow = useRef(near);
  nearNow.current = near;
  const walk = () => {
    if (!engine?.moveAsset()) return;
    clearInterval(walking.current);
    walking.current = setInterval(() => {
      if (engine.assetMoving) return;
      clearInterval(walking.current);
      engine.closeAsset(nearNow.current);
    }, 200);
  };

  const pickQuality = (q: Quality) => {
    saveQuality(q);
    setQuality(q);
  };

  const rename = () => {
    const next = cleanCharacterName(name);
    setName(next);
    if (!keepCharacter(id, { name: next })) setNote({ ok: false, text: FULL });
  };
  const exportGlb = async () => {
    try {
      const file = await characterFile({ name, recipe: checkRecipe(recipe) });
      if (await downloadFile(file.name, file.bytes, 'model/gltf-binary')) setNote({ ok: true, text: `« ${name} » est exporté dans ${file.name} (${(file.bytes.length / 1e6).toFixed(1).replace('.', ',')} Mo).` });
    } catch (e) {
      setNote({ ok: false, text: e instanceof Error ? e.message : String(e) });
    }
  };

  const sliders = library?.sliders ?? [];
  const fineOf = (zones: readonly string[]) => sliders.filter((s) => zones.includes(s.zone));
  const fine = (list: Library['sliders']) =>
    list.map((s) => <CharacterSlider key={s.id} id={`fine-${s.id}`} label={s.label} slider={s} value={recipe.fine[s.id] ?? 0} onSlide={(v) => slide({ fine: { ...recipe.fine, [s.id]: v } })} />);
  const inZone = fineOf([zone]);
  const simple = zone === 'visage' ? inZone : inZone.slice(0, SIMPLE);
  const rest = inZone.slice(simple.length);
  const pull = FACE_ZONES.find((z) => z.id === zone)?.pull;
  const skinZone = SKIN_ZONES.find((z) => z.id === skin)!;

  return (
    <div className="page characters character-editor">
      <header className="page-head character-head">
        <a className="icon-btn" href={href({ name: 'personnages' })} aria-label="Retour à mes personnages" title="Mes personnages" data-testid="characters-back">
          <Icon name="back" size={20} />
        </a>
        <h1 data-testid="character-title">{name.trim() || 'Sans nom'}</h1>
        <div className="page-head-actions">
          <button className="icon-btn" onClick={() => step('past', 'next')} disabled={!steps.past || sliding} aria-label="Annuler" title="Annuler" data-testid="character-undo">
            <Icon name="undo" size={20} />
          </button>
          <button className="icon-btn" onClick={() => step('next', 'past')} disabled={!steps.next || sliding} aria-label="Refaire" title="Refaire" data-testid="character-redo">
            <Icon name="redo" size={20} />
          </button>
          <button className="btn btn-small" onClick={() => library && choose({ ...randomRecipe(library.sliders) })} disabled={!library} data-testid="character-random">
            🎲 Au hasard
          </button>
        </div>
      </header>
      {note && (
        <p className={`alert ${note.ok ? 'alert-info' : 'alert-warn'}`} role="status" data-testid="character-note">
          {note.text}
        </p>
      )}
      <div className="character-layout" data-controls-open={controlsOpen}>
        <div className="engine-view character-view" data-ready={ready || undefined} data-full={counts.full} data-light={counts.light} data-testid="character-view">
          <canvas ref={canvas} className="engine-canvas engine-orbit" aria-label="Ton personnage en 3D : glisser pour tourner autour, pincer ou molette pour s’approcher" data-engine-api={engine?.info.api ?? ''} />
          <button
            type="button"
            className="btn btn-small character-controls-toggle"
            aria-expanded={controlsOpen}
            aria-controls="character-controls"
            onClick={() => setControlsOpen((open) => !open)}
            data-testid="character-controls-toggle"
          >
            {controlsOpen ? 'Masquer les réglages' : 'Afficher les réglages'}
          </button>
          {!ready && !problem && <div className="engine-overlay">Ton personnage arrive…</div>}
          {problem && (
            <div className="engine-overlay conception-problem" role="status">
              <p>{problem}</p>
            </div>
          )}
          {ready && height !== undefined && !near && (
            <p className="conception-size" data-testid="character-height">
              {metres(height)}
            </p>
          )}
          {ready && tab === 'visage' && <p className="conception-size">{pull ? `Tu modèles ${pull}` : 'Tire sur son visage'}</p>}
          {ready && engine && <DrawnByNote info={engine.info} />}
          {ready && (
            <div className="character-moves">
              <button type="button" className="btn btn-small" onClick={() => engine?.faceAsset({ mood: 'joy' })} data-testid="character-smile">
                Sourire
              </button>
              <button type="button" className="btn btn-small" onClick={walk} data-testid="character-walk">
                ▶ Marcher
              </button>
            </div>
          )}
        </div>

        <div className="character-side" id="character-controls" data-testid="character-controls" hidden={!controlsOpen}>
          <button type="button" className="btn btn-small character-side-close" onClick={() => setControlsOpen(false)} data-testid="character-controls-close">
            Masquer les réglages
          </button>
          <div className="character-tabs" role="tablist" aria-label="Que veux-tu régler ?">
            {TABS.map((t) => (
              <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => (setTab(t.id), t.id === tab && face())} data-testid={`tab-${t.id}`}>
                {t.label}
              </button>
            ))}
          </div>

          {tab === 'visage' && (
            <div role="tabpanel" aria-label="Visage">
              <div className="chips" role="group" aria-label="Partie du visage">
                {FACE_ZONES.map((z) => (
                  <button key={z.id} type="button" className="chip" aria-pressed={zone === z.id} onClick={() => setZone(z.id)} data-testid={`zone-${z.id}`}>
                    {z.label}
                  </button>
                ))}
              </div>
              {fine(simple)}
              {zone === 'yeux' && <Swatches name="eyes" label="Couleur" free={false} colors={EYES} value={recipe.eyes} onPick={(eyes) => choose({ eyes })} />}
              {zone === 'front' && <Picks name="brow" label="Sourcils" options={BROWS} recipe={recipe} onPick={(brow) => choose({ brow })} />}
              {zone === 'front' && <Swatches name="browColor" label="Couleur des sourcils" free={false} colors={BROW_COLORS} value={recipe.browColor} onPick={(browColor) => slide({ browColor })} />}
              {zone === 'bouche' && <Swatches name="lipColor" label="Lèvres" colors={LIP_COLORS} value={recipe.lipColor} onPick={(lipColor) => slide({ lipColor })} />}
              {(rest.length > 0 || zone === 'yeux') && (
                <Fine testId="face-fine" key={zone}>
                  {fine(rest)}
                  {zone === 'yeux' && <Picks name="lash" label="Cils" options={LASHES} recipe={recipe} onPick={(lash) => choose({ lash })} />}
                  {zone === 'yeux' && <Swatches name="lashColor" label="Couleur des cils" free={false} colors={LASH_COLORS} value={recipe.lashColor} onPick={(lashColor) => slide({ lashColor })} />}
                </Fine>
              )}
            </div>
          )}

          {tab === 'corps' && (
            <div role="tabpanel" aria-label="Corps">
              <div className="chips" role="group" aria-label="Comment voir le corps">
                {(Object.keys(WEARS) as Wears[]).map((w) => (
                  <button key={w} type="button" className="chip" aria-pressed={wears === w} onClick={() => setWears(w)} data-testid={`body-${w || 'habille'}`}>
                    {WEARS[w]}
                  </button>
                ))}
              </div>
              {BODY.map((b) => (
                <CharacterSlider key={b.key} id={`body-${b.key}`} label={b.label} slider={{ less: b.less, more: b.more, both: false }} value={recipe[b.key]} onSlide={(v) => slide({ [b.key]: v })} />
              ))}
              <Fine testId="body-fine">
                {fine(fineOf(BODY_ZONES))}
                <p className="character-group">Origine des traits, à mélanger</p>
                {TRAITS.map((label, i) => (
                  <CharacterSlider key={label} id={`trait-${i}`} label={label} slider={{ less: '', more: '', both: false }} value={recipe.traits[i]!} onSlide={(v) => slide({ traits: recipe.traits.map((t, k) => (k === i ? v : t)) as Recipe['traits'] })} />
                ))}
              </Fine>
            </div>
          )}

          {tab === 'anatomie' && (
            <div role="tabpanel" aria-label="Anatomie">
              <p className="muted">Réglages du corps adulte. Tu peux choisir séparément les vêtements du haut et du bas.</p>
              <button type="button" className="btn btn-small" onClick={() => choose({ outfit: '', topWear: '', bottomWear: '' })} data-testid="character-undress">
                Afficher sans vêtements
              </button>
              {fine(fineOf(['poitrine', 'hanches']))}
            </div>
          )}

          {tab === 'peau' && (
            <div role="tabpanel" aria-label="Peau">
              <div className="chips" role="group" aria-label="Où regarder">
                {SKIN_ZONES.map((z) => (
                  <button key={z.id} type="button" className="chip" aria-pressed={skin === z.id} onClick={() => (setSkin(z.id), z.id === skin && face())} data-testid={`skin-${z.id}`}>
                    {z.label}
                  </button>
                ))}
              </div>
              {skinZone.sliders.map((s) => (
                <CharacterSlider key={s.key} id={`skin-${s.key}`} label={s.label} slider={{ less: s.less, more: s.more, both: false }} value={recipe[s.key]} onSlide={(v) => slide({ [s.key]: v })} />
              ))}
              <div className="chips" role="group" aria-label="Qualité de la peau">
                {(Object.keys(QUALITIES) as Quality[]).map((q) => (
                  <button key={q} type="button" className="chip" aria-pressed={quality === q} onClick={() => pickQuality(q)} data-testid={`quality-${q}`}>
                    {QUALITIES[q].label}
                  </button>
                ))}
              </div>
              <SkinSpeedCheck recipe={recipe} quality={quality} onPick={pickQuality} />
              {skinZone.nails && <Swatches name="nails" label="Ongles" colors={NAIL_COLORS} value={recipe.nails} onPick={(nails) => slide({ nails })} />}
            </div>
          )}

          {tab === 'cheveux' && (
            <div role="tabpanel" aria-label="Cheveux">
              <Picks name="hair" label="Coiffure" options={HAIR} recipe={recipe} onPick={(hair) => choose({ hair })} />
              <Swatches name="hairColor" label="Couleur" colors={HAIR_COLORS} value={recipe.hairColor} onPick={(hairColor) => slide({ hairColor })} />
              <Picks name="beard" label="Barbe" options={BEARDS} recipe={recipe} onPick={(beard) => choose({ beard })} />
              <Picks name="hat" label="Sur la tête" options={HATS} recipe={recipe} onPick={(hat) => choose({ hat })} />
            </div>
          )}

          {tab === 'tenue' && (
            <div role="tabpanel" aria-label="Tenue">
              <Picks name="outfit" label="Tenue complète" options={OUTFITS} recipe={recipe} onPick={(outfit) => choose(dressed(recipe, outfit))} />
              <Picks name="topWear" label="Vêtement du haut" options={OUTFITS} recipe={recipe} onPick={(topWear) => choose({ topWear })} />
              <Picks name="bottomWear" label="Vêtement du bas" options={OUTFITS} recipe={recipe} onPick={(bottomWear) => choose({ bottomWear })} />
              <Swatches name="topColor" label={ONE_COLOR.has(recipe.topWear) ? 'Couleur du vêtement' : 'Haut'} colors={CLOTH_COLORS} value={recipe.topColor} onPick={(topColor) => slide({ topColor })} />
              {!ONE_COLOR.has(recipe.bottomWear) && <Swatches name="bottomColor" label="Bas" colors={CLOTH_COLORS} value={recipe.bottomColor} onPick={(bottomColor) => slide({ bottomColor })} />}
              <Picks name="shoes" label="Aux pieds" options={SHOES} recipe={recipe} onPick={(shoes) => choose({ shoes })} />
            </div>
          )}

          {tab === 'jeu' && (
            <div role="tabpanel" aria-label="Dans mon jeu">
              <label className="editor-field">
                <span>Son nom</span>
                <input value={name} maxLength={MAX_CHARACTER_NAME} onChange={(e) => setName(e.target.value)} onBlur={rename} onKeyDown={(e) => e.key === 'Enter' && rename()} data-testid="character-name" />
              </label>
              <InGames id={id} name={name} recipe={recipe} stage={stage} onNote={setNote} />
              <button type="button" className="btn btn-small" onClick={() => void exportGlb()} data-testid="character-export">
                Exporter en fichier .glb
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** Le mettre dans un jeu, et les jeux où il est déjà. */
function InGames({ id, name, recipe, stage, onNote }: { id: string; name: string; recipe: Recipe; stage: CharacterStage | undefined; onNote: (note: Note) => void }) {
  const games = useAsync(async () => (await forge.core().projects.list()).filter((p) => !webGameOf(p) && !isSiteProject(p)), []).data;
  const print = printOf(recipe);
  const { data: uses, reload } = useAsync(() => gamesWith(id, print, (games ?? []).map((p) => p.id)), [id, print, games]);
  const [project, setProject] = useState<string>();
  const [busy, setBusy] = useState<string>();
  const chosen = project ?? games?.[0]?.id ?? '';
  const nameOf = (use: GameUse) => games?.find((p) => p.id === use.project)?.name ?? 'Un projet';

  const place = () => {
    if (!queueCharacter(id)) return onNote({ ok: false, text: FULL });
    navigate(chosen ? { name: 'moteur', scene: 'editeur', project: chosen } : { name: 'moteur' });
  };
  const update = async (use: GameUse) => {
    if (!stage) return;
    setBusy(use.project);
    try {
      const file = await characterFile({ name, recipe });
      const count = await updateInGame(use, file, stampOf({ id, recipe }, await stage.measure(file)));
      onNote({ ok: true, text: `« ${name} » est à jour dans « ${nameOf(use)} »${count > 1 ? ` (${count} fois)` : ''}.` });
    } catch (e) {
      onNote({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(undefined);
      reload();
    }
  };

  return (
    <>
      <div className="character-place">
        <label className="editor-field">
          <span>Le mettre dans un jeu</span>
          <select value={chosen} onChange={(e) => setProject(e.target.value)} data-testid="character-project">
            {games?.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
            <option value="">Ma scène d’essai (sans projet)</option>
          </select>
        </label>
        <button type="button" className="btn btn-primary" onClick={place} disabled={!games} data-testid="character-place">
          Le placer
        </button>
      </div>
      {!!uses?.length && (
        <>
          <p className="character-group">Il est déjà dans</p>
          <ul className="memory-list" data-testid="character-uses">
            {uses.map((use) => (
              <li key={use.project}>
                <span>
                  {nameOf(use)}
                  {use.count > 1 && <small className="muted"> · {use.count} fois</small>}
                </span>
                {use.stale ? (
                  <button type="button" className="btn btn-small" disabled={busy !== undefined || !stage} onClick={() => void update(use)} data-testid="character-update">
                    {busy === use.project ? 'Mise à jour…' : 'Mettre à jour dans ce jeu'}
                  </button>
                ) : (
                  <small className="muted">à jour</small>
                )}
              </li>
            ))}
          </ul>
          <small className="muted">Chaque jeu garde sa version : il ne change que si tu le demandes.</small>
        </>
      )}
    </>
  );
}
