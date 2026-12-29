import { API_LABELS, customMatter, drawnBy, newRecipe, RECIPE_TEMPLATES, type Matter, type Recipe, ASSET_ACCEPT, ASSET_KIND_LABELS, ASSET_STATUS_LABELS, AssetLoadError, EFFECTS, ENGINE_MESSAGES, ENTITY_COUNTS, EngineError, followPage, formatBytes, isSceneId, MATTERS, PLAY_LIMITS, PLAY_MOODS, probeGraphics, QUALITY_LABELS, SCENES, splitImport, startEngine, UPDATE_BUDGET_MS, usualMatter, webgpuSelfTest, type AssetInfo, type EffectId, type EngineHandle, type EnginePhoto, type EngineStats, type GraphicsSupport, type SceneId } from '@eco/engine';
import { useEffect, useRef, useState } from 'react';
import { Badge, Card, Empty } from '../components/ui.tsx';
import { attachOrbit, engineBuilt, loadEngine, mobileDevice as mobile } from '../engine.ts';
import { forge, useAsync } from '../forge.ts';
import { href } from '../router.ts';
import { hasPlacement } from './conception/scene-link.ts';
import { humanFile, READY_HUMANS, type ReadyHuman } from './engine/humans.ts';
import { rigSummary } from './engine/motion.ts';
import { loadWithSource } from './engine/sources.ts';
import ProjectScene from './engine/ProjectScene.tsx';
import SceneEditor from './SceneEditor.tsx';

const DRAWN_BY = { carte: '', integree: ' (carte du processeur)', processeur: ' (rendu logiciel : le processeur dessine)', inconnu: ' (le navigateur ne dit pas qui dessine)' } as const;

const PHOTO = { width: 240, height: 150 };
const CHECK = { width: 160, height: 100 };

function draw(target: HTMLCanvasElement | null, shot: EnginePhoto) {
  target?.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(shot.data), shot.width, shot.height), 0, 0);
}
const number = new Intl.NumberFormat('fr-FR');

/** Les scènes où l'on peut tourner autour (glisser, molette, pincement). */
const ORBIT_SCENES: readonly SceneId[] = ['objets', 'ressources'];

/** Ce qu'on sait d'une ressource, en une ligne. */
function assetDetails(a: AssetInfo): string {
  if (a.status === 'failed') return a.error?.message ?? 'refusée';
  if (a.status !== 'ready') return `${Math.round(a.progress * 100)} %`;
  const size = formatBytes(a.bytes);
  if (a.kind === 'image') return `${a.width} × ${a.height} points · ${size}`;
  if (a.kind === 'model') return [`${number.format(a.parts ?? 0)} partie(s) · ${number.format(a.vertices ?? 0)} sommets · ${number.format(a.triangles ?? 0)} triangles`, rigSummary(a), size].filter(Boolean).join(' · ');
  return `${(a.seconds ?? 0).toFixed(1).replace('.', ',')} s · ${a.channels === 1 ? 'mono' : `${a.channels} canaux`} · ${number.format(a.sampleRate ?? 0)} Hz · ${size}`;
}

/** « ▶ Voir bouger » (14q) : la marche, le saut et les gestes, ou un des mouvements de son fichier. */
function SeeItMove({ engine, asset }: { engine: EngineHandle; asset: AssetInfo }) {
  const [clip, setClip] = useState('');
  const clips = asset.rig?.clips ?? [];
  return (
    <>
      {clips.length > 0 && (
        <select value={clip} onChange={(e) => setClip(e.target.value)} aria-label="Quel mouvement montrer" data-testid="engine-move-clip">
          <option value="">{asset.rig?.human || asset.rig?.walks ? 'Marcher, courir, saluer' : 'Son premier mouvement'}</option>
          {clips.map((c) => (
            <option key={c.name} value={c.name}>
              {c.name}
            </option>
          ))}
        </select>
      )}
      <button className="btn btn-small btn-primary" onClick={() => engine.moveAsset(clip || undefined)} data-testid="engine-move">
        ▶ Voir bouger
      </button>
      {asset.face && <SeeItsFace engine={engine} />}
    </>
  );
}

/** Son visage (14q-2) : chaque expression, et une phrase que sa bouche suit. */
function SeeItsFace({ engine }: { engine: EngineHandle }) {
  const [text, setText] = useState('Bonjour ! Comment vas-tu ?');
  return (
    <span className="engine-face" role="group" aria-label="Voir son visage" data-testid="engine-face">
      {PLAY_MOODS.map((m) => (
        <button key={m.id} className="btn btn-small" onClick={() => engine.faceAsset({ mood: m.id })} title={`Voir ${m.label}`} aria-label={`Voir ${m.label}`} data-testid={`engine-mood-${m.id}`}>
          {m.face}
        </button>
      ))}
      <input type="text" value={text} maxLength={PLAY_LIMITS.maxTextChars} onChange={(e) => setText(e.target.value)} aria-label="Une phrase à lui faire dire" data-testid="engine-face-text" />
      <button className="btn btn-small" onClick={() => engine.faceAsset({ text })} disabled={text.trim() === ''} data-testid="engine-talk">
        💬 Faire parler
      </button>
    </span>
  );
}

/**
 * BoréalFX (phases 14a à 14e) : le moteur graphique de Forge (Rust + wgpu, en
 * WebAssembly) dessine cinq scènes d'essai : 1 à 10 000 cubes (chacun est un objet de l'ECS mis
 * à jour 60 fois par seconde), des objets 3D éclairés (caméra en orbite : glisser pour tourner,
 * molette ou pincement pour zoomer), un plan 2D (sprites et texte), les ressources importées
 * (modèles glTF/GLB, images PNG/JPEG, sons WAV/Ogg), décodées par petites étapes sans figer
 * l'image, et l'éditeur de scène (voir SceneEditor). Un effet d'image, avec son
 * intensité, montre la passe d'effets où viendront les styles graphiques. On voit si l'appareil
 * utilise WebGPU ou WebGL2, la qualité choisie, les images par seconde et le temps de mise à
 * jour. C'est la base des futurs éditeurs de scène et du lecteur de la ludothèque.
 */
/**
 * `scene` : la scène ouverte au départ (adresse #/moteur/<scène>). `project` : la scène d'un projet
 * (#/moteur/editeur/<projet>, 14g) ; l'éditeur s'ouvre tout seul sur la scène gardée de ce projet,
 * et « Exporter le jeu » prend son nom et sa version. `level` : le niveau à ouvrir (14n-1).
 */
export default function EngineLab({ scene, project, level }: { scene?: string; project?: string; level?: string } = {}) {
  const owner = useAsync(async () => (project ? forge.core().projects.get(project) : undefined), [project]);
  const projectInfo = project ? owner.data : undefined;
  const canvas = useRef<HTMLCanvasElement>(null);
  const photo = useRef<HTMLCanvasElement>(null);
  const [hasPhoto, setHasPhoto] = useState(false);
  const [support, setSupport] = useState<GraphicsSupport>();
  const [engine, setEngine] = useState<EngineHandle>();
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<EngineError>();
  const [forceWebgl2, setForceWebgl2] = useState(false);
  const [stats, setStats] = useState<EngineStats>();
  const [paused, setPaused] = useState(false);
  const [count, setCount] = useState<number>(ENTITY_COUNTS[0]);
  // Un objet de la Conception 3D attend d'être placé : on ouvre directement l'éditeur de scène.
  // La scène d'un projet s'ouvre de même, moteur démarré.
  const [placingAtStart] = useState(() => Boolean(project) || hasPlacement());
  const placing = useRef(placingAtStart);
  const [sceneId, setSceneId] = useState<SceneId>(placingAtStart ? 'editeur' : scene && isSceneId(scene) ? scene : 'cubes');
  const [effect, setEffect] = useState<EffectId>('aucun');
  const [intensity, setIntensity] = useState(1);
  const check = useRef<HTMLCanvasElement>(null);
  const [checking, setChecking] = useState(false);
  const [verdict, setVerdict] = useState<{ ok: boolean; text: string }>();
  const [assets, setAssets] = useState<AssetInfo[]>([]);
  const [assetNote, setAssetNote] = useState<{ ok: boolean; text: string }>();
  const fileInput = useRef<HTMLInputElement>(null);
  // Dans l'éditeur, les gestes sur le canvas sont ceux de l'éditeur (SceneEditor).
  const editing = useRef(false);
  editing.current = sceneId === 'editeur';

  useEffect(() => {
    void probeGraphics().then(setSupport);
  }, []);

  // Suivi de la page (pause quand elle est cachée, taille du canvas) et mesures deux fois par seconde.
  useEffect(() => {
    if (!engine || !canvas.current) return;
    const unfollow = followPage(engine, canvas.current);
    const timer = setInterval(() => {
      setStats(engine.stats());
      setAssets(engine.assets());
    }, 500);
    return () => {
      unfollow();
      clearInterval(timer);
      engine.stop();
    };
  }, [engine]);

  // Caméra en orbite (glisser, pincer, molette) ; dans l'éditeur, les gestes sont ceux de l'éditeur.
  useEffect(() => {
    const target = canvas.current;
    if (!engine || !target) return;
    return attachOrbit(engine, target, () => !editing.current);
  }, [engine]);

  // Les choix faits pendant le démarrage (scène, nombre de cubes) sont ceux appliqués au moteur démarré.
  const choices = useRef({ count, sceneId });
  choices.current = { count, sceneId };

  const start = async () => {
    if (!canvas.current || starting) return;
    setStarting(true);
    setError(undefined);
    try {
      const handle = await startEngine(canvas.current, {
        load: loadEngine,
        forceWebgl2,
        mobile,
        onError: (e) => (setError(e), setEngine(undefined)),
      });
      const now = choices.current;
      handle.setEntityCount(now.count);
      handle.setScene(now.sceneId);
      setPaused(false);
      setEngine(handle);
    } catch (e) {
      setError(e instanceof EngineError ? e : new EngineError('crashed', String(e)));
    } finally {
      setStarting(false);
    }
  };

  // … et le moteur démarre tout seul (une fois).
  useEffect(() => {
    if (!placing.current || !engineBuilt) return;
    placing.current = false;
    void start();
  });

  const stop = () => {
    engine?.stop();
    setStats(engine?.stats());
    setEngine(undefined);
    setAssets([]);
  };

  /** Montre une ressource (tout de suite, ou dès qu'elle sera prête) dans la scène « ressources ». */
  const show = (handle: EngineHandle, id: number) => {
    try {
      const now = handle.showAsset(id);
      setSceneId('ressources');
      if (!now) handle.setScene('ressources');
      setAssetNote(undefined);
    } catch (e) {
      setAssetNote({ ok: false, text: e instanceof Error ? e.message : String(e) });
    }
    setAssets(handle.assets());
    setStats(handle.stats());
  };

  // Import : le fichier est lu par le navigateur, puis décodé par le moteur à chaque image.
  const importFiles = async (list: FileList | null) => {
    if (!engine || !list?.length) return;
    const picked = splitImport([...list]);
    if (!picked) {
      setAssetNote({ ok: false, text: `Aucun fichier utilisable. Formats acceptés : ${ASSET_ACCEPT.replaceAll(',', ' ')}` });
      return;
    }
    try {
      const read = async (f: File) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) });
      // Ses fichiers sont retenus : placé ensuite dans une scène, le modèle est gardé sur l'appareil.
      const id = loadWithSource(engine, { files: [await read(picked.main), ...(await Promise.all(picked.extra.map(read)))] });
      if (/\.(wav|ogg)$/i.test(picked.main.name)) {
        setAssetNote({ ok: true, text: 'Son importé : il est décodé et vérifié. Pour l’entendre dans un jeu, importe-le dans « Sons du jeu », sous les règles de la scène.' });
      } else {
        show(engine, id);
      }
    } catch (e) {
      setAssetNote({ ok: false, text: e instanceof AssetLoadError ? e.message : String(e) });
    } finally {
      setAssets(engine.assets());
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  const loadSample = () => {
    if (!engine) return;
    try {
      show(engine, loadWithSource(engine, { files: [engine.sampleModel()] }));
    } catch (e) {
      setAssetNote({ ok: false, text: e instanceof Error ? e.message : String(e) });
    }
  };

  const loadHuman = async (human: ReadyHuman) => {
    if (!engine) return;
    try {
      const file = await humanFile(human);
      if (!engine.stopped) show(engine, loadWithSource(engine, { files: [file] }));
    } catch (e) {
      setAssetNote({ ok: false, text: e instanceof Error ? e.message : String(e) });
    }
  };

  const forget = (id: number) => {
    if (!engine) return;
    engine.releaseAsset(id);
    setAssets(engine.assets());
    setStats(engine.stats());
  };

  // Photo : le moteur redessine la scène hors écran et renvoie ses pixels.
  const takePhoto = async () => {
    if (!engine || !photo.current) return;
    try {
      draw(photo.current, await engine.capture(PHOTO.width, PHOTO.height));
      setHasPhoto(true);
    } catch (e) {
      setError(e instanceof EngineError ? e : new EngineError('crashed', String(e)));
    }
  };

  // Diagnostic WebGPU : dessin hors écran, dans l'effet choisi, relu puis vérifié (fond dans un coin, cube au centre).
  // Avec la scène « Matières », le cube est dessiné dans chaque matière vivante et chaque modèle de recette (14k-3).
  const verifyWebgpu = async () => {
    setChecking(true);
    setVerdict(undefined);
    try {
      const matters: { label?: string; matter?: Matter; recipes?: Recipe[] }[] =
        sceneId === 'matieres'
          ? [...MATTERS.map((m) => ({ label: m.label, matter: usualMatter(m.id) })), ...RECIPE_TEMPLATES.map((t) => ({ label: t.label, matter: customMatter(1), recipes: [newRecipe([], t.id)] }))]
          : [{}];
      for (const m of matters) {
        const result = await webgpuSelfTest(loadEngine, CHECK.width, CHECK.height, effect, m.matter, m.recipes);
        draw(check.current, result);
        if (!result.ok) {
          setVerdict({ ok: false, text: `WebGPU répond, mais l’image n’est pas celle attendue${m.label ? ` (${m.label})` : ''} : le moteur utilisera WebGL2 si besoin.` });
          return;
        }
      }
      const checked = [sceneId === 'matieres' ? 'les quatre matières et les quatre recettes' : '', effect === 'aucun' ? '' : `effet « ${EFFECTS.find((f) => f.id === effect)?.label} »`].filter(Boolean).join(', ');
      setVerdict({ ok: true, text: `WebGPU dessine correctement sur cet appareil${checked && ` (${checked})`}.` });
    } catch (e) {
      setVerdict({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setChecking(false);
    }
  };

  const changeCount = (value: number) => {
    setCount(value);
    engine?.setEntityCount(value);
    if (engine) setStats(engine.stats());
  };

  const changeScene = (id: SceneId) => {
    setSceneId(id);
    engine?.setScene(id);
    if (engine) setStats(engine.stats());
  };

  const changeEffect = (id: EffectId, amount: number) => {
    setEffect(id);
    setIntensity(amount);
  };

  // L'effet choisi ici vaut pour les scènes d'essai ; dans l'éditeur, c'est le style du jeu, gardé
  // avec sa scène (SceneEditor). En quittant l'éditeur, l'effet d'ici revient.
  useEffect(() => {
    if (sceneId !== 'editeur') engine?.setEffect(effect, intensity);
  }, [engine, sceneId, effect, intensity]);

  const togglePause = () => {
    if (!engine) return;
    if (paused) engine.resume();
    else engine.pause();
    setPaused(!paused);
  };

  /** Ajouter quelque chose à la scène relance l'image (14q-3b) : un modèle ne se charge pas pendant la pause. */
  const wake = () => {
    engine?.resume();
    setPaused(false);
  };

  const info = engine?.info;
  if (project && !owner.loading && !owner.data) {
    return (
      <div className="page">
        <Empty>
          Ce projet n’existe pas (ou plus) sur cet appareil.{' '}
          <a className="btn" href={href({ name: 'projets' })}>
            Voir mes projets
          </a>
        </Empty>
      </div>
    );
  }
  return (
    <div className="page">
      {project ? (
        <header className="page-head" data-testid="engine-project">
          <div>
            <a className="muted" href={href({ name: 'projet', id: project })}>
              ← {projectInfo ? projectInfo.name : 'Le projet'}
            </a>
            <h1>Scène du projet{projectInfo ? ` « ${projectInfo.name} »` : ''}</h1>
            <p className="lead">
              Place, déplace et règle les objets de ton jeu. La scène est gardée sur cet appareil, avec ses modèles ; « 🎮 Exporter le jeu » en fait un fichier que la ludothèque BoréalFX sait lancer.
            </p>
          </div>
          {projectInfo && <Badge tone="accent">v{projectInfo.version}</Badge>}
        </header>
      ) : (
      <header className="page-head">
        <div>
          <h1>BoréalFX</h1>
          <p className="lead">
            BoréalFX est le moteur graphique de Forge et de la ludothèque où l’on joue, écrit en Rust et compilé pour fonctionner partout : ordinateur, téléphone et navigateur. Il dessine avec
            <strong> WebGPU</strong> quand l’appareil le permet, et avec <strong>WebGL2</strong> sinon. Cette scène d’essai est la première pierre des
            futurs jeux et applications créés avec Forge : chaque cube est un <strong>objet</strong> du jeu, mis à jour 60 fois par seconde.
          </p>
        </div>
        <Badge tone="info">prototype</Badge>
      </header>
      )}

      <div className="grid-2 engine-lab">
        <Card title="Scène d’essai" icon="🧊">
          <div className="engine-view">
            <canvas
              ref={canvas}
              className={sceneId === 'editeur' ? 'engine-canvas engine-edit' : ORBIT_SCENES.includes(sceneId) ? 'engine-canvas engine-orbit' : 'engine-canvas'}
              data-engine-scene={stats?.scene ?? ''}
              aria-label="Scène 3D du moteur"
              data-engine-api={info?.api ?? ''}
              data-engine-frames={stats?.frames ?? 0}
            />
            {!engine && <div className="engine-overlay">{starting ? 'Démarrage du moteur…' : 'Moteur arrêté'}</div>}
          </div>
          <div className="row">
            {!engine ? (
              <button className="btn btn-primary" onClick={() => void start()} disabled={starting || !engineBuilt}>
                Démarrer le moteur
              </button>
            ) : (
              <>
                <button className="btn" onClick={togglePause}>{paused ? 'Reprendre' : 'Pause'}</button>
                <button className="btn" onClick={() => void takePhoto()}>📷 Photo</button>
                <button className="btn" onClick={stop}>Arrêter</button>
              </>
            )}
          </div>
          <canvas ref={photo} width={PHOTO.width} height={PHOTO.height} className="engine-photo" hidden={!hasPhoto} aria-label="Photo de la scène" />
          <div className="engine-controls">
            <label className="field">
              <span>Scène</span>
              <select value={sceneId} onChange={(e) => changeScene(e.target.value as SceneId)} data-testid="engine-scene">
                {SCENES.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
            {sceneId === 'cubes' && (
              <label className="field">
                <span>Objets dans la scène</span>
                <select value={count} onChange={(e) => changeCount(Number(e.target.value))}>
                  {ENTITY_COUNTS.map((n) => (
                    <option key={n} value={n}>
                      {n === 1 ? '1 cube' : `${number.format(n)} cubes`}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {sceneId !== 'editeur' && (
              <>
                <label className="field">
                  <span>Effet d’image</span>
                  <select value={effect} onChange={(e) => changeEffect(e.target.value as EffectId, intensity)} data-testid="engine-effect">
                    {EFFECTS.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                </label>
                {effect !== 'aucun' && (
                  <label className="field">
                    <span>Intensité : {Math.round(intensity * 100)} %</span>
                    <input type="range" min={0} max={1} step={0.05} value={intensity} onChange={(e) => changeEffect(effect, Number(e.target.value))} data-testid="engine-intensity" />
                  </label>
                )}
              </>
            )}
          </div>
          {sceneId !== 'editeur' && effect !== 'aucun' && (
            <p className="muted" data-testid="engine-effect-hint">
              <small>{EFFECTS.find((f) => f.id === effect)?.hint}</small>
            </p>
          )}
          {engine && sceneId === 'editeur' && !project && <SceneEditor engine={engine} canvas={canvas} assets={assets} playHref={href({ name: 'jouer' })} onAdd={wake} />}
          {engine && sceneId === 'editeur' && projectInfo && (
            <ProjectScene engine={engine} canvas={canvas} assets={assets} game={{ name: projectInfo.name, version: projectInfo.version, projectId: projectInfo.id }} level={level} onAdd={wake} />
          )}
          {engine && sceneId === 'ressources' && (
            <div className="engine-assets" aria-label="Ressources importées">
              <div className="row">
                <button className="btn" onClick={() => fileInput.current?.click()} data-testid="engine-import-button">
                  📂 Importer un fichier
                </button>
                <button className="btn" onClick={loadSample} data-testid="engine-sample">
                  🏠 Exemple : maison
                </button>
                {READY_HUMANS.map((h) => (
                  <button key={h.id} className="btn" onClick={() => void loadHuman(h)} data-testid={`engine-human-${h.id}`}>
                    🧍 Exemple : {h.name}
                  </button>
                ))}
                <input ref={fileInput} type="file" multiple accept={ASSET_ACCEPT} hidden onChange={(e) => void importFiles(e.target.files)} data-testid="engine-import" />
              </div>
              {info && (
                <p className="muted">
                  <small>
                    Au plus {formatBytes(info.assetLimits.maxFileBytes)} par fichier, images de {number.format(info.assetLimits.maxImageSide)} points de côté (une photo plus grande est réduite),
                    modèles de {number.format(info.assetLimits.maxVertices)} sommets, sons de {info.assetLimits.maxSoundSeconds} s. Pour un fichier .gltf, choisis aussi ses fichiers .bin et ses images.
                  </small>
                </p>
              )}
              {assetNote && (
                <p className={assetNote.ok ? 'status-ok' : 'status-warn'} role={assetNote.ok ? 'status' : 'alert'} data-testid="engine-asset-note">
                  {assetNote.ok ? '✔ ' : '⚠ '}
                  {assetNote.text}
                </p>
              )}
              {stats?.showError && (
                <p className="status-warn" role="alert">
                  ⚠ {stats.showError.message}
                </p>
              )}
              {assets.length > 0 && (
                <ul className="engine-asset-list" data-testid="engine-assets">
                  {assets.map((a) => (
                    <li key={a.id} data-asset-status={a.status} data-asset-kind={a.kind}>
                      <div>
                        <strong>{a.name}</strong> <Badge tone={a.status === 'ready' ? 'ok' : a.status === 'failed' ? 'danger' : 'info'}>{ASSET_STATUS_LABELS[a.status]}</Badge>{' '}
                        <small className="muted">{ASSET_KIND_LABELS[a.kind]}</small>
                        {stats?.shownAsset === a.id && <> <Badge tone="neutral">affichée</Badge></>}
                        <br />
                        <small className={a.status === 'failed' ? 'status-warn' : 'muted'}>{assetDetails(a)}</small>
                        {(a.status === 'queued' || a.status === 'loading') && <progress max={1} value={a.progress} />}
                      </div>
                      <div className="row">
                        {a.lively && stats?.shownAsset === a.id && <SeeItMove engine={engine} asset={a} />}
                        {a.status === 'ready' && a.kind !== 'sound' && stats?.shownAsset !== a.id && (
                          <button className="btn btn-small" onClick={() => show(engine, a.id)}>
                            Afficher
                          </button>
                        )}
                        <button className="btn btn-small" onClick={() => forget(a.id)}>
                          Oublier
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <p className="muted">
            <small>{SCENES.find((s) => s.id === sceneId)?.hint} {sceneId === 'editeur' ? 'Le style graphique du jeu se choisit dans « Style du jeu ».' : 'Les styles graphiques (animé, crayonné, comics, réaliste) sont dans « Effet d’image ».'}</small>
          </p>
          <label className="check">
            <input type="checkbox" checked={forceWebgl2} disabled={Boolean(engine)} onChange={(e) => setForceWebgl2(e.target.checked)} />
            <span>
              Forcer WebGL2 <small className="muted">(essai du mode de secours, celui de Linux et des anciens téléphones)</small>
            </span>
          </label>
          {!engineBuilt && (
            <div className="alert alert-warn" role="status">
              <p>{ENGINE_MESSAGES['not-built']}</p>
            </div>
          )}
          {stats?.lost && engine && (
            <div className="alert alert-warn" role="status">
              <p>La carte graphique a été perdue (veille, pilote redémarré…). Arrête puis redémarre le moteur.</p>
            </div>
          )}
          {error && (
            <div className="alert alert-danger" role="alert">
              <p>{error.message}</p>
            </div>
          )}
        </Card>

        <div className="stack">
          <Card title="Cet appareil" icon="🖥️">
            <dl className="engine-facts">
              <dt>WebGPU</dt>
              <dd>{support ? (support.webgpu ? <Badge tone="ok">disponible</Badge> : <Badge tone="neutral">absent</Badge>) : '…'}</dd>
              <dt>WebGL2</dt>
              <dd>{support ? (support.webgl2 ? <Badge tone="ok">disponible</Badge> : <Badge tone="danger">absent</Badge>) : '…'}</dd>
              <dt>Type</dt>
              <dd>{mobile ? 'Téléphone ou tablette' : 'Ordinateur'}</dd>
            </dl>
            {support && !support.webgpu && support.webgl2 && <p className="muted"><small>Le moteur utilisera WebGL2 : tout fonctionne, sauf les futures fonctions avancées (calculs sur GPU, path tracing).</small></p>}
            {support?.webgpu && engineBuilt && (
              <div className="row">
                <button className="btn btn-small" onClick={() => void verifyWebgpu()} disabled={checking}>
                  {checking ? 'Vérification…' : 'Vérifier WebGPU'}
                </button>
              </div>
            )}
            <canvas ref={check} width={CHECK.width} height={CHECK.height} className="engine-photo" hidden={!verdict?.ok && !verdict} aria-label="Image de vérification WebGPU" />
            {verdict && (
              <p className={verdict.ok ? 'status-ok' : 'status-warn'} role="status">
                {verdict.ok ? '✔ ' : '⚠ '}
                {verdict.text}
              </p>
            )}
          </Card>
          <Card title="Moteur" icon="⚙️">
            {info ? (
              <dl className="engine-facts" aria-label="État du moteur">
                <dt>Mode de dessin</dt>
                <dd data-testid="engine-api">{API_LABELS[info.api]}</dd>
                <dt>Carte graphique</dt>
                <dd>{info.adapter}{DRAWN_BY[drawnBy(info)]}</dd>
                <dt>Qualité</dt>
                <dd>{QUALITY_LABELS[info.quality]} <small className="muted">({info.quality})</small></dd>
                <dt>Anticrénelage</dt>
                <dd>{info.msaa > 1 ? `×${info.msaa}` : 'non'}</dd>
                <dt>Images par seconde</dt>
                <dd data-testid="engine-fps">{stats ? (stats.resting ? 'au repos (rien ne bouge)' : Math.round(stats.fps)) : '…'}</dd>
                <dt>Images dessinées</dt>
                <dd data-testid="engine-drawn" data-drawn={stats?.drawn ?? ''} data-resting={stats?.resting ?? ''}>
                  {stats ? `${number.format(stats.drawn ?? stats.frames)} (seulement quand l’image change)` : '…'}
                </dd>
                <dt>Objets</dt>
                <dd data-testid="engine-entities">{stats ? number.format(stats.entities) : '…'}</dd>
                <dt>Mise à jour de la scène</dt>
                <dd data-testid="engine-update" data-update-ms={stats?.updateMs ?? ''}>
                  {stats ? `${stats.updateMs.toFixed(2)} ms par image` : '…'}
                  {stats && stats.updateMs > UPDATE_BUDGET_MS && <> <Badge tone="warn">au-delà du budget ({UPDATE_BUDGET_MS} ms)</Badge></>}
                </dd>
                <dt>Appels de dessin</dt>
                <dd>{stats ? number.format(stats.drawCalls) : '…'}</dd>
                <dt>Ressources</dt>
                <dd data-testid="engine-asset-stats" data-asset-ms={stats?.assetMs ?? ''} data-assets-pending={stats?.assetsPending ?? ''}>
                  {stats
                    ? `${formatBytes(stats.assetsBytes)} en mémoire · ${formatBytes(stats.gpuBytes)} sur la carte graphique${stats.assetsPending ? ` · ${stats.assetsPending} en cours (${stats.assetMs.toFixed(1)} ms par image)` : ''}`
                    : '…'}
                </dd>
                <dt>Pas de jeu</dt>
                <dd>{stats ? `60 par seconde (${number.format(stats.steps)} depuis le démarrage)` : '…'}</dd>
                <dt>Taille de dessin</dt>
                <dd data-testid="engine-size" data-sharpness={stats?.sharpness ?? ''}>
                  {stats
                    ? `${stats.width} × ${stats.height}${(stats.sharpness ?? 1) < 1 ? ` · allégée à ${Math.round(stats.sharpness! * 100)} % pendant le mouvement, pour rester fluide` : ''}`
                    : '…'}
                </dd>
                <dt>Version</dt>
                <dd>{info.version}</dd>
              </dl>
            ) : (
              <p className="muted">Démarre le moteur pour voir comment il utilise cet appareil.</p>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
