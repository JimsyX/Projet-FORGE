/**
 * L'atelier des personnages : la bibliothèque rangée dans Forge (lue une fois, sans réseau dans l'application
 * installée), les images, et le fichier d'un personnage.
 */
import { buildBody, openLibrary, pictureOf, skinKey, writeGlb, type Body, type Library, type Part, type Picture, type Recipe } from '@boreal/characters-core';
import corps from '@boreal/characters-core/data/corps.bin?url';
import type { AssetFile } from '@eco/engine';
import { QUALITIES, qualityNow } from './quality.ts';
import type { Character } from './shelf.ts';
import { filesOf } from './skin-maker.ts';
import { skinService } from './skin-service.ts';
import { longestPause, measureSkin, type SkinSpeed } from './skin-speed.ts';

const images = import.meta.glob<string>('../../../../../boreal/characters/core/data/images/*', { query: '?url', import: 'default', eager: true });
const urls = new Map(Object.entries(images).map(([path, url]) => [path.slice(path.lastIndexOf('/') + 1), url]));

const presets = import.meta.glob<string>('../../../../../boreal/characters/core/data/presets/*.jpg', { query: '?url', import: 'default', eager: true });
/** La photo d'un départ (« Inès »). */
export const presetPhoto = (name: string): string | undefined => presets[`../../../../../boreal/characters/core/data/presets/${name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()}.jpg`];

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
/** Ce que porte un morceau : sa couleur et, pour la peau, son relief. */
export interface Look {
  color: Picture;
  relief?: Picture;
}

/** Un seul point blanc, pour un morceau d'une seule couleur (des ongles vernis). */
const PLAIN: Look = { color: { key: 'blanc', type: 'image/png', bytes: Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR42mP4DwABAQEAHLCMmQAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0)) } };

/** Côté des images de la peau : celles du personnage, et celles qu'on montre pendant qu'un curseur glisse. */
const ROUGH_MARK = 'ébauche ';

/** Les peaux se font dans un worker : l'écran ne se fige pas pendant qu'un curseur glisse. */
const painter = skinService(async (name) => (await file(name)).bytes as Uint8Array<ArrayBuffer>);

/** La peau d'un personnage : ses photos mélangées, ce que l'on peint dessus, et le relief de ses rides et veines. */
const skin = once(4, async (key: string, recipe: Recipe): Promise<Look> => {
  const level = QUALITIES[qualityNow()];
  const made = await painter.make({ recipe, size: key.startsWith(ROUGH_MARK) ? level.rough : level.size, jpeg: level.jpeg });
  return { color: { key, type: 'image/jpeg', bytes: made.color }, relief: { key: `relief ${key}`, type: 'image/jpeg', bytes: made.relief } };
});

/** Mesure la peau de ce personnage sur cet appareil. `pause` : la plus longue pause de l'écran (ms). */
export async function skinSpeed(recipe: Recipe): Promise<{ speeds: SkinSpeed[]; pause: number; aside: boolean }> {
  let speeds: SkinSpeed[] = [];
  const pause = await longestPause(async () => void (speeds = await measureSkin((job) => painter.make(job), recipe)));
  return { speeds, pause, aside: painter.place === 'worker' };
}

/** Rend la mémoire prise pour préparer les peaux (quand on quitte l'écran). */
export function forgetPictures(): void {
  skin.forget();
  painter.close();
}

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
export const warmUp = (recipe: Recipe): void => void Promise.all(filesOf(recipe).map((name) => file(name))).catch(() => undefined);
