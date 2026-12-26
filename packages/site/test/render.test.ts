import { describe, expect, it } from 'vitest';
import {
  addPage, addPhotos, copyBlock, editorPage, movePage, newSite, previewLinks, removeBlock, renderPage, setButton, setText, setWhole, siteAbout, sitePage, siteTogether, THEMES,
  type PhotoSource, type RenderMode, type Site, type SitePhoto,
} from '../src/index.ts';

const photo = (n: number, alt = ''): SitePhoto => ({ id: n.toString(16).padStart(32, '0'), w: 1600, h: 1200, alt });
const src = (p: SitePhoto) => `photos/${p.id}.webp`;
const page = (site: Site, name = 'Projet') => sitePage(site, { name, src });
const draw = (site: Site, mode: RenderMode, from: PhotoSource = src, id = 'p1') => renderPage(site, id, mode, { name: 'Projet', src: from, links: previewLinks });

const filled = () => {
  let s = newSite('Chez Léa');
  for (const [path, value] of Object.entries({
    'b1.subtitle': 'Coiffure à Lyon',
    'b2.body': 'Bonjour.\nJe coiffe depuis dix ans.',
    'b3.items.0.name': 'Coupe',
    'b3.items.0.price': '35 €',
    'b5.items.0.hours': '9 h – 18 h',
    'b6.phone': '06 12 34 56 78',
    'b6.email': 'lea@exemple.fr',
    'b6.address': '3 rue Neuve, Lyon',
  }))
    s = setText(s, path, value);
  return addPhotos(addPhotos(s, 'b4', [photo(1, 'Un salon'), photo(2)]), 'b1', [photo(3, 'La devanture')]);
};

/** Le même site, avec une galerie dans le menu et des mentions en bas de page. */
const several = () => {
  const site = addPage(addPage(filled(), 'gallery')!.site, 'legal')!.site;
  return setText(addPhotos(site, 'b8', [photo(4, 'Une coupe'), photo(5), photo(6, 'Une tresse')]), 'b10.body', 'Léa, Lyon');
};

describe('La page publiée', () => {
  it('montre ce qui est rempli, et tait ce qui est vide', () => {
    const html = page(filled());
    expect(html).toContain('<h1>Chez Léa</h1>');
    expect(html).toContain('<h3>Coupe</h3><p class="price">35\u00a0€</p>');
    expect(html.match(/<li>/g)).toHaveLength(1 + 3);
    expect(html.match(/<li style=/g)).toHaveLength(2);
    expect(html.match(/<tr>/g)).toHaveLength(1);
    expect(html).toContain('<a class="btn" href="#contact">Me contacter</a>');
    expect(html).toContain('<a class="btn" href="tel:0612345678" aria-label="Appeler : 06 12 34 56 78">Appeler</a>');
    expect(html).toContain('href="mailto:lea@exemple.fr"');
    expect(html).toContain('href="https://www.google.com/maps/dir/?api=1&amp;destination=3%20rue%20Neuve%2C%20Lyon" target="_blank" rel="noopener noreferrer"');
    expect(html).toContain(`<img src="photos/${photo(1).id}.webp" alt="Un salon" width="1600" height="1200" loading="lazy" decoding="async">`);
  });

  it('un « : » ou un « € » ne se retrouve jamais seul en début de ligne', () => {
    expect(draw(setText(newSite('x'), 'b2.body', 'Le prix : 35 €, « tout » compris !\nVraiment ?'), 'page')).toContain('Le prix\u00a0: 35\u00a0€, «\u00a0tout\u00a0» compris\u00a0!\nVraiment\u00a0?');
  });

  it('un site neuf ne publie ni bloc vide, ni bouton sans suite, ni aide de l’éditeur', () => {
    const html = draw(newSite('Chez Léa'), 'page');
    expect(html).toBe('<main>\n<header class="b banner"><div class="in"><h1>Chez Léa</h1></div></header>\n</main>');
  });

  it('n’a aucun programme, et se l’interdit', () => {
    const many = several();
    for (const html of [page(filled()), editorPage(), siteTogether(many, { name: 'Projet', src }), ...many.pages.map((own) => sitePage(many, { name: 'Projet', src, page: own }))]) {
      expect(html).not.toMatch(/<script|<iframe|<form|<object|<embed|<link rel="stylesheet"|\son\w+=|javascript:|@import|url\(/i);
      expect(/http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)![1]).toMatch(/^default-src 'none'; img-src [^;]+; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'$/);
    }
  });

  it('ne demande rien à un autre site : seul le bouton Itinéraire en nomme un, et il attend un clic', () => {
    const urls = [...page(filled()).matchAll(/https?:\/\/[^\s"'<>)&]+/g)].map((m) => m[0]);
    expect(urls).toEqual(['https://www.google.com/maps/dir/?api=1']);
  });

  it('dans chaque texte, du code reste un texte', () => {
    const nasty = `"><img src=x onerror=alert(1)><script>alert('x')</script>{{7*7}}&amp;`;
    let site = addPage(addPage(filled(), 'about')!.site, 'legal')!.site;
    for (const path of ['b1.title', 'b1.subtitle', 'b1.button', 'b2.title', 'b2.body', 'b3.items.0.name', 'b3.items.0.detail', 'b3.items.0.price', 'b5.items.0.day', 'b5.items.0.hours', 'b5.note', 'b6.phone', 'b6.email', 'b6.address', 'b6.note']) site = setText(site, path, nasty);
    site = addPhotos(site, 'b4', [photo(9, nasty)]);
    for (const path of ['site.name', 'site.about', 'site.address', 'p1.name', 'p2.name', 'p3.name', 'b8.body', 'b10.body', 'b9.title']) site = setText(site, path, nasty);
    const pages = site.pages.map((own) => sitePage(site, { name: nasty, src, page: own, image: { file: 'partage.jpg', w: 1, h: 1, alt: nasty } }));
    for (const html of [...pages, siteTogether(site, { name: nasty, src }), draw(site, 'edit'), draw(site, 'edit', src, 'p2')]) {
      expect(html).not.toMatch(/<script|<img src=x/);
      // Chaque image est l'une des nôtres, et chaque balise ouverte est l'une des nôtres.
      expect([...html.matchAll(/<img ([^>]*)>/g)].every((m) => m[1]!.startsWith('src="photos/'))).toBe(true);
      for (const [, tag] of html.matchAll(/<([a-z0-9]+)/g)) expect(['html', 'head', 'meta', 'title', 'link', 'style', 'body', 'main', 'header', 'section', 'div', 'h1', 'h2', 'h3', 'p', 'span', 'a', 'img', 'ul', 'li', 'table', 'tbody', 'tr', 'th', 'td', 'button', 'nav', 'details', 'summary', 'footer', 'label']).toContain(tag);
    }
  });

  it('une photo absente est taite dans la page, et dite dans l’éditeur', () => {
    const site = filled();
    expect(draw(site, 'page', () => undefined)).not.toMatch(/<img|undefined/);
    expect(draw(site, 'edit', () => undefined)).toContain('Cette photo n’est pas sur cet appareil');
  });

  it('a un titre et une phrase pour les moteurs de recherche', () => {
    expect(siteAbout(filled(), 'Projet')).toEqual({ title: 'Chez Léa', description: 'Coiffure à Lyon' });
    expect(siteAbout(setText(newSite(''), 'b2.body', `${'mot '.repeat(80)}`), 'Projet')).toEqual({ title: 'Projet', description: expect.stringMatching(/^mot .*mot…$/) });
    expect(siteAbout(newSite(''), ' ').title).toBe('Mon site');
  });

  it('chaque thème donne une page', () => {
    for (const t of THEMES) expect(page({ ...filled(), theme: t.id })).toContain(`--accent:${t.accent}`);
  });

  it('les mêmes blocs donnent les mêmes octets', () => {
    expect(page(filled())).toBe(page(filled()));
  });

  it('n’a qu’un grand titre, même sans bannière ou avec deux', () => {
    const two = copyBlock(filled(), 'b1')!.site;
    for (const site of [filled(), two, removeBlock(filled(), 'b1'), setText(filled(), 'b1.title', '')]) expect(draw(site, 'page').match(/<h1/g)).toHaveLength(1);
    expect(draw(two, 'page')).toContain('<h2 class="h1">Chez Léa</h2>');
    expect(draw(removeBlock(filled(), 'b1'), 'page')).toContain('<h1 class="sr">Projet</h1>');
  });
});

describe('Un site à plusieurs pages', () => {
  const site = several();
  const [home, gallery, legal] = site.pages.map((own) => sitePage(site, { name: 'Projet', src, page: own })) as [string, string, string];

  it('a un menu en haut, et les pages discrètes en bas', () => {
    expect(home).toContain('<a class="name" href="index.html">Chez Léa</a><nav aria-label="Menu"><ul class="links"><li><a href="index.html" aria-current="page">Accueil</a></li><li><a href="galerie.html">Galerie</a></li></ul></nav>');
    expect(gallery).toContain('<li><a href="index.html">Accueil</a></li><li><a href="galerie.html" aria-current="page">Galerie</a></li>');
    for (const html of [home, gallery]) expect(html).toContain('<footer class="foot"><div class="in"><span>Chez Léa</span><nav aria-label="Bas de page"><ul class="links"><li><a href="mentions-legales.html">Mentions légales</a></li></ul></nav></div></footer>');
    expect(legal).toContain('<a href="mentions-legales.html" aria-current="page">');
  });

  it('une seule page : ni menu, ni bas de page', () => {
    expect(page(filled())).not.toMatch(/<nav|<footer|class="top"/);
    // Une page encore vide ne fait pas apparaître un menu qui y mènerait.
    expect(page(addPage(filled(), 'gallery')!.site)).toBe(page(filled()));
  });

  it('un long menu se replie sur un téléphone ; un court se voit toujours', () => {
    expect(home).not.toContain('<details>');
    expect(sitePage(setText(site, 'p2.name', 'Mes réalisations de l’année'), { name: 'x', src })).toContain('<nav class="long" aria-label="Menu"><ul class="links">');
  });

  it('chaque page a son titre d’onglet et sa phrase', () => {
    expect(home).toContain('<title>Chez Léa</title>');
    expect(gallery).toContain('<title>Galerie · Chez Léa</title>');
    const named = setText(setText(setText(site, 'site.name', 'Salon Léa'), 'site.about', 'Le salon de la rue Neuve'), 'b7.subtitle', 'Dix ans de coupes');
    expect(siteAbout(named, 'Projet')).toEqual({ title: 'Salon Léa', description: 'Le salon de la rue Neuve' });
    expect(siteAbout(named, 'Projet', named.pages[1])).toEqual({ title: 'Galerie · Salon Léa', description: 'Dix ans de coupes' });
    expect(siteAbout(named, 'Projet', named.pages[2]).description).toBe('Léa, Lyon');
    expect(siteAbout(site, 'Projet', site.pages[1]).description).toBe('Coiffure à Lyon');
  });

  it('un bouton mène au bloc Contact, même sur une autre page, ou à la page choisie', () => {
    expect(home).toContain('<a class="btn" href="#contact">Me contacter</a>');
    const elsewhere = setText(addPage(removeBlock(site, 'b6'), 'contact')!.site, 'b14.phone', '514 555-1234');
    expect(page(elsewhere)).toContain('<a class="btn" href="contact.html#contact">');
    expect(page(setButton(site, 'b1', 'p2'))).toContain('<a class="btn" href="galerie.html">');
  });

  it('dans un seul fichier : toutes les pages publiées, chaque lien trouve sa place, chaque repère est unique', () => {
    const html = siteTogether(movePage(setButton(site, 'b1', 'p2'), 'p3', 1), { name: 'Projet', src });
    expect([...html.matchAll(/<div class="page" id="([^"]+)"/g)].map((m) => m[1])).toEqual(['page-index', 'page-mentions-legales', 'page-galerie']);
    const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]!);
    expect(new Set(ids).size).toBe(ids.length);
    const local = [...html.matchAll(/ (?:href="#|popovertarget="|for=")([^"]+)"/g)].map((m) => m[1]!);
    expect(local.length).toBeGreaterThan(12);
    for (const to of local) expect(ids).toContain(to);
    expect(html).not.toMatch(/href="[a-z-]+\.html/);
    // Un site d'une page n'a besoin de rien de tout cela.
    expect(siteTogether(filled(), { name: 'Projet', src })).toBe(page(filled()));
  });

  it('dans l’éditeur, le menu montre toutes les pages, mais ne mène nulle part', () => {
    const html = draw(addPage(site, 'services')!.site, 'edit', src, 'p2');
    expect(html).toContain('<button type="button" data-act="page:p1">Accueil</button>');
    expect(html).toContain('<button type="button" data-act="page:p2" aria-current="page">Galerie</button>');
    expect(html).toContain('<button type="button" data-act="page:p4" class="f-off" title="Encore vide : pas publiée">Services</button>');
    expect(html).toContain('data-f="site.name" data-hint="Chez Léa"');
    expect(html).not.toMatch(/<a |href=/);
  });
});

describe('La galerie', () => {
  const html = draw(several(), 'page', src, 'p2');
  it('chaque photo s’agrandit, avec la précédente et la suivante, sans la charger deux fois', () => {
    expect(html.match(/<img /g)).toHaveLength(3);
    expect(html.match(/ popover>/g)).toHaveLength(3);
    expect(html).toContain('<button type="button" class="see" id="voir-b8-1" popovertarget="photo-b8-1" aria-label="Agrandir la photo 1 : Une coupe"></button><p class="say" aria-hidden="true">Une coupe</p><label class="go next" for="voir-b8-2" aria-hidden="true">›</label>');
    expect(html).toContain('aria-label="Agrandir la photo 2"></button><label class="go prev" for="voir-b8-1"');
    expect(html).toContain('for="voir-b8-2" aria-hidden="true">‹</label><button type="button" class="go shut" popovertarget="photo-b8-3" popovertargetaction="hide" aria-label="Fermer">');
  });
  it('une photo seule, ou l’éditeur : rien à agrandir', () => {
    expect(draw(addPhotos(newSite('x'), 'b4', [photo(1)]), 'page')).not.toMatch(/popover|<button/);
    expect(draw(several(), 'edit', src, 'p2')).not.toMatch(/popover/);
  });
  it('montre les photos entières si on le veut, et saute celles qui manquent', () => {
    expect(html).toContain('<ul class="shots">');
    expect(draw(setWhole(several(), 'b8', true), 'page', src, 'p2')).toContain('<ul class="shots whole"><li style="--q:1.333">');
    const two = draw(several(), 'page', (p) => (p.id === photo(5).id ? undefined : src(p)), 'p2');
    expect(two.match(/ popover>/g)).toHaveLength(2);
    expect(two).toContain('for="voir-b8-2" aria-hidden="true">›');
  });
});

describe('Le lien partagé', () => {
  const image = { file: 'partage-1234.jpg', w: 1200, h: 630, alt: 'La devanture' };
  const tags = (html: string) => Object.fromEntries([...html.matchAll(/<meta (?:property|name)="((?:og|twitter):[^"]+)" content="([^"]*)">/g)].map((m) => [m[1], m[2]]));
  it('montre un titre et une phrase ; l’image, seulement avec l’adresse du site', () => {
    const site = several();
    expect(tags(sitePage(site, { name: 'Projet', src, image }))).toEqual({ 'og:type': 'website', 'og:site_name': 'Chez Léa', 'og:title': 'Chez Léa', 'og:description': 'Coiffure à Lyon' });
    const online = setText(site, 'site.address', 'chez-lea.fr');
    expect(tags(sitePage(online, { name: 'Projet', src, image, page: online.pages[1] }))).toEqual({
      'og:type': 'website',
      'og:site_name': 'Chez Léa',
      'og:title': 'Galerie · Chez Léa',
      'og:description': 'Coiffure à Lyon',
      'og:image': 'https://chez-lea.fr/partage-1234.jpg',
      'og:image:type': 'image/jpeg',
      'og:image:width': '1200',
      'og:image:height': '630',
      'og:image:alt': 'La devanture',
      'twitter:card': 'summary_large_image',
    });
  });
});

describe('La page à modifier', () => {
  const html = draw(filled(), 'edit');
  it('donne une adresse et une aide à chaque texte, même vide', () => {
    for (const path of ['b1.title', 'b1.subtitle', 'b1.button', 'b2.body', 'b3.items.2.name', 'b5.items.6.hours', 'b6.note']) expect(html).toMatch(new RegExp(`data-f="${path.replaceAll('.', '\\.')}" data-hint="[^"]+" aria-label="[^"]+"`));
  });
  it('n’a aucun lien que l’on suivrait par erreur', () => expect(html).not.toMatch(/<a |href=/));
  it('montre tous les blocs, dans l’ordre', () => expect([...html.matchAll(/data-b="(b\d)"/g)].map((m) => m[1])).toEqual(['b1', 'b2', 'b3', 'b4', 'b5', 'b6']));
});
