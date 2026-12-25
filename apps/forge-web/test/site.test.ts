import { addPhotos, changePhoto, newSite, setText, type Site, type SitePhoto } from '@eco/site';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readZip } from '../../../packages/engine/src/zip.ts';
import { device, type Device } from '../../../tests/integration/device.ts';
import { record, redo, start, TYPING_PAUSE_MS, undo, type History } from '../src/views/site/history.ts';
import { fitPhoto } from '../src/views/site/photo.ts';
import { siteInOnePage, siteZip } from '../src/views/site/publish.ts';
import { textOf } from '../src/views/site/SiteFrame.tsx';
import * as store from '../src/views/site/store.ts';

const here = vi.hoisted(() => ({ forge: undefined as unknown }));
vi.mock('../src/forge.ts', () => ({ forge: { core: () => (here.forge as Device['forge']).core() } }));

const PHOTO = (n: number): SitePhoto => ({ id: String(n).repeat(32), w: 800, h: 600, alt: `Photo ${n}` });
const title = (site: Site | undefined) => (site?.blocks[0] as { title?: string } | undefined)?.title;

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
    expect(site.blocks.map((b) => b.kind)).toEqual(['banner', 'photos', 'text', 'contact']);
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
    store.keepDraft(project, addPhotos(site, 'b2', [PHOTO(1), PHOTO(2)]));
    await store.saveSite(project.id);
    // La troisième n'a jamais servi dans un site enregistré.
    expect(await store.photosHere(project.id)).toEqual(new Set([PHOTO(1).id, PHOTO(2).id]));
    const now = await get(project.id);
    store.keepDraft(now, changePhoto(store.savedSite(now)!, 'b2', 0, () => undefined));
    await store.saveSite(project.id);
    // La première n'est plus dans le site, mais la version d'avant la montre : elle reste.
    expect(await store.photosHere(project.id)).toEqual(new Set([PHOTO(1).id, PHOTO(2).id]));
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
    const page = new TextDecoder().decode(await siteInOnePage(site, 'Léa', find));
    expect(page.match(/src="data:image\/(webp|jpeg);base64,[^"]+"/g)).toHaveLength(3);
    const files = readZip(await siteZip(site, 'Léa', find), { maxEntries: 10, maxTotalBytes: 1e6, maxPathChars: 100 });
    expect(files.map((f) => f.path)).toEqual(['index.html', 'photos/photo-1.webp', 'photos/photo-2.jpg']);
    const index = new TextDecoder().decode(files[0]!.bytes);
    expect([...index.matchAll(/<img[^>]* src="([^"]+)"/g)].map((m) => m[1])).toEqual(['photos/photo-1.webp', 'photos/photo-2.jpg', 'photos/photo-1.webp']);
  });

  it('un site ne part jamais avec un trou, ni avec un fichier qui n’est pas une photo', async () => {
    await expect(siteZip(site, 'Léa', async () => undefined)).rejects.toThrow('n’est pas sur cet appareil');
    await expect(siteInOnePage(site, 'Léa', async () => ({ type: 'text/html', bytes: new Uint8Array() }))).rejects.toThrow('n’est pas sur cet appareil');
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
