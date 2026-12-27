import { useState } from 'react';
import { forge } from '../../forge.ts';
import { navigate } from '../../router.ts';
import treasure from './chasse-au-tresor.webp';
import platform from './cap-sur-le-drapeau.webp';
import { READY_GAMES, type ReadyGame } from './list.ts';
import fruits from './pluie-de-fruits.webp';

const PICTURES: Readonly<Record<string, string>> = { 'chasse-au-tresor': treasure, 'pluie-de-fruits': fruits, 'cap-sur-le-drapeau': platform };

/** Créer un jeu prêt et l'ouvrir dans l'éditeur : lequel se prépare, et ce qui a empêché. */
export function useReadyGame() {
  const [busy, setBusy] = useState<string>();
  const [problem, setProblem] = useState<string>();

  const create = async (ready: ReadyGame) => {
    setBusy(ready.id);
    setProblem(undefined);
    try {
      // Le moteur et les formes ne se chargent que si l'on choisit un jeu.
      const { createReadyGame } = await import('./create.ts');
      const project = await createReadyGame(ready, forge.core());
      navigate({ name: 'moteur', scene: 'editeur', project: project.id });
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
      setBusy(undefined);
    }
  };
  return { busy, problem, create };
}

/** « Partir d'un jeu déjà jouable » (14p) : un geste, et le jeu complet s'ouvre dans l'éditeur. */
export function ReadyGames() {
  const { busy, problem, create } = useReadyGame();

  return (
    <section aria-labelledby="titre-prets">
      <h2 id="titre-prets">Partir d’un jeu déjà jouable</h2>
      <p className="muted">Le jeu marche tout de suite. Change ensuite ce que tu veux : les personnages, les niveaux, les règles. Tout se choisit dans des listes, sans coder.</p>
      {READY_GAMES.map((g) => (
        <article key={g.id} className="ready-game" data-testid="ready-game" data-ready={g.id}>
          <img src={PICTURES[g.id]} width={640} height={360} alt="" loading="lazy" />
          <div>
            <h3>{g.name}</h3>
            <p>{g.description}</p>
            <ul className="ready-facts" aria-label="Ce qu’il contient">
              {g.facts.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
            <button className="btn btn-primary" onClick={() => void create(g)} disabled={busy !== undefined} data-testid="ready-create">
              {busy === g.id ? 'Préparation du jeu…' : '🎮 Créer ce jeu'}
            </button>
          </div>
        </article>
      ))}
      {problem && <p className="error" role="alert" data-testid="ready-problem">{problem}</p>}
    </section>
  );
}
