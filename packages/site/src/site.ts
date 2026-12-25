/**
 * Un site fait sans coder (15-3a) : une page, faite de blocs empilés, et un thème.
 *
 * En clair : ce fichier dit ce qu'est un site, et tout ce que l'on peut lui faire (écrire un texte,
 * ajouter, déplacer, copier ou retirer un bloc). Chaque geste rend un **nouveau** site sans toucher à
 * l'ancien : annuler, c'est reprendre celui d'avant.
 *
 * Le site est rangé dans son projet, qui peut venir d'un autre appareil. Il est donc relu avec
 * prudence : ce qui n'est pas prévu ici est retiré, jamais deviné.
 *
 * Les photos n'y sont pas : le site garde leur numéro, leur taille et leur description. Leur image,
 * lourde, reste sur l'appareil.
 */
import { THEMES, type ThemeId } from './themes.ts';

export const SITE_FORMAT = 1;

export const SITE_LIMITS = {
  blocks: 40,
  /** Lignes d'un bloc (services, horaires). */
  items: 40,
  /** Photos d'un bloc, et de tout le site. */
  photosPerBlock: 24,
  photos: 60,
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
export type BannerBlock = Base & { kind: 'banner'; subtitle: string; button: string; photo?: SitePhoto };
export type TextBlock = Base & { kind: 'text'; body: string; photo?: SitePhoto };
export type PhotosBlock = Base & { kind: 'photos'; photos: SitePhoto[] };
export type ServicesBlock = Base & { kind: 'services'; items: ServiceItem[] };
export type HoursBlock = Base & { kind: 'hours'; items: HoursItem[]; note: string };
export type ContactBlock = Base & { kind: 'contact'; phone: string; email: string; address: string; note: string };
export type SiteBlock = BannerBlock | TextBlock | PhotosBlock | ServicesBlock | HoursBlock | ContactBlock;
export type BlockKind = SiteBlock['kind'];

export interface Site {
  format: typeof SITE_FORMAT;
  theme: ThemeId;
  blocks: SiteBlock[];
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

/** Où est un texte : `b3.title`, ou `b3.items.1.name` pour la deuxième ligne du bloc. */
function locate(site: Site, path: string): { block: SiteBlock; item?: number; key: string; spec: TextSpec } | undefined {
  const [id, ...rest] = path.split('.');
  const block = site.blocks.find((b) => b.id === id);
  if (!block) return undefined;
  if (rest.length === 1) {
    const specs = TEXTS[block.kind];
    return has(specs, rest[0]!) ? { block, key: rest[0]!, spec: specs[rest[0]!]! } : undefined;
  }
  const specs = ITEM_TEXTS[block.kind];
  const item = Number(rest[1]);
  if (rest.length !== 3 || rest[0] !== 'items' || !specs || !has(specs, rest[2]!) || !('items' in block) || !/^\d{1,3}$/.test(rest[1]!) || !block.items[item]) return undefined;
  return { block, item, key: rest[2]!, spec: specs[rest[2]!]! };
}

/** Ce texte peut-il avoir plusieurs lignes ? */
export const hasLines = (site: Site, path: string): boolean => locate(site, path)?.spec.lines === true;

const withBlock = (site: Site, id: string, change: (block: SiteBlock) => SiteBlock): Site => ({ ...site, blocks: site.blocks.map((b) => (b.id === id ? change(b) : b)) });

/** Écrit un texte ; le même site si ce texte n'existe pas, ou ne change pas. */
export function setText(site: Site, path: string, value: string): Site {
  const at = locate(site, path);
  if (!at) return site;
  const text = clean(value, at.spec);
  const { block, item, key } = at;
  if (item === undefined) {
    if ((block as unknown as Record<string, unknown>)[key] === text) return site;
    return withBlock(site, block.id, (b) => ({ ...b, [key]: text }) as SiteBlock);
  }
  const items = (block as ServicesBlock | HoursBlock).items as unknown as Record<string, string>[];
  if (items[item]![key] === text) return site;
  return withBlock(site, block.id, (b) => ({ ...b, items: items.map((it, i) => (i === item ? { ...it, [key]: text } : it)) }) as unknown as SiteBlock);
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

const nextId = (blocks: readonly SiteBlock[]) => `b${Math.max(0, ...blocks.map((b) => Number(/^b(\d+)$/.exec(b.id)?.[1] ?? 0))) + 1}`;

/** Met `block` après le bloc `after` (à la fin s'il n'y en a pas) ; `undefined` : le site est plein. */
function place(site: Site, after: string | undefined, make: (id: string) => SiteBlock): { site: Site; id: string } | undefined {
  if (site.blocks.length >= SITE_LIMITS.blocks) return undefined;
  const id = nextId(site.blocks);
  const at = site.blocks.findIndex((b) => b.id === after);
  const blocks = [...site.blocks];
  blocks.splice(at < 0 ? blocks.length : at + 1, 0, make(id));
  return { site: { ...site, blocks }, id };
}

export const addBlock = (site: Site, kind: BlockKind, after?: string) => place(site, after, (id) => newBlock(kind, id));

export function copyBlock(site: Site, id: string) {
  const from = site.blocks.find((b) => b.id === id);
  if (!from || photosOf([...site.blocks, from]).length > SITE_LIMITS.photos) return undefined;
  return place(site, id, (own) => ({ ...from, id: own }));
}

export const removeBlock = (site: Site, id: string): Site => ({ ...site, blocks: site.blocks.filter((b) => b.id !== id) });

const moved = <T>(list: readonly T[], from: number, to: number): T[] => {
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
};

/** Range un bloc à la place `to` (0 : tout en haut) ; le même site si cette place n'existe pas. */
export function moveBlock(site: Site, id: string, to: number): Site {
  const from = site.blocks.findIndex((b) => b.id === id);
  if (from < 0 || to === from || !site.blocks[to]) return site;
  return { ...site, blocks: moved(site.blocks, from, to) };
}

export const setTheme = (site: Site, theme: ThemeId): Site => (site.theme === theme ? site : { ...site, theme });

/** Ajoute une ligne vide à un bloc « Services » ou « Horaires ». */
export const addItem = (site: Site, id: string): Site =>
  withBlock(site, id, (b) => (b.kind !== 'services' && b.kind !== 'hours') || b.items.length >= SITE_LIMITS.items ? b : b.kind === 'services' ? { ...b, items: [...b.items, service()] } : { ...b, items: [...b.items, { day: '', hours: '' }] });

export const removeItem = (site: Site, id: string, at: number): Site =>
  withBlock(site, id, (b) => (b.kind === 'services' ? { ...b, items: b.items.filter((_, i) => i !== at) } : b.kind === 'hours' ? { ...b, items: b.items.filter((_, i) => i !== at) } : b));

/* ------------------------------------------------------------------------------------------ */
/* Les photos                                                                                 */
/* ------------------------------------------------------------------------------------------ */

const photosOf = (blocks: readonly SiteBlock[]): SitePhoto[] => blocks.flatMap((b) => (b.kind === 'photos' ? b.photos : 'photo' in b && b.photo ? [b.photo] : []));

/** Toutes les photos du site, dans l'ordre de la page. */
export const sitePhotos = (site: Site): SitePhoto[] => photosOf(site.blocks);

/** Combien de photos ce bloc peut encore recevoir. */
export function photoRoom(site: Site, id: string): number {
  const block = site.blocks.find((b) => b.id === id);
  const left = SITE_LIMITS.photos - sitePhotos(site).length;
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

/* ------------------------------------------------------------------------------------------ */
/* Un premier site                                                                            */
/* ------------------------------------------------------------------------------------------ */

type Plan = readonly (readonly [BlockKind, string?])[];

/** Les blocs proposés au départ, selon le genre de site choisi à la création du projet. */
const PLANS: Record<string, Plan> = {
  showcase: [['banner'], ['text', 'À propos'], ['services'], ['photos'], ['hours'], ['contact']],
  portfolio: [['banner'], ['photos', 'Mes réalisations'], ['text', 'À propos'], ['contact']],
  shop: [['banner'], ['services', 'Mes produits'], ['photos'], ['hours'], ['contact', 'Commander']],
  blog: [['banner'], ['text', 'Les nouvelles'], ['photos'], ['contact']],
  docs: [['banner'], ['text', 'Pour commencer'], ['text', 'Questions fréquentes'], ['contact', 'Une question ?']],
};

/** Le site de départ d'un projet : son nom, et des blocs prêts à remplir. */
export function newSite(name: string, kind?: string): Site {
  const plan = (kind && has(PLANS, kind) && PLANS[kind]) || PLANS.showcase!;
  const blocks = plan.map(([k, title], i) => newBlock(k, `b${i + 1}`, title));
  const site: Site = { format: SITE_FORMAT, theme: THEMES[0]!.id, blocks };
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
    ...(kind === 'photos' ? { photos: list(value.photos).flatMap((p) => readPhoto(p) ?? []).slice(0, SITE_LIMITS.photosPerBlock) } : {}),
    ...(photo ? { photo } : {}),
  } as SiteBlock;
}

/** Relit un site ; `undefined` si ce n'en est pas un (ou s'il vient d'une version plus récente de Forge). */
export function readSite(value: unknown): Site | undefined {
  if (!isRecord(value) || value.format !== SITE_FORMAT || !Array.isArray(value.blocks)) return undefined;
  const seen = new Set<string>();
  const blocks: SiteBlock[] = [];
  for (const raw of value.blocks) {
    const block = readBlock(raw);
    if (!block || seen.has(block.id) || blocks.length >= SITE_LIMITS.blocks || photosOf([...blocks, block]).length > SITE_LIMITS.photos) continue;
    seen.add(block.id);
    blocks.push(block);
  }
  return { format: SITE_FORMAT, theme: THEMES.find((t) => t.id === value.theme)?.id ?? THEMES[0]!.id, blocks };
}
