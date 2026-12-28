/**
 * Écrit le projet web d'essai (15-1) dans un `.zip`, construit comme par « npm run build » : la CI l'ajoute à
 * Boreal sur l'émulateur, au doigt, comme un joueur. Il essaie toutes les technologies d'un projet de Google
 * AI Studio, et écrit son bilan dans le journal du téléphone (packages/web-app/test/app).
 *
 * 15-2 : le même, rangé par Forge pour être publié dans une application (`.forgeweb`).
 *
 * 16-2 : il dit aussi quelle application Forge peut mettre à jour.
 *
 *   node --experimental-transform-types tests/android/make-web-app.ts <fichier.zip> [fichier.forgeweb]
 */
import { writeFileSync } from 'node:fs';
import { packWebApp, readWebApp } from '../../packages/web-app/src/index.ts';
import { buildApp } from '../../packages/web-app/test/build-app.ts';
import { packZip } from '../../packages/web-app/test/zip.ts';

const [out, packed] = process.argv.slice(2);
if (!out) throw new Error('usage : make-web-app.ts <fichier.zip> [fichier.forgeweb]');
const { files } = await buildApp();
// 16-2 : installé, il s'appelle comme le receveur de tests/android/receveur.
const sheet = { format: 'forge-jeu', version: 1, id: 'essai', build: 1, android: 'app.ecosysteme.essai' };
const zip = packZip({ ...files, 'jeu.json': JSON.stringify(sheet) }, { deflate: true });
writeFileSync(out, zip);
console.log(`Projet web d'essai : ${Object.keys(files).length} fichiers, ${zip.length} octets.`);
if (packed) writeFileSync(packed, await packWebApp(await readWebApp(new Blob([zip as BlobPart])), 'Essai web'));
