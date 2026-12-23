/**
 * Écrit l'icône d'essai d'un jeu publié (14l-3) : un disque bleu sur fond rouge, facile à reconnaître sur
 * l'écran d'un téléphone. Dans Forge, l'icône vient de la photo du jeu, à la même taille.
 *
 *   node --experimental-transform-types tests/android/make-icon.ts <icone.png>
 */
import { writeFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';

const SIDE = 288;
const RED = [224, 74, 58];
const BLUE = [58, 142, 224];

function chunk(kind: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(kind, 'latin1'), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

const out = process.argv[2];
if (!out) throw new Error('usage : make-icon.ts <icone.png>');
const rows = Buffer.alloc(SIDE * (1 + SIDE * 3));
for (let y = 0; y < SIDE; y++)
  for (let x = 0; x < SIDE; x++) {
    const inside = Math.hypot(x - SIDE / 2 + 0.5, y - SIDE / 2 + 0.5) < SIDE * 0.25;
    rows.set(inside ? BLUE : RED, y * (1 + SIDE * 3) + 1 + x * 3);
  }
const header = Buffer.alloc(13);
header.writeUInt32BE(SIDE, 0);
header.writeUInt32BE(SIDE, 4);
header.set([8, 2, 0, 0, 0], 8);
writeFileSync(out, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]));
console.log(`Icône d'essai : ${SIDE} × ${SIDE} points`);
