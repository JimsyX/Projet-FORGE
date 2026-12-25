import { sha256Hex } from '@eco/engine';
import type { SitePhoto } from '@eco/site';
import type { KeptPhoto } from './store.ts';

/**
 * Prépare une photo pour un site (15-3a), sur l'appareil, sans l'envoyer nulle part.
 *
 * En clair : une photo de téléphone pèse souvent plus de 4 Mo, et porte la date, le modèle de
 * l'appareil et parfois **l'endroit exact** où elle a été prise. Forge la redessine à la taille d'un
 * site : elle devient légère, et seule l'image reste.
 */
export const PHOTO_SIDE = 1600;
const QUALITY = 0.82;
const MAX_FILE = 60 * 1024 * 1024;
const MAX_PIXELS = 120_000_000;

/** La taille d'une photo ramenée à `max` sur son grand côté ; jamais agrandie. */
export function fitPhoto(w: number, h: number, max = PHOTO_SIDE): { w: number; h: number } {
  const scale = Math.min(1, max / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * scale)), h: Math.max(1, Math.round(h * scale)) };
}

const refuse = (name: string, why: string) => new Error(`« ${name} » : ${why}`);

export async function lightenPhoto(file: File): Promise<{ photo: SitePhoto; kept: KeptPhoto }> {
  if (file.size > MAX_FILE) throw refuse(file.name, 'ce fichier est trop lourd (60 Mo au plus).');
  const url = URL.createObjectURL(file);
  try {
    // Une balise image : le navigateur remet lui-même la photo dans le bon sens.
    const image = new Image();
    image.src = url;
    await image.decode().catch(() => {
      throw refuse(file.name, 'Forge ne sait pas lire cette image. Essaie un fichier .jpg, .png ou .webp.');
    });
    if (!image.naturalWidth || !image.naturalHeight) throw refuse(file.name, 'cette image n’a pas de taille.');
    if (image.naturalWidth * image.naturalHeight > MAX_PIXELS) throw refuse(file.name, 'cette image a trop de points.');
    const { w, h } = fitPhoto(image.naturalWidth, image.naturalHeight);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const pen = canvas.getContext('2d');
    if (!pen) throw refuse(file.name, 'cet appareil ne peut pas préparer l’image.');
    pen.imageSmoothingQuality = 'high';
    pen.drawImage(image, 0, 0, w, h);
    const make = (type: string) => new Promise<Blob | null>((done) => canvas.toBlob(done, type, QUALITY));
    let blob = await make('image/webp');
    if (blob?.type !== 'image/webp') {
      // Ce navigateur n'écrit pas le WebP (Safari, Forge sous Linux) : en JPEG, sur fond blanc.
      pen.globalCompositeOperation = 'destination-over';
      pen.fillStyle = '#fff';
      pen.fillRect(0, 0, w, h);
      blob = await make('image/jpeg');
    }
    canvas.width = 0;
    if (!blob) throw refuse(file.name, 'cet appareil ne peut pas préparer l’image.');
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return { photo: { id: sha256Hex(bytes).slice(0, 32), w, h, alt: '' }, kept: { type: blob.type, bytes } };
  } finally {
    URL.revokeObjectURL(url);
  }
}
