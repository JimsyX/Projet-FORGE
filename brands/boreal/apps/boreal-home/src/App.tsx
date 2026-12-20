import type { Game } from '@eco/engine';
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { BorealLibrary, ImportRefusedError, type LibraryGame } from './library.ts';

// Le lecteur (et le moteur) ne sont chargés qu'au lancement d'un jeu.
const GamePlayer = lazy(() => import('./GamePlayer.tsx').then((m) => ({ default: m.GamePlayer })));

/** Une image PNG → adresse `data:` (la politique de sécurité de Boreal n'autorise que celles-là). */
function dataUrl(png: Uint8Array): string {
  let text = '';
  for (let i = 0; i < png.length; i += 0x8000) text += String.fromCharCode(...png.subarray(i, i + 0x8000));
  return `data:image/png;base64,${btoa(text)}`;
}

/** Ludothèque de Boreal, dans l'espace de données de la marque BOREAL. */
const library = new BorealLibrary();

type Notice = { tone: 'ok' | 'error'; text: string; undo?: LibraryGame };

export function App() {
  const [games, setGames] = useState<LibraryGame[]>();
  const [notice, setNotice] = useState<Notice>();
  const [busy, setBusy] = useState(false);
  const [covers, setCovers] = useState<Record<string, string>>({});
  const [playing, setPlaying] = useState<Game>();
  const fileInput = useRef<HTMLInputElement>(null);

  const refresh = async () => {
    const list = await library.list();
    setGames(list);
    const next: Record<string, string> = {};
    for (const g of list) {
      const png = g.play?.cover ? await library.cover(g.id) : undefined;
      if (png) next[g.id] = dataUrl(png);
    }
    setCovers(next);
  };
  useEffect(() => {
    void refresh();
  }, []);

  async function importFile(file: File) {
    setBusy(true);
    setNotice(undefined);
    try {
      // Un jeu (.forgejeu, une boîte ZIP) ou l'archive d'un projet (.forge.json).
      const bytes = new Uint8Array(await file.arrayBuffer());
      const isGame = file.name.toLowerCase().endsWith('.forgejeu') || (bytes[0] === 0x50 && bytes[1] === 0x4b);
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
    setNotice({ tone: 'ok', text: `« ${game.name} » a été retiré de la ludothèque.`, undo: removed });
    await refresh();
  }

  async function undo(game: LibraryGame) {
    await library.restore(game);
    setNotice({ tone: 'ok', text: `« ${game.name} » est de retour.` });
    await refresh();
  }

  async function toggleFavorite(game: LibraryGame) {
    await library.setFavorite(game.id, !game.favorite);
    await refresh();
  }

  async function play(game: LibraryGame) {
    setNotice(undefined);
    try {
      setPlaying(await library.loadGame(game.id));
    } catch (e) {
      setNotice({ tone: 'error', text: e instanceof ImportRefusedError ? e.message : `Ce jeu ne peut pas être lancé : ${String((e as Error)?.message ?? e)}` });
    }
  }
  const stopPlaying = useCallback(() => setPlaying(undefined), []);

  return (
    <div className="shell">
      <div className="aurora" aria-hidden="true" />
      <header className="top">
        <div className="brand">
          <span className="logo" aria-hidden="true">✦</span>
          <div>
            <h1>Boreal</h1>
            <p>Divertissement et jeux</p>
          </div>
        </div>
        <button className="btn primary" onClick={() => fileInput.current?.click()} disabled={busy}>
          ＋ Ajouter un jeu créé avec Forge
        </button>
        <input
          ref={fileInput}
          type="file"
          accept=".forgejeu,application/zip,.json,application/json"
          hidden
          aria-label="Jeu ou archive de Forge"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void importFile(f);
          }}
        />
      </header>

      <main>
        {playing && (
          <Suspense fallback={<p className="muted">Le lecteur se charge…</p>}>
            <GamePlayer game={playing} onClose={stopPlaying} />
          </Suspense>
        )}
        {notice && (
          <div className={`notice ${notice.tone}`} role="status">
            <span>{notice.text}</span>
            {notice.undo && (
              <button className="btn small" onClick={() => void undo(notice.undo!)}>
                Annuler
              </button>
            )}
          </div>
        )}

        <section aria-labelledby="ludo" hidden={Boolean(playing)}>
          <h2 id="ludo">Ludothèque</h2>
          {!games ? (
            <p className="muted">Chargement…</p>
          ) : games.length === 0 ? (
            <div className="empty">
              <p className="big">Aucun jeu pour l’instant.</p>
              <ol>
                <li>Dans Forge, créez un projet de type <strong>Jeu vidéo</strong> ou <strong>Moteur graphique</strong>, et placez des objets dans sa scène.</li>
                <li>Dans la scène, choisissez <strong>« 🎮 Exporter le jeu »</strong> : un fichier <strong>.forgejeu</strong> est créé.</li>
                <li>Ici, cliquez sur <strong>« Ajouter un jeu créé avec Forge »</strong> et choisissez ce fichier.</li>
              </ol>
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
        Vos jeux et vos préférences restent dans l’espace de Boreal, sur cet appareil : Forge et Hope n’y ont pas accès.
      </footer>
    </div>
  );
}
