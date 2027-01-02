import { deviceStore } from '@eco/engine';
import { GameLibrary } from '@eco/ludotheque/library.ts';
import { Library } from '@eco/ludotheque/Library.tsx';
import { gameSaves } from '@eco/ludotheque/saves.ts';
import type { ReactNode } from 'react';
import { forge } from '../../forge.ts';
import { isDesktop } from '../../platform.ts';
import { href } from '../../router.ts';
import { openInWindow } from './open.ts';
import { GAMES_DB, libraryWebGames, SAVES_DB } from './shelf.ts';
import './library.css';

/**
 * La ludothèque, dans Forge : jouer à ses jeux, garder ses parties. C'est le même code que l'application BoréalFX
 * (`@eco/ludotheque`), rangé dans l'espace de Forge.
 */
let shelf: GameLibrary | undefined;
const library = () => (shelf ??= new GameLibrary(forge.kernel.storage, () => new Date(), deviceStore<Uint8Array>(GAMES_DB), gameSaves(deviceStore<string>(SAVES_DB)), libraryWebGames()));

const head = (add: ReactNode) => (
  <header className="page-head">
    <div>
      <h1>Ludothèque</h1>
      <p className="lead">Tes jeux, ceux de Forge et ceux d’ailleurs : ajoute-les ici et joue.</p>
    </div>
    {add}
  </header>
);

const steps = (
  <>
    <li>
      Ouvre un jeu dans <a href={href({ name: 'projets' })}>Projets</a>, puis sa scène.
    </li>
    <li>
      Choisis <strong>« 🎮 Exporter le jeu »</strong> : Forge enregistre un fichier <strong>.forgejeu</strong>.
    </li>
    <li>
      Reviens ici, touche <strong>« Ajouter un jeu »</strong> et choisis ce fichier.
    </li>
  </>
);

const foot = (
  <p className="muted library-foot">
    <small>Tes jeux et tes parties restent sur cet appareil. Ceux que tu as ajoutés dans l’application BoréalFX restent là-bas pour l’instant.</small>
  </p>
);

export default function LibraryView() {
  return (
    <div className="page library">
      <Library library={library()} head={head} steps={steps} foot={foot} nested {...(isDesktop && { openWeb: (game) => openInWindow(library(), game) })} />
    </div>
  );
}
