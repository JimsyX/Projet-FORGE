import { describe, expect, it } from 'vitest';
import {
  addBlock, addItem, addPhotos, BLOCK_KINDS, changePhoto, checkSite, copyBlock, describePhoto, hasLines, isEmptyBlock, mailLink, moveBlock, movePhoto, newSite, phoneLink, photoRoom,
  readSite, removeBlock, removeItem, routeLink, setText, setTheme, SITE_LIMITS, sitePhotos, type Site, type SiteBlock, type SitePhoto,
} from '../src/index.ts';

const photo = (n: number, alt = ''): SitePhoto => ({ id: n.toString(16).padStart(32, '0'), w: 1600, h: 1200, alt });
const block = <K extends SiteBlock['kind']>(site: Site, kind: K) => site.blocks.find((b) => b.kind === kind) as Extract<SiteBlock, { kind: K }>;
const kinds = (site: Site) => site.blocks.map((b) => b.kind).join(' ');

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
    expect(newSite('Chez Léa').blocks.filter((b) => !isEmptyBlock(b)).map((b) => b.kind)).toEqual(['banner']);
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
    const added = addBlock(site, 'text', 'b1')!;
    expect(added.id).toBe('b7');
    expect(kinds(added.site)).toBe('banner text text services photos hours contact');
    for (const { kind } of BLOCK_KINDS) expect(readSite(addBlock(site, kind)!.site)?.blocks.at(-1)?.kind).toBe(kind);
  });

  it('se déplacent, se copient et se retirent', () => {
    expect(kinds(moveBlock(site, 'b6', 1))).toBe('banner contact text services photos hours');
    expect(kinds(moveBlock(site, 'b1', 5))).toBe('text services photos hours contact banner');
    expect(moveBlock(site, 'b1', -1)).toBe(site);
    expect(moveBlock(site, 'b6', 6)).toBe(site);
    const copy = copyBlock(setText(site, 'b2.body', 'Bonjour'), 'b2')!;
    expect(copy.site.blocks.map((b) => b.id)).toEqual(['b1', 'b2', 'b7', 'b3', 'b4', 'b5', 'b6']);
    expect(copy.site.blocks[2]).toMatchObject({ kind: 'text', body: 'Bonjour' });
    expect(kinds(removeBlock(site, 'b3'))).toBe('banner text photos hours contact');
  });

  it('ne dépassent pas leur nombre', () => {
    let full = site;
    for (let next = addBlock(full, 'text'); next; next = addBlock(full, 'text')) full = next.site;
    expect(full.blocks).toHaveLength(SITE_LIMITS.blocks);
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
    const lot = (from: number) => Array.from({ length: 30 }, (_, i) => photo(from + i));
    let full = addPhotos(site, 'b4', lot(1));
    expect(sitePhotos(full)).toHaveLength(SITE_LIMITS.photosPerBlock);
    expect(photoRoom(full, 'b4')).toBe(0);
    for (const from of [100, 200, 300]) {
      const added = addBlock(full, 'photos')!;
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
    for (const bad of [undefined, null, 'x', 3, [], {}, { format: 2, theme: 'clair', blocks: [] }, { format: 1, theme: 'clair' }]) expect(readSite(bad)).toBeUndefined();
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
    expect(read).toEqual({
      format: 1,
      theme: 'clair',
      blocks: [
        { id: 'b1', kind: 'banner', title: 'Ok', subtitle: '', button: '' },
        { id: 'b4', kind: 'photos', title: '', photos: [photo(1)] },
        { id: 'b5', kind: 'services', title: '', items: [{ name: 'Coupe', detail: '', price: '' }] },
      ],
    });
  });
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

  it('une photo sans description est dite, une photo décrite non', () => {
    const site = addPhotos(newSite('Léa'), 'b4', [photo(1), photo(2), photo(3, 'Un chat')]);
    expect(texts(site).join()).toMatch(/2 photos n’ont pas de description/);
  });
});
