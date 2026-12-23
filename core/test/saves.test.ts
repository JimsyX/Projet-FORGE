import { describe, expect, it } from 'vitest';
import { beats, MAX_BESTS, MemoryStorage, SaveShelf, VersionedStore, type StorageAdapter } from '../src/index.ts';

// Les essais n'ont rien d'un jeu : un cours de langue, qui retient la leçon en cours et ses résultats.
interface Lesson {
  chapter: number;
}
const check = (v: unknown): Lesson | null => (typeof (v as Lesson | null)?.chapter === 'number' ? { chapter: (v as Lesson).chapter } : null);
const quiz = (value: number) => ({ name: 'Bonnes réponses', goal: 'high' as const, value, place: 'Leçon 1' });
const time = (value: number) => ({ name: 'Secondes', goal: 'low' as const, value });

describe('sauvegardes (14n-2)', () => {
  it('garde où l’on en est et les meilleurs résultats, et les retrouve à la prochaine ouverture', async () => {
    const storage = new MemoryStorage();
    const slot = await new SaveShelf(storage, check).open('anglais');
    expect(slot.empty).toBe(true);
    // Rien n'est écrit tant qu'il n'y a rien à garder.
    expect(await storage.keys()).toEqual([]);
    expect(await slot.keep({ chapter: 3 })).toBe(true);
    expect(slot.offer('quiz', quiz(7))).toBe(true);
    expect(slot.offer('quiz', quiz(7))).toBe(false);
    expect(slot.offer('quiz', quiz(5))).toBe(false);
    expect(slot.offer('quiz', quiz(9))).toBe(true);
    expect(slot.offer('temps', time(40))).toBe(true);
    expect(slot.offer('temps', time(55))).toBe(false);
    expect(slot.offer('temps', time(31))).toBe(true);
    await Promise.resolve();

    const again = await new SaveShelf(storage, check).open('anglais');
    expect(again.progress).toEqual({ chapter: 3 });
    expect(again.best('quiz')).toEqual(quiz(9));
    expect(again.bests()).toEqual([quiz(9), time(31)]);
    expect(again.best('toString')).toBeNull();
    expect(beats(3, { goal: 'low', value: 4 })).toBe(true);
  });

  it('chaque chose a la sienne, la même pour tous ceux qui la demandent', async () => {
    const storage = new MemoryStorage();
    const shelf = new SaveShelf(storage, check);
    const [a, b] = await Promise.all([shelf.open('anglais'), shelf.open('anglais')]);
    expect(a).toBe(b);
    await a.keep({ chapter: 2 });
    expect((await shelf.open('piano')).empty).toBe(true);
    expect(await storage.keys()).toEqual(['anglais']);
  });

  it('un résultat qui ne compte plus la même chose laisse sa place', async () => {
    const slot = await new SaveShelf(new MemoryStorage(), check).open('x');
    slot.offer('quiz', quiz(9));
    expect(slot.offer('quiz', { ...quiz(2), name: 'Étoiles' })).toBe(true);
    expect(slot.offer('quiz', { ...quiz(50), name: 'Étoiles', goal: 'low' })).toBe(true);
    for (let i = 0; i < MAX_BESTS + 5; i++) slot.offer(`n${i}`, time(i));
    expect(slot.bests()).toHaveLength(MAX_BESTS);
  });

  it('tout effacer efface vraiment, même juste après une écriture ; et cela s’annule', async () => {
    const storage = new MemoryStorage();
    const slot = await new SaveShelf(storage, check).open('anglais');
    await slot.keep({ chapter: 4 });
    slot.offer('quiz', quiz(3));
    const copy = slot.copy();
    expect(await slot.erase()).toBe(true);
    expect([slot.empty, slot.progress, slot.best('quiz')]).toEqual([true, null, null]);
    expect(await storage.keys()).toEqual([]);
    await slot.restore(copy);
    expect((await new SaveShelf(storage, check).open('anglais')).copy()).toEqual({ progress: { chapter: 4 }, bests: { quiz: quiz(3) } });
  });

  it('une sauvegarde abîmée n’empêche pas de commencer, et ce qui est lisible sert', async () => {
    const storage = new MemoryStorage();
    await storage.set('a', '{cassé');
    await storage.set('b', JSON.stringify({ v: 1, d: { progress: 'n’importe quoi', bests: { quiz: quiz(6), faux: { name: 'x', goal: 'haut', value: 1 }, vide: { ...quiz(1), value: null } } } }));
    await storage.set('c', JSON.stringify({ v: 1, d: null }));
    const shelf = new SaveShelf(storage, check);
    expect((await shelf.open('a')).empty).toBe(true);
    expect((await shelf.open('c')).empty).toBe(true);
    const b = await shelf.open('b');
    expect(b.progress).toBeNull();
    expect(b.bests()).toEqual([quiz(6)]);
  });

  it('un appareil qui refuse : on le dit, et la partie en cours garde sa mémoire', async () => {
    const refuse = () => Promise.reject(new Error('plein'));
    const full: StorageAdapter = { get: async () => null, set: refuse, delete: refuse, keys: async () => [] };
    const errors: string[] = [];
    const slot = await new SaveShelf(full, check, (e) => errors.push((e as Error).message)).open('x');
    expect(await slot.keep({ chapter: 2 })).toBe(false);
    expect(slot.progress).toEqual({ chapter: 2 });
    expect(await slot.erase()).toBe(false);
    expect(errors).toEqual(['plein', 'plein']);
    const locked = await new SaveShelf({ ...full, get: refuse }, check, (e) => errors.push((e as Error).message)).open('x');
    expect(locked.empty).toBe(true);
    expect(errors).toHaveLength(3);
  });

  it('VersionedStore : effacer juste après avoir écrit ne laisse rien', async () => {
    const storage = new MemoryStorage();
    const store = new VersionedStore(storage, 'k', { version: 1, defaults: () => 0 });
    void store.set(5);
    await store.reset();
    await Promise.resolve();
    expect(await storage.keys()).toEqual([]);
    expect(store.peek()).toBe(0);
  });
});
