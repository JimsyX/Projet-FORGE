/**
 * Fabrique les deux images de la peau d'un personnage : ses photos mélangées avec ce que l'on peint dessus, et le relief
 * de ses rides et veines. Le même calcul sert dans un « worker » (à côté de l'écran, qui ne se fige pas) et, si
 * l'appareil ne sait pas dessiner là, dans la page (voir `skin-service.ts`).
 */
import { DETAILS, heightsOf, paintSkin, reliefOf, skinOf, type Recipe } from '@boreal/characters-core';

export interface SkinJob {
  recipe: Recipe;
  /** Côté des images. */
  size: number;
  /** Qualité du JPEG, de 0 à 1. */
  jpeg: number;
}

export interface MadeSkin {
  color: Uint8Array<ArrayBuffer>;
  relief: Uint8Array<ArrayBuffer>;
  /** Millisecondes : le calcul des points, puis leur mise en JPEG. */
  paint: number;
  encode: number;
}

export type Drawing = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Ce qui change entre la page et le worker : la feuille cachée où l'on dessine. */
export interface Sheets {
  open(size: number): Drawing | null;
  encode(drawing: Drawing, quality: number): Promise<Blob | null>;
}

export const NO_SKIN = 'Cet appareil ne peut pas préparer les images de la peau.';

/** Les images dont cette peau a besoin. */
export const filesOf = (recipe: Recipe): string[] => [...new Set([...skinOf(recipe).map((l) => l.file), ...DETAILS, ...heightsOf(recipe)])];

/** Garde les derniers résultats ; un échec est oublié, pour réessayer. */
function keep<V>(limit: number, make: (key: string) => Promise<V>, drop?: (value: V) => void) {
  const known = new Map<string, Promise<V>>();
  return (key: string): Promise<V> => {
    const found = known.get(key) ?? make(key);
    known.delete(key);
    known.set(key, found);
    found.catch(() => known.delete(key));
    if (known.size > limit) {
      const [oldest, value] = known.entries().next().value!;
      known.delete(oldest);
      if (drop) void value.then(drop, () => undefined);
    }
    return found;
  };
}

export function createSkinMaker(sheets: Sheets, read: (name: string) => Promise<Uint8Array<ArrayBuffer>>): (job: SkinJob) => Promise<MadeSkin> {
  const open = async (name: string) => createImageBitmap(new Blob([await read(name)]));

  /** Dessine sur une feuille cachée ; sa mémoire est rendue tout de suite après. */
  async function onSheet<T>(size: number, use: (drawing: Drawing) => T | Promise<T>): Promise<T> {
    const drawing = sheets.open(size);
    if (!drawing) throw new Error(NO_SKIN);
    try {
      return await use(drawing);
    } finally {
      drawing.canvas.width = drawing.canvas.height = 0;
    }
  }

  /** Les points d'une image, à cette taille : au plus vingt mégaoctets gardés, le temps de régler un personnage. */
  const pixels = keep(5, async (at) => {
    const [name, size] = [at.split('@')[0]!, Number(at.split('@')[1])];
    const image = await open(name);
    try {
      return await onSheet(size, (drawing) => {
        drawing.drawImage(image, 0, 0, size, size);
        return drawing.getImageData(0, 0, size, size).data;
      });
    } finally {
      image.close();
    }
  });
  /** Les photos de peau ouvertes : quatre mégaoctets chacune, on n'en garde que ce qu'un mélange demande. */
  const photos = keep(4, open);

  const encoded = async (drawing: Drawing, quality: number) => {
    const blob = await sheets.encode(drawing, quality);
    if (!blob) throw new Error(NO_SKIN);
    return new Uint8Array(await blob.arrayBuffer());
  };

  return async ({ recipe, size, jpeg }) => {
    const layers = skinOf(recipe);
    const [images, [a, b, c, young, old]] = await Promise.all([Promise.all(layers.map((l) => photos(l.file))), Promise.all([...DETAILS, ...heightsOf(recipe)].map((name) => pixels(`${name}@${size}`)))]);
    const maps = { a: a!, b: b!, c: c! };
    return onSheet(size, async (drawing) => {
      const start = performance.now();
      images.forEach((image, i) => {
        drawing.globalAlpha = layers[i]!.alpha;
        drawing.drawImage(image, 0, 0, size, size);
      });
      const painted = drawing.getImageData(0, 0, size, size);
      paintSkin(painted.data, maps, recipe, size);
      const relief = new ImageData(reliefOf(young!, old!, maps, recipe, size), size, size);
      const drawn = performance.now();
      drawing.putImageData(painted, 0, 0);
      const color = await encoded(drawing, jpeg);
      drawing.putImageData(relief, 0, 0);
      return { color, relief: await encoded(drawing, jpeg), paint: drawn - start, encode: performance.now() - drawn };
    });
  };
}
