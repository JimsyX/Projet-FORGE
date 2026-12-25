/**
 * Un jeu → une application Windows ou Linux (14l-2), rangée dans un petit lecteur que Forge a déjà en lui.
 * Rien n'est demandé à Internet, et rien n'y est envoyé.
 *
 * Un jeu de Forge y entre avec sa page web (14l-1) ; un jeu web (15-2), avec sa boîte et ses fichiers
 * (views/webgame/publish.ts).
 */
import { DesktopAppError, makeLinuxApp, makeWindowsApp, WINDOW_ICON, type WebGameParts } from '@eco/desktop-app';
import { gameFileName, readGame, webPageSaveId } from '@eco/engine';
import { iconFromCover, iconPixels } from './game-export.ts';
import { webPageOf } from './web-publish.ts';

export type DesktopSystem = 'windows' | 'linux';

const MIB = 1024 * 1024;
/** La limite d'enregistrement de l'application Forge. */
const MAX_BYTES = 64 * MIB;

/** Un fichier du lecteur, rangé dans l'interface de Forge ; `what` : son nom, s'il manque. */
export async function readerFile(file: string, what: string): Promise<Uint8Array> {
  const response = await fetch(`${import.meta.env.BASE_URL}lecteur/${file}`);
  // Un serveur d'essai répond la page d'accueil quand le fichier manque.
  if (!response.ok || response.headers.get('content-type')?.startsWith('text/html')) throw new DesktopAppError(`${what} n’est pas rangé dans cette version de Forge.`);
  return new Uint8Array(await response.arrayBuffer());
}

export interface DesktopGame {
  name: string;
  version: string;
  projectId: string;
  page: Uint8Array;
  /** L'image du jeu (PNG), dont on fait son icône. */
  cover?: Uint8Array | undefined;
  web?: WebGameParts | undefined;
}

export interface AppFile {
  name: string;
  bytes: Uint8Array;
}

/** L'application d'un jeu de Forge (`bytes` : son `.forgejeu`), et le nom de son fichier. */
export async function desktopAppOf(bytes: Uint8Array, projectId: string, system: DesktopSystem): Promise<AppFile> {
  const { name, version, cover } = readGame(bytes);
  return desktopApp({ name, version, cover, projectId, page: await webPageOf(bytes, projectId) }, system);
}

/** Range un jeu dans le lecteur modèle, construit par GitHub (apps/player-desktop). */
export async function desktopApp({ name, version, projectId, page, cover, web }: DesktopGame, system: DesktopSystem): Promise<AppFile> {
  const model = await readerFile(`lecteur-${system}.bin`, `Le lecteur ${system === 'windows' ? 'Windows' : 'Linux'}`);
  // Le même numéro que la page web du jeu ; mais une application garde sa partie à elle, dans son dossier.
  const app = { name, id: webPageSaveId(projectId), page, web };
  const picture = (side: number) => cover && iconPixels(cover, side);
  let file: AppFile;
  if (system === 'windows') {
    const fileName = gameFileName(name, '.exe');
    const icons = (await Promise.all([16, 24, 32, 48].map(picture))).filter((i) => i !== undefined);
    file = { name: fileName, bytes: makeWindowsApp(model, { ...app, version, fileName, icons, bigIcon: cover && (await iconFromCover(cover, 256)) }) };
  } else {
    file = { name: gameFileName(`${name} - Linux`, '.tar.gz'), bytes: await makeLinuxApp(model, { ...app, fileName: gameFileName(name, ''), icon: await picture(WINDOW_ICON) }) };
  }
  if (file.bytes.length > MAX_BYTES) throw new DesktopAppError(`Ce jeu est trop lourd : l’application ferait ${Math.ceil(file.bytes.length / MIB)} Mo (${MAX_BYTES / MIB} Mo au plus). Allège ses modèles ou ses sons.`);
  return file;
}
