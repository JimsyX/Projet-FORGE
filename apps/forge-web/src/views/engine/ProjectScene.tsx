import { GAME_ORDERS, RECORD_GOALS, toEditorError, type AssetInfo, type EngineHandle, type GameOrder, type GameRecord, type RecordGoal } from '@eco/engine';
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { href } from '../../router.ts';
import { Ideas } from '../ready/Ideas.tsx';
import { readyGame } from '../ready/list.ts';
import SceneEditor, { type SceneGame, type SceneKeeper, type SceneLevels } from '../SceneEditor.tsx';
import { exportLevels } from './game-export.ts';
import { addLevel, joinLevels, levelFacts, levelShelf, MAX_LEVEL_NAME, MAX_LEVELS, moveLevel, othersGlide, recordHint, removeLevel, renameLevel, type LevelBook, type LevelFacts, type LevelScene } from './levels.ts';

type Note = { ok: boolean; text: string; undo?: () => void };
/** Le niveau montré dans l'éditeur ; `turn` change à chaque ouverture : l'éditeur repart de sa scène gardée. */
type Shown = { id: string; turn: number; scene: LevelScene | Error };

/** Le nom du niveau ouvert, gardé quand on quitte le champ. */
function LevelName({ name, onCommit }: { name: string; onCommit: (name: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft !== null && draft.trim() !== name) onCommit(draft);
    setDraft(null);
  };
  return (
    <label className="editor-field rules-wide">
      <span>Nom du niveau</span>
      <input
        value={draft ?? name}
        maxLength={MAX_LEVEL_NAME}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          if (e.key === 'Escape') setDraft(null);
        }}
        data-testid="level-name"
      />
    </label>
  );
}

/**
 * La scène d'un projet, niveau par niveau (14n-1) : la barre des niveaux (ajouter, copier, renommer,
 * ranger, supprimer), comment le jeu avance, et l'éditeur du niveau ouvert.
 *
 * Tant qu'il n'y a qu'un niveau, rien d'autre ne change : un jeu simple reste simple. À partir de deux,
 * on choisit ce qui ouvre le suivant (gagner, continuer quoi qu'il arrive, ou au choix du joueur), et,
 * compteur par compteur, s'il repart à zéro ou continue.
 *
 * 14n-2 : dès qu'un niveau a un compteur, on peut en faire le record du jeu (le plus grand ou le plus petit).
 */
export default function ProjectScene({ engine, canvas, assets, game, level, onAdd }: { engine: EngineHandle; canvas: RefObject<HTMLCanvasElement | null>; assets: AssetInfo[]; game: SceneGame & { projectId: string }; level?: string; onAdd?: () => void }) {
  const shelf = levelShelf();
  const project = game.projectId;
  const [book, setBook] = useState<LevelBook>();
  const [shown, setShown] = useState<Shown>();
  const [facts, setFacts] = useState<Record<string, LevelFacts>>({});
  const [note, setNote] = useState<Note>();
  const latest = useRef<LevelBook>(undefined);
  const turns = useRef(0);
  /** Les gestes attendent leur tour : aucun n'est perdu, même très rapides. */
  const queue = useRef<Promise<void>>(Promise.resolve());

  const learn = (id: string, scene: LevelScene) => {
    const next = levelFacts(scene);
    setFacts((all) => (JSON.stringify(all[id]) === JSON.stringify(next) ? all : { ...all, [id]: next }));
  };

  /** Garde le carnet, et ouvre son niveau s'il n'est pas déjà montré. */
  const change = async (next: LevelBook, message?: Note) => {
    const before = latest.current;
    latest.current = next;
    const kept = shelf.saveBook(project, next);
    if (!before || before.open !== next.open) {
      const turn = ++turns.current;
      const scene = await shelf.scene(project, next.open).catch((e: unknown) => toEditorError(e) as Error);
      if (turn !== turns.current) return;
      // La vue revient à sa place de départ, comme à l'ouverture d'un projet.
      if (turn > 1 && !engine.stopped) engine.setScene('editeur');
      setShown({ id: next.open, turn, scene });
    }
    setBook(next);
    // « Annuler » une suppression reste proposé tant que la liste ne change pas : on peut aller voir ailleurs.
    setNote((old) => message ?? (old?.undo && before?.levels === next.levels ? old : undefined));
    if (!(await kept)) setNote({ ok: false, text: 'La liste des niveaux n’a pas pu être gardée sur cet appareil (stockage plein ou refusé). Exporte le jeu pour ne rien perdre.' });
  };
  /** Un geste sur la barre des niveaux : il part du carnet laissé par le précédent. */
  const act = (run: (book: LevelBook) => Promise<void>): Promise<void> =>
    (queue.current = queue.current.then(async () => {
      if (!latest.current) return;
      try {
        await run(latest.current);
      } catch (e) {
        setNote({ ok: false, text: toEditorError(e).message });
      }
    }));

  useEffect(() => {
    let live = true;
    const start = async () => {
      const kept = await shelf.book(project);
      if (!live) return;
      await change({ ...kept, open: kept.levels.some((l) => l.id === level) ? level! : kept.open });
      // Les compteurs de tous les niveaux, pour choisir ceux qui continuent.
      for (const l of kept.levels) {
        const scene = await shelf.scene(project, l.id).catch(() => null);
        if (!live) return;
        if (scene) learn(l.id, scene);
      }
    };
    void start();
    return () => {
      live = false;
      turns.current++;
      latest.current = undefined;
    };
    // Une fois par projet (la page repart quand on en change).
  }, [project]);

  const add = (copy: boolean) =>
    act(async (now) => {
      const next = addLevel(now, copy);
      const scene = copy ? await shelf.scene(project, now.open) : { objects: [] };
      if (!(await shelf.saveScene(project, next.open, scene))) return setNote({ ok: false, text: 'Il n’y a plus de place sur cet appareil pour un niveau de plus.' });
      learn(next.open, scene);
      const name = next.levels.find((l) => l.id === next.open)!.name;
      await change(next, { ok: true, text: copy ? `« ${name} » a les mêmes objets et les mêmes règles : change ce que tu veux, l’original ne bouge pas.` : `« ${name} » est prêt : pose ses objets, puis écris ses règles.` });
    });

  const remove = (id: string) => act(async (now) => {
    const gone = now.levels.find((l) => l.id === id);
    if (!gone) return;
    const scene = await shelf.scene(project, gone.id).catch(() => null);
    const next = removeLevel(now, gone.id);
    if (next === now) return;
    const undo = () => act(async (since) => {
      if (since.levels !== next.levels) return;
      if (scene) await shelf.saveScene(project, gone.id, scene);
      await change({ ...since, levels: now.levels, open: gone.id }, { ok: true, text: `« ${gone.name} » est revenu.` });
    });
    await change(next, { ok: true, text: `« ${gone.name} » est supprimé.`, ...(scene ? { undo: () => void undo() } : {}) });
    await shelf.removeScene(project, gone.id);
  });

  const setRecord = ({ record: _before, ...now }: LevelBook, record: GameRecord | undefined) => change({ ...now, ...(record ? { record } : {}) });

  const info = { name: game.name, version: game.version };
  const several = (book?.levels.length ?? 0) > 1;
  const levels: SceneLevels = {
    several,
    gliding: book !== undefined && othersGlide(book, book.open, facts),
    playHref: href({ name: 'jouer', project, ...(book ? { level: book.open } : {}) }),
    makeGame: async (version, cover) => {
      const { levels: all, flow, record } = await shelf.levels(project);
      return exportLevels({ ...info, version, levels: all, flow, ...(record ? { record } : {}), ...(cover ? { cover } : {}) });
    },
    openGame: (opened) => act(async (now) => {
      const first = now.levels.length === 1 ? await shelf.scene(project, now.open).catch(() => null) : null;
      const empty = first?.objects.length === 0 && !first.play;
      const joined = joinLevels(now, opened.game, empty);
      const { name, scenes } = opened.game;
      if (!joined) return setNote({ ok: false, text: `« ${name} » a ${scenes.length} niveaux : avec ceux du projet, cela ferait plus de ${MAX_LEVELS}, le maximum.` });
      for (const { id, scene } of joined.scenes) {
        if (!(await shelf.saveScene(project, id, scene))) return setNote({ ok: false, text: `Il n’y a plus de place sur cet appareil pour les niveaux de « ${name} ».` });
        learn(id, scene);
      }
      // Le premier niveau reçu peut porter le numéro de celui qui était ouvert : il faut le rouvrir.
      if (joined.book.open === now.open) latest.current = undefined;
      await change(
        joined.book,
        opened.refused
          ? { ok: false, text: `Les ${scenes.length} niveaux de « ${name} » sont là, mais ${opened.refused} modèle(s) ou son(s) n’ont pas pu être gardés sur l’appareil (place ou stockage).` }
          : { ok: true, text: empty ? `Jeu « ${name} » ouvert : ${scenes.length} niveaux.` : `Jeu « ${name} » ouvert : ses ${scenes.length} niveaux sont à la suite des tiens.` },
      );
      if (empty && !joined.scenes.some((s) => s.id === now.open)) await shelf.removeScene(project, now.open);
    }),
    // Seul niveau : le record est celui du jeu ouvert. Un niveau parmi d'autres : celui du projet reste.
    openRecord: (opened) => act((now) => setRecord(now, now.levels.length > 1 ? (now.record ?? opened) : opened)),
  };

  const keeper = useMemo<SceneKeeper | undefined>(
    () =>
      shown && {
        load: () => {
          if (shown.scene instanceof Error) throw shown.scene;
          return shown.scene;
        },
        save: (scene) => {
          learn(shown.id, scene);
          return shelf.saveScene(project, shown.id, scene);
        },
      },
    [shown, project, shelf],
  );

  if (!book || !shown || !keeper) return <p className="muted">Ouverture de la scène…</p>;
  const at = book.levels.findIndex((l) => l.id === book.open);
  const here = facts[book.open];
  const order = GAME_ORDERS.find((o) => o.id === book.flow.order)!;
  const counters = [...new Set(book.levels.flatMap((l) => facts[l.id]?.counters ?? []))];
  const full = book.levels.length >= MAX_LEVELS;
  // Un compteur renommé ou retiré n'a plus de record : le jeu n'en aurait pas non plus.
  const record = book.record && counters.includes(book.record.counter) ? book.record : undefined;
  const ready = readyGame(book.ready);
  return (
    <>
      {ready && (
        <Ideas
          game={ready}
          playHref={href({ name: 'jouer', project })}
          onHide={() =>
            void act((now) => {
              const { ready: _done, ...rest } = now;
              return change(rest);
            })
          }
        />
      )}
      <section className="levels" aria-label="Niveaux du jeu" data-testid="levels" data-levels={book.levels.length} data-level={shown.id}>
        <div className="editor-tools" role="group" aria-label="Niveaux">
          {several &&
            book.levels.map((l, i) => (
              <button
                key={l.id}
                className={l.id === book.open ? 'btn btn-small btn-primary' : 'btn btn-small'}
                aria-pressed={l.id === book.open}
                onClick={() => void act((now) => (now.levels.some((x) => x.id === l.id) ? change({ ...now, open: l.id }) : Promise.resolve()))}
                data-testid="level-tab"
                data-level={l.id}
              >
                {i + 1}. {l.name}
              </button>
            ))}
          <button className="btn btn-small" onClick={() => void add(false)} disabled={full} data-testid="level-add">
            ＋ Niveau
          </button>
          <button className="btn btn-small" onClick={() => void add(true)} disabled={full} data-testid="level-copy">
            ⧉ Copier ce niveau
          </button>
        </div>
        {!several ? (
          <p className="muted">
            <small>Ton jeu a une seule scène. Ajoute un niveau, une salle ou un chapitre quand tu veux : tu choisiras ensuite comment on passe de l’un à l’autre.</small>
          </p>
        ) : (
          <>
            <div className="rules-row">
              <LevelName key={book.open} name={book.levels[at]!.name} onCommit={(name) => void act((now) => change(renameLevel(now, book.open, name)))} />
              <button className="btn btn-small" onClick={() => void act((now) => change(moveLevel(now, book.open, -1)))} disabled={at === 0} data-testid="level-before">
                ← Plus tôt
              </button>
              <button className="btn btn-small" onClick={() => void act((now) => change(moveLevel(now, book.open, 1)))} disabled={at === book.levels.length - 1} data-testid="level-after">
                Plus tard →
              </button>
              <button className="btn btn-small" onClick={() => void remove(book.open)} data-testid="level-remove">
                🗑 Supprimer
              </button>
            </div>
            <div className="rules-row">
              <label className="editor-field">
                <span>Comment on avance</span>
                <select
                  value={book.flow.order}
                  onChange={(e) => {
                    // Lu tout de suite : le geste attend son tour, et la liste aura repris son ancien choix.
                    const chosen = e.target.value as GameOrder;
                    void act((now) => change({ ...now, flow: { ...now.flow, order: chosen } }));
                  }}
                  data-testid="levels-order"
                >
                  {GAME_ORDERS.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
              {counters.map((name) => (
                <label key={name} className="editor-field">
                  <span>« {name} »</span>
                  <select
                    value={book.flow.carry.includes(name) ? 'keep' : 'reset'}
                    onChange={(e) => {
                      const keep = e.target.value === 'keep';
                      // Les compteurs qui n'existent plus dans aucun niveau sont oubliés au passage.
                      void act((now) => change({ ...now, flow: { ...now.flow, carry: counters.filter((c) => (c === name ? keep : now.flow.carry.includes(c))) } }));
                    }}
                    data-testid="levels-carry"
                    data-counter={name}
                  >
                    <option value="reset">repart du départ à chaque niveau</option>
                    <option value="keep">continue au niveau suivant</option>
                  </select>
                </label>
              ))}
            </div>
            <p className="muted" data-testid="levels-hint">
              <small>
                {order.hint}
                {order.id === 'win' && (here?.ends === 'never' || here?.ends === 'lose') ? ' Ce niveau n’a aucune fin gagnée : on pourra passer au suivant à tout moment. Pour l’éviter, ajoute une règle « … alors fin de partie : gagné ».' : ''}
                {order.id === 'chain' && here?.ends === 'never' ? ' Sans fin de partie, on peut passer au suivant à tout moment.' : ''}
              </small>
            </p>
          </>
        )}
        {counters.length > 0 && (
          <>
            <div className="rules-row">
              <label className="editor-field">
                <span>🏆 Record du jeu</span>
                <select
                  value={record?.counter ?? ''}
                  onChange={(e) => {
                    const counter = e.target.value;
                    void act((now) => setRecord(now, counter ? { counter, best: now.record?.best ?? 'high' } : undefined));
                  }}
                  data-testid="record-counter"
                >
                  <option value="">aucun</option>
                  {counters.map((name) => (
                    <option key={name} value={name}>
                      « {name} »
                    </option>
                  ))}
                </select>
              </label>
              {record && (
                <label className="editor-field">
                  <span>Le meilleur est</span>
                  <select
                    value={record.best}
                    onChange={(e) => {
                      const best = e.target.value as RecordGoal;
                      void act((now) => (now.record ? setRecord(now, { ...now.record, best }) : Promise.resolve()));
                    }}
                    data-testid="record-best"
                  >
                    {RECORD_GOALS.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.label}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
            {record && (
              <p className="muted" data-testid="record-hint">
                <small>{recordHint({ ...book, record }, facts)}</small>
              </p>
            )}
          </>
        )}
        {note && (
          <p className={note.ok ? 'status-ok' : 'status-warn'} role={note.ok ? 'status' : 'alert'} data-testid="levels-note">
            {note.ok ? '✔ ' : '⚠ '}
            {note.text}{' '}
            {note.undo && (
              <button className="btn btn-small" onClick={note.undo} data-testid="level-undo">
                ↶ Annuler
              </button>
            )}
          </p>
        )}
      </section>
      <SceneEditor key={shown.turn} engine={engine} canvas={canvas} assets={assets} keeper={keeper} game={game} playHref={href({ name: 'jouer', project })} levels={levels} onAdd={onAdd} />
    </>
  );
}
