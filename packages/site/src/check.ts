import { mailLink, phoneLink } from './contact.ts';
import { blockLabel, sitePhotos, type Site, type SiteBlock } from './site.ts';

/** Une remarque avant de publier. `stop` : rien ne part tant que ce n'est pas réglé. */
export interface SiteRemark {
  level: 'stop' | 'warn' | 'info';
  text: string;
  /** Le bloc concerné. */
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

const several = (n: number, one: string, many: string) => (n === 1 ? one : many.replace('#', String(n)));

/** Ce qui manque au site avant de le publier, du plus grave au plus léger. `here` : cette photo est-elle sur l'appareil ? */
export function checkSite(site: Site, here: (photoId: string) => boolean = () => true): SiteRemark[] {
  const remarks: SiteRemark[] = [];
  const full = site.blocks.filter((b) => !isEmptyBlock(b));
  if (full.every((b) => b.kind === 'banner')) {
    remarks.push(full.length ? { level: 'warn', text: 'Il n’y a que la bannière : remplis au moins un autre bloc.' } : { level: 'stop', text: 'La page est encore vide : écris au moins un titre et un texte.' });
  }
  const photosHere = (b: SiteBlock) => sitePhotos({ ...site, blocks: [b] });
  for (const b of site.blocks) {
    const gone = photosHere(b).filter((p) => !here(p.id)).length;
    if (gone) remarks.push({ level: 'stop', block: b.id, text: `${blockLabel(b.kind)} : ${several(gone, 'une photo n’est pas sur cet appareil. Redonne-la, ou retire-la.', '# photos ne sont pas sur cet appareil. Redonne-les, ou retire-les.')}` });
  }
  if (!site.blocks.some((b) => b.kind === 'banner' && b.title.trim())) remarks.push({ level: 'warn', text: 'Il n’y a pas de bannière avec un titre : on ne sait pas chez qui on est.' });
  const contact = full.some((b) => b.kind === 'contact');
  for (const b of site.blocks) {
    if (b.kind === 'banner' && b.button.trim() && !contact && !isEmptyBlock(b)) remarks.push({ level: 'warn', block: b.id, text: `Le bouton « ${b.button.trim()} » mène au bloc Contact, qui est vide ou absent : le bouton ne sera pas publié.` });
    if (b.kind === 'contact' && b.phone.trim() && !phoneLink(b.phone)) remarks.push({ level: 'warn', block: b.id, text: `« ${b.phone.trim()} » ne ressemble pas à un numéro de téléphone : il sera écrit, sans bouton « Appeler ».` });
    if (b.kind === 'contact' && b.email.trim() && !mailLink(b.email)) remarks.push({ level: 'warn', block: b.id, text: `« ${b.email.trim()} » ne ressemble pas à une adresse e-mail : elle sera écrite, sans bouton « Écrire ».` });
    const mute = photosHere(b).filter((p) => here(p.id) && !p.alt.trim()).length;
    if (mute) remarks.push({ level: 'warn', block: b.id, text: `${blockLabel(b.kind)} : ${several(mute, 'une photo n’a pas de description. Une personne qui ne la voit pas ne saura pas ce qu’elle montre.', '# photos n’ont pas de description. Une personne qui ne les voit pas ne saura pas ce qu’elles montrent.')}` });
  }
  for (const b of site.blocks) if (isEmptyBlock(b)) remarks.push({ level: 'info', block: b.id, text: `Le bloc « ${b.title.trim() || blockLabel(b.kind)} » est vide : il ne sera pas publié.` });
  const rank = { stop: 0, warn: 1, info: 2 } as const;
  return remarks.sort((a, b) => rank[a.level] - rank[b.level]);
}
