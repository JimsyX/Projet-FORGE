import { bytesToBase64, writeZip, type ZipEntry } from '@eco/engine';
import { sitePage, sitePhotos, type Site } from '@eco/site';
import type { KeptPhoto } from './store.ts';

/** Le site publié, au plus : ce qu'un téléphone enregistre sans peine. */
const MAX_BYTES = 64 * 1024 * 1024;
const EXTENSIONS: Record<string, string> = { 'image/webp': 'webp', 'image/jpeg': 'jpg' };

/** Où prendre l'image d'une photo ; une photo absente arrête tout : un site ne part jamais avec un trou. */
export type FindPhoto = (photoId: string) => Promise<KeptPhoto | undefined>;

async function images(site: Site, find: FindPhoto): Promise<Map<string, KeptPhoto>> {
  const all = new Map<string, KeptPhoto>();
  for (const { id } of sitePhotos(site)) {
    if (all.has(id)) continue;
    const kept = await find(id);
    if (!kept || !EXTENSIONS[kept.type]) throw new Error('Une photo du site n’est pas sur cet appareil : redonne-la, ou retire-la, puis recommence.');
    all.set(id, kept);
    // Dans une page seule, une photo prend un tiers de place en plus.
    if ([...all.values()].reduce((sum, { bytes }) => sum + bytes.length, 0) * 1.34 > MAX_BYTES) throw new Error('Le site est trop lourd : retire quelques photos.');
  }
  return all;
}

/** Tout le site dans une seule page `.html`, photos comprises. */
export async function siteInOnePage(site: Site, name: string, find: FindPhoto): Promise<Uint8Array> {
  const all = await images(site, find);
  const urls = new Map([...all].map(([id, { type, bytes }]) => [id, `data:${type};base64,${bytesToBase64(bytes)}`]));
  return new TextEncoder().encode(sitePage(site, { name, src: (p) => urls.get(p.id) }));
}

/** Le site pour un hébergeur : `index.html` et ses photos à côté, dans un `.zip`. */
export async function siteZip(site: Site, name: string, find: FindPhoto): Promise<Uint8Array> {
  const files: ZipEntry[] = [];
  const paths = new Map<string, string>();
  for (const [id, { type, bytes }] of await images(site, find)) {
    const path = `photos/photo-${files.length + 1}.${EXTENSIONS[type]}`;
    paths.set(id, path);
    files.push({ path, bytes });
  }
  const page = new TextEncoder().encode(sitePage(site, { name, src: (p) => paths.get(p.id) }));
  return writeZip([{ path: 'index.html', bytes: page }, ...files], { maxEntries: 200, maxTotalBytes: MAX_BYTES, maxPathChars: 100 });
}
