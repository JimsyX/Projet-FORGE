import { siteAbout, siteName, themeOf, type Site } from '@eco/site';
import type { KeptPhoto } from './store.ts';

/**
 * L'image que montre un lien partagé (15-3b), préparée sur l'appareil : la photo recadrée à la forme
 * qu'attendent les messageries, ou, sans photo, le nom du site aux couleurs de son thème.
 */
export const SHARE_W = 1200;
export const SHARE_H = 630;
/** WhatsApp demande moins de 600 ko ; en pratique, au-delà de 300 ko, l'image manque parfois. */
const MAX_BYTES = 280 * 1024;

/** Coupe un texte en lignes qui tiennent dans `width` ; `undefined` : il en faudrait plus que `max`. */
export function wrapWords(text: string, width: number, max: number, measure: (line: string) => number): string[] | undefined {
  const lines: string[] = [];
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const longer = lines.length ? `${lines.at(-1)!} ${word}` : word;
    if (lines.length && measure(longer) <= width) lines[lines.length - 1] = longer;
    else lines.push(word);
    if (lines.length > max || measure(lines.at(-1)!) > width) return undefined;
  }
  return lines;
}

const MARGIN = 100;
const LINE = 1.18;
interface Words { lines: string[]; font: string; step: number }

/** Le plus gros texte qui tient, parmi des tailles et leur nombre de lignes ; à la dernière, il est coupé. */
function fit(pen: CanvasRenderingContext2D, text: string, font: (size: number) => string, sizes: readonly (readonly [size: number, max: number])[]): Words {
  const measure = (line: string) => pen.measureText(line).width;
  let shown = text;
  let words: Words = { lines: [], font: pen.font, step: 0 };
  for (const [i, [size, max]] of sizes.entries()) {
    pen.font = font(size);
    let lines = wrapWords(shown, SHARE_W - 2 * MARGIN, max, measure);
    while (!lines && i === sizes.length - 1 && shown.length > 1) {
      shown = `${shown.slice(0, Math.floor(shown.length * 0.9)).trimEnd().replace(/…$/, '')}…`;
      lines = wrapWords(shown, SHARE_W - 2 * MARGIN, max, measure);
    }
    words = { lines: lines ?? [], font: pen.font, step: size * LINE };
    if (lines) break;
  }
  return words;
}

export async function drawShare(site: Site, name: string, photo: KeptPhoto | undefined): Promise<Uint8Array> {
  const canvas = document.createElement('canvas');
  canvas.width = SHARE_W;
  canvas.height = SHARE_H;
  const pen = canvas.getContext('2d');
  if (!pen) throw new Error('Cet appareil ne peut pas préparer l’image du lien partagé.');
  if (photo) {
    const url = URL.createObjectURL(new Blob([photo.bytes as BlobPart], { type: photo.type }));
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      const scale = Math.max(SHARE_W / image.naturalWidth, SHARE_H / image.naturalHeight);
      const [w, h] = [image.naturalWidth * scale, image.naturalHeight * scale];
      pen.fillStyle = '#fff';
      pen.fillRect(0, 0, SHARE_W, SHARE_H);
      pen.imageSmoothingQuality = 'high';
      pen.drawImage(image, (SHARE_W - w) / 2, (SHARE_H - h) / 2, w, h);
    } finally {
      URL.revokeObjectURL(url);
    }
  } else {
    const theme = themeOf(site.theme);
    const paint = pen.createLinearGradient(0, 0, SHARE_W, SHARE_H);
    paint.addColorStop(0, theme.hero[0]);
    paint.addColorStop(1, theme.hero[1]);
    pen.fillStyle = paint;
    pen.fillRect(0, 0, SHARE_W, SHARE_H);
    // Un trait, le nom, la phrase : le tout au milieu de la hauteur, sans jamais en sortir.
    const title = fit(pen, siteName(site, name), (size) => `700 ${size}px ${theme.head}`, [[112, 2], [92, 3], [76, 3], [62, 3]]);
    const about = fit(pen, siteAbout(site, name).description, (size) => `400 ${size}px ${theme.font}`, [[42, 2]]);
    const [bar, gap] = [50, about.lines.length ? 24 : 0];
    let y = (SHARE_H - bar - title.lines.length * title.step - gap - about.lines.length * about.step) / 2;
    pen.fillStyle = theme.heroButton?.[0] ?? theme.accent;
    pen.fillRect(MARGIN, y, 90, 12);
    y += bar;
    pen.fillStyle = theme.heroInk;
    pen.textBaseline = 'middle';
    for (const words of [title, about]) {
      pen.font = words.font;
      for (const line of words.lines) {
        pen.fillText(line, MARGIN, y + words.step / 2);
        y += words.step;
      }
      y += gap;
    }
  }
  let blob: Blob | null = null;
  for (const quality of [0.86, 0.75, 0.62, 0.5]) {
    blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', quality));
    if (blob && blob.size <= MAX_BYTES) break;
  }
  canvas.width = 0;
  if (!blob) throw new Error('Cet appareil ne peut pas préparer l’image du lien partagé.');
  return new Uint8Array(await blob.arrayBuffer());
}
