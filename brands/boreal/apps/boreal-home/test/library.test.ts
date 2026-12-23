import { describe, it, expect } from 'vitest';
import { MemoryStorage } from '@eco/core';
import { memoryStore, writeGame } from '@eco/engine';
import { BorealLibrary, ImportRefusedError, readForgeArchive, readGameFile } from '../src/library.ts';

function archive(manifest: Record<string, unknown>, readme = '# Jeu\n\nUn jeu de plateforme sous les aurores.\n') {
  return JSON.stringify({
    $forgeBundle: 1,
    files: [
      { path: 'forge.json', content: JSON.stringify({ $forge: 1, name: 'Aurore', version: '1.0.0', type: 'game', technologies: ['godot'], ...manifest }) },
      { path: 'README.md', content: readme },
    ],
  });
}

describe('ludothèque de Boreal', () => {
  it('ajoute un jeu exporté par Forge, dans l’espace de la marque BOREAL', async () => {
    const root = new MemoryStorage();
    const lib = new BorealLibrary(root, () => new Date('2026-12-16T10:00:00Z'));
    const r = await lib.importArchive(archive({}));
    expect(r.status).toBe('added');
    expect(r.game).toMatchObject({ id: 'game_aurore', name: 'Aurore', version: '1.0.0', type: 'game', summary: 'Un jeu de plateforme sous les aurores.', technologies: ['godot'] });
    expect((await root.keys()).every((k) => k.startsWith('eco:boreal:'))).toBe(true);
    expect((await new BorealLibrary(root).list()).map((g) => g.name)).toEqual(['Aurore']);
  });

  it('passe à une version plus récente, garde la trace de l’ancienne, refuse un retour en arrière', async () => {
    const lib = new BorealLibrary(new MemoryStorage());
    await lib.importArchive(archive({}));
    expect((await lib.importArchive(archive({}))).status).toBe('same');
    const up = await lib.importArchive(archive({ version: '1.2.0' }));
    expect(up.status).toBe('updated');
    expect(up.game.previousVersions).toEqual(['1.0.0']);
    await expect(lib.importArchive(archive({ version: '1.1.0' }))).rejects.toThrow(/plus récent/);
    expect((await lib.list())[0]!.version).toBe('1.2.0');
  });

  it('refuse ce qui n’est pas un jeu de Forge', () => {
    expect(() => readForgeArchive('pas du json')).toThrow(ImportRefusedError);
    expect(() => readForgeArchive(JSON.stringify({ files: [] }))).toThrow(/archive de Forge/);
    expect(() => readForgeArchive(archive({ type: 'music' }))).toThrow(/n’est pas un jeu/);
    expect(() => readForgeArchive(archive({ version: 'v1' }))).toThrow(/version/);
    expect(() => readForgeArchive(JSON.stringify({ $forgeBundle: 1, files: [{ path: 'README.md', content: '' }] }))).toThrow(/forge.json/);
  });

  it('n’enregistre pas un résumé qui contient un secret', () => {
    const info = readForgeArchive(archive({}, `# Jeu\n\nclé : AIzaSy${'A'.repeat(33)}\n`));
    expect(info.summary).toBe('');
  });

  it('retire un jeu et peut l’annuler ; favoris en tête', async () => {
    const lib = new BorealLibrary(new MemoryStorage());
    await lib.importArchive(archive({}));
    await lib.importArchive(archive({ name: 'Banquise' }));
    await lib.setFavorite('game_banquise', true);
    expect((await lib.list()).map((g) => g.name)).toEqual(['Banquise', 'Aurore']);
    const removed = await lib.remove('game_aurore');
    expect((await lib.list()).map((g) => g.name)).toEqual(['Banquise']);
    await lib.restore(removed!);
    expect((await lib.list()).map((g) => g.name).sort()).toEqual(['Aurore', 'Banquise']);
  });
});

describe('jeux jouables (.forgejeu, 14g)', () => {
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  const cube = { id: 1, name: 'Cube', kind: 'cube' as const, position: [0, 0, 0] as [number, number, number], yaw: 0, size: [500, 500, 500] as [number, number, number], color: '#e07a5f' };
  const house = { ...cube, id: 2, name: 'Maison', kind: 'asset' as const, asset: 'ab-8' };
  const gameFile = (version = '0.1.0', name = 'Aurore', cover: Uint8Array | null = PNG) =>
    writeGame({
      name,
      version,
      madeWith: 'Forge',
      entry: 'main',
      scenes: [{ id: 'main', name: 'Scène principale', objects: [cube, house] }],
      assets: [{ key: 'ab-8', kind: 'model', files: [{ name: 'maison.glb', bytes: new Uint8Array([0x67, 0x6c, 0x54, 0x46, 2, 0, 0, 0]) }] }],
      ...(cover ? { cover } : {}),
    });

  it('ajoute un jeu jouable : sa fiche dans l’espace BOREAL, son fichier et sa couverture sur l’appareil, à part', async () => {
    const root = new MemoryStorage();
    const files = memoryStore<Uint8Array>();
    const lib = new BorealLibrary(root, () => new Date('2026-12-20T10:00:00Z'), files);
    const r = await lib.importGameFile(gameFile());
    expect(r.status).toBe('added');
    expect(r.game).toMatchObject({ id: 'game_aurore', name: 'Aurore', version: '0.1.0', type: 'game', technologies: ['Moteur Forge'], play: { version: '0.1.0', objects: 2, models: 1, cover: true } });
    expect(r.game.summary).toContain('2 objets, 1 modèle 3D');
    expect(await lib.cover('game_aurore')).toEqual(PNG);
    const game = await lib.loadGame('game_aurore');
    expect(game.scenes[0]!.objects).toEqual([cube, house]);
    // La fiche reste petite, et seulement dans l'espace de BOREAL ; les octets du jeu n'y sont pas.
    expect(await root.keys()).toEqual(['eco:boreal:library:games']);
    expect((await root.get('eco:boreal:library:games'))!.length).toBeLessThan(2000);
    expect((await files.keys()).sort()).toEqual(['cover:game_aurore', 'game:game_aurore']);
  });

  it('suit les versions, rend jouable un jeu ajouté par son archive, refuse un retour en arrière', async () => {
    const lib = new BorealLibrary(new MemoryStorage(), undefined, memoryStore<Uint8Array>());
    await lib.importArchive(archive({ version: '0.1.0' }));
    expect((await lib.list())[0]!.play).toBeUndefined();
    const playable = await lib.importGameFile(gameFile('0.1.0'));
    expect(playable.status).toBe('playable');
    // Le résumé du README est gardé.
    expect(playable.game.summary).toBe('Un jeu de plateforme sous les aurores.');
    expect((await lib.importGameFile(gameFile('0.1.0'))).status).toBe('same');
    const up = await lib.importGameFile(gameFile('0.2.0', 'Aurore', null));
    expect(up).toMatchObject({ status: 'updated', game: { version: '0.2.0', previousVersions: ['0.1.0'], play: { cover: false } } });
    expect(await lib.cover('game_aurore')).toBeUndefined();
    await expect(lib.importGameFile(gameFile('0.1.5'))).rejects.toThrow(/plus récent/);
    // Une archive plus récente met la fiche à jour ; le jeu gardé dit sa propre version.
    await lib.importArchive(archive({ version: '0.3.0' }));
    expect((await lib.list())[0]).toMatchObject({ version: '0.3.0', play: { version: '0.2.0' } });
  });

  it('dit combien de niveaux a un jeu (14n-1), et s’il se joue ou se visite', async () => {
    const lib = new BorealLibrary(new MemoryStorage(), undefined, memoryStore<Uint8Array>());
    const room = (id: string) => ({ id, name: `Salle ${id}`, objects: [cube] });
    const game = (name: string, scenes: Parameters<typeof writeGame>[0]['scenes']) => writeGame({ name, version: '1.0.0', madeWith: 'Forge', entry: 'a', scenes, assets: [] });
    const visit = await lib.importGameFile(game('Musée', [room('a'), room('b'), room('c')]));
    expect(visit.game.play).toMatchObject({ levels: 3, objects: 3 });
    expect(visit.game.summary).toBe('Un jeu en 3 niveaux, fait avec Forge. À visiter : tourne autour, approche-toi.');
    const play = { counters: [], rules: [{ when: { kind: 'start' as const }, actions: [{ kind: 'end' as const, win: true, text: '' }] }] };
    const single = await lib.importGameFile(game('Mini', [{ ...room('a'), play }]));
    expect(single.game.play!.levels).toBeUndefined();
    expect(single.game.summary).toBe('Une scène de 1 objet, faite avec Forge. À jouer.');
  });

  it('refuse un fichier abîmé ou qui n’est pas un jeu, sans rien garder', async () => {
    const files = memoryStore<Uint8Array>();
    const lib = new BorealLibrary(new MemoryStorage(), undefined, files);
    const broken = gameFile();
    broken[broken.length - 40] = broken[broken.length - 40]! ^ 0xff;
    await expect(lib.importGameFile(broken)).rejects.toThrow(ImportRefusedError);
    await expect(lib.importGameFile(new TextEncoder().encode('{"pas":"un jeu"}'))).rejects.toThrow(ImportRefusedError);
    expect(() => readGameFile(new Uint8Array(0))).toThrow(ImportRefusedError);
    expect(await lib.list()).toEqual([]);
    expect(await files.keys()).toEqual([]);
    // Un fichier gardé puis abîmé sur l'appareil n'est pas lancé.
    await lib.importGameFile(gameFile());
    const kept = (await files.get('game:game_aurore'))!;
    kept[kept.length - 40] = kept[kept.length - 40]! ^ 0xff;
    await expect(lib.loadGame('game_aurore')).rejects.toThrow(ImportRefusedError);
    await expect(lib.loadGame('game_inconnu')).rejects.toThrow(/plus sur cet appareil/);
  });

  it('retirer un jeu efface ses fichiers ; « Annuler » les remet', async () => {
    const files = memoryStore<Uint8Array>();
    const lib = new BorealLibrary(new MemoryStorage(), undefined, files);
    await lib.importGameFile(gameFile());
    const removed = await lib.remove('game_aurore');
    expect(await files.keys()).toEqual([]);
    await lib.restore(removed!);
    expect((await lib.list())[0]!.play).toBeDefined();
    expect((await lib.loadGame('game_aurore')).name).toBe('Aurore');
    // Sans ses fichiers (page rechargée entre-temps), il revient, mais n'est plus jouable.
    const again = await lib.remove('game_aurore');
    await new BorealLibrary(new MemoryStorage(), undefined, files).restore(again!);
    const other = new BorealLibrary(new MemoryStorage(), undefined, memoryStore<Uint8Array>());
    await other.restore(again!);
    expect((await other.list())[0]!.play).toBeUndefined();
  });
});
