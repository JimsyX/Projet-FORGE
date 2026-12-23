/**
 * Un jeu de Forge → une application Windows ou Linux (14l-2) : la page web du jeu (14l-1), rangée dans
 * un petit lecteur que Forge a déjà en lui. Rien n'est demandé à Internet, et rien n'y est envoyé.
 */
import { DesktopAppError, makeLinuxApp, makeWindowsApp, WINDOW_ICON } from '@eco/desktop-app';
import { gameFileName, readGame, webPageSaveId } from '@eco/engine';
import { iconFromCover, iconPixels } from './game-export.ts';
import { webPageOf } from './web-publish.ts';

export type DesktopSystem = 'windows' | 'linux';

const MIB = 1024 * 1024;
/** La limite d'enregistrement de l'application Forge. */
const MAX_BYTES = 64 * MIB;

/** Les lecteurs modèles : construits par GitHub (apps/player-desktop), rangés dans l'interface de Forge. */
async function reader(system: DesktopSystem): Promise<Uint8Array> {
  const response = await fetch(`${import.meta.env.BASE_URL}lecteur/lecteur-${system}.bin`);
  // Un serveur d'essai répond la page d'accueil quand le fichier manque.
  if (!response.ok || response.headers.get('content-type')?.startsWith('text/html')) throw new DesktopAppError(`Le lecteur ${system === 'windows' ? 'Windows' : 'Linux'} n’est pas rangé dans cette version de Forge.`);
  return new Uint8Array(await response.arrayBuffer());
}

/** L'application du jeu `bytes` (un `.forgejeu`), et le nom de son fichier. */
export async function desktopAppOf(bytes: Uint8Array, projectId: string, system: DesktopSystem): Promise<{ name: string; bytes: Uint8Array }> {
  const { name, version, cover } = readGame(bytes);
  const [model, page] = await Promise.all([reader(system), webPageOf(bytes, projectId)]);
  // La même sauvegarde que la page web a le même nom, mais chaque application garde la sienne, dans son dossier.
  const app = { name, id: webPageSaveId(projectId), page };
  const picture = (side: number) => cover && iconPixels(cover, side);
  let file: { name: string; bytes: Uint8Array };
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
