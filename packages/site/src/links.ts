/**
 * Les adresses d'un site (15-3b) : le fichier de chaque page, les liens de l'une à l'autre, et l'adresse
 * du site en ligne.
 */
import { HOME, type Site, type SitePage } from './site.ts';

/** Le nom d'une page, même si on l'a laissé vide. */
export function pageName(site: Site, page: SitePage): string {
  const at = site.pages.indexOf(page);
  return page.name.trim() || (at > 0 ? `Page ${at + 1}` : HOME);
}

/** « À propos de moi » devient `a-propos-de-moi` : des lettres que toute adresse et tout ordinateur acceptent. */
function slug(name: string): string {
  const plain = name.toLowerCase().replace(/œ/g, 'oe').replace(/æ/g, 'ae').replace(/ß/g, 'ss').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const text = plain.replace(/[^a-z0-9]+/g, '-').slice(0, 40).replace(/^-+|-+$/g, '');
  // Des noms que Windows refuse à un fichier.
  return /^(con|prn|aux|nul|com\d|lpt\d)$/.test(text) ? `page-${text}` : text;
}

/** L'adresse courte de chaque page (`galerie`), toutes différentes ; l'accueil est toujours `index`. */
export function pageSlugs(site: Site): ReadonlyMap<string, string> {
  const all = new Map<string, string>();
  const used = new Set(['index']);
  for (const [i, page] of site.pages.entries()) {
    let own = 'index';
    if (i) {
      const base = slug(page.name) || `page-${i + 1}`;
      own = base;
      for (let n = 2; used.has(own); n++) own = `${base}-${n}`;
    }
    used.add(own);
    all.set(page.id, own);
  }
  return all;
}

/** Le fichier d'une page dans le site publié. */
export const pageFile = (site: Site, id: string): string => `${pageSlugs(site).get(id) ?? 'index'}.html`;

/** Comment aller d'une page à l'autre, selon l'endroit où le site est montré. */
export interface SiteLinks {
  page(id: string): string;
  /** Vers le bloc Contact de la page `id` ; `here` : on y est déjà. */
  contact(id: string, here: boolean): string;
  /** Le repère du bloc Contact de cette page. */
  contactId(id: string): string;
}

/** Un fichier par page : le site en ligne. */
export function fileLinks(site: Site): SiteLinks {
  const slugs = pageSlugs(site);
  const page = (id: string) => `${slugs.get(id)}.html`;
  return { page, contact: (id, here) => `${here ? '' : page(id)}#contact`, contactId: () => 'contact' };
}

/** Toutes les pages dans un seul fichier : on y va par un repère. */
export function innerLinks(site: Site): SiteLinks & { pageId(id: string): string } {
  const slugs = pageSlugs(site);
  const pageId = (id: string) => `page-${slugs.get(id)}`;
  const contactId = (id: string) => `contact-${slugs.get(id)}`;
  return { pageId, contactId, page: (id) => `#${pageId(id)}`, contact: (id) => `#${contactId(id)}` };
}

/** Dans l'aperçu de Forge, qui montre une page à la fois : `#/p2`, `#/p2/contact`. */
export const previewLinks: SiteLinks = { page: (id) => `#/${id}`, contact: (id, here) => (here ? '#contact' : `#/${id}/contact`), contactId: () => 'contact' };

/** L'adresse où le site est en ligne, telle qu'on la recopie du navigateur ; `undefined` : ce n'en est pas une. */
export function siteAddress(text: string): string | undefined {
  const typed = text.trim();
  if (!typed || /\s/.test(typed)) return undefined;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`);
    if (!/^https?:$/.test(url.protocol) || url.username || url.password || !/^[^.].*\.[a-z][a-z0-9-]+$/i.test(url.hostname)) return undefined;
    // L'adresse d'une de ses pages donne celle du site.
    const folder = url.pathname.replace(/[^/]+\.html?$/i, '').replace(/\/*$/, '/');
    return url.origin + folder;
  } catch {
    return undefined;
  }
}
