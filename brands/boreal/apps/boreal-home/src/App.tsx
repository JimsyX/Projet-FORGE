import { embeddedGameBytes, singleGame } from '@eco/ludotheque/android.ts';
import { BorealLibrary } from '@eco/ludotheque/library.ts';
import { Library } from '@eco/ludotheque/Library.tsx';
import { gameSaves, SINGLE_GAME_SAVE } from '@eco/ludotheque/saves.ts';
import { SingleGame, type SingleGameSource } from '@eco/ludotheque/SingleGame.tsx';
import type { ReactNode } from 'react';

/** Ludothèque de Boreal, dans l'espace de données de la marque BOREAL (pas utilisée pour un jeu seul). */
const library = singleGame ? undefined : new BorealLibrary();

/** Un jeu publié par Forge en application Android (14h) : il est rangé dans l'application. */
const androidGame: SingleGameSource = { game: embeddedGameBytes, save: () => gameSaves().open(SINGLE_GAME_SAVE) };

const head = (add: ReactNode, busy: boolean) => (
  <>
    <div className={busy ? 'aurora still' : 'aurora'} aria-hidden="true" />
    <header className="top">
      <div className="brand">
        <span className="logo" aria-hidden="true">
          ✦
        </span>
        <div>
          <h1>BoréalFX</h1>
          <p>Ludothèque</p>
        </div>
      </div>
      {add}
    </header>
  </>
);

const steps = (
  <>
    <li>
      Dans Forge, créez un projet de type <strong>Jeu vidéo</strong> ou <strong>Moteur graphique</strong>, et placez des objets dans sa scène.
    </li>
    <li>
      Dans la scène, choisissez <strong>« 🎮 Exporter le jeu »</strong> : un fichier <strong>.forgejeu</strong> est créé.
    </li>
    <li>
      Ici, cliquez sur <strong>« Ajouter un jeu »</strong> et choisissez ce fichier.
    </li>
  </>
);

const foot = <footer className="foot">Vos jeux, vos parties et vos préférences restent dans l’espace de la ludothèque, sur cet appareil : Forge et Hope n’y ont pas accès.</footer>;

export function App() {
  if (singleGame) return <SingleGame source={androidGame} />;
  return (
    <div className="shell">
      <Library library={library!} head={head} steps={steps} foot={foot} />
    </div>
  );
}
