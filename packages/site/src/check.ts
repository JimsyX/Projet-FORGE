import { mailLink, phoneLink } from './contact.ts';
import { pageName, siteAddress } from './links.ts';
import { blockLabel, blockPhotos, type BannerBlock, type Site, type SiteBlock, type SitePage, type SitePhoto } from './site.ts';

/** Une remarque avant de publier. `stop` : rien ne part tant que ce n'est pas réglé. */
export interface SiteRemark {
  level: 'stop' | 'warn' | 'info';
  text: string;
  /** La page concernée, et le bloc. */
  page?: string;
  block?: string;
}

/** Ce bloc n'a-t-il rien à montrer ? Un bloc vide n'est pas publié ; son titre seul ne compte pas. */
export function isEmptyBlock(b: SiteBlock): boolean {
  const none = (...texts: string[]) => texts.every((t) => !t.trim());
  switch (b.kind) {
    case 'banner':
      return none(b.title, b.subtitle) && !b.photo;
    case 'text':
      return none(b.body) && !b.photo;
    case 'photos':
      return b.photos.length === 0;
    case 'services':
      return b.items.every((i) => none(i.name, i.detail));
    case 'hours':
      return none(b.note, ...b.items.map((i) => i.hours));
    case 'contact':
      return none(b.phone, b.email, b.address, b.note);
  }
}

const hasContent = (page: SitePage) => page.blocks.some((b) => b.kind !== 'banner' && !isEmptyBlock(b));

/** Les pages qui seront publiées : l'accueil, et celles qui ont autre chose à montrer que leur bannière. */
export const shownPages = (site: Site): SitePage[] => site.pages.filter((p, i) => i === 0 || hasContent(p));

/** Les pages du menu, et celles du bas de page ; seulement celles qui sont publiées, sauf pour qui modifie le site. */
export function siteMenu(site: Site, all: boolean): { menu: SitePage[]; foot: SitePage[] } {
  const shown = all ? site.pages : shownPages(site);
  return { menu: shown.filter((p) => !p.foot), foot: shown.filter((p) => p.foot) };
}

/** Les photos dont le site publié a besoin ; celle du lien partagé n'y est que si elle peut servir. */
export const shownPhotos = (site: Site): SitePhoto[] => [...blockPhotos(shownPages(site).flatMap((p) => p.blocks)), ...(site.photo && siteAddress(site.address) ? [site.photo] : [])];

/** L'image du lien partagé : celle qu'on a choisie, sinon celle de la bannière d'accueil, sinon la première du site. */
export function sharePhoto(site: Site): SitePhoto | undefined {
  const banner = blockPhotos(site.pages[0]!.blocks.filter((b) => b.kind === 'banner'))[0];
  return site.photo ?? banner ?? blockPhotos(shownPages(site).flatMap((p) => p.blocks))[0];
}

/** Où mène le bouton d'une bannière : une page, ou le bloc Contact, d'abord celui de sa page ; `undefined` : nulle part. */
export function buttonTarget(site: Site, page: SitePage, b: BannerBlock): { page: string; contact: boolean } | undefined {
  const shown = shownPages(site);
  if (b.to && b.to !== page.id) return shown.some((p) => p.id === b.to) ? { page: b.to, contact: false } : undefined;
  const at = [page, ...shown].find((p) => p.blocks.some((x) => x.kind === 'contact' && !isEmptyBlock(x)));
  return at && { page: at.id, contact: true };
}

const several = (n: number, one: string, many: string) => (n === 1 ? one : many.replace('#', String(n)));

/** Ce qui manque au site avant de le publier, du plus grave au plus léger. `here` : cette photo est-elle sur l'appareil ? */
export function checkSite(site: Site, here: (photoId: string) => boolean = () => true): SiteRemark[] {
  const remarks: SiteRemark[] = [];
  const many = site.pages.length > 1;
  const shown = shownPages(site);
  const home = site.pages[0]!;

  if (!home.blocks.some((b) => !isEmptyBlock(b))) remarks.push({ level: 'stop', page: home.id, text: many ? 'L’accueil est encore vide : écris au moins un titre et un texte.' : 'La page est encore vide : écris au moins un titre et un texte.' });
  else if (!hasContent(home) && shown.length === 1) remarks.push({ level: 'warn', page: home.id, text: 'Il n’y a que la bannière : remplis au moins un autre bloc.' });
  if (!many && !home.blocks.some((b) => b.kind === 'banner' && b.title.trim())) remarks.push({ level: 'warn', page: home.id, text: 'Il n’y a pas de bannière avec un titre : on ne sait pas chez qui on est.' });

  const names = new Map<string, number>();
  for (const page of site.pages) {
    const name = pageName(site, page);
    if (!shown.includes(page)) {
      remarks.push({ level: 'warn', page: page.id, text: `La page « ${name} » n’a encore rien à montrer : elle ne sera pas publiée, ni dans le menu.` });
      continue;
    }
    if (many && !page.name.trim()) remarks.push({ level: 'warn', page: page.id, text: `Une page n’a pas de nom : le menu dira « ${name} ».` });
    names.set(name.toLocaleLowerCase('fr'), (names.get(name.toLocaleLowerCase('fr')) ?? 0) + 1);
    if (names.get(name.toLocaleLowerCase('fr')) === 2) remarks.push({ level: 'warn', page: page.id, text: `Deux pages s’appellent « ${name} » : dans le menu, on ne saura pas laquelle ouvrir.` });

    for (const b of page.blocks) {
      const add = (level: SiteRemark['level'], text: string) => remarks.push({ level, page: page.id, block: b.id, text });
      const what = `${many ? `${name}, ` : ''}${blockLabel(b.kind)}`;
      const photos = blockPhotos([b]);
      const gone = photos.filter((p) => !here(p.id)).length;
      if (gone) add('stop', `${what} : ${several(gone, 'une photo n’est pas sur cet appareil. Redonne-la, ou retire-la.', '# photos ne sont pas sur cet appareil. Redonne-les, ou retire-les.')}`);
      if (b.kind === 'banner' && b.button.trim() && !isEmptyBlock(b) && !buttonTarget(site, page, b)) add('warn', `Le bouton « ${b.button.trim()} » mène ${b.to ? 'à une page qui ne sera pas publiée' : 'au bloc Contact, qui est vide ou absent'} : le bouton ne sera pas publié.`);
      if (b.kind === 'contact' && b.phone.trim() && !phoneLink(b.phone)) add('warn', `« ${b.phone.trim()} » ne ressemble pas à un numéro de téléphone : il sera écrit, sans bouton « Appeler ».`);
      if (b.kind === 'contact' && b.email.trim() && !mailLink(b.email)) add('warn', `« ${b.email.trim()} » ne ressemble pas à une adresse e-mail : elle sera écrite, sans bouton « Écrire ».`);
      const mute = photos.filter((p) => here(p.id) && !p.alt.trim()).length;
      if (mute) add('warn', `${what} : ${several(mute, 'une photo n’a pas de description. Une personne qui ne la voit pas ne saura pas ce qu’elle montre.', '# photos n’ont pas de description. Une personne qui ne les voit pas ne saura pas ce qu’elles montrent.')}`);
      if (isEmptyBlock(b)) add('info', `${many ? `${name} : le` : 'Le'} bloc « ${b.title.trim() || blockLabel(b.kind)} » est vide : il ne sera pas publié.`);
    }
  }

  const address = siteAddress(site.address);
  if (site.address.trim() && !address) remarks.push({ level: 'warn', text: `« ${site.address.trim()} » ne ressemble pas à l’adresse d’un site : le lien partagé n’aura pas d’image.` });
  if (address && site.photo && !here(site.photo.id)) remarks.push({ level: 'stop', text: 'L’image du lien partagé n’est pas sur cet appareil. Redonne-la, ou laisse Forge en choisir une.' });
  const rank = { stop: 0, warn: 1, info: 2 } as const;
  return remarks.sort((a, b) => rank[a.level] - rank[b.level]);
}
