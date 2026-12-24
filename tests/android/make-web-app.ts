/**
 * Écrit le projet web d'essai (15-1) dans un `.zip`, construit comme par « npm run build » : la CI l'ajoute à
 * Boreal sur l'émulateur, au doigt, comme un joueur. Il essaie toutes les technologies d'un projet de Google
 * AI Studio, et écrit son bilan dans le journal du téléphone (packages/web-app/test/app).
 *
 *   node --experimental-transform-types tests/android/make-web-app.ts <fichier.zip>
 */
import { writeFileSync } from 'node:fs';
import { buildApp } from '../../packages/web-app/test/build-app.ts';

const [out] = process.argv.slice(2);
if (!out) throw new Error('usage : make-web-app.ts <fichier.zip>');
const { zip, files } = await buildApp();
writeFileSync(out, zip);
console.log(`Projet web d'essai : ${Object.keys(files).length} fichiers, ${zip.length} octets.`);
