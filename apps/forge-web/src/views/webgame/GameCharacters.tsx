import { printOf } from '@eco/characters';
import { characterSlots, withCharacter, type WebApp } from '@eco/web-app';
import { use, useState } from 'react';
import { Card } from '../../components/ui.tsx';
import { useAsync } from '../../forge.ts';
import { href } from '../../router.ts';
import { charactersReady, loadCharacters } from '../characters/shelf.ts';
import { characterFile } from '../characters/studio.ts';
import { webGames } from './shelf.ts';

/**
 * Les personnages d'un jeu apporté tout fait (16-1) : à la place de chacun, un de « Mes personnages ». Seulement
 * pour un jeu qui le permet (sa fiche `personnages.json`). Le jeu garde sa version, comme les jeux faits dans Forge.
 */
export default function GameCharacters({ project, print, onChange }: { project: string; print: string; onChange: (app: WebApp, note: string) => Promise<void> }) {
  use(charactersReady());
  const { data: slots } = useAsync(async () => {
    const app = await webGames().get(project);
    return app?.print === print ? characterSlots(app) : [];
  }, [project, print]);
  const [mine] = useState(() => loadCharacters());
  const [busy, setBusy] = useState<string>();
  const [problem, setProblem] = useState<string>();
  if (!slots?.length) return null;

  const put = async (slot: string, id: string) => {
    const before = slots.find((s) => s.id === slot)!;
    const chosen = mine.find((c) => c.id === id);
    setBusy(slot);
    setProblem(undefined);
    try {
      const app = await webGames().get(project);
      if (app?.print !== print) throw new Error('Les fichiers de ce jeu ne sont plus sur cet appareil.');
      const choice = chosen && { character: { id: chosen.id, name: chosen.name, print: printOf(chosen.recipe) }, model: (await characterFile(chosen)).bytes };
      await onChange(await withCharacter(app, slot, choice), chosen ? `${before.name} devient ${chosen.name}` : `${before.name} redevient celui du jeu`);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(undefined);
    }
  };

  return (
    <Card title="Ses personnages" icon="🧍">
      <p>
        {mine.length > 0 ? 'Choisis qui prend la place de chacun. Le jeu garde ses mouvements et ses armes.' : 'Ce jeu accepte tes personnages. Crées-en un, puis reviens ici le mettre à la place de l’un des siens.'}{' '}
        <a href={href({ name: 'personnages' })}>Mes personnages</a>
      </p>
      {(mine.length > 0 || slots.some((s) => s.character)) && (
        <ul className="game-characters" data-testid="game-characters">
          {slots.map(({ id, name, character }) => {
            const now = character && mine.find((c) => c.id === character.id);
            return (
              <li key={id}>
                <label htmlFor={`place-${id}`}>{name}</label>
                <select id={`place-${id}`} value={character?.id ?? ''} disabled={busy !== undefined} onChange={(e) => void put(id, e.target.value)}>
                  <option value="">Celui du jeu</option>
                  {/* Supprimé de « Mes personnages » : le jeu garde le sien. */}
                  {character && !now && (
                    <option value={character.id} disabled>
                      {character.name}
                    </option>
                  )}
                  {mine.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                {now && printOf(now.recipe) !== character.print && (
                  <button className="btn btn-small" disabled={busy !== undefined} onClick={() => void put(id, now.id)}>
                    Mettre à jour
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {busy && (
        <p className="muted" role="status">
          Le personnage se prépare…
        </p>
      )}
      {problem && (
        <p className="status-warn" role="alert">
          ⚠ {problem}
        </p>
      )}
    </Card>
  );
}
