import { describe, it, expect } from 'vitest';
import { MemoryStorage } from '@eco/core';
import { GameRun, memoryStore, readGame, WHOLE_GAME, writeGame, type Game, type PlayerSave } from '@eco/engine';
import { WebAppShelf, type KeptBase, type Kept, type WebApp } from '@eco/web-app';
import { packZip } from '../../../../../packages/web-app/test/zip.ts';
import { BorealLibrary, ImportRefusedError, readForgeArchive, readGameFile } from '../src/library.ts';
import { gameSaves } from '../src/saves.ts';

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

describe('parties et records (14n-2)', () => {
  const cube = { id: 1, name: 'Cube', kind: 'cube' as const, position: [0, 0, 0] as [number, number, number], yaw: 0, size: [500, 500, 500] as [number, number, number], color: '#e07a5f' };
  const play = { counters: [{ id: 1, name: 'Score', start: 0, shown: true }], rules: [{ when: { kind: 'button' as const }, actions: [{ kind: 'end' as const, win: true, text: '' }] }] };
  const level = (id: string) => ({ id, name: `Niveau ${id}`, objects: [cube], play });
  const game = (version: string, record: Game['record'], carry = ['Score']): Uint8Array =>
    writeGame({ name: 'Aurore', version, entry: 'a', scenes: [level('a'), level('b')], flow: { order: 'win', carry }, ...(record ? { record } : {}), assets: [] });
  const HIGH = { counter: 'Score', best: 'high' as const };
  const boreal = () => {
    const [root, files, saves] = [new MemoryStorage(), memoryStore<Uint8Array>(), memoryStore<string>()];
    return { files, saves, open: () => new BorealLibrary(root, undefined, files, gameSaves(saves)) };
  };
  /** Gagne le premier niveau avec ce score, comme le lecteur. */
  const winFirst = (file: Uint8Array, save: PlayerSave, score: number) => {
    const run = new GameRun(readGame(file));
    const end = { ended: { win: true, text: '' }, counters: [{ id: 1, name: 'Score', value: score, shown: true }] };
    const result = run.score(end);
    if (result) save.offer(result.key, result.entry);
    return save.keep(run.progress(end)!);
  };

  it('la partie et le record sont gardés, à part, et se retrouvent ; les retirer s’annule', async () => {
    const device = boreal();
    const lib = device.open();
    const { game: card } = await lib.importGameFile(game('1.0.0', HIGH));
    expect(card.play!.record).toEqual(HIGH);
    expect(await lib.trace(card)).toEqual({ records: [], any: false });
    expect(await device.saves.keys()).toEqual([]);
    await winFirst(game('1.0.0', HIGH), await lib.save(card.id), 7);

    // Boreal rouvert.
    const again = device.open();
    expect(await again.trace(card)).toEqual({ records: [{ name: 'Score', goal: 'high', value: 7 }], any: true });
    expect((await again.save(card.id)).progress).toMatchObject({ level: 'b' });
    expect(await device.saves.keys()).toEqual(['game_aurore']);
    expect((await device.files.keys()).every((k) => !k.includes('save'))).toBe(true);

    const removed = await again.remove(card.id);
    expect(await device.saves.keys()).toEqual([]);
    await again.restore(removed!);
    expect((await device.open().save(card.id)).best(WHOLE_GAME)?.value).toBe(7);
  });

  it('une nouvelle version garde la partie ; si elle compte autre chose, l’ancien record ne se montre plus', async () => {
    const lib = boreal().open();
    const first = await lib.importGameFile(game('1.0.0', HIGH));
    await winFirst(game('1.0.0', HIGH), await lib.save(first.game.id), 7);
    const same = await lib.importGameFile(game('1.1.0', HIGH));
    expect((await lib.trace(same.game)).records).toHaveLength(1);
    const lowest = await lib.importGameFile(game('1.2.0', { counter: 'Score', best: 'low' }));
    expect(await lib.trace(lowest.game)).toEqual({ records: [], any: true });
    const none = await lib.importGameFile(game('1.3.0', undefined));
    expect(none.game.play).not.toHaveProperty('record');
    expect(await lib.trace(none.game)).toEqual({ records: [], any: true });
    expect((await lib.save(none.game.id)).progress).toMatchObject({ level: 'b' });
  });

  it('un compteur qui repart à chaque niveau : un record par niveau, avec son nom', async () => {
    const lib = boreal().open();
    const { game: card } = await lib.importGameFile(game('1.0.0', HIGH, []));
    await winFirst(game('1.0.0', HIGH, []), await lib.save(card.id), 4);
    expect((await lib.trace(card)).records).toEqual([{ name: 'Score', goal: 'high', value: 4, place: 'Niveau a' }]);
  });
});

describe('jeux web (15-1)', () => {
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1]);
  const web = (code = 'jouer()', name = 'Bastion Zéro') =>
    new Blob([packZip({ 'index.html': `<title>${name}</title><meta name="description" content="Des zombies."><link rel="icon" href="/i.png"><script type="module" src="/a.js"></script>`, 'a.js': code, 'i.png': PNG }) as BlobPart]);
  const boreal = () => {
    const [root, files, saves, apps, kept] = [new MemoryStorage(), memoryStore<Uint8Array>(), memoryStore<string>(), memoryStore<WebApp>(), memoryStore<Kept | KeptBase>()];
    return { apps, kept, files, open: () => new BorealLibrary(root, undefined, files, gameSaves(saves), new WebAppShelf(apps, kept)) };
  };
  const forge = (name: string) => writeGame({ name, version: '1.0.0', entry: 'a', scenes: [{ id: 'a', name: 'A', objects: [] }], assets: [] });

  it('entre dans la ludothèque avec sa fiche et sa couverture, et se rouvre', async () => {
    const device = boreal();
    const { game, status } = await device.open().importWebGame(web(), 'x.zip');
    expect(status).toBe('added');
    expect(game).toMatchObject({ id: 'game_bastion-ze-ro', name: 'Bastion Zéro', version: '1.0.0', summary: 'Des zombies.', play: { cover: true, web: expect.stringMatching(/^[0-9a-f]{64}$/) as string } });
    const lib = device.open();
    expect(await lib.cover(game.id)).toEqual(PNG);
    expect((await lib.loadWebGame(game.id)).app.files).toHaveLength(3);
    expect(await lib.trace(game)).toEqual({ records: [], any: false });
  });

  it('une nouvelle version garde la progression ; les mêmes fichiers ne changent rien', async () => {
    const device = boreal();
    const lib = device.open();
    const { game } = await lib.importWebGame(web(), 'x.zip');
    await (await lib.loadWebGame(game.id)).keep.write({ niveau: '4' });
    expect((await lib.importWebGame(web(), 'autre nom.zip')).status).toBe('same');
    const up = await lib.importWebGame(web('jouer(2)'), 'x.zip');
    expect([up.status, up.game.version, up.game.previousVersions]).toEqual(['updated', '1.1.0', ['1.0.0']]);
    expect(await (await lib.loadWebGame(game.id)).keep.read()).toEqual({ niveau: '4' });
    expect((await lib.trace(up.game)).any).toBe(true);
  });

  it('effacer la progression, ou retirer le jeu, s’annule ; sinon il n’en reste rien', async () => {
    const device = boreal();
    const lib = device.open();
    const { game } = await lib.importWebGame(web(), 'x.zip');
    const { keep } = await lib.loadWebGame(game.id);
    const base: KeptBase = { name: '/save', version: 1, stores: [{ name: 'fichiers', keyPath: null, autoIncrement: false, next: 0, indexes: [], records: [['a', new Uint8Array([1])]] }] };
    await keep.writeBase(base.name, base);
    expect((await lib.trace(game)).any).toBe(true);
    await keep.write({ niveau: '4' });
    const undo = await lib.erase(game);
    expect((await lib.trace(game)).any).toBe(false);
    await undo();
    expect([await keep.read(), await keep.readBases()]).toEqual([{ niveau: '4' }, [base]]);

    const removed = await lib.remove(game.id);
    expect([await device.apps.keys(), await device.kept.keys(), await device.files.keys()]).toEqual([[], [], []]);
    await expect(lib.loadWebGame(game.id)).rejects.toThrow('ajoute-le de nouveau');
    await lib.restore(removed!);
    expect((await lib.list())[0]!.play!.web).toBeTruthy();
    const back = await lib.loadWebGame(game.id);
    expect([await back.keep.read(), await back.keep.readBases()]).toEqual([{ niveau: '4' }, [base]]);
  });

  it('les touches à l’écran (B4) : devinées à l’ajout, choisies par le joueur, gardées avec le jeu', async () => {
    const lib = boreal().open();
    const { game } = await lib.importWebGame(web("onkeydown = (e) => e.code === 'Space' && jouer()"), 'x.zip');
    const { pad } = await lib.loadWebGame(game.id);
    expect(pad).toEqual({ use: 'needed', keys: { move: null, buttons: ['Space'] } });
    const mine = { chosen: { move: 'arrows' as const, buttons: ['X'] }, shown: false };
    await lib.setPad(game.id, { ...pad, ...mine });
    // Une nouvelle version : ses touches à elle, et le choix du joueur.
    const up = await lib.importWebGame(web("onkeydown = (e) => e.code === 'KeyZ' && jouer()"), 'x.zip');
    expect(up.game.pad).toEqual({ use: 'needed', keys: { move: null, buttons: ['Z'] }, ...mine });
    // Retiré, il emporte ses touches ; « Annuler » les ramène.
    await lib.restore((await lib.remove(game.id))!);
    expect((await lib.loadWebGame(game.id)).pad).toMatchObject(mine);
  });

  it('un jeu ajouté avant les touches à l’écran les devine à la partie suivante', async () => {
    const device = boreal();
    const { game } = await device.open().importWebGame(web('onkeydown = () => jouer()'), 'x.zip');
    await device.open().setPad(game.id, undefined as never);
    expect((await device.open().list())[0]!.pad).toBeUndefined();
    const { pad } = await device.open().loadWebGame(game.id);
    expect(pad.use).toBe('maybe');
    expect((await device.open().list())[0]!.pad).toEqual(pad);
  });

  it('ne remplace pas un jeu de Forge du même nom, ni l’inverse', async () => {
    const lib = boreal().open();
    await lib.importGameFile(forge('Bastion Zéro'));
    await expect(lib.importWebGame(web(), 'x.zip')).rejects.toThrow('déjà un autre jeu');
    await lib.importWebGame(web('1', 'Autre'), 'x.zip');
    await expect(lib.importGameFile(forge('Autre'))).rejects.toThrow('déjà un autre jeu');
    expect(await lib.list()).toHaveLength(2);
  });

  it('un projet pas encore construit est refusé, avec la marche à suivre', async () => {
    const source = new Blob([packZip({ 'index.html': '<script type="module" src="/index.tsx"></script>', 'index.tsx': 'x', 'package.json': '{}' }) as BlobPart]);
    const lib = boreal().open();
    await expect(lib.importWebGame(source, 'x.zip')).rejects.toThrow(/npm run build/);
    // Et un fichier d'un autre genre, en disant ce qu'il est.
    await expect(lib.importWebGame(new Blob(['MZ\0\0']), 'jeu.exe')).rejects.toThrow('programme pour ordinateur');
    expect(await lib.list()).toEqual([]);
  });
});
