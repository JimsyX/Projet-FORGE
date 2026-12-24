/**
 * Les images de la fiche d'un jeu (14l-3b), faites sur l'appareil à partir de ses photos : l'icône et la
 * bannière de Google Play, l'image de couverture d'itch.io. Aucune IA, aucun service.
 */
import type { EnginePhoto } from '@eco/engine';
import { LISTING_SHAPES, type MomentImages } from './listing.ts';

/** Le poids que Google accepte pour l'icône. */
export const ICON_MAX_BYTES = 1024 * 1024;
const JPEG_QUALITY = 0.92;
/** Le poids d'une photo : Google en accepte 8 Mo, mais tout le dossier doit tenir dans 64. */
export const PHOTO_MAX_BYTES = 2 * 1024 * 1024;

function canvasOf(width: number, height: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('image impossible à faire sur cet appareil');
  ctx.imageSmoothingQuality = 'high';
  return { canvas, ctx };
}

async function bytesOf(canvas: HTMLCanvasElement, type: 'image/png' | 'image/jpeg', quality = JPEG_QUALITY): Promise<Uint8Array> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
  // Un navigateur qui ne connaît pas ce type rend un PNG sans prévenir : le magasin le refuserait.
  if (!blob || blob.type !== type) throw new Error('image impossible à faire sur cet appareil');
  return new Uint8Array(await blob.arrayBuffer());
}

/** Une photo du moteur → un JPEG (sans transparence, comme les magasins le demandent). */
export async function photoJpeg(photo: EnginePhoto): Promise<Uint8Array> {
  const { canvas, ctx } = canvasOf(photo.width, photo.height);
  ctx.putImageData(new ImageData(new Uint8ClampedArray(photo.data), photo.width, photo.height), 0, 0);
  let bytes = await bytesOf(canvas, 'image/jpeg');
  // Une image pleine de grain (le papier du crayonné…) pèse lourd : un peu moins de finesse la ramène.
  for (const quality of [0.85, 0.75, 0.6]) if (bytes.length > PHOTO_MAX_BYTES) bytes = await bytesOf(canvas, 'image/jpeg', quality);
  return bytes;
}

/** Les photos d'un instant, dans l'ordre de `LISTING_SHAPES` → les images à garder pour la fiche. */
export async function momentImages(photos: readonly EnginePhoto[]): Promise<MomentImages> {
  const images: Partial<MomentImages> = {};
  for (const [i, { id }] of LISTING_SHAPES.entries()) images[id] = await photoJpeg(photos[i]!);
  return images as MomentImages;
}

export const openImage = (bytes: Uint8Array): Promise<ImageBitmap> => createImageBitmap(new Blob([bytes as BlobPart], { type: 'image/jpeg' }));

/** Le milieu de l'image, à la forme voulue, sans la déformer. */
function fill(ctx: CanvasRenderingContext2D, image: ImageBitmap, width: number, height: number): void {
  const scale = Math.max(width / image.width, height / image.height);
  const [w, h] = [image.width * scale, image.height * scale];
  ctx.drawImage(image, (width - w) / 2, (height - h) / 2, w, h);
}

/** L'icône : un carré PNG de 512 points (le magasin arrondit lui-même les coins). */
export async function storeIcon(image: ImageBitmap): Promise<Uint8Array> {
  const { canvas, ctx } = canvasOf(512, 512);
  fill(ctx, image, 512, 512);
  const bytes = await bytesOf(canvas, 'image/png');
  if (bytes.length > ICON_MAX_BYTES) throw new Error('l’icône dépasse le poids accepté par Google Play (1 Mo)');
  return bytes;
}

/** Coupe le titre en lignes qui tiennent dans `room` ; `null` s'il en faut trop, ou si un mot est trop long. */
export function titleLines(title: string, room: number, lines: number, measure: (text: string) => number): string[] | null {
  const out: string[] = [];
  for (const word of title.split(/\s+/).filter(Boolean)) {
    const last = out.at(-1);
    if (last !== undefined && measure(`${last} ${word}`) <= room) out[out.length - 1] = `${last} ${word}`;
    else if (measure(word) <= room) out.push(word);
    else return null;
  }
  return out.length <= lines ? out : null;
}

const FONT = '"Space Grotesk Variable", system-ui, sans-serif';

/** Une image de présentation : la photo du jeu, assombrie vers le bas, et son nom. */
export async function storeBanner(image: ImageBitmap, title: string, width: number, height: number): Promise<Uint8Array> {
  const { canvas, ctx } = canvasOf(width, height);
  fill(ctx, image, width, height);
  const shade = ctx.createLinearGradient(0, height * 0.35, 0, height);
  shade.addColorStop(0, 'rgba(12, 11, 20, 0)');
  shade.addColorStop(1, 'rgba(12, 11, 20, 0.82)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, width, height);

  // Google coupe parfois les bords : le nom garde une marge, et se fait plus petit plutôt que de déborder.
  const room = width * 0.84;
  const font = (size: number) => `700 ${size}px ${FONT}`;
  await document.fonts?.load(font(64), title).catch(() => undefined);
  let size = Math.round(height * 0.17);
  let lines: string[] | null = null;
  for (; size >= 16 && !lines; size -= 2) {
    ctx.font = font(size);
    lines = titleLines(title, room, 2, (t) => ctx.measureText(t).width);
  }
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur = size * 0.25;
  const shown = lines ?? [title];
  shown.forEach((line, i) => ctx.fillText(line, width / 2, height * 0.88 - (shown.length - 1 - i) * size * 1.12, room));
  return bytesOf(canvas, 'image/jpeg');
}
