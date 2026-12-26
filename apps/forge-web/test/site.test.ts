import { addPage, addPhotos, allBlocks, changePhoto, newSite, setSharePhoto, setText, type Site, type SitePhoto } from '@eco/site';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readZip } from '../../../packages/engine/src/zip.ts';
import { device, type Device } from '../../../tests/integration/device.ts';
import { record, redo, start, TYPING_PAUSE_MS, undo, type History } from '../src/views/site/history.ts';
import { fitPhoto } from '../src/views/site/photo.ts';
import { siteInOneFile, siteZip } from '../src/views/site/publish.ts';
import { wrapWords } from '../src/views/site/share.ts';
import { textOf } from '../src/views/site/SiteFrame.tsx';
import * as store from '../src/views/site/store.ts';

const here = vi.hoisted(() => ({ forge: undefined as unknown }));
vi.mock('../src/forge.ts', () => ({ forge: { core: () => (here.forge as Device['forge']).core() } }));

const PHOTO = (n: number): SitePhoto => ({ id: String(n).repeat(32), w: 800, h: 600, alt: `Photo ${n}` });
const title = (site: Site | undefined) => (site?.pages[0]!.blocks[0] as { title?: string } | undefined)?.title;

describe('annuler et refaire', () => {
  /** Écrit une suite de textes au même endroit, un toutes les 100 ms (ou après la pause donnée). */
  const type = (h: History, texts: string[], at = 0, step = 100) => texts.reduce((now, t, i) => record(now, setText(now.now, 'b1.title', t), { path: 'b1.title', at: at + i * step, size: t.length }), h);

  it('une phrase s’annule d’un coup, et revient d’un coup', () => {
    const h = type(start(newSite('')), ['B', 'Bo', 'Bon']);
    expect(title(undo(h).now)).toBe('');
    expect(title(redo(undo(h)).now)).toBe('Bon');
    expect(undo(start(newSite('x')))).toMatchObject({ past: [] });
  });

  it('ce que l’on efface dans la foulée revient toujours', () => {
    for (const erase of [['']/* tout d'un coup */, ['Bo', 'B', '']/* lettre par lettre */, ['X']/* remplacé */]) {
      const h = type(start(newSite('')), ['B', 'Bo', 'Bon', ...erase]);
      expect(title(undo(h).now), erase.join('|')).toBe('Bon');
      expect(title(undo(undo(h)).now)).toBe('');
    }
    // Une faute corrigée au milieu, puis réécrite et effacée encore : chaque état écrit se retrouve.
    const h = type(start(newSite('')), ['B', 'Bi', 'B', 'Bo', 'Bon', 'Bo']);
    expect([undo(h), undo(undo(h)), undo(undo(undo(h)))].map((x) => title(x.now))).toEqual(['Bon', 'Bi', '']);
  });

  it('une pause, ou un autre texte, s’annule à part ; un nouveau geste oublie ce qui était à refaire', () => {
    const paused = type(type(start(newSite('')), ['Un']), ['Un deux'], TYPING_PAUSE_MS + 1);
    expect(title(undo(paused).now)).toBe('Un');
    const other = record(type(start(newSite('')), ['Un']), setText(setText(newSite(''), 'b1.title', 'Un'), 'b1.subtitle', 'a'), { path: 'b1.subtitle', at: 10, size: 1 });
    expect(title(undo(other).now)).toBe('Un');
    const again = record(undo(paused), newSite('Autre'));
    expect(redo(again)).toBe(again);
    // Rien n'a changé : rien à annuler.
    expect(record(again, again.now)).toBe(again);
  });

  it('garde les cent derniers gestes', () => {
    let h = start(newSite('0'));
    for (let i = 1; i <= 130; i++) h = record(h, newSite(String(i)));
    expect(h.past).toHaveLength(100);
    expect(title(h.past[0])).toBe('30');
  });
});

describe('le brouillon et le projet', () => {
  let d: Device;
  const kept = new Map<string, string>();
  const create = async () => d.forge.core().projects.create('Salon', d.forge.core().blueprint({ type: 'website', site_kind: 'portfolio' }));
  const get = async (id: string) => (await d.forge.core().projects.get(id))!;
  beforeEach(async () => {
    kept.clear();
    vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
    d = await device('Bureau');
    here.forge = d.forge;
  });

  it('un nouveau site part du nom du projet et du genre choisi ; ouvrir sans rien faire ne change rien', async () => {
    const project = await create();
    expect(store.isSiteProject(project)).toBe(true);
    expect(store.currentSite(project)).toBeUndefined();
    const { site, aside } = store.openSite(project);
    expect(title(site)).toBe('Salon');
    expect(allBlocks(site).map((b) => b.kind)).toEqual(['banner', 'photos', 'text', 'contact']);
    expect(aside).toBeUndefined();
    await store.saveSite(project.id);
    expect((await get(project.id)).version).toBe('0.1.0');
    expect(kept.size).toBe(0);
  });

  it('chaque geste est noté ; quitter fait une version, une seule par séance', async () => {
    const project = await create();
    for (const t of ['L', 'Lé', 'Léa']) expect(store.keepDraft(project, newSite(t))).toBe(true);
    // Le fichier fermé sans prévenir : le brouillon est là.
    expect(title(store.openSite(await get(project.id)).site)).toBe('Léa');
    const first = await store.saveSite(project.id);
    expect(first!.version).toBe('0.2.0');
    expect(title(store.savedSite(await get(project.id)))).toBe('Léa');
    expect(kept.size).toBe(0);
    store.keepDraft(first!, newSite('Zoé'));
    expect((await store.saveSite(project.id))!.version).toBe('0.2.1');
    expect(d.forge.core().projects.history(project.id).map((h) => h.note)).toContain('Site modifié');
    // Revenu à l'état du projet : plus rien à enregistrer.
    const now = await get(project.id);
    store.keepDraft(now, newSite('x'));
    store.keepDraft(now, newSite('Zoé'));
    expect(kept.size).toBe(0);
  });

  it('une version arrivée d’ailleurs n’est jamais écrasée, ni aucun brouillon d’ici', async () => {
    const project = await create();
    store.keepDraft(project, newSite('Ici 1'));
    await d.forge.core().projects.update(project.id, { content: { ...project.content, site: newSite('Ailleurs 1') } }, { note: 'Reçu' });
    // Quitter à ce moment-là n'enregistre pas par-dessus.
    await store.saveSite(project.id);
    expect(title(store.savedSite(await get(project.id)))).toBe('Ailleurs 1');
    let open = store.openSite(await get(project.id));
    expect([title(open.site), title(open.aside)]).toEqual(['Ailleurs 1', 'Ici 1']);
    // On continue sans répondre, et cela arrive une deuxième fois.
    const second = await get(project.id);
    store.keepDraft(second, newSite('Ici 2'));
    await d.forge.core().projects.update(project.id, { content: { ...second.content, site: newSite('Ailleurs 2') } }, { note: 'Reçu' });
    open = store.openSite(await get(project.id));
    expect([title(open.site), title(open.aside)]).toEqual(['Ailleurs 2', 'Ici 2']);
    expect(title(store.dropAside(project.id))).toBe('Ici 1');
    expect(store.dropAside(project.id)).toBeUndefined();
    expect(kept.size).toBe(0);
  });

  /** Un site et son brouillon comme les écrivait Forge avant les pages (15-3a), avec les états qu'elle leur donnait. */
  const before = (site: Site) => ({ format: 1, theme: site.theme, blocks: site.pages[0]!.blocks });
  const oldMark = (value: unknown) => {
    const text = JSON.stringify(value);
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
    return `${(h >>> 0).toString(36)}-${text.length}`;
  };

  it('un site d’avant les pages s’ouvre tel quel, et son brouillon commencé avant la mise à jour continue', async () => {
    const project = await create();
    const old = before(newSite('Salon', 'portfolio'));
    const saved = await d.forge.core().projects.update(project.id, { content: { ...project.content, site: old } }, { note: 'Site modifié' });
    // Rien en cours : le site s'ouvre, rien n'est demandé, rien n'est enregistré.
    expect(store.openSite(saved)).toEqual({ site: newSite('Salon', 'portfolio'), aside: undefined });
    await store.saveSite(project.id);
    expect((await get(project.id)).version).toBe(saved.version);
    // Un brouillon laissé par l'ancienne version.
    kept.set(store.SITE_NOTE + project.id, JSON.stringify({ site: before(newSite('Écrit avant', 'portfolio')), from: oldMark(old) }));
    const open = store.openSite(await get(project.id));
    expect([title(open.site), open.aside]).toEqual(['Écrit avant', undefined]);
    // On continue, on ajoute une page, on quitte : tout est dans le projet.
    store.keepDraft(await get(project.id), addPage(open.site, 'gallery')!.site);
    const next = store.savedSite((await store.saveSite(project.id))!)!;
    expect([title(next), next.pages.map((p) => p.name)]).toEqual(['Écrit avant', ['Accueil', 'Galerie']]);
    expect(kept.size).toBe(0);
  });

  it('un site fait par une version plus récente n’est ni ouvert, ni remplacé', async () => {
    const project = await create();
    expect(store.isNewer(project)).toBe(false);
    const saved = await d.forge.core().projects.update(project.id, { content: { ...project.content, site: { format: 3, pages: [] } } }, { note: 'Reçu' });
    expect(store.isNewer(saved)).toBe(true);
    expect(store.currentSite(saved)).toBeUndefined();
  });

  it('un stockage plein est dit, pas caché ; un brouillon abîmé ne bloque pas', async () => {
    const project = await create();
    vi.stubGlobal('localStorage', { getItem: () => '{"site":', setItem: () => { throw new Error('plein'); }, removeItem: () => {} });
    expect(store.keepDraft(project, newSite('x'))).toBe(false);
    expect(title(store.openSite(project).site)).toBe('Salon');
  });

  it('les photos retirées partent, sauf si une version où l’on peut revenir les montre', async () => {
    const project = await create();
    const image = { type: 'image/webp', bytes: new Uint8Array([1]) };
    for (const n of [1, 2, 3]) await store.putPhoto(project.id, PHOTO(n).id, image);
    await store.putPhoto('prj_autre', PHOTO(9).id, image);
    const site = newSite('x', 'portfolio');
    await store.putPhoto(project.id, PHOTO(4).id, image);
    // La quatrième n'est dans aucune page : c'est l'image du lien partagé.
    store.keepDraft(project, setSharePhoto(addPhotos(site, 'b2', [PHOTO(1), PHOTO(2)]), PHOTO(4)));
    await store.saveSite(project.id);
    // La troisième n'a jamais servi dans un site enregistré.
    expect(await store.photosHere(project.id)).toEqual(new Set([PHOTO(1).id, PHOTO(2).id, PHOTO(4).id]));
    const now = await get(project.id);
    store.keepDraft(now, changePhoto(store.savedSite(now)!, 'b2', 0, () => undefined));
    await store.saveSite(project.id);
    // La première n'est plus dans le site, mais la version d'avant la montre : elle reste.
    expect(await store.photosHere(project.id)).toEqual(new Set([PHOTO(1).id, PHOTO(2).id, PHOTO(4).id]));
    await store.removeSite(project.id);
    expect((await store.photosHere(project.id)).size).toBe(0);
    expect((await store.photosHere('prj_autre')).size).toBe(1);
  });

  it('l’archive portable du projet contient le site', async () => {
    const project = await create();
    store.keepDraft(project, newSite('Léa'));
    const saved = (await store.saveSite(project.id))!;
    const file = d.forge.builder().scaffold(saved).find((f) => f.path === 'pages/site.json');
    expect(title(JSON.parse(file!.content) as Site)).toBe('Léa');
    expect(d.forge.builder().scaffold(project).some((f) => f.path === 'pages/site.json')).toBe(false);
  });
});

describe('publier', () => {
  const site = addPhotos(setText(newSite('Léa', 'portfolio'), 'b1.subtitle', 'Coiffure'), 'b2', [PHOTO(1), PHOTO(2), PHOTO(1)]);
  const find = async (id: string) => ({ type: id.startsWith('1') ? 'image/webp' : 'image/jpeg', bytes: new Uint8Array([Number(id[0])]) });

  it('une page seule porte ses photos ; un .zip les range à côté, chacune une fois', async () => {
    const page = new TextDecoder().decode(await siteInOneFile(site, 'Léa', find));
    expect(page.match(/src="data:image\/(webp|jpeg);base64,[^"]+"/g)).toHaveLength(3);
    const files = readZip(await siteZip(site, 'Léa', find), { maxEntries: 10, maxTotalBytes: 1e6, maxPathChars: 100 });
    expect(files.map((f) => f.path)).toEqual(['index.html', 'photos/photo-1.webp', 'photos/photo-2.jpg']);
    const index = new TextDecoder().decode(files[0]!.bytes);
    expect([...index.matchAll(/<img[^>]* src="([^"]+)"/g)].map((m) => m[1])).toEqual(['photos/photo-1.webp', 'photos/photo-2.jpg', 'photos/photo-1.webp']);
  });

  const names = async (s: Site, draw?: Parameters<typeof siteZip>[3]) => readZip(await siteZip(s, 'Léa', find, draw), { maxEntries: 20, maxTotalBytes: 1e6, maxPathChars: 100 });
  const drawn = async (_: Site, __: string, photo: unknown) => new Uint8Array([photo ? (photo as { bytes: Uint8Array }).bytes[0]! : 0]);

  it('un fichier par page publiée ; toutes ensemble dans un seul fichier', async () => {
    const many = addPhotos(addPage(addPage(site, 'gallery')!.site, 'services')!.site, 'b6', [PHOTO(2), PHOTO(3)]);
    const files = await names(many);
    expect(files.map((f) => f.path)).toEqual(['index.html', 'galerie.html', 'photos/photo-1.webp', 'photos/photo-2.jpg', 'photos/photo-3.jpg']);
    const gallery = new TextDecoder().decode(files[1]!.bytes);
    expect([...gallery.matchAll(/<img[^>]* src="([^"]+)"/g)].map((m) => m[1])).toEqual(['photos/photo-2.jpg', 'photos/photo-3.jpg']);
    const one = new TextDecoder().decode(await siteInOneFile(many, 'Léa', find));
    expect(one.match(/<div class="page"/g)).toHaveLength(2);
    expect(one.match(/src="data:image/g)).toHaveLength(5);
  });

  it('l’image du lien partagé part avec l’adresse du site, sous un nom qui change avec elle', async () => {
    const online = setText(site, 'site.address', 'chez-lea.fr');
    const at = async (s: Site) => {
      const files = await names(s, drawn);
      const image = files.find((f) => f.path.startsWith('partage-'));
      expect(new TextDecoder().decode(files[0]!.bytes)).toContain(`<meta property="og:image" content="https://chez-lea.fr/${image?.path}">`);
      return { path: image!.path, from: image!.bytes[0], all: files.length };
    };
    const first = await at(online);
    expect(first).toEqual({ path: expect.stringMatching(/^partage-[0-9a-f]{8}\.jpg$/), from: 1, all: 4 });
    // Une image choisie, que nulle page ne montre : seule sa version recadrée part.
    const own = await at(setSharePhoto(online, PHOTO(7)));
    expect(own).toMatchObject({ from: 7, all: 4 });
    expect(own.path).not.toBe(first.path);
    // Aucune photo : Forge la dessine.
    expect((await at(setText(newSite('Léa'), 'site.address', 'chez-lea.fr'))).from).toBe(0);
    // Sans adresse, elle ne servirait à rien.
    expect((await names(setSharePhoto(site, PHOTO(7)), drawn)).map((f) => f.path)).toEqual(['index.html', 'photos/photo-1.webp', 'photos/photo-2.jpg']);
  });

  it('un site ne part jamais avec un trou, ni avec un fichier qui n’est pas une photo', async () => {
    await expect(siteZip(site, 'Léa', async () => undefined)).rejects.toThrow('n’est pas sur cet appareil');
    await expect(siteInOneFile(site, 'Léa', async () => ({ type: 'text/html', bytes: new Uint8Array() }))).rejects.toThrow('n’est pas sur cet appareil');
  });

  it('dit quand le site est trop lourd', async () => {
    const heavy = { type: 'image/webp', bytes: new Uint8Array(33 * 1024 * 1024) };
    await expect(siteZip(site, 'Léa', async () => heavy)).rejects.toThrow('trop lourd');
  });
});

describe('petits calculs', () => {
  it('une photo est réduite sans être déformée, et jamais agrandie', () => {
    expect(fitPhoto(4000, 3000)).toEqual({ w: 1600, h: 1200 });
    expect(fitPhoto(3000, 4000)).toEqual({ w: 1200, h: 1600 });
    expect(fitPhoto(800, 600)).toEqual({ w: 800, h: 600 });
    expect(fitPhoto(20_000, 3)).toEqual({ w: 1600, h: 1 });
  });

  it('coupe un texte entre les mots, ou dit qu’il ne tient pas', () => {
    const size = (line: string) => line.length;
    expect(wrapWords('un  deux trois', 8, 3, size)).toEqual(['un deux', 'trois']);
    expect(wrapWords('un deux trois', 8, 1, size)).toBeUndefined();
    expect(wrapWords('anticonstitutionnellement', 8, 3, size)).toBeUndefined();
    expect(wrapWords('', 8, 3, size)).toEqual([]);
  });

  it('lit ce qui est écrit, comme chaque navigateur le range', () => {
    const t = (nodeValue: string) => ({ nodeType: 3, nodeName: '#text', nodeValue, childNodes: [] });
    const e = (nodeName: string, ...childNodes: unknown[]) => ({ nodeType: 1, nodeName, childNodes });
    const read = (...nodes: unknown[]) => textOf(e('P', ...nodes) as unknown as Node);
    expect(read(t('Un'), t('\n'), t('deux'))).toBe('Un\ndeux');
    expect(read(t('Un'), e('BR'), t('deux'))).toBe('Un\ndeux');
    expect(read(t('Un'), e('DIV', t('deux')), e('DIV', t('trois')))).toBe('Un\ndeux\ntrois');
    expect(read(e('SPAN', t('Un')), t(' et '), e('B', t('deux')))).toBe('Un et deux');
  });
});
