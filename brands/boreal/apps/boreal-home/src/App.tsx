import { bytesToBase64, keepsSave, recordLabel } from '@eco/engine';
import { whatIs } from '@eco/web-app';
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { embeddedGameBytes, logForAndroid, singleGame } from './android.ts';
import { BorealLibrary, ImportRefusedError, readGameFile, type GameTrace, type LibraryGame } from './library.ts';
import { gameSaves, SINGLE_GAME_SAVE } from './saves.ts';
import { GamePlayer, SingleGame, type Playing, type SingleGameSource } from './SingleGame.tsx';
import type { WebGame } from './WebGamePlayer.tsx';

/** La boîte des jeux web (15-1), chargée au premier qu'on ouvre. */
const WebGamePlayer = lazy(() => import('./WebGamePlayer.tsx').then((m) => ({ default: m.WebGamePlayer })));

/** Une image PNG → adresse `data:` (la politique de sécurité de Boreal n'autorise que celles-là). */
const dataUrl = (image: Uint8Array) => `data:${imageType(image)};base64,${bytesToBase64(image)}`;
/** Le genre d'une image, d'après ses premiers octets (celle d'un jeu web n'est pas toujours un PNG). */
const imageType = (image: Uint8Array) => (image[0] === 0xff ? 'image/jpeg' : image[0] === 0x52 ? 'image/webp' : image[0] === 0x89 ? 'image/png' : 'image/svg+xml');

/** Ludothèque de Boreal, dans l'espace de données de la marque BOREAL (pas utilisée pour un jeu seul). */
const library = singleGame ? undefined : new BorealLibrary();

/** Un jeu publié par Forge en application Android (14h) : il est rangé dans l'application. */
const androidGame: SingleGameSource = { game: embeddedGameBytes, save: () => gameSaves().open(SINGLE_GAME_SAVE) };

export function App() {
  return singleGame ? <SingleGame source={androidGame} /> : <Library lib={library!} />;
}

type Notice = { tone: 'ok' | 'error'; text: string; notes?: string[]; undo?: () => Promise<void> };

/** Les records d'un jeu, en une ligne : « 🏆 Record · Score : 12 », ou un par niveau. */
function recordsText(records: GameTrace['records']): string {
  const [first] = records;
  if (!first) return '';
  return first.place === undefined ? recordLabel(first) : `🏆 ${first.name} · ${records.map((r) => `${r.place} : ${r.value.toLocaleString('fr-FR')}`).join(' · ')}`;
}

function Library({ lib: library }: { lib: BorealLibrary }) {
  const [games, setGames] = useState<LibraryGame[]>();
  const [notice, setNotice] = useState<Notice>();
  const [busy, setBusy] = useState(false);
  const [covers, setCovers] = useState<Record<string, string>>({});
  const [traces, setTraces] = useState<Record<string, GameTrace>>({});
  const [playing, setPlaying] = useState<Playing>();
  const [web, setWeb] = useState<WebGame>();
  const fileInput = useRef<HTMLInputElement>(null);

  const refresh = async () => {
    const list = await library.list();
    setGames(list);
    const next: Record<string, string> = {};
    const kept: Record<string, GameTrace> = {};
    for (const g of list) {
      const png = g.play?.cover ? await library.cover(g.id) : undefined;
      if (png) next[g.id] = dataUrl(png);
      // Un jeu à visiter, sans niveaux ni record, n'a rien à garder.
      if (g.play && (g.play.levels || g.play.record || g.play.web)) kept[g.id] = await library.trace(g);
    }
    setCovers(next);
    setTraces(kept);
  };
  useEffect(() => {
    // Sur Android, une ligne dans le journal du téléphone (vérifiée sur émulateur par la CI, 14h).
    void refresh().then(
      () => logForAndroid('ludothèque prête'),
      () => logForAndroid('échec (ludothèque)'),
    );
  }, []);

  async function importFile(file: File) {
    setBusy(true);
    setNotice(undefined);
    try {
      // Un jeu de Forge (.forgejeu), l'archive d'un projet (.forge.json), ou un jeu web. Tout autre fichier est
      // donné au lecteur de jeux web : il sait dire ce que c'est, et pourquoi il ne s'ouvre pas.
      const kind = await whatIs(file, file.name);
      const isGame = kind === 'forge' || /\.forgejeu$/i.test(file.name);
      const isArchive = kind === 'json' || /\.json$/i.test(file.name);
      if (!isGame && !isArchive) {
        const { game, status, notes } = await library.importWebGame(file, file.name);
        const text =
          status === 'added' ? `« ${game.name} » rejoint la ludothèque. Il est prêt à jouer.`
          : status === 'updated' ? `« ${game.name} » passe en version ${game.version} et garde ta progression.`
          : `« ${game.name} » est déjà dans la ludothèque.`;
        setNotice({ tone: 'ok', text, notes });
        logForAndroid(`jeu web ajouté (${game.version})`);
        await refresh();
        return;
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      const { game, status } = isGame ? await library.importGameFile(bytes) : await library.importArchive(new TextDecoder().decode(bytes));
      const text =
        status === 'added' ? `« ${game.name} » ${game.version} rejoint la ludothèque.${game.play ? ' Il est prêt à jouer.' : ''}`
        : status === 'updated' ? `« ${game.name} » passe en version ${game.version} (avant : ${game.previousVersions[0]}).`
        : status === 'playable' ? `« ${game.name} » ${game.version} est maintenant jouable.`
        : `« ${game.name} » ${game.version} est déjà dans la ludothèque.`;
      setNotice({ tone: 'ok', text });
      await refresh();
    } catch (e) {
      setNotice({ tone: 'error', text: e instanceof ImportRefusedError ? e.message : `Import impossible : ${String((e as Error)?.message ?? e)}` });
    } finally {
      setBusy(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  }

  async function remove(game: LibraryGame) {
    const removed = await library.remove(game.id);
    setNotice({ tone: 'ok', text: `« ${game.name} » a été retiré de la ludothèque.`, undo: removed && (() => restore(removed)) });
    await refresh();
  }

  async function restore(game: LibraryGame) {
    await library.restore(game);
    setNotice({ tone: 'ok', text: `« ${game.name} » est de retour.` });
    await refresh();
  }

  /** Efface la partie et les records d'un jeu (14n-2) ; le jeu reste. */
  async function erase(game: LibraryGame) {
    const putBack = await library.erase(game);
    const undo = async () => {
      await putBack();
      setNotice({ tone: 'ok', text: `La partie et les records de « ${game.name} » sont de retour.` });
      await refresh();
    };
    setNotice({ tone: 'ok', text: `La partie et les records de « ${game.name} » sont effacés.`, undo });
    await refresh();
  }

  async function toggleFavorite(game: LibraryGame) {
    await library.setFavorite(game.id, !game.favorite);
    await refresh();
  }

  async function play(game: LibraryGame) {
    setNotice(undefined);
    try {
      if (game.play?.web) return setWeb({ version: game.version, ...(await library.loadWebGame(game.id)), onPad: (pad) => void library.setPad(game.id, pad) });
      const loaded = await library.loadGame(game.id);
      setPlaying({ game: loaded, ...(keepsSave(loaded) ? { save: await library.save(game.id) } : {}) });
    } catch (e) {
      setNotice({ tone: 'error', text: e instanceof ImportRefusedError ? e.message : `Ce jeu ne peut pas être lancé : ${String((e as Error)?.message ?? e)}` });
    }
  }
  const stopPlaying = useCallback(() => {
    setPlaying(undefined);
    setWeb(undefined);
    // La carte montre le record qu'on vient de faire.
    void refresh();
  }, []);

  // Le bouton « retour » d'Android (Boreal pour Android) : d'abord fermer le jeu, puis l'application.
  useEffect(() => {
    window.forgeBack = () => {
      // Un jeu web se ferme lui-même, une fois sa partie gardée (voir WebGamePlayer).
      if (web) return window.forgeLeaveWebGame?.() ?? false;
      if (!playing) return false;
      stopPlaying();
      return true;
    };
    return () => {
      window.forgeBack = undefined;
    };
  }, [playing, web]);

  return (
    <div className="shell">
      <div className={busy ? 'aurora still' : 'aurora'} aria-hidden="true" />
      <header className="top">
        <div className="brand">
          <span className="logo" aria-hidden="true">✦</span>
          <div>
            <h1>Boreal</h1>
            <p>Divertissement et jeux</p>
          </div>
        </div>
        <button className="btn primary" onClick={() => fileInput.current?.click()} disabled={busy}>
          ＋ Ajouter un jeu
        </button>
        <input
          ref={fileInput}
          type="file"
          hidden
          aria-label="Jeu web (.zip, .html), Flash (.swf), LÖVE (.love), Scratch (.sb3), jeu ou archive de Forge"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void importFile(f);
          }}
        />
      </header>

      <main>
        {playing && (
          <Suspense fallback={<p className="muted">Le lecteur se charge…</p>}>
            <GamePlayer {...playing} onClose={stopPlaying} />
          </Suspense>
        )}
        {web && (
          <Suspense fallback={<p className="muted">Le jeu se charge…</p>}>
            <WebGamePlayer {...web} onClose={stopPlaying} />
          </Suspense>
        )}
        {notice && (
          <div className={`notice ${notice.tone}`} role="status">
            <div>
              <span>{notice.text}</span>
              {notice.notes && notice.notes.length > 0 && (
                <ul className="notes" data-testid="web-notes">
                  {notice.notes.map((n) => (
                    <li key={n}>{n}</li>
                  ))}
                </ul>
              )}
            </div>
            {notice.undo && (
              <button className="btn small" onClick={() => void notice.undo!()}>
                Annuler
              </button>
            )}
          </div>
        )}

        <section aria-labelledby="ludo" hidden={Boolean(playing || web)}>
          <h2 id="ludo">Ludothèque</h2>
          {!games ? (
            <p className="muted">Chargement…</p>
          ) : games.length === 0 ? (
            <div className="empty">
              <p className="big">Aucun jeu pour l’instant.</p>
              <ol>
                <li>Dans Forge, créez un projet de type <strong>Jeu vidéo</strong> ou <strong>Moteur graphique</strong>, et placez des objets dans sa scène.</li>
                <li>Dans la scène, choisissez <strong>« 🎮 Exporter le jeu »</strong> : un fichier <strong>.forgejeu</strong> est créé.</li>
                <li>Ici, cliquez sur <strong>« Ajouter un jeu »</strong> et choisissez ce fichier.</li>
              </ol>
              <p className="muted">
                Un jeu fait ailleurs entre aussi : sa <strong>version web</strong>, en <strong>.zip</strong> (Google AI Studio, Unity, Godot, Construct, GDevelop, RPG Maker…) ou en page <strong>.html</strong> (Twine, PICO-8…), un jeu <strong>Flash</strong> (.swf), un jeu <strong>LÖVE</strong> (.love) ou un projet <strong>Scratch</strong> (.sb3). Les autres programmes pour ordinateur et les applications de téléphone ne s’ouvrent pas ici.
              </p>
            </div>
          ) : (
            <ul className="grid" aria-label="Jeux de la ludothèque">
              {games.map((g) => (
                <li key={g.id} className="card" data-game-id={g.id}>
                  {covers[g.id] ? (
                    <img className="cover" src={covers[g.id]} alt="" data-testid="game-cover" />
                  ) : (
                    <div className="cover" aria-hidden="true">
                      {g.name.slice(0, 1).toUpperCase()}
                    </div>
                  )}
                  <div className="body">
                    <h3>
                      {g.name} <span className="version">v{g.version}</span>
                    </h3>
                    <p className="summary">{g.summary || 'Pas encore de description.'}</p>
                    {(traces[g.id]?.records.length ?? 0) > 0 && (
                      <p className="records" data-testid="game-records">
                        {recordsText(traces[g.id]!.records)}
                      </p>
                    )}
                    {g.technologies.length > 0 && (
                      <p className="tags">
                        {g.technologies.slice(0, 5).map((t) => (
                          <span key={t}>{t}</span>
                        ))}
                      </p>
                    )}
                    <div className="actions">
                      {g.play ? (
                        <button className="btn primary" onClick={() => void play(g)} aria-label={`Jouer à « ${g.name} »`}>
                          ▶ Jouer{g.play.version !== g.version ? ` (v${g.play.version})` : ''}
                        </button>
                      ) : (
                        <button className="btn" disabled title="Dans Forge, « 🎮 Exporter le jeu » dans la scène du projet, puis ajoutez le fichier .forgejeu ici">
                          ▶ Jouer (ajoute le .forgejeu)
                        </button>
                      )}
                      <button className="btn ghost" aria-pressed={g.favorite} onClick={() => void toggleFavorite(g)} aria-label={`Favori : « ${g.name} »`} title={g.favorite ? 'Favori (cliquer pour enlever)' : 'Mettre en favori'}>
                        {g.favorite ? '★' : '☆'}
                      </button>
                      {traces[g.id]?.any && (
                        <button className="btn ghost" onClick={() => void erase(g)} aria-label={`Remettre à zéro « ${g.name} » (partie et records)`} title="Effacer la partie et les records">
                          ↺ Remettre à zéro
                        </button>
                      )}
                      <button className="btn ghost" onClick={() => void remove(g)} aria-label={`Retirer « ${g.name} »`}>
                        Retirer
                      </button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>

      <footer className="foot">
        Vos jeux, vos parties et vos préférences restent dans l’espace de Boreal, sur cet appareil : Forge et Hope n’y ont pas accès.
      </footer>
    </div>
  );
}
