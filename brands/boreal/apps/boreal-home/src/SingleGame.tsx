import { keepsSave, WebPageError, type EngineModule, type Game } from '@eco/engine';
import { lazy, Suspense, useEffect, useState } from 'react';
import { followEdges, logForAndroid } from './android.ts';
import { ImportRefusedError, readGameFile } from './library.ts';
import type { GameSave } from './saves.ts';

// Le lecteur (et le moteur) ne sont chargés qu'au lancement d'un jeu.
export const GamePlayer = lazy(() => import('./GamePlayer.tsx').then((m) => ({ default: m.GamePlayer })));

/** Un jeu à lancer, avec sa sauvegarde (14n-2) s'il a quelque chose à garder. */
export interface Playing {
  game: Game;
  save?: GameSave;
}

/** D'où vient un jeu publié seul : une application Android (14h) ou une page web (14l-1). */
export interface SingleGameSource {
  /** Le fichier `.forgejeu`. */
  game(): Promise<Uint8Array>;
  /** Sa sauvegarde sur l'appareil. */
  save(): Promise<GameSave>;
  /** Le moteur, s'il n'est pas un fichier à côté de la page. */
  engine?: () => Promise<EngineModule>;
}

/**
 * Un jeu publié par Forge : lu avec les mêmes contrôles qu'un fichier ajouté à la ludothèque, il se
 * lance tout de suite, en plein écran.
 */
export function SingleGame({ source }: { source: SingleGameSource }) {
  const [playing, setPlaying] = useState<Playing>();
  const [error, setError] = useState<string>();
  useEffect(() => followEdges(), []);
  useEffect(() => {
    source
      .game()
      .then(async (bytes) => {
        const { game } = readGameFile(bytes);
        setPlaying({ game, ...(keepsSave(game) ? { save: await source.save() } : {}) });
      })
      .catch((e: unknown) => {
        setError(e instanceof ImportRefusedError || e instanceof WebPageError ? e.message : `Ce jeu ne peut pas être lancé : ${String((e as Error)?.message ?? e)}`);
        logForAndroid('échec (lecture du jeu)');
      });
  }, [source]);
  if (error)
    return (
      <div className="notice error single-error" role="alert">
        {error}
      </div>
    );
  return playing ? (
    <Suspense fallback={<p className="muted single-wait">Le jeu se charge…</p>}>
      <GamePlayer {...playing} {...(source.engine ? { load: source.engine } : {})} />
    </Suspense>
  ) : (
    <p className="muted single-wait">Le jeu se charge…</p>
  );
}
