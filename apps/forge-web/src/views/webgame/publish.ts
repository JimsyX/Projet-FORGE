/**
 * Un jeu web apporté à Forge → une application Android, Windows ou Linux (15-2).
 *
 * En clair : les fichiers du jeu partent tels quels, dans un seul fichier rangé, avec la boîte fermée où il
 * tourne dans Forge et dans Boreal. Le joueur reçoit donc exactement ce que l'auteur a essayé. Son icône est
 * celle que le jeu a déjà.
 */
import { packWebApp, screenOf, WebAppError, type WebApp, type WebFile, type WebScreen } from '@eco/web-app';
import type { GameToPublish } from '../../desktop.ts';
import { desktopApp, readerFile, type AppFile, type DesktopSystem } from '../engine/desktop-publish.ts';
import { androidIcon } from '../PublishKey.tsx';
import { webGames } from './shelf.ts';

export interface WebGameSource {
  projectId: string;
  /** L'empreinte des fichiers du projet : ce sont ceux-là qu'on publie, pas d'autres. */
  print: string;
  name: string;
  version: string;
  /** Le choix de l'auteur ; sans lui, ce que dit le jeu. */
  screen?: WebScreen | undefined;
}

const SIDE = 512;

/** L'image `file`, entière, dans un carré ; `undefined` si l'appareil ne sait pas la lire. */
async function squarePicture(file: WebFile, opaque: boolean): Promise<Uint8Array | undefined> {
  // Une image vectorielle ou une icône de site ne se lit que comme sur une page : dans une balise.
  const url = URL.createObjectURL(new Blob([file.blob], { type: file.type }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = SIDE;
    const ctx = canvas.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    // Une image vectorielle peut ne pas dire sa taille : elle est alors prise carrée.
    const [w, h] = [image.naturalWidth || SIDE, image.naturalHeight || SIDE];
    const scale = SIDE / Math.max(w, h);
    ctx.drawImage(image, (SIDE - w * scale) / 2, (SIDE - h * scale) / 2, w * scale, h * scale);
    if (opaque) {
      ctx.globalCompositeOperation = 'destination-over';
      ctx.fillStyle = backdrop(ctx);
      ctx.fillRect(0, 0, SIDE, SIDE);
    }
    const png = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
    return png ? new Uint8Array(await png.arrayBuffer()) : undefined;
  } catch {
    return undefined;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Le fond d'une icône transparente : sombre derrière un dessin clair, blanc derrière les autres. */
function backdrop(ctx: CanvasRenderingContext2D): string {
  const { data } = ctx.getImageData(0, 0, SIDE, SIDE);
  let light = 0;
  let seen = 0;
  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3]!;
    light += alpha * (0.299 * data[i]! + 0.587 * data[i + 1]! + 0.114 * data[i + 2]!);
    seen += alpha;
  }
  return seen && light / seen > 200 ? '#10131f' : '#ffffff';
}

const pictureOf = async (app: WebApp, opaque: boolean) => {
  const file = app.files.find((f) => f.path === app.icon);
  return file && squarePicture(file, opaque);
};

/** Le jeu du projet, tel qu'il est gardé sur cet appareil. */
async function appOf({ projectId, print }: WebGameSource): Promise<WebApp> {
  const app = await webGames().get(projectId);
  if (app?.print !== print) throw new WebAppError('Les fichiers de ce jeu ne sont pas sur cet appareil. Va dans « Créer », et redonne son fichier.');
  return app;
}

/** Ce que le jeu dit de l'écran, si ses fichiers sont là. */
export const suggestedScreen = async (projectId: string): Promise<WebScreen> => {
  const app = await webGames().get(projectId);
  return app ? screenOf(app) : 'any';
};

/** Pour un APK ou Google Play. */
export async function androidWebGame(source: WebGameSource): Promise<GameToPublish> {
  const app = await appOf(source);
  const [game, icon, screen] = await Promise.all([packWebApp(app, source.name), pictureOf(app, true).then(androidIcon), source.screen ?? screenOf(app)]);
  return { game, icon, screen };
}

/** Pour Windows ou Linux. */
export async function desktopWebGame(source: WebGameSource, system: DesktopSystem): Promise<AppFile> {
  const app = await appOf(source);
  const what = 'Le lecteur de jeux web';
  const [files, cover, screen, page, frame] = await Promise.all([packWebApp(app, source.name), pictureOf(app, false), source.screen ?? screenOf(app), readerFile('jeu-web.txt', what), readerFile('boite.txt', what)]);
  const { name, version, projectId } = source;
  return desktopApp({ name, version, projectId, page, cover, web: { frame, files, screen } }, system);
}
