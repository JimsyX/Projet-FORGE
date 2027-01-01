import { PRESETS, randomName, randomRecipe, type Recipe } from '@boreal/characters-core/recipe';
import { use, useEffect, useMemo, useState } from 'react';
import { Icon } from '../components/Icon.tsx';
import { useTrash } from '../components/useTrash.ts';
import { navigate } from '../router.ts';
import CharacterEditor from './characters/Editor.tsx';
import { addCharacter, characterPhotos, charactersReady, loadCharacters, MAX_CHARACTERS, removeCharacter, restoreCharacter, type Character } from './characters/shelf.ts';
import { characterLibrary, presetPhoto, warmUp } from './characters/studio.ts';

const UNDO_MS = 6000;

/** Les petites photos des personnages gardés. */
function usePhotos(list: readonly Character[]): ReadonlyMap<string, string> {
  const [photos, setPhotos] = useState<ReadonlyMap<string, string>>(new Map());
  const ids = list.map((c) => c.id).join(' ');
  useEffect(() => {
    let alive = true;
    const wanted = ids ? ids.split(' ') : [];
    void Promise.all(wanted.map(async (id) => [id, await characterPhotos().get(id).catch(() => undefined)] as const)).then((found) => {
      if (alive) setPhotos(new Map(found.flatMap(([id, url]) => (typeof url === 'string' && url.startsWith('data:image/jpeg;') ? [[id, url] as const] : []))));
    });
    return () => {
      alive = false;
    };
  }, [ids]);
  return photos;
}

/**
 * « Mes personnages » (14q-3b) : des personnages réalistes faits au doigt, gardés sur l'appareil, à mettre dans
 * autant de jeux qu'on veut. #/personnages montre la liste, #/personnages/<id> ouvre l'un d'eux.
 */
export default function Characters({ id }: { id?: string }) {
  use(charactersReady());
  const open = useMemo(() => (id === undefined ? undefined : loadCharacters().find((c) => c.id === id)), [id]);
  return open ? <CharacterEditor key={open.id} character={open} /> : <Gallery lost={id !== undefined} />;
}

function Gallery({ lost }: { lost: boolean }) {
  const [list, setList] = useState(() => loadCharacters());
  const [problem, setProblem] = useState('');
  const [removed, setRemoved] = useState<Character | null>(null);
  const { armed, setArmed, hold } = useTrash();
  const photos = usePhotos(list);

  useEffect(() => {
    if (!removed) return;
    const timer = setTimeout(() => setRemoved(null), UNDO_MS);
    return () => clearTimeout(timer);
  }, [removed]);

  const start = (name: string, recipe: Recipe) => {
    const made = addCharacter(name, recipe);
    if (!made) {
      setProblem(list.length >= MAX_CHARACTERS ? `Tu as déjà ${MAX_CHARACTERS} personnages : supprimes-en un pour en créer un autre.` : 'Ce personnage n’a pas pu être gardé : le stockage de cet appareil est plein ou refusé.');
      return;
    }
    warmUp(recipe);
    navigate({ name: 'personnages', id: made.id });
  };
  const random = async () => {
    try {
      const recipe = randomRecipe((await characterLibrary()).sliders);
      start(randomName(recipe), recipe);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
    }
  };
  const remove = (gone: Character) => {
    setArmed(null);
    if (!removeCharacter(gone.id)) return;
    setList(loadCharacters());
    setRemoved(gone);
  };
  const undo = () => {
    if (removed) restoreCharacter(removed);
    setRemoved(null);
    setList(loadCharacters());
  };

  return (
    <div className="page characters">
      <header className="page-head">
        <div>
          <h1>Mes personnages</h1>
          <p className="lead">Crée un personnage au doigt, puis mets-le dans le jeu de ton choix. Tout se calcule sur cet appareil.</p>
        </div>
      </header>
      {lost && <p className="alert alert-info">Ce personnage n’est plus sur cet appareil.</p>}
      {problem && (
        <p className="alert alert-warn" role="alert">
          {problem}
        </p>
      )}

      <section aria-labelledby="characters-new">
        <h2 id="characters-new" className="character-group">
          Un nouveau personnage
        </h2>
        <div className="character-starts">
          {PRESETS.map((p) => (
            <button key={p.name} type="button" className="character-start" onClick={() => start(p.name, p.recipe)} data-testid={`start-${p.name}`}>
              <img src={presetPhoto(p.name)} alt="" width={256} height={256} />
              <span>{p.name}</span>
            </button>
          ))}
          <button type="button" className="character-start" onClick={() => void random()} data-testid="start-random">
            <span className="character-dice" aria-hidden>
              🎲
            </span>
            <span>Au hasard</span>
          </button>
        </div>
      </section>

      {list.length > 0 && (
        <section aria-labelledby="characters-mine">
          <h2 id="characters-mine" className="character-group">
            Déjà créés
          </h2>
          <ul className="creations character-cards" data-testid="characters-list">
            {list.map((c) => (
              <li key={c.id} className={`creation${armed === c.id ? ' armed' : ''}`} data-trash={c.id}>
                <button type="button" className="creation-open" {...hold(c.id, () => navigate({ name: 'personnages', id: c.id }))} data-testid="character-card">
                  {photos.has(c.id) ? <img src={photos.get(c.id)} alt="" width={256} height={256} draggable={false} /> : <Icon name="person" size={48} />}
                  <strong>{c.name}</strong>
                </button>
                {armed === c.id && (
                  <button type="button" className="trash" onClick={() => remove(c)} aria-label={`Supprimer « ${c.name} »`} data-testid="character-trash">
                    <Icon name="trash" size={20} />
                  </button>
                )}
              </li>
            ))}
          </ul>
          <small className="muted">Maintiens le doigt sur un personnage (ou appuie sur Suppr) pour le supprimer. Les jeux où il est gardent le leur.</small>
        </section>
      )}

      {removed && (
        <div className="toast" role="status" data-testid="character-undo-remove">
          <span>« {removed.name} » supprimé.</span>
          <button className="btn btn-small" onClick={undo}>
            Annuler
          </button>
        </div>
      )}
    </div>
  );
}
