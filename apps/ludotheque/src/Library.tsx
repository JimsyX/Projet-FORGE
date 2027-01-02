import { bytesToBase64, keepsSave, recordLabel } from '@eco/engine';
import { touchable, whatIs } from '@eco/web-app';
import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { logForAndroid } from './android.ts';
import { KeysSheet } from './KeysSheet.tsx';
import { ImportRefusedError, type GameLibrary, type GameTrace, type LibraryGame } from './library.ts';
import { GamePlayer, type Playing } from './SingleGame.tsx';
import type { WebGame } from './WebGamePlayer.tsx';

/** La boîte des jeux web (15-1), chargée au premier qu'on ouvre. */
const WebGamePlayer = lazy(() => import('./WebGamePlayer.tsx').then((m) => ({ default: m.WebGamePlayer })));

/** Une image PNG → adresse `data:` (la politique de sécurité de Boreal n'autorise que celles-là). */
const dataUrl = (image: Uint8Array) => `data:${imageType(image)};base64,${bytesToBase64(image)}`;
/** Le genre d'une image, d'après ses premiers octets (celle d'un jeu web n'est pas toujours un PNG). */
const imageType = (image: Uint8Array) => (image[0] === 0xff ? 'image/jpeg' : image[0] === 0x52 ? 'image/webp' : image[0] === 0x89 ? 'image/png' : 'image/svg+xml');

type Notice = { tone: 'ok' | 'error'; text: string; notes?: string[]; undo?: () => Promise<void> };

/** Les records d'un jeu, en une ligne : « 🏆 Record · Score : 12 », ou un par niveau. */
function recordsText(records: GameTrace['records']): string {
  const [first] = records;
  if (!first) return '';
  return first.place === undefined ? recordLabel(first) : `🏆 ${first.name} · ${records.map((r) => `${r.place} : ${r.value.toLocaleString('fr-FR')}`).join(' · ')}`;
}

/** Ce qui change d'une application à l'autre ; tout le reste est commun. */
export interface LibraryProps {
  library: GameLibrary;
  /** Le haut de la page, avec le bouton « Ajouter un jeu ». */
  head(add: ReactNode, busy: boolean): ReactNode;
  /** Comment y mettre un jeu de Forge : les étapes montrées quand elle est vide. */
  steps: ReactNode;
  foot: ReactNode;
  /** La page a déjà son `<main>` (Forge). */
  nested?: boolean;
  /**
   * Application installée où un jeu venu d'ailleurs s'ouvre dans une fenêtre à lui (Forge, 15-1e). Absent : il
   * s'ouvre dans la page. Ses touches à l'écran se choisissent alors sur sa carte.
   */
  openWeb?: (game: LibraryGame) => Promise<void>;
}

export function Library({ library, head, steps, foot, nested, openWeb }: LibraryProps) {
  const [games, setGames] = useState<LibraryGame[]>();
  const [notice, setNotice] = useState<Notice>();
  const [busy, setBusy] = useState(false);
  const [covers, setCovers] = useState<Record<string, string>>({});
  const [traces, setTraces] = useState<Record<string, GameTrace>>({});
  const [playing, setPlaying] = useState<Playing>();
  const [web, setWeb] = useState<WebGame>();
  const [choosing, setChoosing] = useState<WebGame & { game: LibraryGame }>();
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
    if (!openWeb) return;
    // On revient de la fenêtre d'un jeu : sa carte dit s'il a gardé une partie.
    const back = () => void (document.visibilityState === 'visible' && refresh());
    window.addEventListener('focus', back);
    return () => window.removeEventListener('focus', back);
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

  const webGame = async (game: LibraryGame): Promise<WebGame> => ({ version: game.version, ...(await library.loadWebGame(game.id)), onPad: (pad) => void library.setPad(game.id, pad) });

  async function play(game: LibraryGame) {
    setNotice(undefined);
    try {
      if (game.play?.web && openWeb) return await openWeb(game);
      if (game.play?.web) return setWeb(await webGame(game));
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

  const Body = nested ? 'div' : 'main';
  return (
    <>
      {head(
        <button className="btn primary" onClick={() => fileInput.current?.click()} disabled={busy}>
          ＋ Ajouter un jeu
        </button>,
        busy,
      )}
      <Body>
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
                {steps}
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
                      {openWeb && g.play?.web && touchable() && (
                        <button className="btn ghost" onClick={() => void webGame(g).then((w) => setChoosing({ ...w, game: g }))} aria-label={`Choisir les touches à l’écran de « ${g.name} »`}>
                          Touches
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
      </Body>
      {choosing && (
        <KeysSheet
          keys={choosing.pad.chosen ?? choosing.pad.keys}
          found={choosing.pad.keys}
          onChange={(chosen) => {
            const pad = { ...choosing.pad, chosen: chosen === choosing.pad.keys ? undefined : chosen };
            setChoosing({ ...choosing, pad });
            choosing.onPad(pad);
          }}
          onClose={() => setChoosing(undefined)}
        />
      )}
      {foot}
    </>
  );
}
