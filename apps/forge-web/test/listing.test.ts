import { readFileSync } from 'node:fs';
import { GAME_PRIVACY, memoryStore, readGame } from '@eco/engine';
import { describe, expect, it } from 'vitest';
import { readZip } from '../../../packages/engine/src/zip.ts';
import { levelsGame } from '../../../tests/android/levels-game.ts';
import { shapesGame } from '../../../tests/android/shapes-game.ts';
import { titleLines } from '../src/views/engine/listing-images.ts';
import { AUDIENCES, draftListing, isComplete, isEmail, lengthOf, LISTING_LIMITS, LISTING_PHOTOS, LISTING_SHAPES, listingNotes, ListingShelf, listingZip, newListing, photoFiles, privacyPage, readListing, TO_WRITE, type Listing, type MomentImages } from '../src/views/engine/listing.ts';

const READY: Listing = {
  title: 'La Cave aux pièces',
  short: 'Traverse le parc et la cave pour retrouver les pièces perdues.',
  full: 'Camille a perdu ses pièces dans la cave. Aide-la à les retrouver avant la nuit !',
  author: 'Studio Camille',
  email: 'jeux@exemple.org',
  audience: 'teens',
};
const texts = (l: Listing, photos: number, kind?: 'missing' | 'advice', complete = photos) => listingNotes(l, { photos, complete }).filter((n) => !kind || n.kind === kind).map((n) => n.text);

describe('le brouillon, tiré du jeu (14l-3b)', () => {
  it('dit les niveaux, les commandes, le record et le style, et tient dans les limites', () => {
    const game = readGame(levelsGame('aventure', { record: { counter: 'Score', best: 'high' } }));
    const draft = draftListing('Mon aventure', game);
    expect(draft.title).toBe('Mon aventure');
    expect(draft.short).toBe('Un jeu en 3D en 3 niveaux, à jouer même sans Internet.');
    expect(draft.full).toContain('Mon aventure est un jeu en 3D en 3 niveaux.');
    expect(draft.full).toContain(TO_WRITE);
    expect(draft.full).toContain('Flèches ou ZQSD');
    expect(draft.full).toContain('Ta partie et ton record sont gardés sur ton appareil.');
    expect(draftListing('Dessin', readGame(shapesGame({ style: 'crayonne', intensity: 80 }))).full).toContain('Une image au style crayonné.');
    expect(draftListing('Musée', readGame(levelsGame('musee'))).short).toMatch(/^Une balade en 3D dans \d lieux, à explorer même sans Internet\.$/);
  });

  it('un nom trop long est coupé entre deux mots, jamais refusé ; sans jeu lisible, il ne dit que ce qui est sûr', () => {
    const long = draftListing('La très longue et merveilleuse aventure de Camille au pays des pièces');
    expect(long.title).toBe('La très longue et merveilleuse');
    expect(lengthOf(long.title)).toBeLessThanOrEqual(LISTING_LIMITS.title);
    expect(lengthOf(long.short)).toBeLessThanOrEqual(LISTING_LIMITS.short);
    expect(draftListing('x'.repeat(50)).title).toBe('x'.repeat(30));
    expect(draftListing('  ').title).toBe('Mon jeu');
    expect(long.full).not.toContain('gardé');
  });
});

describe('ce qui manque à la fiche', () => {
  it('rien, quand tout est écrit et qu’il y a trois photos', () => {
    expect(listingNotes(READY, { photos: 3, complete: 3 })).toEqual([]);
  });

  it('des photos d’avant 14o-3 restent bonnes, avec un conseil pour les écrans pliables ; un seul moment complet suffit', () => {
    expect(texts(READY, 3, 'missing', 0)).toEqual([]);
    expect(texts(READY, 3, 'advice', 0)).toHaveLength(1);
    expect(texts(READY, 3, 'advice', 0)[0]).toMatch(/avril 2027[\s\S]*écrans pliables/);
    expect(texts(READY, 3, 'advice', 1)).toEqual([]);
    // Sans aucune photo, on dit seulement qu'il en faut.
    expect(texts(READY, 0, 'advice')).toEqual([]);
  });

  it('un brouillon neuf dit tout ce que l’auteur doit écrire', () => {
    const missing = texts(newListing('Jeu'), 0, 'missing');
    expect(missing).toHaveLength(4);
    expect(missing.join('\n')).toMatch(/entre crochets[\s\S]*nom d’auteur[\s\S]*courriel[\s\S]*au moins 2 photos/);
  });

  it('les limites se comptent comme le magasin les compte', () => {
    expect(texts({ ...READY, title: 'é'.repeat(30) }, 3)).toEqual([]);
    // « é » écrit en deux signes (e + accent) compte pour un ; les espaces autour ne comptent pas.
    expect(texts({ ...READY, title: `  ${'e\u0301'.repeat(30)} ` }, 3)).toEqual([]);
    expect(texts({ ...READY, title: 'é'.repeat(31) }, 3)).toEqual(['Le nom est trop long : 31 caractères, 30 au plus.']);
    expect(texts({ ...READY, short: 'a'.repeat(81) }, 3)).toEqual(['Le résumé est trop long : 81 caractères, 80 au plus.']);
    expect(texts({ ...READY, full: 'a'.repeat(4001) }, 3)).toEqual(['La description est trop longue : 4001 caractères, 4000 au plus.']);
    expect(texts({ ...READY, full: ' \n ' }, 3)).toEqual(['La description est à écrire.']);
  });

  it('conseille, sans bloquer, ce que Google refuse souvent', () => {
    const advice = (part: Partial<Listing>) => texts({ ...READY, ...part }, 3);
    expect(advice({ title: 'La Cave 🎮' })[0]).toContain('emojis');
    expect(advice({ title: 'LA CAVE' })[0]).toContain('majuscules');
    expect(advice({ short: 'Le meilleur jeu de cave.' })[0]).toContain('« le meilleur »');
    expect(advice({ short: 'Le jeu n° 1 des caves.' })[0]).toContain('« n° 1 »');
    expect(advice({ short: 'Un jeu gratuit dans une cave.' })[0]).toContain('prix');
    expect(advice({ audience: 'children' })[0]).toContain('Familles');
    for (const l of [{ title: 'La Cave 🎮' }, { title: 'LA CAVE' }, { short: 'Gratuit !' }, { audience: 'children' as const }]) expect(texts({ ...READY, ...l }, 3, 'missing')).toEqual([]);
    // Un nom normal, avec un chiffre ou un sigle, ne dérange personne.
    for (const title of ['Cave 2', 'ZX', 'Topaze 3', 'Piano 7', 'Les 3 pièces']) expect(advice({ title })).toEqual([]);
    expect(texts(READY, LISTING_PHOTOS.needed)[0]).toContain('mettre ton jeu en avant');
  });

  it('reconnaît une adresse de courriel complète', () => {
    for (const ok of ['a@b.fr', ' jeux.camille+google@mon-studio.example ']) expect(isEmail(ok)).toBe(true);
    for (const no of ['', 'camille', 'camille@', 'camille@studio', 'a b@c.fr', '"><script>@x.fr']) expect(isEmail(no)).toBe(false);
  });
});

describe('les formes d’écran (14o-3)', () => {
  // Ce que demande Google : https://developer.android.com/google/play/requirements/screenshots-android-cli
  const shape = (id: string) => LISTING_SHAPES.find((s) => s.id === id)!;

  it('ont exactement les rapports et les tailles que Google accepte', () => {
    const ratios = { ecran: [16, 9], carre: [1, 1], large: [4, 3], tablette: [16, 10], debout: [10, 16] } as const;
    expect(LISTING_SHAPES.map((s) => s.id)).toEqual(Object.keys(ratios));
    for (const [id, [w, h]] of Object.entries(ratios)) {
      const s = shape(id);
      expect(s.width * h, id).toBe(s.height * w);
      for (const side of [s.width, s.height]) expect(side >= 320 && side <= 3840, id).toBe(true);
    }
    // Ordinateur : 1 920 points de large au moins. Tablette : 1 080 au moins de chaque côté.
    expect(shape('ecran').width).toBeGreaterThanOrEqual(1920);
    expect(Math.min(shape('tablette').width, shape('tablette').height)).toBeGreaterThanOrEqual(1080);
  });

  const moment = (n: number): MomentImages => ({ ecran: new Uint8Array([n, 0]), carre: new Uint8Array([n, 1]), large: new Uint8Array([n, 2]), tablette: new Uint8Array([n, 3]), debout: new Uint8Array([n, 4]) });
  const paths = (files: { path: string }[]) => files.map((f) => f.path.replace('images/', ''));

  it('un seul moment donne déjà toutes les photos d’écran pliable demandées', () => {
    const { phone, fold, tablet } = photoFiles([moment(1)]);
    expect(paths(fold)).toEqual(['pliable/photo-1-carre.jpg', 'pliable/photo-1-4x3.jpg', 'pliable/photo-1-16x10.jpg', 'pliable/photo-1-10x16.jpg']);
    expect(paths(phone)).toEqual(['telephone/photo-1.jpg']);
    expect(paths(tablet)).toEqual(['tablette/photo-1.jpg']);
    expect(tablet[0]!.bytes).toBe(fold[2]!.bytes);
  });

  it('jamais plus de huit photos par case ; une photo d’avant ne va que chez les téléphones', () => {
    const { phone, fold, tablet } = photoFiles([{ ecran: new Uint8Array([9]) }, ...Array.from({ length: 7 }, (_, i) => moment(i))]);
    expect([phone.length, fold.length, tablet.length]).toEqual([8, 8, 7]);
    expect(paths(fold)[0]).toBe('pliable/photo-2-carre.jpg');
    for (const ratio of ['carre', '4x3', '16x10', '10x16']) expect(paths(fold).some((p) => p.endsWith(`-${ratio}.jpg`)), ratio).toBe(true);
    expect(isComplete(moment(1))).toBe(true);
    expect(isComplete({ ecran: new Uint8Array(1), carre: new Uint8Array(1), large: new Uint8Array(1) })).toBe(false);
  });
});

describe('le dossier', () => {
  const date = new Date('2026-12-23T10:00:00Z');
  const image = (n: number) => new Uint8Array([n, n, n]);
  const open = (l: Listing, photos = 2) => {
    const zip = listingZip(l, { icon: image(1), banner: image(2), itch: image(3), moments: Array.from({ length: photos }, (_, i) => ({ ecran: image(10 + i), carre: image(20 + i), large: image(30 + i), tablette: image(40 + i), debout: image(50 + i) })) }, date);
    const files = new Map(readZip(zip, { maxEntries: 32, maxTotalBytes: 1 << 20, maxPathChars: 80 }).map((e) => [e.path, e.bytes]));
    return { files, text: (path: string) => new TextDecoder().decode(files.get(path)) };
  };

  it('contient les images, les textes à copier, la page et les réponses', () => {
    const { files, text } = open(READY);
    expect([...files.keys()]).toEqual(['LISEZ-MOI.txt', 'textes.txt', 'reponses-google-play.txt', 'confidentialite.html', 'images/icone-512.png', 'images/banniere-1024x500.jpg', 'images/itch-630x500.jpg', ...['telephone/photo-1', 'telephone/photo-2', 'pliable/photo-1-carre', 'pliable/photo-1-4x3', 'pliable/photo-1-16x10', 'pliable/photo-1-10x16', 'pliable/photo-2-carre', 'pliable/photo-2-4x3', 'pliable/photo-2-16x10', 'pliable/photo-2-10x16', 'tablette/photo-1', 'tablette/photo-2'].map((p) => `images/${p}.jpg`)]);
    expect(text('LISEZ-MOI.txt')).toMatch(/images\/telephone\/ +2 photo[\s\S]*images\/pliable\/ +8 photo[\s\S]*images\/tablette\/ +2 photo/);
    for (const part of [READY.title, READY.short, READY.full, READY.author, READY.email]) expect(text('textes.txt')).toContain(part);
    // Le Bloc-notes de Windows : des fins de ligne complètes.
    expect(text('LISEZ-MOI.txt').replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
    expect(text('LISEZ-MOI.txt')).not.toContain('À COMPLÉTER');
    expect(text('reponses-google-play.txt')).toContain('13-15 ans, 16-17 ans, 18 ans et plus');
  });

  it('dit dans le LISEZ-MOI ce qui manque encore, et suit l’âge choisi', () => {
    const { text } = open({ ...READY, email: '', audience: 'children' }, 0);
    expect(text('LISEZ-MOI.txt')).toContain('À COMPLÉTER');
    expect(text('LISEZ-MOI.txt')).toContain('Une adresse de courriel manque');
    expect(text('LISEZ-MOI.txt')).toContain('Familles');
    expect(text('reponses-google-play.txt')).toContain('règles « Familles »');
  });

  it('la page de confidentialité dit ce que Google demande, en français et en anglais, sans rien charger', () => {
    const page = privacyPage(READY, date);
    expect(page).toContain('<title>Politique de confidentialité · Privacy policy – La Cave aux pièces</title>');
    for (const part of ['Studio Camille', 'mailto:jeux@exemple.org', '2026-12-23', 'ne collecte, n’envoie et ne partage aucune donnée', 'does not collect, send or share any personal data', 'Durée et effacement', 'Retention and deletion']) expect(page).toContain(part);
    expect(page).not.toMatch(/<script|<link|<img|https?:/);
    // Le jeu dit la même chose dans sa pause.
    expect(GAME_PRIVACY).toMatch(/n’envoie rien et ne collecte rien/);
  });

  it('ce que la page promet est vrai sur Android : aucune permission, et la partie n’est pas copiée dans le nuage du téléphone', () => {
    const manifest = readFileSync(new URL('../../player-android/app/src/main/AndroidManifest.xml', import.meta.url), 'utf8');
    expect(manifest).toContain('android:allowBackup="false"');
    expect(manifest).not.toContain('uses-permission');
  });

  it('ce qui manque se voit dans la page, au lieu d’un blanc', () => {
    const page = privacyPage(newListing(''), date);
    for (const part of ['[TON NOM D’AUTEUR]', '[TON COURRIEL]']) expect(page).toContain(part);
    expect(page).not.toContain('mailto:');
  });

  it('un nom avec des signes de page web reste un nom', () => {
    const page = privacyPage({ title: '<script>alert(1)</script>', author: 'A & "B"', email: 'a@b.fr' }, date);
    expect(page).not.toContain('<script');
    expect(page).toContain('&#60;script&#62;alert(1)');
    expect(page).toContain('A &#38; &#34;B&#34;');
  });
});

describe('la fiche gardée sur l’appareil', () => {
  it('garde la fiche et ses photos par projet, huit au plus, et part avec le projet', async () => {
    const store = memoryStore<string | Uint8Array>();
    const shelf = new ListingShelf(store);
    expect(await shelf.get('a')).toBeUndefined();
    // Deux frappes de suite : la dernière gagne.
    await Promise.all([shelf.save('a', { ...READY, title: 'Avant' }), shelf.save('a', READY)]);
    expect(await new ListingShelf(store).get('a')).toEqual(READY);
    const moment = (n: number): MomentImages => ({ ecran: new Uint8Array([n]), carre: new Uint8Array([n, 1]), large: new Uint8Array([n, 2]), tablette: new Uint8Array([n, 3]), debout: new Uint8Array([n, 4]) });
    const first = async (project: string) => (await shelf.moments(project)).map((m) => m.images.ecran[0]);
    for (let i = 1; i <= LISTING_PHOTOS.max; i++) expect(await shelf.addMoment('a', moment(i))).toBe(i);
    expect(await shelf.addMoment('a', moment(9))).toBeNull();
    expect(await first('a')).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    const moments = await shelf.moments('a');
    expect(moments[4]!.images).toEqual(moment(5));
    // Une photo retirée part dans toutes ses formes.
    const before = (await store.keys()).length;
    await shelf.removeMoment(moments[2]!.id);
    expect(before - (await store.keys()).length).toBe(LISTING_SHAPES.length);
    expect(await first('a')).toEqual([1, 2, 4, 5, 6, 7, 8]);
    // Un autre projet, dont le numéro commence pareil, garde les siennes.
    await shelf.addMoment('ab', moment(42));
    await shelf.save('ab', READY);
    await shelf.remove('a');
    expect(await shelf.get('a')).toBeUndefined();
    expect(await shelf.moments('a')).toEqual([]);
    expect(await first('ab')).toEqual([42]);
    expect(await shelf.get('ab')).toEqual(READY);
    expect((await store.keys()).filter((k) => k.startsWith('a/'))).toEqual([]);
  });

  it('une photo gardée avant 14o-3 se relit telle quelle, et un appareil plein ne laisse pas de moment à moitié', async () => {
    const store = memoryStore<string | Uint8Array>();
    await store.put('a/000001700000000-0000', new Uint8Array([7]));
    let room = 2;
    const shelf = new ListingShelf({ ...store, put: (k, v) => (room-- > 0 ? store.put(k, v) : Promise.reject(new Error('plein'))) });
    expect(await shelf.moments('a')).toEqual([{ id: 'a/000001700000000-0000', images: { ecran: new Uint8Array([7]) } }]);
    await expect(shelf.addMoment('a', { ecran: new Uint8Array(1), carre: new Uint8Array(1), large: new Uint8Array(1), tablette: new Uint8Array(1), debout: new Uint8Array(1) })).rejects.toThrow('plein');
    expect(await store.keys()).toEqual(['a/000001700000000-0000']);
    expect(await shelf.count('a')).toBe(1);
  });

  it('un refus de l’appareil n’empêche pas la frappe suivante d’être gardée', async () => {
    const store = memoryStore<string | Uint8Array>();
    let refuse = true;
    const shelf = new ListingShelf({ ...store, put: (k, v) => (refuse ? Promise.reject(new Error('plein')) : store.put(k, v)) });
    await expect(shelf.save('a', READY)).rejects.toThrow('plein');
    refuse = false;
    await shelf.save('a', READY);
    expect(await shelf.get('a')).toEqual(READY);
  });

  it('une fiche abîmée repart d’un brouillon ; un âge inconnu redevient le conseil', () => {
    for (const bad of [undefined, 3, '', '{', '[]', 'null', '{"title":1}', JSON.stringify({ ...READY, email: undefined })]) expect(readListing(bad)).toBeUndefined();
    expect(readListing(JSON.stringify({ ...READY, audience: 'autre' }))!.audience).toBe(AUDIENCES[0].id);
  });
});

describe('le nom sur la bannière', () => {
  const measure = (t: string) => t.length;
  it('va à la ligne entre les mots, et demande plus petit plutôt que de déborder', () => {
    expect(titleLines('La cave aux pièces', 20, 2, measure)).toEqual(['La cave aux pièces']);
    expect(titleLines('La cave aux pièces', 11, 2, measure)).toEqual(['La cave aux', 'pièces']);
    expect(titleLines('La cave aux pièces', 7, 2, measure)).toBeNull();
    expect(titleLines('Extraordinaire', 7, 2, measure)).toBeNull();
  });
});
