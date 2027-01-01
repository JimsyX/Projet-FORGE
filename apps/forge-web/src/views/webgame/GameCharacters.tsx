import { checkRecipe, printOf } from '@boreal/characters-core/recipe';
import { characterSlots, withCharacter, type CharacterSlot, type WebApp } from '@eco/web-app';
import { use, useState } from 'react';
import { Card } from '../../components/ui.tsx';
import { useAsync } from '../../forge.ts';
import { href } from '../../router.ts';
import { addCharacter, charactersReady, loadCharacters, type Character } from '../characters/shelf.ts';
import { generateCharacterFile } from '../characters/generate.ts';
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

  /** `true` : c'est fait. */
  const put = async (slot: string, chosen: Character | undefined): Promise<boolean> => {
    const before = slots.find((s) => s.id === slot)!;
    setBusy(slot);
    setProblem(undefined);
    try {
      const app = await webGames().get(project);
      if (app?.print !== print) throw new Error('Les fichiers de ce jeu ne sont plus sur cet appareil.');
      const choice = chosen && { character: { id: chosen.id, name: chosen.name, print: printOf(chosen.recipe) }, model: (await generateCharacterFile(chosen)).bytes };
      await onChange(await withCharacter(app, slot, choice), chosen ? `${before.name} devient ${chosen.name}` : `${before.name} redevient celui du jeu`);
      return true;
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setBusy(undefined);
    }
  };

  /** Celui du jeu vient de Forge : il entre dans « Mes personnages », et s'y ouvre. */
  const modify = async ({ id, name, recipe }: CharacterSlot) => {
    const copy = addCharacter(name, checkRecipe(recipe));
    if (!copy) setProblem('« Mes personnages » est plein : supprimes-en un.');
    else if (await put(id, copy)) location.hash = href({ name: 'personnages', id: copy.id });
  };

  return (
    <Card title="Ses personnages" icon="🧍">
      <p>
        {slots.some((s) => s.recipe)
          ? 'Modifie ceux du jeu, ou mets un des tiens à leur place. Le jeu garde ses mouvements et ses armes.'
          : mine.length > 0
            ? 'Choisis qui prend la place de chacun. Le jeu garde ses mouvements et ses armes.'
            : 'Ce jeu accepte tes personnages. Crées-en un, puis reviens ici le mettre à la place de l’un des siens.'}{' '}
        <a href={href({ name: 'personnages' })}>Mes personnages</a>
      </p>
      {(mine.length > 0 || slots.some((s) => s.character ?? s.recipe)) && (
        <ul className="game-characters" data-testid="game-characters">
          {slots.map((slot) => {
            const { id, name, character, recipe } = slot;
            const now = character && mine.find((c) => c.id === character.id);
            return (
              <li key={id}>
                <label htmlFor={`place-${id}`}>{name}</label>
                <select id={`place-${id}`} value={character?.id ?? ''} disabled={busy !== undefined} onChange={(e) => void put(id, mine.find((c) => c.id === e.target.value))}>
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
                  <button className="btn btn-small" disabled={busy !== undefined} onClick={() => void put(id, now)}>
                    Mettre à jour
                  </button>
                )}
                {now && (
                  <a className="btn btn-small" href={href({ name: 'personnages', id: now.id })} aria-label={`Modifier ${name}`}>
                    Modifier
                  </a>
                )}
                {!character && recipe && (
                  <button className="btn btn-small" disabled={busy !== undefined} onClick={() => void modify(slot)} aria-label={`Modifier ${name}`}>
                    Modifier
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
