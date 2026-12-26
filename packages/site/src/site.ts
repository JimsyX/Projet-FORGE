/**
 * Un site fait sans coder (15-3) : des pages, faites de blocs empilés, et un thème.
 *
 * En clair : ce fichier dit ce qu'est un site, et tout ce que l'on peut lui faire (écrire un texte,
 * ajouter, déplacer, copier ou retirer un bloc ou une page). Chaque geste rend un **nouveau** site sans
 * toucher à l'ancien : annuler, c'est reprendre celui d'avant. Une page où rien ne change reste le même
 * objet : comparer deux états dit laquelle a changé.
 *
 * La première page est l'accueil. Les autres sont dans le menu, ou en bas de page (mentions légales…).
 *
 * Le site est rangé dans son projet, qui peut venir d'un autre appareil. Il est donc relu avec
 * prudence : ce qui n'est pas prévu ici est retiré, jamais deviné.
 *
 * Les photos n'y sont pas : le site garde leur numéro, leur taille et leur description. Leur image,
 * lourde, reste sur l'appareil.
 */
import { THEMES, type ThemeId } from './themes.ts';

/** 1 : une seule page (15-3a) ; 2 : plusieurs, et ce que montre le lien partagé (15-3b). */
export const SITE_FORMAT = 2;

export const SITE_LIMITS = {
  pages: 12,
  /** Blocs d'une page, et de tout le site. */
  blocks: 40,
  allBlocks: 120,
  /** Lignes d'un bloc (services, horaires). */
  items: 40,
  /** Photos d'un bloc, et de tout le site. */
  photosPerBlock: 48,
  photos: 120,
  alt: 200,
} as const;

/** Une photo du site : `id` est l'empreinte de son image (la même photo, mise deux fois, ne pèse qu'une fois). */
export interface SitePhoto {
  id: string;
  w: number;
  h: number;
  /** Ce qu'elle montre, pour qui ne la voit pas ; vide : pas encore décrite. */
  alt: string;
}

export interface ServiceItem {
  name: string;
  detail: string;
  price: string;
}
export interface HoursItem {
  day: string;
  hours: string;
}

interface Base {
  id: string;
  title: string;
}
/** `to` : la page où mène le bouton ; sans elle, il mène au bloc Contact. */
export type BannerBlock = Base & { kind: 'banner'; subtitle: string; button: string; to?: string; photo?: SitePhoto };
export type TextBlock = Base & { kind: 'text'; body: string; photo?: SitePhoto };
/** `whole` : les photos entières, côte à côte ; sinon des vignettes toutes pareilles. */
export type PhotosBlock = Base & { kind: 'photos'; photos: SitePhoto[]; whole?: true };
export type ServicesBlock = Base & { kind: 'services'; items: ServiceItem[] };
export type HoursBlock = Base & { kind: 'hours'; items: HoursItem[]; note: string };
export type ContactBlock = Base & { kind: 'contact'; phone: string; email: string; address: string; note: string };
export type SiteBlock = BannerBlock | TextBlock | PhotosBlock | ServicesBlock | HoursBlock | ContactBlock;
export type BlockKind = SiteBlock['kind'];

export interface SitePage {
  id: string;
  /** Son nom dans le menu ; son adresse en vient (`galerie.html`). */
  name: string;
  /** En bas de chaque page, pas dans le menu. Jamais l'accueil. */
  foot?: true;
  blocks: SiteBlock[];
}

export interface Site {
  format: typeof SITE_FORMAT;
  theme: ThemeId;
  /** Le nom du site, en haut de ses pages et dans le lien partagé ; vide : le titre de l'accueil. */
  name: string;
  /** La phrase du lien partagé ; vide : prise dans la page. */
  about: string;
  /** L'adresse du site en ligne ; sans elle, le lien partagé n'a pas d'image. */
  address: string;
  /** L'image du lien partagé ; sans elle, Forge en prend une dans le site. */
  photo?: SitePhoto;
  /** La première est l'accueil ; il y en a toujours une. */
  pages: SitePage[];
}

/** Les sortes de blocs, dans l'ordre où Forge les propose. */
export const BLOCK_KINDS: readonly { kind: BlockKind; label: string; icon: string; hint: string }[] = [
  { kind: 'banner', label: 'Bannière', icon: '🏞️', hint: 'Le haut de la page : ton nom, une phrase, une photo' },
  { kind: 'text', label: 'Texte', icon: '📝', hint: 'Te présenter, raconter, expliquer' },
  { kind: 'photos', label: 'Photos', icon: '📷', hint: 'Montrer ce que tu fais' },
  { kind: 'services', label: 'Services', icon: '✨', hint: 'Ce que tu proposes, avec les prix si tu veux' },
  { kind: 'hours', label: 'Horaires', icon: '🕘', hint: 'Quand on peut venir' },
  { kind: 'contact', label: 'Contact', icon: '✉️', hint: 'Appeler, écrire, venir' },
];

export const blockLabel = (kind: BlockKind): string => BLOCK_KINDS.find((k) => k.kind === kind)!.label;

export const allBlocks = (site: Site): SiteBlock[] => site.pages.flatMap((p) => p.blocks);
export const findBlock = (site: Site, id: string | undefined): SiteBlock | undefined => allBlocks(site).find((b) => b.id === id);
/** La page où est un bloc. */
export const pageOf = (site: Site, blockId: string | undefined): SitePage | undefined => site.pages.find((p) => p.blocks.some((b) => b.id === blockId));

/* ------------------------------------------------------------------------------------------ */
/* Les textes                                                                                 */
/* ------------------------------------------------------------------------------------------ */

interface TextSpec {
  max: number;
  /** Plusieurs lignes permises. */
  lines?: boolean;
}

const LINE = (max: number): TextSpec => ({ max });
const LINES = (max: number): TextSpec => ({ max, lines: true });

/** Les textes de chaque sorte de bloc, et ceux de ses lignes : la seule liste, pour lire comme pour écrire. */
const TEXTS: Record<BlockKind, Record<string, TextSpec>> = {
  banner: { title: LINE(120), subtitle: LINE(240), button: LINE(40) },
  text: { title: LINE(120), body: LINES(6000) },
  photos: { title: LINE(120) },
  services: { title: LINE(120) },
  hours: { title: LINE(120), note: LINES(400) },
  contact: { title: LINE(120), phone: LINE(40), email: LINE(120), address: LINE(200), note: LINES(400) },
};
/** Les textes du site lui-même (`site.name`), et ceux d'une page (`p2.name`). */
const SITE_TEXTS: Record<'name' | 'about' | 'address', TextSpec> = { name: LINE(60), about: LINE(200), address: LINE(200) };
const PAGE_TEXTS: Record<'name', TextSpec> = { name: LINE(40) };
const ITEM_TEXTS: Partial<Record<BlockKind, Record<string, TextSpec>>> = {
  services: { name: LINE(80), detail: LINES(300), price: LINE(40) },
  hours: { day: LINE(40), hours: LINE(80) },
};

/** Un texte sans caractère invisible gênant, à la bonne longueur ; les retours à la ligne ne restent que s'ils sont permis. */
function clean(value: unknown, spec: TextSpec): string {
  if (typeof value !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  const text = value.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200b\u2028\u2029\ufeff]/g, (c) => (c === '\t' ? ' ' : c === '\u2028' || c === '\u2029' ? '\n' : ''));
  const kept = spec.lines ? text : text.replace(/\s*\n\s*/g, ' ');
  return kept.length <= spec.max ? kept : [...kept].slice(0, spec.max).join('');
}

const has = (o: object, key: string) => Object.prototype.hasOwnProperty.call(o, key);

const withPage = (site: Site, id: string, change: (page: SitePage) => SitePage): Site => ({ ...site, pages: site.pages.map((p) => (p.id === id ? change(p) : p)) });

function withBlock(site: Site, id: string, change: (block: SiteBlock) => SiteBlock): Site {
  const page = pageOf(site, id);
  return page ? withPage(site, page.id, (p) => ({ ...p, blocks: p.blocks.map((b) => (b.id === id ? change(b) : b)) })) : site;
}

interface Place {
  spec: TextSpec;
  value: string;
  write(text: string): Site;
}

/** Où est un texte : `site.name`, `p2.name`, `b3.title`, ou `b3.items.1.name` pour la deuxième ligne du bloc. */
function locate(site: Site, path: string): Place | undefined {
  const [id, ...rest] = path.split('.');
  const key = rest.at(-1)!;
  if (id === 'site') return rest.length === 1 && has(SITE_TEXTS, key) ? { spec: SITE_TEXTS[key as 'name'], value: site[key as 'name'], write: (text) => ({ ...site, [key]: text }) } : undefined;
  const page = site.pages.find((p) => p.id === id);
  if (page) return rest.length === 1 && has(PAGE_TEXTS, key) ? { spec: PAGE_TEXTS[key as 'name'], value: page.name, write: (text) => withPage(site, page.id, (p) => ({ ...p, [key]: text })) } : undefined;
  const block = findBlock(site, id);
  if (!block) return undefined;
  if (rest.length === 1) {
    const specs = TEXTS[block.kind];
    return has(specs, key) ? { spec: specs[key]!, value: (block as unknown as Record<string, string>)[key]!, write: (text) => withBlock(site, block.id, (b) => ({ ...b, [key]: text }) as SiteBlock) } : undefined;
  }
  const specs = ITEM_TEXTS[block.kind];
  const at = Number(rest[1]);
  if (rest.length !== 3 || rest[0] !== 'items' || !specs || !has(specs, key) || !('items' in block) || !/^\d{1,3}$/.test(rest[1]!) || !block.items[at]) return undefined;
  const items = block.items as unknown as Record<string, string>[];
  return { spec: specs[key]!, value: items[at]![key]!, write: (text) => withBlock(site, block.id, (b) => ({ ...b, items: items.map((it, i) => (i === at ? { ...it, [key]: text } : it)) }) as unknown as SiteBlock) };
}

/** Ce texte peut-il avoir plusieurs lignes ? */
export const hasLines = (site: Site, path: string): boolean => locate(site, path)?.spec.lines === true;

/** Écrit un texte ; le même site si ce texte n'existe pas, ou ne change pas. */
export function setText(site: Site, path: string, value: string): Site {
  const at = locate(site, path);
  const text = at && clean(value, at.spec);
  return !at || text === at.value ? site : at.write(text!);
}

/* ------------------------------------------------------------------------------------------ */
/* Les blocs                                                                                  */
/* ------------------------------------------------------------------------------------------ */

const WEEK = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'];
const service = (): ServiceItem => ({ name: '', detail: '', price: '' });

/** Un bloc neuf. Son titre est proposé ; le reste est vide, et rien de vide ne sera publié. */
function newBlock(kind: BlockKind, id: string, title?: string): SiteBlock {
  switch (kind) {
    case 'banner':
      return { id, kind, title: title ?? '', subtitle: '', button: 'Me contacter' };
    case 'text':
      return { id, kind, title: title ?? 'À propos', body: '' };
    case 'photos':
      return { id, kind, title: title ?? 'En images', photos: [] };
    case 'services':
      return { id, kind, title: title ?? 'Mes services', items: [service(), service(), service()] };
    case 'hours':
      return { id, kind, title: title ?? 'Horaires', items: WEEK.map((day) => ({ day, hours: '' })), note: '' };
    case 'contact':
      return { id, kind, title: title ?? 'Contact', phone: '', email: '', address: '', note: '' };
  }
}

/** Un numéro que rien d'autre ne porte dans le site : `b7`, `p3`. */
const nextId = (letter: 'b' | 'p', used: readonly { id: string }[]) => `${letter}${Math.max(0, ...used.map((x) => Number(x.id.slice(1)))) + 1}`;

/** Met un bloc dans une page, après le bloc `after` (à la fin s'il n'y en a pas) ; `undefined` : la page, ou le site, est plein. */
function place(site: Site, page: string, after: string | undefined, make: (id: string) => SiteBlock): { site: Site; id: string } | undefined {
  const to = site.pages.find((p) => p.id === page);
  if (!to || to.blocks.length >= SITE_LIMITS.blocks || allBlocks(site).length >= SITE_LIMITS.allBlocks) return undefined;
  const id = nextId('b', allBlocks(site));
  const at = to.blocks.findIndex((b) => b.id === after);
  const blocks = [...to.blocks];
  blocks.splice(at < 0 ? blocks.length : at + 1, 0, make(id));
  return { site: withPage(site, page, (p) => ({ ...p, blocks })), id };
}

export const addBlock = (site: Site, page: string, kind: BlockKind, after?: string) => place(site, page, after, (id) => newBlock(kind, id));

export function copyBlock(site: Site, id: string) {
  const from = findBlock(site, id);
  if (!from || blockPhotos([...allBlocks(site), from]).length > SITE_LIMITS.photos) return undefined;
  return place(site, pageOf(site, id)!.id, id, (own) => ({ ...from, id: own }));
}

export function removeBlock(site: Site, id: string): Site {
  const page = pageOf(site, id);
  return page ? withPage(site, page.id, (p) => ({ ...p, blocks: p.blocks.filter((b) => b.id !== id) })) : site;
}

const moved = <T>(list: readonly T[], from: number, to: number): T[] => {
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
};

/** Range un bloc à la place `to` de sa page (0 : tout en haut) ; le même site si cette place n'existe pas. */
export function moveBlock(site: Site, id: string, to: number): Site {
  const page = pageOf(site, id);
  const from = page?.blocks.findIndex((b) => b.id === id) ?? -1;
  if (!page || to === from || !page.blocks[to]) return site;
  return withPage(site, page.id, (p) => ({ ...p, blocks: moved(p.blocks, from, to) }));
}

/** Envoie un bloc à la fin d'une autre page ; `undefined` : elle est pleine, ou il y est déjà. */
export function sendBlock(site: Site, id: string, page: string): Site | undefined {
  const block = findBlock(site, id);
  const to = site.pages.find((p) => p.id === page);
  if (!block || !to || to.blocks.includes(block) || to.blocks.length >= SITE_LIMITS.blocks) return undefined;
  return withPage(removeBlock(site, id), page, (p) => ({ ...p, blocks: [...p.blocks, block] }));
}

/** Où mène le bouton d'une bannière : une page, ou le bloc Contact (`undefined`). */
export const setButton = (site: Site, id: string, page: string | undefined): Site =>
  withBlock(site, id, (b) => {
    if (b.kind !== 'banner') return b;
    const { to: _, ...rest } = b;
    return page ? { ...rest, to: page } : rest;
  });

/** Les photos d'un bloc « Photos » : entières, ou en vignettes toutes pareilles. */
export const setWhole = (site: Site, id: string, whole: boolean): Site =>
  withBlock(site, id, (b) => {
    if (b.kind !== 'photos') return b;
    const { whole: _, ...rest } = b;
    return whole ? { ...rest, whole } : rest;
  });

export const setTheme = (site: Site, theme: ThemeId): Site => (site.theme === theme ? site : { ...site, theme });

/** Ajoute une ligne vide à un bloc « Services » ou « Horaires ». */
export const addItem = (site: Site, id: string): Site =>
  withBlock(site, id, (b) => (b.kind !== 'services' && b.kind !== 'hours') || b.items.length >= SITE_LIMITS.items ? b : b.kind === 'services' ? { ...b, items: [...b.items, service()] } : { ...b, items: [...b.items, { day: '', hours: '' }] });

export const removeItem = (site: Site, id: string, at: number): Site =>
  withBlock(site, id, (b) => (b.kind === 'services' ? { ...b, items: b.items.filter((_, i) => i !== at) } : b.kind === 'hours' ? { ...b, items: b.items.filter((_, i) => i !== at) } : b));

/* ------------------------------------------------------------------------------------------ */
/* Les photos                                                                                 */
/* ------------------------------------------------------------------------------------------ */

/** Les photos de ces blocs, dans l'ordre où on les voit. */
export const blockPhotos = (blocks: readonly SiteBlock[]): SitePhoto[] => blocks.flatMap((b) => (b.kind === 'photos' ? b.photos : 'photo' in b && b.photo ? [b.photo] : []));

/** Toutes les photos du site, page après page, puis celle du lien partagé. */
export const sitePhotos = (site: Site): SitePhoto[] => [...blockPhotos(allBlocks(site)), ...(site.photo ? [site.photo] : [])];

/** Combien de photos ce bloc peut encore recevoir. */
export function photoRoom(site: Site, id: string): number {
  const block = findBlock(site, id);
  const left = SITE_LIMITS.photos - blockPhotos(allBlocks(site)).length;
  if (block?.kind === 'photos') return Math.max(0, Math.min(left, SITE_LIMITS.photosPerBlock - block.photos.length));
  if (block?.kind === 'banner' || block?.kind === 'text') return block.photo ? 1 : Math.max(0, Math.min(1, left));
  return 0;
}

/** Met des photos dans un bloc : à la suite dans « Photos », à la place de l'ancienne ailleurs. */
export function addPhotos(site: Site, id: string, photos: readonly SitePhoto[]): Site {
  const room = photos.slice(0, photoRoom(site, id));
  if (!room.length) return site;
  return withBlock(site, id, (b) => (b.kind === 'photos' ? { ...b, photos: [...b.photos, ...room] } : b.kind === 'banner' || b.kind === 'text' ? { ...b, photo: room[0]! } : b));
}

/** Change la photo n° `at` d'un bloc (la seule, hors du bloc « Photos ») ; `undefined` la retire. */
export function changePhoto(site: Site, id: string, at: number, change: (photo: SitePhoto) => SitePhoto | undefined): Site {
  return withBlock(site, id, (b) => {
    if (b.kind === 'photos') return { ...b, photos: b.photos.flatMap((p, i) => (i === at ? (change(p) ?? []) : p)) };
    if ((b.kind !== 'banner' && b.kind !== 'text') || !b.photo || at !== 0) return b;
    const { photo, ...rest } = b;
    const next = change(photo);
    return (next ? { ...rest, photo: next } : rest) as SiteBlock;
  });
}

export const describePhoto = (site: Site, id: string, at: number, alt: string): Site => changePhoto(site, id, at, (p) => ({ ...p, alt: clean(alt, LINE(SITE_LIMITS.alt)) }));

export function movePhoto(site: Site, id: string, from: number, to: number): Site {
  return withBlock(site, id, (b) => (b.kind === 'photos' && b.photos[from] && b.photos[to] && from !== to ? { ...b, photos: moved(b.photos, from, to) } : b));
}

/** Choisit l'image du lien partagé ; `undefined` : Forge en prend une dans le site. */
export function setSharePhoto(site: Site, photo: SitePhoto | undefined): Site {
  const { photo: _, ...rest } = site;
  return photo ? { ...rest, photo } : rest;
}

/* ------------------------------------------------------------------------------------------ */
/* Les pages                                                                                  */
/* ------------------------------------------------------------------------------------------ */

type Plan = readonly (readonly [BlockKind, string?])[];

export type PageKind = 'gallery' | 'services' | 'about' | 'contact' | 'legal' | 'blank';

/** Les pages que Forge propose d'ajouter. Leurs titres sont prêts ; le reste est à écrire, rien n'est inventé. */
export const PAGE_KINDS: readonly { kind: PageKind; name: string; icon: string; hint: string; foot?: true; plan: Plan }[] = [
  { kind: 'gallery', name: 'Galerie', icon: '🖼️', hint: 'Tes photos, que l’on touche pour les agrandir', plan: [['photos', '']] },
  { kind: 'services', name: 'Services', icon: '✨', hint: 'Ce que tu proposes, avec les prix si tu veux', plan: [['services', 'Ce que je propose']] },
  { kind: 'about', name: 'À propos', icon: '👋', hint: 'Qui tu es, ton histoire', plan: [['text', '']] },
  { kind: 'contact', name: 'Contact', icon: '✉️', hint: 'Appeler, écrire, venir, et tes horaires', plan: [['contact', ''], ['hours']] },
  { kind: 'legal', name: 'Mentions légales', icon: '⚖️', hint: 'Qui publie le site : un lien discret, en bas de chaque page', foot: true, plan: [['text', 'Qui publie ce site'], ['text', 'Hébergement'], ['text', 'Vie privée']] },
  { kind: 'blank', name: 'Nouvelle page', icon: '📄', hint: 'Une bannière et un texte', plan: [['text', '']] },
];

const sameName = (a: string, b: string) => a.trim().toLocaleLowerCase('fr') === b.trim().toLocaleLowerCase('fr');

/** Ajoute une page à la suite des autres ; `undefined` : le site est plein. */
export function addPage(site: Site, kind: PageKind): { site: Site; id: string } | undefined {
  const model = PAGE_KINDS.find((k) => k.kind === kind)!;
  const all = allBlocks(site);
  if (site.pages.length >= SITE_LIMITS.pages || all.length + model.plan.length + 1 > SITE_LIMITS.allBlocks) return undefined;
  let name = model.name;
  for (let n = 2; site.pages.some((p) => sameName(p.name, name)); n++) name = `${model.name} ${n}`;
  const first = Number(nextId('b', all).slice(1));
  const banner = { ...newBlock('banner', `b${first}`, name), button: '' } as SiteBlock;
  const page: SitePage = { id: nextId('p', site.pages), name, ...(model.foot ? { foot: true } : {}), blocks: [banner, ...model.plan.map(([k, title], i) => newBlock(k, `b${first + 1 + i}`, title))] };
  return { site: { ...site, pages: [...site.pages, page] }, id: page.id };
}

/** L'accueil n'est jamais en bas de page. */
const homeFirst = (pages: readonly SitePage[]): SitePage[] =>
  pages.map((p, i) => {
    if (i || !p.foot) return p;
    const { foot: _, ...home } = p;
    return home;
  });

/** Range une page à la place `to` (0 : elle devient l'accueil) ; le même site si cette place n'existe pas. */
export function movePage(site: Site, id: string, to: number): Site {
  const from = site.pages.findIndex((p) => p.id === id);
  if (from < 0 || to === from || !site.pages[to]) return site;
  return { ...site, pages: homeFirst(moved(site.pages, from, to)) };
}

/** Retire une page ; les boutons qui y menaient mènent de nouveau au bloc Contact. La dernière page reste. */
export function removePage(site: Site, id: string): Site {
  const pages = site.pages.filter((p) => p.id !== id);
  if (!pages.length || pages.length === site.pages.length) return site;
  const lost = pages.flatMap((p) => p.blocks).filter((b) => b.kind === 'banner' && b.to === id);
  return lost.reduce((s, b) => setButton(s, b.id, undefined), { ...site, pages: homeFirst(pages) });
}

/** Met une page en bas de chaque page (`true`) ou dans le menu. L'accueil reste où il est. */
export const setFoot = (site: Site, id: string, foot: boolean): Site =>
  site.pages[0]!.id === id
    ? site
    : withPage(site, id, (p) => {
        const { foot: _, ...rest } = p;
        return foot ? { ...rest, foot } : rest;
      });

/* ------------------------------------------------------------------------------------------ */
/* Un premier site                                                                            */
/* ------------------------------------------------------------------------------------------ */

/** Les blocs proposés au départ, selon le genre de site choisi à la création du projet. */
const PLANS: Record<string, Plan> = {
  showcase: [['banner'], ['text', 'À propos'], ['services'], ['photos'], ['hours'], ['contact']],
  portfolio: [['banner'], ['photos', 'Mes réalisations'], ['text', 'À propos'], ['contact']],
  shop: [['banner'], ['services', 'Mes produits'], ['photos'], ['hours'], ['contact', 'Commander']],
  blog: [['banner'], ['text', 'Les nouvelles'], ['photos'], ['contact']],
  docs: [['banner'], ['text', 'Pour commencer'], ['text', 'Questions fréquentes'], ['contact', 'Une question ?']],
};

/** Le nom de l'accueil, tant qu'on ne lui en donne pas un autre. */
export const HOME = 'Accueil';

/** Le site de départ d'un projet : son nom, et des blocs prêts à remplir. */
export function newSite(name: string, kind?: string): Site {
  const plan = (kind && has(PLANS, kind) && PLANS[kind]) || PLANS.showcase!;
  const blocks = plan.map(([k, title], i) => newBlock(k, `b${i + 1}`, title));
  const site: Site = { format: SITE_FORMAT, theme: THEMES[0]!.id, name: '', about: '', address: '', pages: [{ id: 'p1', name: HOME, blocks }] };
  return setText(site, 'b1.title', name);
}

/* ------------------------------------------------------------------------------------------ */
/* Relire un site                                                                             */
/* ------------------------------------------------------------------------------------------ */

type Loose = Record<string, unknown>;
const isRecord = (v: unknown): v is Loose => typeof v === 'object' && v !== null && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const side = (v: unknown): v is number => Number.isInteger(v) && (v as number) > 0 && (v as number) <= 20_000;

function readPhoto(value: unknown): SitePhoto | undefined {
  if (!isRecord(value) || typeof value.id !== 'string' || !/^[0-9a-f]{16,64}$/.test(value.id) || !side(value.w) || !side(value.h)) return undefined;
  return { id: value.id, w: value.w, h: value.h, alt: clean(value.alt, LINE(SITE_LIMITS.alt)) };
}

const isPageId = (v: unknown): v is string => typeof v === 'string' && /^p\d{1,6}$/.test(v);

const readTexts = (value: Loose, specs: Record<string, TextSpec>) => Object.fromEntries(Object.entries(specs).map(([key, spec]) => [key, clean(value[key], spec)]));

function readBlock(value: unknown): SiteBlock | undefined {
  if (!isRecord(value) || typeof value.id !== 'string' || !/^b\d{1,6}$/.test(value.id)) return undefined;
  const kind = BLOCK_KINDS.find((k) => k.kind === value.kind)?.kind;
  if (!kind) return undefined;
  const items = ITEM_TEXTS[kind];
  const photo = kind === 'banner' || kind === 'text' ? readPhoto(value.photo) : undefined;
  return {
    id: value.id,
    kind,
    ...readTexts(value, TEXTS[kind]),
    ...(items ? { items: list(value.items).filter(isRecord).slice(0, SITE_LIMITS.items).map((it) => readTexts(it, items)) } : {}),
    ...(kind === 'photos' ? { photos: list(value.photos).flatMap((p) => readPhoto(p) ?? []).slice(0, SITE_LIMITS.photosPerBlock), ...(value.whole === true ? { whole: true } : {}) } : {}),
    ...(kind === 'banner' && isPageId(value.to) ? { to: value.to } : {}),
    ...(photo ? { photo } : {}),
  } as SiteBlock;
}

/** Ce site vient-il d'une version plus récente de Forge ? Il ne faut alors ni le montrer, ni écrire par-dessus. */
export const isNewerSite = (value: unknown): boolean => isRecord(value) && Number.isInteger(value.format) && (value.format as number) > SITE_FORMAT;

/** Relit un site ; `undefined` si ce n'en est pas un (ou s'il vient d'une version plus récente de Forge). */
export function readSite(value: unknown): Site | undefined {
  if (!isRecord(value)) return undefined;
  // Un site d'une page (15-3a) devient l'accueil d'un site qui peut en avoir d'autres.
  const pagesOf = value.format === 1 ? [{ id: 'p1', name: HOME, blocks: value.blocks }] : value.format === SITE_FORMAT ? value.pages : undefined;
  if (!Array.isArray(pagesOf) || (value.format === 1 && !Array.isArray(value.blocks))) return undefined;
  const seen = new Set<string>();
  const pages: SitePage[] = [];
  let photos = 0;
  let count = 0;
  for (const raw of pagesOf) {
    if (!isRecord(raw) || !isPageId(raw.id) || seen.has(raw.id) || pages.length >= SITE_LIMITS.pages) continue;
    seen.add(raw.id);
    const blocks: SiteBlock[] = [];
    for (const rawBlock of list(raw.blocks)) {
      const block = readBlock(rawBlock);
      const own = block ? blockPhotos([block]).length : 0;
      if (!block || seen.has(block.id) || blocks.length >= SITE_LIMITS.blocks || count >= SITE_LIMITS.allBlocks || photos + own > SITE_LIMITS.photos) continue;
      seen.add(block.id);
      blocks.push(block);
      photos += own;
      count++;
    }
    pages.push({ id: raw.id, name: clean(raw.name, PAGE_TEXTS.name), ...(raw.foot === true ? { foot: true } : {}), blocks });
  }
  if (!pages.length) pages.push({ id: 'p1', name: HOME, blocks: [] });
  const photo = readPhoto(value.photo);
  const site: Site = {
    format: SITE_FORMAT,
    theme: THEMES.find((t) => t.id === value.theme)?.id ?? THEMES[0]!.id,
    ...(readTexts(value, SITE_TEXTS) as Record<keyof typeof SITE_TEXTS, string>),
    ...(photo ? { photo } : {}),
    pages: homeFirst(pages),
  };
  // Un bouton ne mène jamais à une page qui n'existe pas.
  return allBlocks(site).reduce((s, b) => (b.kind === 'banner' && b.to && !pages.some((p) => p.id === b.to) ? setButton(s, b.id, undefined) : s), site);
}
