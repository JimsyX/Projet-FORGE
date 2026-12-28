/**
 * Isolation des marques (ARCHITECTURE §5) : Forge, HOPE et BOREAL partagent le même cerveau et,
 * sur un même appareil, le même stockage, mais jamais leurs données ni leurs permissions.
 */
import { describe, expect, it } from 'vitest';
import { MemoryStorage, createKernel, type StorageAdapter } from '@eco/core';
import { Control, LOCAL_USER } from '@eco/control';
import { createForge } from '@eco/forge';
import { SyncEngine, SyncRefusedError } from '@eco/sync';
import { HopeStore } from '@eco/hope/data/hopeStore.ts';
import { BorealLibrary } from '@eco/boreal/src/library.ts';

const GAME = {
  type: 'game', goal: 'hobby', experience: 'beginner', game_dimension: '2d', game_genre: 'platformer',
  platforms: ['web'], audience: 'public', publish: false, team: 'solo', budget: 'free', timeline: 'weekend',
};

const item = { id: '1', name: 'Lait', location: 'Frigo', quantity: 1, unit: 'L', expiryDate: '2026-12-20', addedDate: '2026-12-16', userId: '1' };

/** Les trois marques sur le même stockage, comme dans un même navigateur ou une même application. */
async function sameDevice() {
  const root = new MemoryStorage();
  const forge = createForge({ storage: root });
  await forge.start();
  const hope = new HopeStore(root);
  await hope.load();
  const boreal = new BorealLibrary(root);
  return { root, forge, hope, boreal };
}

const keysOf = async (root: StorageAdapter, brand: string) => (await root.keys()).filter((k) => k.startsWith(`eco:${brand}:`));

describe('isolation des marques', () => {
  it('chaque marque écrit seulement dans son espace', async () => {
    const { root, forge, hope, boreal } = await sameDevice();
    const project = await forge.core().projects.create('Aurore', forge.core().blueprint(GAME));
    await hope.save('inventory', [item as never]);
    const archive = forge.network().bundle(forge.builder().scaffold(project));
    await boreal.importArchive(archive);

    const all = await root.keys();
    expect(all.length).toBeGreaterThan(0);
    for (const k of all) expect(k).toMatch(/^eco:(forge|hope|boreal):/);
    expect(await keysOf(root, 'hope')).toEqual(expect.arrayContaining(['eco:hope:home:inventory']));
    expect(await keysOf(root, 'boreal')).toEqual(['eco:boreal:library:games']);
    // Aucune donnée de Forge dans les espaces de HOPE ou BOREAL (et inversement).
    for (const k of await keysOf(root, 'hope')) expect(await root.get(k)).not.toContain(project.id);
    for (const k of await keysOf(root, 'forge')) expect(await root.get(k)).not.toContain('Lait');
  });

  it('le stockage d’une marque ne voit ni ne touche les clés des autres', async () => {
    const { root, forge, hope } = await sameDevice();
    await forge.core().projects.create('Aurore', forge.core().blueprint(GAME));
    await hope.save('inventory', [item as never]);
    const borealKernel = createKernel({ app: 'boreal', storage: root });
    // Ce que le noyau de BOREAL peut lister : rien de Forge ni de HOPE.
    expect(await borealKernel.storage.keys()).toEqual([]);
    // Une clé « qui ressemble » à celle d'une autre marque reste dans l'espace de BOREAL.
    await borealKernel.storage.set('eco:hope:home:inventory', '[]');
    expect(await root.get('eco:boreal:eco:hope:home:inventory')).toBe('[]');
    expect(JSON.parse((await root.get('eco:hope:home:inventory'))!).d).toEqual([item]);
    await borealKernel.storage.delete('home:inventory');
    expect(await root.get('eco:hope:home:inventory')).not.toBeNull();
  });

  it('une permission accordée dans une marque ne vaut rien dans une autre', async () => {
    const control = await Control.create({ brand: 'hope', storage: new MemoryStorage() });
    expect(control.check(LOCAL_USER, 'project.edit', { brand: 'hope', target: 'liste' })).toBe('allow');
    expect(control.check(LOCAL_USER, 'project.edit', { brand: 'boreal', target: 'liste' })).toBe('deny');
    expect(control.check(LOCAL_USER, 'project.edit', { brand: 'forge', target: 'liste' })).toBe('deny');
  });

  it('un paquet de synchronisation d’une marque est refusé par une autre', async () => {
    const gate = { authorize: async () => undefined };
    const forgeSync = new SyncEngine({ brand: 'forge', storage: new MemoryStorage(), sources: [], gate });
    const hopeSync = new SyncEngine({ brand: 'hope', storage: new MemoryStorage(), sources: [], gate });
    const { text } = await forgeSync.exportPackage();
    await expect(hopeSync.readPackage(text)).rejects.toThrow(SyncRefusedError);
  });

  it('un jeu n’entre dans BOREAL que par l’archive que l’utilisateur lui donne', async () => {
    const { forge, boreal } = await sameDevice();
    await forge.core().projects.create('Aurore', forge.core().blueprint(GAME));
    // Boreal ne lit pas les projets de Forge, même sur le même appareil.
    expect(await boreal.list()).toEqual([]);
  });
});
