import { describe, expect, it } from 'vitest';
import {
  addBlock, addItem, addPage, addPhotos, allBlocks, BLOCK_KINDS, changePhoto, checkSite, copyBlock, describePhoto, findBlock, hasLines, isEmptyBlock, isNewerSite, mailLink, moveBlock, movePage, movePhoto, newSite,
  PAGE_KINDS, pageFile, pageName, pageOf, phoneLink, photoRoom, readSite, removeBlock, removeItem, removePage, routeLink, sendBlock, setButton, setFoot, setSharePhoto, setText, setTheme, setWhole, sharePhoto, shownPages,
  shownPhotos, siteAddress, SITE_LIMITS, sitePhotos, type PageKind, type Site, type SiteBlock, type SitePhoto,
} from '../src/index.ts';

const photo = (n: number, alt = ''): SitePhoto => ({ id: n.toString(16).padStart(32, '0'), w: 1600, h: 1200, alt });
const block = <K extends SiteBlock['kind']>(site: Site, kind: K) => allBlocks(site).find((b) => b.kind === kind) as Extract<SiteBlock, { kind: K }>;
const kinds = (site: Site, page = 0) => site.pages[page]!.blocks.map((b) => b.kind).join(' ');

describe('Un site neuf', () => {
  it('a le nom du projet, et des blocs selon le genre de site', () => {
    const site = newSite('Chez Léa', 'showcase');
    expect(kinds(site)).toBe('banner text services photos hours contact');
    expect(block(site, 'banner').title).toBe('Chez Léa');
    expect(kinds(newSite('Léa', 'portfolio'))).toBe('banner photos text contact');
    expect(block(newSite('Léa', 'shop'), 'services').title).toBe('Mes produits');
  });

  it('un genre inconnu, ou piégé, donne la vitrine', () => {
    for (const kind of [undefined, 'autre', 'constructor', '__proto__']) expect(kinds(newSite('x', kind))).toBe('banner text services photos hours contact');
  });

  it('n’a rien d’inventé à publier : seule la bannière est remplie', () => {
    expect(allBlocks(newSite('Chez Léa')).filter((b) => !isEmptyBlock(b)).map((b) => b.kind)).toEqual(['banner']);
  });

  it('se relit tel quel, quel que soit son genre', () => {
    for (const kind of ['showcase', 'portfolio', 'shop', 'blog', 'docs']) {
      const site = newSite('Chez Léa', kind);
      expect(readSite(JSON.parse(JSON.stringify(site)))).toEqual(site);
    }
  });
});

describe('Écrire dans le site', () => {
  const site = newSite('Chez Léa');
  it('change un texte, et laisse l’ancien site intact (pour annuler)', () => {
    const next = setText(site, 'b1.title', 'Chez Zoé');
    expect(block(next, 'banner').title).toBe('Chez Zoé');
    expect(block(site, 'banner').title).toBe('Chez Léa');
  });

  it('change une ligne d’un bloc', () => {
    const next = setText(site, 'b3.items.1.price', '35 €');
    expect(block(next, 'services').items.map((i) => i.price)).toEqual(['', '35 €', '']);
  });

  it('rend le même site quand rien ne change, ou que ce texte n’existe pas', () => {
    for (const [path, value] of [
      ['b1.title', 'Chez Léa'],
      ['b9.title', 'x'],
      ['b1.id', 'b7'],
      ['b1.kind', 'text'],
      ['b1.constructor', 'x'],
      ['b1.__proto__', 'x'],
      ['b3.items', 'x'],
      ['b3.items.9.name', 'x'],
      ['b3.items.__proto__.name', 'x'],
      ['b3.items.0.__proto__', 'x'],
      ['b4.photos.0.alt', 'x'],
    ] as const)
      expect(setText(site, path, value), path).toBe(site);
  });

  it('garde les retours à la ligne là où ils ont un sens, et coupe ce qui est trop long', () => {
    expect(hasLines(site, 'b2.body')).toBe(true);
    expect(hasLines(site, 'b1.title')).toBe(false);
    expect(block(setText(site, 'b2.body', 'un\r\ndeux\u0000'), 'text').body).toBe('un\ndeux');
    expect(block(setText(site, 'b1.title', 'un\n deux'), 'banner').title).toBe('un deux');
    expect([...block(setText(site, 'b1.title', '🌻'.repeat(500)), 'banner').title]).toHaveLength(120);
  });
});

describe('Les blocs', () => {
  const site = newSite('Chez Léa');
  it('s’ajoutent après celui qui est choisi, avec un numéro jamais utilisé', () => {
    const added = addBlock(site, 'p1', 'text', 'b1')!;
    expect(added.id).toBe('b7');
    expect(kinds(added.site)).toBe('banner text text services photos hours contact');
    for (const { kind } of BLOCK_KINDS) expect(allBlocks(readSite(addBlock(site, 'p1', kind)!.site)!).at(-1)!.kind).toBe(kind);
  });

  it('se déplacent, se copient et se retirent', () => {
    expect(kinds(moveBlock(site, 'b6', 1))).toBe('banner contact text services photos hours');
    expect(kinds(moveBlock(site, 'b1', 5))).toBe('text services photos hours contact banner');
    expect(moveBlock(site, 'b1', -1)).toBe(site);
    expect(moveBlock(site, 'b6', 6)).toBe(site);
    const copy = copyBlock(setText(site, 'b2.body', 'Bonjour'), 'b2')!;
    expect(allBlocks(copy.site).map((b) => b.id)).toEqual(['b1', 'b2', 'b7', 'b3', 'b4', 'b5', 'b6']);
    expect(allBlocks(copy.site)[2]).toMatchObject({ kind: 'text', body: 'Bonjour' });
    expect(kinds(removeBlock(site, 'b3'))).toBe('banner text photos hours contact');
  });

  it('ne dépassent pas leur nombre', () => {
    let full = site;
    for (let next = addBlock(full, 'p1', 'text'); next; next = addBlock(full, 'p1', 'text')) full = next.site;
    expect(allBlocks(full)).toHaveLength(SITE_LIMITS.blocks);
    expect(copyBlock(full, 'b2')).toBeUndefined();
  });

  it('ont des lignes que l’on ajoute et retire', () => {
    expect(block(addItem(site, 'b3'), 'services').items).toHaveLength(4);
    expect(block(removeItem(site, 'b5', 6), 'hours').items.at(-1)!.day).toBe('Samedi');
    let many = site;
    for (let i = 0; i < 60; i++) many = addItem(many, 'b3');
    expect(block(many, 'services').items).toHaveLength(SITE_LIMITS.items);
    expect(addItem(site, 'b2')).toEqual(site);
  });

  it('changent de thème', () => {
    expect(setTheme(site, 'nuit').theme).toBe('nuit');
    expect(setTheme(site, 'clair')).toBe(site);
  });
});

describe('Les photos', () => {
  const site = newSite('Chez Léa');
  it('se rangent à la suite dans « Photos », et remplacent celle d’une bannière', () => {
    const shots = addPhotos(site, 'b4', [photo(1), photo(2), photo(3)]);
    expect(block(shots, 'photos').photos).toHaveLength(3);
    const banner = addPhotos(addPhotos(shots, 'b1', [photo(4)]), 'b1', [photo(5), photo(6)]);
    expect(block(banner, 'banner').photo).toEqual(photo(5));
    expect(sitePhotos(banner).map((p) => p.id)).toEqual([5, 1, 2, 3].map((n) => photo(n).id));
    expect(addPhotos(site, 'b3', [photo(1)])).toBe(site);
  });

  it('se décrivent, se déplacent et se retirent', () => {
    const shots = addPhotos(site, 'b4', [photo(1), photo(2), photo(3)]);
    expect(block(describePhoto(shots, 'b4', 1, 'Un\nchat'), 'photos').photos[1]!.alt).toBe('Un chat');
    expect(block(movePhoto(shots, 'b4', 2, 0), 'photos').photos.map((p) => p.id)).toEqual([3, 1, 2].map((n) => photo(n).id));
    expect(block(changePhoto(shots, 'b4', 0, () => undefined), 'photos').photos).toHaveLength(2);
    const banner = changePhoto(addPhotos(site, 'b1', [photo(1)]), 'b1', 0, () => undefined);
    expect(banner).toEqual(site);
  });

  it('ne dépassent pas leur nombre, par bloc et en tout', () => {
    const lot = (from: number) => Array.from({ length: 60 }, (_, i) => photo(from + i));
    let full = addPhotos(site, 'b4', lot(1));
    expect(sitePhotos(full)).toHaveLength(SITE_LIMITS.photosPerBlock);
    expect(photoRoom(full, 'b4')).toBe(0);
    for (const from of [100, 200, 300]) {
      const added = addBlock(full, 'p1', 'photos')!;
      full = addPhotos(added.site, added.id, lot(from));
    }
    expect(sitePhotos(full)).toHaveLength(SITE_LIMITS.photos);
    expect(photoRoom(full, 'b1')).toBe(0);
    expect(copyBlock(full, 'b4')).toBeUndefined();
    expect(readSite(full)).toEqual(full);
  });
});

describe('Relire un site venu d’ailleurs', () => {
  it('refuse ce qui n’en est pas un', () => {
    for (const bad of [undefined, null, 'x', 3, [], {}, { format: 2, theme: 'clair', blocks: [] }, { format: 1, theme: 'clair' }, { format: 3, theme: 'clair', pages: [] }]) expect(readSite(bad)).toBeUndefined();
  });

  it('retire ce qu’il ne connaît pas, et garde le reste', () => {
    const read = readSite({
      format: 1,
      theme: 'inconnu',
      piege: true,
      blocks: [
        { id: 'b1', kind: 'banner', title: 'Ok', subtitle: 3, photo: { id: 'javascript:alert(1)', w: 10, h: 10 }, onclick: 'x' },
        { id: 'b1', kind: 'text', title: 'en double' },
        { id: 'b2"><script>', kind: 'text' },
        { id: 'b3', kind: 'iframe', src: 'https://exemple.fr' },
        { id: 'b4', kind: 'photos', photos: [photo(1), { id: photo(2).id, w: -1, h: 5 }, 'x', null] },
        { id: 'b5', kind: 'services', items: [{ name: 'Coupe', price: 20 }, 'x'] },
        null,
      ],
    });
    const blocks = [
      { id: 'b1', kind: 'banner', title: 'Ok', subtitle: '', button: '' },
      { id: 'b4', kind: 'photos', title: '', photos: [photo(1)] },
      { id: 'b5', kind: 'services', title: '', items: [{ name: 'Coupe', detail: '', price: '' }] },
    ];
    // Un site d'une page (15-3a) devient l'accueil, sans rien perdre.
    expect(read).toEqual({ format: 2, theme: 'clair', name: '', about: '', address: '', pages: [{ id: 'p1', name: 'Accueil', blocks }] });
  });

  it('de même pour ses pages', () => {
    const text = (id: string) => ({ id, kind: 'text', title: '', body: 'x' });
    const read = readSite({
      format: 2,
      theme: 'nuit',
      name: 'Léa\n',
      about: 4,
      address: 'x'.repeat(900),
      photo: { id: '../secret', w: 1, h: 1 },
      pages: [
        { id: 'p1', name: 'Accueil', foot: true, blocks: [{ id: 'b1', kind: 'banner', title: 'Léa', button: 'Voir', to: 'p9' }, { id: 'b2', kind: 'banner', title: '', button: 'Voir', to: 'p3' }] },
        { id: 'p1', name: 'En double', blocks: [text('b8')] },
        { id: 'site', name: 'Piège', blocks: [] },
        { id: 'p3', name: 'Galerie', foot: 'oui', blocks: [text('b2'), text('b3'), { id: 'b4', kind: 'photos', photos: [], whole: 'oui' }] },
        { id: 'p4', name: 7 },
        'x',
      ],
    })!;
    expect(read).toEqual({
      format: 2,
      theme: 'nuit',
      name: 'Léa ',
      about: '',
      address: 'x'.repeat(200),
      pages: [
        { id: 'p1', name: 'Accueil', blocks: [{ id: 'b1', kind: 'banner', title: 'Léa', subtitle: '', button: 'Voir' }, { id: 'b2', kind: 'banner', title: '', subtitle: '', button: 'Voir', to: 'p3' }] },
        { id: 'p3', name: 'Galerie', blocks: [text('b3'), { id: 'b4', kind: 'photos', title: '', photos: [] }] },
        { id: 'p4', name: '', blocks: [] },
      ],
    });
    expect(readSite(read)).toEqual(read);
    expect(readSite({ format: 2, theme: 'clair', pages: [] })!.pages).toEqual([{ id: 'p1', name: 'Accueil', blocks: [] }]);
  });

  it('un site d’une version plus récente se reconnaît : on ne le remplace pas par un site vide', () => {
    expect(isNewerSite({ format: 3 })).toBe(true);
    for (const known of [undefined, {}, { format: 1 }, newSite('x'), { format: 'x' }]) expect(isNewerSite(known)).toBe(false);
  });
});

describe('Les pages', () => {
  const site = newSite('Chez Léa');
  const add = (from: Site, ...kinds: PageKind[]) => kinds.reduce((s, k) => addPage(s, k)!.site, from);
  const names = (s: Site) => s.pages.map((p) => p.name);

  it('chaque sorte de page s’ajoute à la suite, avec sa bannière, et se relit telle quelle', () => {
    for (const { kind, name, foot } of PAGE_KINDS) {
      const { site: next, id } = addPage(site, kind)!;
      const page = next.pages.at(-1)!;
      expect([id, page.id, page.name, page.foot]).toEqual(['p2', 'p2', name, foot]);
      expect(page.blocks[0]).toMatchObject({ id: 'b7', kind: 'banner', title: name, button: '' });
      expect(new Set(allBlocks(next).map((b) => b.id)).size).toBe(allBlocks(next).length);
      expect(readSite(JSON.parse(JSON.stringify(next)))).toEqual(next);
      // La page d'avant est le même objet : comparer deux états dit ce qui a changé.
      expect(next.pages[0]).toBe(site.pages[0]);
    }
  });

  it('un nom déjà pris reçoit un numéro, et le site a un nombre de pages limité', () => {
    expect(names(add(site, 'gallery', 'gallery', 'gallery'))).toEqual(['Accueil', 'Galerie', 'Galerie 2', 'Galerie 3']);
    let full = site;
    for (let next = addPage(full, 'blank'); next; next = addPage(full, 'blank')) full = next.site;
    expect(full.pages).toHaveLength(SITE_LIMITS.pages);
  });

  it('se renomment, se rangent et se retirent ; la première est toujours l’accueil', () => {
    let s = add(site, 'gallery', 'legal');
    s = setText(s, 'p2.name', ' Mes\nphotos ');
    expect(s.pages[1]!.name).toBe(' Mes photos ');
    expect(setText(s, 'p2.id', 'x')).toBe(s);
    expect(setText(s, 'p2.blocks', 'x')).toBe(s);
    expect(setText(s, 'site.theme', 'x')).toBe(s);
    expect(setText(s, 'site.pages', 'x')).toBe(s);
    s = movePage(s, 'p3', 0);
    expect(s.pages.map((p) => [p.id, p.foot])).toEqual([['p3', undefined], ['p1', undefined], ['p2', undefined]]);
    expect(movePage(s, 'p3', 3)).toBe(s);
    expect(setFoot(s, 'p3', true)).toBe(s);
    expect(setFoot(s, 'p2', true).pages[2]!.foot).toBe(true);
    expect(setFoot(setFoot(s, 'p2', true), 'p2', false)).toEqual(s);
    expect(removePage(removePage(s, 'p3'), 'p1').pages.map((p) => p.id)).toEqual(['p2']);
    expect(removePage(site, 'p1')).toBe(site);
    expect(removePage(site, 'p7')).toBe(site);
  });

  it('un bloc ne quitte sa page que si on l’envoie sur une autre', () => {
    const s = add(site, 'contact');
    expect(moveBlock(s, 'b6', 6)).toBe(s);
    const sent = sendBlock(setText(s, 'b6.phone', '514 555-1234'), 'b6', 'p2')!;
    expect([kinds(sent), kinds(sent, 1)]).toEqual(['banner text services photos hours', 'banner contact hours contact']);
    expect(pageOf(sent, 'b6')!.id).toBe('p2');
    expect(findBlock(sent, 'b6')).toMatchObject({ phone: '514 555-1234' });
    for (const [id, page] of [['b6', 'p2'], ['b6', 'p9'], ['b99', 'p1']] as const) expect(sendBlock(sent, id, page)).toBeUndefined();
  });

  it('retirer une page rend au bloc Contact les boutons qui y menaient', () => {
    const s = setButton(add(site, 'gallery'), 'b1', 'p2');
    expect(block(s, 'banner').to).toBe('p2');
    expect(removePage(s, 'p2')).toEqual(site);
    expect(setButton(s, 'b1', undefined)).toEqual(add(site, 'gallery'));
    expect(setButton(s, 'b2', 'p2')).toEqual(s);
  });

  it('n’ont jamais la même adresse, et toujours une adresse que tout accepte', () => {
    let s = add(site, 'blank', 'blank', 'blank', 'blank', 'blank', 'blank', 'blank', 'blank');
    for (const [i, name] of ['À propos de Léa & Cie !', 'a propos de lea cie', 'Index', '日本語', '', 'CON', 'Œuvres 2026', '../../secret'].entries()) s = setText(s, `p${i + 2}.name`, name);
    expect(s.pages.map((p) => pageFile(s, p.id))).toEqual(['index.html', 'a-propos-de-lea-cie.html', 'a-propos-de-lea-cie-2.html', 'index-2.html', 'page-5.html', 'page-6.html', 'page-con.html', 'oeuvres-2026.html', 'secret.html']);
    expect(pageName(s, s.pages[5]!)).toBe('Page 6');
  });

  it('une page qui n’a que sa bannière n’est pas publiée, ni ses photos', () => {
    let s = addPhotos(add(site, 'gallery'), 'b7', [photo(1)]);
    expect(shownPages(s).map((p) => p.id)).toEqual(['p1']);
    expect(shownPhotos(s)).toEqual([]);
    s = addPhotos(s, 'b8', [photo(2)]);
    expect(shownPages(s).map((p) => p.id)).toEqual(['p1', 'p2']);
    expect(shownPhotos(s)).toEqual([photo(1), photo(2)]);
  });

  it('les photos se montrent entières ou en vignettes', () => {
    const s = setWhole(site, 'b4', true);
    expect(block(s, 'photos').whole).toBe(true);
    expect(readSite(s)).toEqual(s);
    expect(setWhole(s, 'b4', false)).toEqual(site);
    expect(setWhole(site, 'b2', true)).toEqual(site);
  });
});

describe('Le lien partagé', () => {
  it('son image : celle qu’on choisit, sinon la bannière, sinon la première photo', () => {
    let s = newSite('Léa');
    expect(sharePhoto(s)).toBeUndefined();
    s = addPhotos(s, 'b4', [photo(1)]);
    expect(sharePhoto(s)).toEqual(photo(1));
    s = addPhotos(s, 'b1', [photo(2)]);
    expect(sharePhoto(s)).toEqual(photo(2));
    const own = setSharePhoto(s, photo(3));
    expect(sharePhoto(own)).toEqual(photo(3));
    // Elle est gardée avec les autres, mais ne prend la place d'aucune, et ne part que si elle peut servir.
    expect(sitePhotos(own)).toHaveLength(3);
    expect(photoRoom(own, 'b4')).toBe(photoRoom(s, 'b4'));
    expect(shownPhotos(own)).toHaveLength(2);
    expect(shownPhotos(setText(own, 'site.address', 'lea.fr'))).toHaveLength(3);
    expect(readSite(own)).toEqual(own);
    expect(setSharePhoto(own, undefined)).toEqual(s);
  });

  it.each([
    ['https://salon-lea.fr', 'https://salon-lea.fr/'],
    ['  salon-lea.netlify.app ', 'https://salon-lea.netlify.app/'],
    ['http://exemple.fr/lea', 'http://exemple.fr/lea/'],
    ['https://exemple.fr/lea/galerie.html?x=1#contact', 'https://exemple.fr/lea/'],
    ['https://lea.github.io/index.html', 'https://lea.github.io/'],
    ['exemple.fr:8080', 'https://exemple.fr:8080/'],
    ['', undefined],
    ['mon site', undefined],
    ['salon', undefined],
    ['localhost', undefined],
    ['127.0.0.1', undefined],
    ['javascript:alert(1)', undefined],
    ['ftp://exemple.fr', undefined],
    ['https://lea:secret@exemple.fr', undefined],
  ])('l’adresse « %s »', (text, address) => expect(siteAddress(text)).toBe(address));
});

describe('Les boutons du bloc Contact', () => {
  it.each([
    ['06 12 34 56 78', 'tel:0612345678'],
    ['+33 (0)6 12 34 56 78', 'tel:+33612345678'],
    ['(514) 555-1234', 'tel:5145551234'],
    ['514 555-1234, poste 12', 'tel:5145551234'],
    ['06\u202f12\u00a034 56 78', 'tel:0612345678'],
    ['demande Léa', undefined],
    ['1', undefined],
    ['javascript:alert(1)', undefined],
  ])('téléphone : %s', (text, link) => expect(phoneLink(text)).toBe(link));

  it.each([
    [' lea@exemple.fr ', 'mailto:lea@exemple.fr'],
    ['lea+site@mon.exemple.org', 'mailto:lea%2Bsite@mon.exemple.org'],
    ['lea@exemple', undefined],
    ['lea at exemple.fr', undefined],
    ['a@b.fr?bcc=c@d.fr', undefined],
  ])('e-mail : %s', (text, link) => expect(mailLink(text)).toBe(link));

  it('itinéraire : l’adresse entière, protégée', () => {
    expect(routeLink('3 rue de l’Église & fils, Lyon')).toBe('https://www.google.com/maps/dir/?api=1&destination=3%20rue%20de%20l%E2%80%99%C3%89glise%20%26%20fils%2C%20Lyon');
    expect(routeLink('  ')).toBeUndefined();
  });
});

describe('Avant de publier', () => {
  const texts = (site: Site, here?: (id: string) => boolean) => checkSite(site, here).map((r) => `${r.level} ${r.text}`);

  it('un site neuf : la page n’a que sa bannière, et les blocs vides sont dits', () => {
    const said = texts(newSite('Chez Léa'));
    expect(said[0]).toMatch(/^warn Il n’y a que la bannière/);
    expect(said).toContain('info Le bloc « Horaires » est vide : il ne sera pas publié.');
    expect(said.some((t) => t.startsWith('stop'))).toBe(false);
  });

  it('rien du tout, ou une photo absente de l’appareil : rien ne part', () => {
    expect(texts(setText(newSite('x'), 'b1.title', ''))[0]).toMatch(/^stop La page est encore vide/);
    const site = addPhotos(setText(newSite('x'), 'b2.body', 'Bonjour'), 'b4', [photo(1, 'Un chat'), photo(2, 'Un chien')]);
    expect(texts(site, (id) => id === photo(1).id)[0]).toBe('stop Photos : une photo n’est pas sur cet appareil. Redonne-la, ou retire-la.');
    expect(texts(site).some((t) => t.startsWith('stop'))).toBe(false);
  });

  it('un numéro, une adresse ou un bouton qui ne marcheront pas sont dits', () => {
    let site = setText(setText(newSite('Léa'), 'b6.phone', 'chez moi'), 'b6.email', 'lea@exemple');
    expect(texts(site).filter((t) => /ne ressemble pas/.test(t))).toHaveLength(2);
    expect(texts(site).join()).not.toMatch(/mène au bloc Contact/);
    site = removeBlock(site, 'b6');
    expect(texts(site).join()).toMatch(/« Me contacter » mène au bloc Contact/);
  });

  it('plusieurs pages : chacune est nommée, et ce qui ne se publiera pas est dit', () => {
    let s = setText(newSite('Léa'), 'b2.body', 'Bonjour');
    s = addPage(addPage(s, 'gallery')!.site, 'gallery')!.site;
    expect(texts(s)).toContain('warn La page « Galerie » n’a encore rien à montrer : elle ne sera pas publiée, ni dans le menu.');
    // Une photo absente d'une page qui ne part pas n'arrête rien ; d'une page qui part, si.
    const missing = addPhotos(s, 'b7', [photo(1, 'x')]);
    expect(texts(missing, () => false).some((t) => t.startsWith('stop'))).toBe(false);
    s = addPhotos(addPhotos(s, 'b8', [photo(1)]), 'b10', [photo(2, 'x')]);
    expect(texts(s, (id) => id !== photo(1).id)[0]).toBe('stop Galerie, Photos : une photo n’est pas sur cet appareil. Redonne-la, ou retire-la.');
    s = setText(setText(s, 'p3.name', 'galerie'), 'p2.name', 'Galerie');
    expect(texts(s)).toContain('warn Deux pages s’appellent « galerie » : dans le menu, on ne saura pas laquelle ouvrir.');
    expect(texts(setText(s, 'p2.name', ''))).toContain('warn Une page n’a pas de nom : le menu dira « Page 2 ».');
    expect(checkSite(s).find((r) => r.block === 'b8')).toMatchObject({ page: 'p2' });
  });

  it('un accueil vide arrête tout, même si d’autres pages sont prêtes', () => {
    const s = addPhotos(addPage(setText(newSite('x'), 'b1.title', ''), 'gallery')!.site, 'b8', [photo(1, 'x')]);
    expect(texts(s)[0]).toBe('stop L’accueil est encore vide : écris au moins un titre et un texte.');
  });

  it('un bouton trouve le bloc Contact d’une autre page, et le dit quand sa page ne partira pas', () => {
    let s = addPage(removeBlock(newSite('Léa'), 'b6'), 'contact')!.site;
    expect(texts(s).join()).toMatch(/« Me contacter » mène au bloc Contact/);
    s = setText(s, 'b7.phone', '514 555-1234');
    expect(texts(s).join()).not.toMatch(/Me contacter/);
    s = setButton(addPage(s, 'gallery')!.site, 'b1', 'p3');
    expect(texts(s).join()).toMatch(/« Me contacter » mène à une page qui ne sera pas publiée/);
  });

  it('une adresse de site qui n’en est pas une, ou l’image du lien absente de l’appareil, sont dites', () => {
    expect(texts(setText(newSite('Léa'), 'site.address', 'mon site')).join()).toMatch(/« mon site » ne ressemble pas à l’adresse d’un site/);
    const s = setSharePhoto(setText(newSite('Léa'), 'b2.body', 'x'), photo(1));
    expect(texts(s, () => false).some((t) => t.startsWith('stop'))).toBe(false);
    expect(texts(setText(s, 'site.address', 'lea.fr'), () => false)[0]).toMatch(/^stop L’image du lien partagé/);
  });

  it('une photo sans description est dite, une photo décrite non', () => {
    const site = addPhotos(newSite('Léa'), 'b4', [photo(1), photo(2), photo(3, 'Un chat')]);
    expect(texts(site).join()).toMatch(/2 photos n’ont pas de description/);
  });
});
