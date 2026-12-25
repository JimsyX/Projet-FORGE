import { describe, expect, it } from 'vitest';
import { addPhotos, editorPage, newSite, renderBlocks, setText, siteAbout, sitePage, THEMES, type Site, type SitePhoto } from '../src/index.ts';

const photo = (n: number, alt = ''): SitePhoto => ({ id: n.toString(16).padStart(32, '0'), w: 1600, h: 1200, alt });
const src = (p: SitePhoto) => `photos/${p.id}.webp`;
const page = (site: Site, name = 'Projet') => sitePage(site, { name, src });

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

describe('La page publiée', () => {
  it('montre ce qui est rempli, et tait ce qui est vide', () => {
    const html = page(filled());
    expect(html).toContain('<h1>Chez Léa</h1>');
    expect(html).toContain('<h3>Coupe</h3><p class="price">35\u00a0€</p>');
    expect(html.match(/<li>/g)).toHaveLength(1 + 3);
    expect(html.match(/<tr>/g)).toHaveLength(1);
    expect(html).toContain('<a class="btn" href="#contact">Me contacter</a>');
    expect(html).toContain('<a class="btn" href="tel:0612345678" aria-label="Appeler : 06 12 34 56 78">Appeler</a>');
    expect(html).toContain('href="mailto:lea@exemple.fr"');
    expect(html).toContain('href="https://www.google.com/maps/dir/?api=1&amp;destination=3%20rue%20Neuve%2C%20Lyon" target="_blank" rel="noopener noreferrer"');
    expect(html).toContain(`<img src="photos/${photo(1).id}.webp" alt="Un salon" width="1600" height="1200" loading="lazy" decoding="async">`);
  });

  it('un « : » ou un « € » ne se retrouve jamais seul en début de ligne', () => {
    expect(renderBlocks(setText(newSite('x'), 'b2.body', 'Le prix : 35 €, « tout » compris !\nVraiment ?'), 'page', src)).toContain('Le prix\u00a0: 35\u00a0€, «\u00a0tout\u00a0» compris\u00a0!\nVraiment\u00a0?');
  });

  it('un site neuf ne publie ni bloc vide, ni bouton sans suite, ni aide de l’éditeur', () => {
    const html = renderBlocks(newSite('Chez Léa'), 'page', src);
    expect(html).toBe('<header class="b banner"><div class="in"><h1>Chez Léa</h1></div></header>');
  });

  it('n’a aucun programme, et se l’interdit', () => {
    for (const html of [page(filled()), editorPage()]) {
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
    let site = filled();
    for (const path of ['b1.title', 'b1.subtitle', 'b1.button', 'b2.title', 'b2.body', 'b3.items.0.name', 'b3.items.0.detail', 'b3.items.0.price', 'b5.items.0.day', 'b5.items.0.hours', 'b5.note', 'b6.phone', 'b6.email', 'b6.address', 'b6.note']) site = setText(site, path, nasty);
    site = addPhotos(site, 'b4', [photo(9, nasty)]);
    for (const html of [page(site, nasty), renderBlocks(site, 'edit', src)]) {
      expect(html).not.toMatch(/<script|<img src=x/);
      // Chaque image est l'une des nôtres, et chaque balise ouverte est l'une des nôtres.
      expect([...html.matchAll(/<img ([^>]*)>/g)].every((m) => m[1]!.startsWith('src="photos/'))).toBe(true);
      for (const [, tag] of html.matchAll(/<([a-z0-9]+)/g)) expect(['html', 'head', 'meta', 'title', 'link', 'style', 'body', 'main', 'header', 'section', 'div', 'h1', 'h2', 'h3', 'p', 'span', 'a', 'img', 'ul', 'li', 'table', 'tbody', 'tr', 'th', 'td', 'button']).toContain(tag);
    }
  });

  it('une photo absente est taite dans la page, et dite dans l’éditeur', () => {
    const site = filled();
    expect(renderBlocks(site, 'page', () => undefined)).not.toMatch(/<img|undefined/);
    expect(renderBlocks(site, 'edit', () => undefined)).toContain('Cette photo n’est pas sur cet appareil');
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
});

describe('La page à modifier', () => {
  const html = renderBlocks(filled(), 'edit', src);
  it('donne une adresse et une aide à chaque texte, même vide', () => {
    for (const path of ['b1.title', 'b1.subtitle', 'b1.button', 'b2.body', 'b3.items.2.name', 'b5.items.6.hours', 'b6.note']) expect(html).toMatch(new RegExp(`data-f="${path.replaceAll('.', '\\.')}" data-hint="[^"]+" aria-label="[^"]+"`));
  });
  it('n’a aucun lien que l’on suivrait par erreur', () => expect(html).not.toMatch(/<a |href=/));
  it('montre tous les blocs, dans l’ordre', () => expect([...html.matchAll(/data-b="(b\d)"/g)].map((m) => m[1])).toEqual(['b1', 'b2', 'b3', 'b4', 'b5', 'b6']));
});
