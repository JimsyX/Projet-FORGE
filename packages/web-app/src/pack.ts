import { ArchiveError, openArchive, WEB_APP_LIMITS, writeArchive } from './archive.ts';
import { typeOf } from './address.ts';
import { WebAppError, type WebApp } from './web-app.ts';

/**
 * Un projet web dans un seul fichier (`.forgeweb`), pour le ranger dans une application (15-2).
 *
 * En clair : c'est un `.zip` que Forge refait à partir de ce qu'il a déjà vérifié, donc sans clé d'accès ni
 * carte du code. Sa fiche (`forge-web.json`) dit tout ce que Forge sait du projet : l'application ouvre le
 * jeu tout de suite, sans refaire l'enquête.
 */
export const PACKED_APP = 'jeu.forgeweb';
/** La même limite que les jeux de Forge : ce qu'un téléphone fabrique et enregistre sans peine. */
export const PACKED_LIMIT = 64 * 1024 * 1024;

const CARD = 'forge-web.json';
const FOLDER = 'fichiers/';
const MIB = 1024 * 1024;

type Card = Omit<WebApp, 'files'>;

/** `name` : le nom à montrer, si ce n'est pas celui que le projet se donne. */
export async function packWebApp(app: WebApp, name = app.name): Promise<Uint8Array> {
  const { files, ...rest } = app;
  const card: Card = { ...rest, name };
  const contents = await Promise.all(files.map(async (f) => ({ path: FOLDER + f.path, bytes: new Uint8Array(await f.blob.arrayBuffer()) })));
  // La fiche en premier : c'est à elle qu'on reconnaît ce fichier (forge-apk, publish.rs).
  const packed = await writeArchive([{ path: CARD, bytes: new TextEncoder().encode(JSON.stringify(card)) }, ...contents]);
  if (packed.length > PACKED_LIMIT) throw new WebAppError(`Ce jeu est trop lourd pour une application : ${Math.ceil(packed.length / MIB)} Mo une fois rangé (${PACKED_LIMIT / MIB} Mo au plus). Allège ses images, ses sons ou ses modèles.`);
  return packed;
}

/** Relit ce que `packWebApp` a rangé ; un fichier abîmé est refusé. */
export async function unpackWebApp(packed: Blob): Promise<WebApp> {
  try {
    const list = await openArchive(packed, { ...WEB_APP_LIMITS, maxFiles: WEB_APP_LIMITS.maxFiles + 1 });
    const card = JSON.parse(new TextDecoder().decode(await list.find((f) => f.path === CARD)?.read())) as Card;
    const files = await Promise.all(
      list
        .filter((f) => f.path.startsWith(FOLDER))
        .map(async (f) => {
          const path = f.path.slice(FOLDER.length);
          return { path, type: typeOf(path), blob: new Blob([(await f.read()) as BlobPart], { type: typeOf(path) }) };
        }),
    );
    if (card.format !== 1 || !files.some((f) => f.path === card.entry)) throw new ArchiveError('il manque sa page d’accueil');
    return { ...card, files };
  } catch (e) {
    throw new WebAppError(`Le fichier du jeu est abîmé${e instanceof ArchiveError ? ` : ${e.message}` : ''}.`);
  }
}
