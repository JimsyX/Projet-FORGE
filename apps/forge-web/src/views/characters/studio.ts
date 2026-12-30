/**
 * L'atelier des personnages : la bibliothèque rangée dans Forge (lue une fois, sans réseau dans l'application
 * installée), les images, et le fichier d'un personnage.
 */
import { buildBody, DETAILS, heightsOf, openLibrary, paintSkin, pictureOf, reliefOf, skinKey, skinOf, writeGlb, type Body, type Library, type Part, type Picture, type Recipe } from '@eco/characters';
import corps from '@eco/characters/data/corps.bin?url';
import type { AssetFile } from '@eco/engine';
import { QUALITIES, qualityNow } from './quality.ts';
import type { Character } from './shelf.ts';

const images = import.meta.glob<string>('../../../../../packages/characters/data/images/*', { query: '?url', import: 'default', eager: true });
const urls = new Map(Object.entries(images).map(([path, url]) => [path.slice(path.lastIndexOf('/') + 1), url]));

const presets = import.meta.glob<string>('../../../../../packages/characters/data/presets/*.jpg', { query: '?url', import: 'default', eager: true });
/** La photo d'un départ (« Inès »). */
export const presetPhoto = (name: string): string | undefined => presets[`../../../../../packages/characters/data/presets/${name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()}.jpg`];

const LOST = 'Une partie de l’atelier des personnages n’a pas pu être lue : recharge la page, ou vérifie la connexion.';

async function read(url: string | undefined): Promise<Uint8Array<ArrayBuffer>> {
  const response = url === undefined ? undefined : await fetch(url).catch(() => undefined);
  if (!response?.ok) throw new Error(LOST);
  return new Uint8Array(await response.arrayBuffer());
}

/** Garde une promesse par clé ; un échec est oublié, pour réessayer. `forget` : rend toute la place. */
function once<K, V, Extra extends unknown[]>(limit: number, make: (key: K, ...extra: Extra) => Promise<V>) {
  const known = new Map<K, Promise<V>>();
  const get = (key: K, ...extra: Extra): Promise<V> => {
    let found = known.get(key);
    if (found) known.delete(key);
    else {
      found = make(key, ...extra);
      found.catch(() => known.delete(key));
    }
    // Le plus récent à la fin ; le plus ancien cède sa place.
    known.set(key, found);
    if (known.size > limit) known.delete(known.keys().next().value!);
    return found;
  };
  return Object.assign(get, { forget: () => known.clear() });
}

const library = once(1, async (_: 'corps') => openLibrary(await read(corps)));
/** Le corps, les vêtements et les réglages. */
export const characterLibrary = (): Promise<Library> => library('corps');

const typeOf = (name: string): Picture['type'] => (name.endsWith('.png') ? 'image/png' : 'image/jpeg');
const file = once(40, async (name: string): Promise<Picture> => ({ key: name, type: typeOf(name), bytes: await read(urls.get(name)) }));
const open = async (name: string) => createImageBitmap(new Blob([(await file(name)).bytes]));

/** Ce que porte un morceau : sa couleur et, pour la peau, son relief. */
export interface Look {
  color: Picture;
  relief?: Picture;
}

/** Un seul point blanc, pour un morceau d'une seule couleur (des ongles vernis). */
const PLAIN: Look = { color: { key: 'blanc', type: 'image/png', bytes: Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR42mP4DwABAQEAHLCMmQAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0)) } };

/** Côté des images de la peau : celles du personnage, et celles qu'on montre pendant qu'un curseur glisse. */
const ROUGH_MARK = 'ébauche ';

/** Dessine sur une feuille cachée ; sa mémoire est rendue tout de suite après. */
async function onSheet<T>(size: number, use: (context: CanvasRenderingContext2D) => T | Promise<T>): Promise<T> {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  try {
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error(NO_SKIN);
    return await use(context);
  } finally {
    canvas.width = canvas.height = 0;
  }
}
const NO_SKIN = 'Cet appareil ne peut pas préparer les images de la peau.';

/** Les points d'une image, à cette taille : au plus vingt mégaoctets gardés, le temps de régler un personnage. */
const pixels = once(5, async (at: string) => {
  const [name, size] = [at.split('@')[0]!, Number(at.split('@')[1])];
  const image = await open(name);
  try {
    return await onSheet(size, (context) => {
      context.drawImage(image, 0, 0, size, size);
      return context.getImageData(0, 0, size, size).data;
    });
  } finally {
    image.close();
  }
});
/** Les photos de peau ouvertes : quatre mégaoctets chacune, on n'en garde que ce qu'un mélange demande. */
const photos = once(4, open);

async function encoded(context: CanvasRenderingContext2D, key: string): Promise<Picture> {
  const blob = await new Promise<Blob | null>((done) => context.canvas.toBlob(done, 'image/jpeg', QUALITIES[qualityNow()].jpeg));
  if (!blob) throw new Error(NO_SKIN);
  return { key, type: 'image/jpeg', bytes: new Uint8Array(await blob.arrayBuffer()) };
}

/** La peau d'un personnage : ses photos mélangées, ce que l'on peint dessus, et le relief de ses rides et veines. */
const skin = once(4, async (key: string, recipe: Recipe): Promise<Look> => {
  const level = QUALITIES[qualityNow()];
  const size = key.startsWith(ROUGH_MARK) ? level.rough : level.size;
  const layers = skinOf(recipe);
  const [bitmaps, [a, b, c, young, old]] = await Promise.all([Promise.all(layers.map((l) => photos(l.file))), Promise.all([...DETAILS, ...heightsOf(recipe)].map((name) => pixels(`${name}@${size}`)))]);
  const maps = { a: a!, b: b!, c: c! };
  return onSheet(size, async (context) => {
    bitmaps.forEach((image, i) => {
      context.globalAlpha = layers[i]!.alpha;
      context.drawImage(image, 0, 0, size, size);
    });
    const painted = context.getImageData(0, 0, size, size);
    paintSkin(painted.data, maps, recipe, size);
    context.putImageData(painted, 0, 0);
    const color = await encoded(context, key);
    context.putImageData(new ImageData(reliefOf(young!, old!, maps, recipe, size), size, size), 0, 0);
    return { color, relief: await encoded(context, `relief ${key}`) };
  });
});

/** Rend la mémoire prise pour préparer les peaux (quand on quitte l'écran). */
export const forgetPictures = (): void => [pixels, photos, skin].forEach((c) => c.forget());

/**
 * Ce qui désigne les images d'un morceau : deux morceaux qui ont la même clé les partagent. `rough` : pendant qu'un
 * curseur glisse, une peau plus légère à préparer.
 */
export const pictureKey = (part: Pick<Part, 'kind' | 'id'>, recipe: Recipe, rough = false): string => pictureOf(part, recipe) ?? `${rough ? ROUGH_MARK : ''}${qualityNow()} ${skinKey(recipe)}`;

/** Les images demandées pour cette recette, prêtes à ranger dans un fichier. */
export async function picturesFor(keys: Iterable<string>, recipe: Recipe): Promise<Map<string, Look>> {
  const wanted = [...new Set(keys)];
  const found = await Promise.all(wanted.map(async (key): Promise<Look> => (key === '' ? PLAIN : key.includes('@') ? skin(key, recipe) : { color: await file(key) })));
  return new Map(wanted.map((key, i) => [key, found[i]!]));
}

/** Un nom de fichier sûr (« Inès » → « Inès.glb »). */
export const characterFileName = (name: string): string => `${name.replace(/[\\/:*?"<>|\p{Cc}]+/gu, ' ').replace(/\s+/g, ' ').trim() || 'Personnage'}.glb`;

/** Le fichier complet d'un personnage : son corps, son squelette, son visage, ses images. */
export async function characterFile({ name, recipe }: Pick<Character, 'name' | 'recipe'>): Promise<AssetFile & { bytes: Uint8Array<ArrayBuffer> }> {
  const lib = await characterLibrary();
  const body: Body = buildBody(lib, recipe);
  const pictures = await picturesFor(body.parts.map((p) => pictureKey(p, recipe)), recipe);
  return { name: characterFileName(name), bytes: writeGlb(lib, recipe, body, name, (p, use) => pictures.get(pictureKey(p, recipe))?.[use]) };
}

/** Prend de l'avance sur ce qu'un départ demande, pour que l'écran s'ouvre plus vite. */
export const warmUp = (recipe: Recipe): void => void Promise.all([...skinOf(recipe).map((l) => l.file), ...DETAILS, ...heightsOf(recipe)].map((name) => file(name))).catch(() => undefined);
