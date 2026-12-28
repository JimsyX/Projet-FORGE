/** Écrit les jeux que tests/linux/ludotheque.ts ajoute à la ludothèque : node --experimental-transform-types make-games.ts <dossier> */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildApp } from '../../packages/web-app/test/build-app.ts';
import { flashGame, loveGame, scratchGame } from '../../packages/web-app/test/played.ts';
import { packZip } from '../../packages/web-app/test/zip.ts';
import { levelsGame } from '../android/levels-game.ts';

const folder = process.argv[2];
if (!folder) throw new Error('usage : make-games.ts <dossier>');
mkdirSync(folder, { recursive: true });
writeFileSync(join(folder, 'mini-jeux.forgejeu'), levelsGame('minijeux', { record: { counter: 'Score', best: 'high' } }));
writeFileSync(join(folder, 'essai-web.zip'), packZip((await buildApp()).files, { deflate: true }));
writeFileSync(join(folder, 'Carres-Flash.swf'), flashGame());
writeFileSync(join(folder, 'Carres-LOVE.love'), loveGame());
writeFileSync(join(folder, 'Carres-Scratch.sb3'), scratchGame());
