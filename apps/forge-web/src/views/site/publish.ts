import { bytesToBase64, sha256Hex, writeZip, type ZipEntry } from '@eco/engine';
import { pageFile, sharePhoto, shownPages, shownPhotos, siteAddress, siteName, sitePage, siteTogether, type ShareImage, type Site } from '@eco/site';
import { drawShare, SHARE_H, SHARE_W } from './share.ts';
import type { KeptPhoto } from './store.ts';

/** Le site publié, au plus : ce qu'un téléphone enregistre sans peine. */
const MAX_BYTES = 64 * 1024 * 1024;
const EXTENSIONS: Record<string, string> = { 'image/webp': 'webp', 'image/jpeg': 'jpg' };

/** Où prendre l'image d'une photo ; une photo absente arrête tout : un site ne part jamais avec un trou. */
export type FindPhoto = (photoId: string) => Promise<KeptPhoto | undefined>;

async function images(site: Site, find: FindPhoto): Promise<Map<string, KeptPhoto>> {
  const all = new Map<string, KeptPhoto>();
  for (const { id } of shownPhotos(site)) {
    if (all.has(id)) continue;
    const kept = await find(id);
    if (!kept || !EXTENSIONS[kept.type]) throw new Error('Une photo du site n’est pas sur cet appareil : redonne-la, ou retire-la, puis recommence.');
    all.set(id, kept);
    // Dans un seul fichier, une photo prend un tiers de place en plus.
    if ([...all.values()].reduce((sum, { bytes }) => sum + bytes.length, 0) * 1.34 > MAX_BYTES) throw new Error('Le site est trop lourd : retire quelques photos.');
  }
  return all;
}

/** Tout le site dans un seul fichier `.html`, pages et photos comprises. */
export async function siteInOneFile(site: Site, name: string, find: FindPhoto): Promise<Uint8Array> {
  const all = await images(site, find);
  const urls = new Map([...all].map(([id, { type, bytes }]) => [id, `data:${type};base64,${bytesToBase64(bytes)}`]));
  return new TextEncoder().encode(siteTogether(site, { name, src: (p) => urls.get(p.id) }));
}

/** Le site pour un hébergeur : un fichier par page (`index.html` d'abord), les photos, et l'image du lien partagé, dans un `.zip`. */
export async function siteZip(site: Site, name: string, find: FindPhoto, draw = drawShare): Promise<Uint8Array> {
  const files: ZipEntry[] = [];
  const paths = new Map<string, string>();
  const all = await images(site, find);
  const used = new Set(shownPhotos({ ...site, address: '' }).map((p) => p.id));
  for (const [id, { type, bytes }] of all) {
    if (!used.has(id)) continue; // celle du lien partagé, qu'aucune page ne montre : elle y sera recadrée
    const path = `photos/photo-${files.length + 1}.${EXTENSIONS[type]}`;
    paths.set(id, path);
    files.push({ path, bytes });
  }
  let image: ShareImage | undefined;
  if (siteAddress(site.address)) {
    const photo = sharePhoto(site);
    const bytes = await draw(site, name, photo && all.get(photo.id));
    // Les messageries gardent l'image sous son nom : une autre image, un autre nom.
    image = { file: `partage-${sha256Hex(bytes).slice(0, 8)}.jpg`, w: SHARE_W, h: SHARE_H, alt: photo?.alt.trim() || siteName(site, name) };
    files.push({ path: image.file, bytes });
  }
  const pages = shownPages(site).map((page) => ({ path: pageFile(site, page.id), bytes: new TextEncoder().encode(sitePage(site, { name, page, image, src: (p) => paths.get(p.id) })) }));
  return writeZip([...pages, ...files], { maxEntries: 200, maxTotalBytes: MAX_BYTES, maxPathChars: 100 });
}
