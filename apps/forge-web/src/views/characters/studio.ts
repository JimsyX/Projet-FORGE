/**
 * L'atelier des personnages : la bibliothèque rangée dans Forge (lue une fois, sans réseau dans l'application
 * installée), les images, et le fichier d'un personnage.
 */
import { buildBody, openLibrary, pictureOf, skinKey, skinOf, writeGlb, type Body, type Library, type Part, type Picture, type Recipe, type SkinLayer } from '@eco/characters';
import corps from '@eco/characters/data/corps.bin?url';
import type { AssetFile } from '@eco/engine';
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

/** Garde une promesse ; un échec est oublié, pour réessayer. */
function once<K, V>(limit: number, make: (key: K) => Promise<V>): (key: K) => Promise<V> {
  const known = new Map<K, Promise<V>>();
  return (key) => {
    let found = known.get(key);
    if (found) known.delete(key);
    else {
      found = make(key);
      found.catch(() => known.delete(key));
    }
    // Le plus récent à la fin ; le plus ancien cède sa place.
    known.set(key, found);
    if (known.size > limit) known.delete(known.keys().next().value!);
    return found;
  };
}

const library = once(1, async (_: 'corps') => openLibrary(await read(corps)));
/** Le corps, les vêtements et les réglages. */
export const characterLibrary = (): Promise<Library> => library('corps');

const typeOf = (name: string): Picture['type'] => (name.endsWith('.png') ? 'image/png' : 'image/jpeg');
const file = once(40, async (name: string): Promise<Picture> => ({ key: name, type: typeOf(name), bytes: await read(urls.get(name)) }));
/** Les images de peau ouvertes : quatre mégaoctets chacune, on n'en garde que ce qu'un mélange demande. */
const opened = once(5, async (name: string) => createImageBitmap(new Blob([(await file(name)).bytes])));

/** Côté de l'image de la peau. */
const SKIN = 1024;

async function mixed(layers: readonly SkinLayer[], key: string): Promise<Picture> {
  if (layers.length === 1) return file(layers[0]!.file);
  const bitmaps = await Promise.all(layers.map((l) => opened(l.file)));
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SKIN;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Cet appareil ne peut pas mélanger les images de la peau.');
  bitmaps.forEach((image, i) => {
    context.globalAlpha = layers[i]!.alpha;
    context.drawImage(image, 0, 0, SKIN, SKIN);
  });
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.9));
  // La mémoire du dessin est rendue tout de suite.
  canvas.width = canvas.height = 0;
  if (!blob) throw new Error('Cet appareil ne peut pas mélanger les images de la peau.');
  return { key, type: 'image/jpeg', bytes: new Uint8Array(await blob.arrayBuffer()) };
}
const skin = once(4, (key: string) => mixed(key.split(' ').map((l) => ({ file: l.split('@')[0]!, alpha: Number(l.split('@')[1]) })), key));

/** Ce qui désigne l'image d'un morceau : deux morceaux qui ont le même la partagent. */
export const pictureKey = (part: Pick<Part, 'kind' | 'id'>, recipe: Recipe): string => pictureOf(part, recipe) ?? skinKey(recipe);

/** Les images demandées, prêtes à ranger dans un fichier. */
export async function picturesFor(keys: Iterable<string>): Promise<Map<string, Picture>> {
  const wanted = [...new Set(keys)];
  const found = await Promise.all(wanted.map((key) => (key.includes('@') ? skin(key) : file(key))));
  return new Map(wanted.map((key, i) => [key, found[i]!]));
}

/** Un nom de fichier sûr (« Inès » → « Inès.glb »). */
export const characterFileName = (name: string): string => `${name.replace(/[\\/:*?"<>|\p{Cc}]+/gu, ' ').replace(/\s+/g, ' ').trim() || 'Personnage'}.glb`;

/** Le fichier complet d'un personnage : son corps, son squelette, son visage, ses images. */
export async function characterFile({ name, recipe }: Pick<Character, 'name' | 'recipe'>): Promise<AssetFile & { bytes: Uint8Array<ArrayBuffer> }> {
  const lib = await characterLibrary();
  const body: Body = buildBody(lib, recipe);
  const pictures = await picturesFor(body.parts.map((p) => pictureKey(p, recipe)));
  return { name: characterFileName(name), bytes: writeGlb(lib, recipe, body, name, (p) => pictures.get(pictureKey(p, recipe))) };
}

/** Prend de l'avance sur ce qu'un départ demande, pour que l'écran s'ouvre plus vite. */
export const warmUp = (recipe: Recipe): void => void picturesFor(skinOf(recipe).map((l) => l.file)).catch(() => undefined);
