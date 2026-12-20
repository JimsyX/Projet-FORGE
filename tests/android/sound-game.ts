import type { EditorObject } from '../../packages/engine/src/editor.ts';
import { writeGame } from '../../packages/engine/src/game.ts';
import type { PlaySetup } from '../../packages/engine/src/play.ts';

/**
 * Le jeu des sons (14j), en `.forgejeu` : deux haut-parleurs, l'un à gauche, l'autre à droite. La
 * partie se joue seule, au temps :
 * - à 1 s, « bip » depuis le haut-parleur de gauche (et le texte « Gauche ») ;
 * - à 2 s, le même « bip » depuis celui de droite (« Droite ») ;
 * - à 3 s, le « gong », partout pareil (« Partout ») ;
 * - à 4 s, la musique de fond, en boucle (« Musique ») ;
 * - à 5,5 s, la fin (« Fin »).
 *
 * Les sons sont des fichiers WAV faits ici (une note pure, sans rien d'autre) : ce que l'on entend
 * vient seulement du moteur (le décodage) et de Web Audio (la place du son).
 */
export const SOUND_GAME = 'Le concert';

/** Un fichier WAV, 16 bits, mono : une note de cette hauteur, de cette durée, qui s'éteint en douceur. */
export function wav(freq: number, ms: number, rate = 22_050): Uint8Array {
  const frames = Math.round((rate * ms) / 1000);
  const bytes = new Uint8Array(44 + frames * 2);
  const v = new DataView(bytes.buffer);
  const text = (at: number, s: string) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  v.setUint32(4, 36 + frames * 2, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  text(36, 'data');
  v.setUint32(40, frames * 2, true);
  for (let i = 0; i < frames; i++) {
    const fade = Math.min(1, i / 200, (frames - i) / 200);
    v.setInt16(44 + i * 2, Math.round(Math.sin((2 * Math.PI * freq * i) / rate) * 0.5 * fade * 32767), true);
  }
  return bytes;
}

const cube = (id: number, name: string, x: number, color: string): EditorObject => ({ id, name, kind: 'cube', position: [x, 0, 0], yaw: 0, size: [800, 800, 800], color });

export const SOUND_OBJECTS: EditorObject[] = [cube(1, 'Gauche', -6000, '#4ea8de'), cube(2, 'Droite', 6000, '#e07a5f'), cube(3, 'Milieu', 0, '#cccccc')];

export const SOUND_PLAY: PlaySetup = {
  counters: [],
  rules: [
    { when: { kind: 'after', ms: 1000 }, actions: [{ kind: 'say', text: 'Gauche', ms: 600 }, { kind: 'sound', sound: 'bip', target: { kind: 'object', id: 1 } }] },
    { when: { kind: 'after', ms: 2000 }, actions: [{ kind: 'say', text: 'Droite', ms: 600 }, { kind: 'sound', sound: 'bip', target: { kind: 'object', id: 2 } }] },
    { when: { kind: 'after', ms: 3000 }, actions: [{ kind: 'say', text: 'Partout', ms: 600 }, { kind: 'sound', sound: 'gong' }] },
    { when: { kind: 'after', ms: 4000 }, actions: [{ kind: 'say', text: 'Musique', ms: 1200 }, { kind: 'music', sound: 'air' }] },
    { when: { kind: 'after', ms: 5500 }, actions: [{ kind: 'end', win: true, text: 'Fin' }] },
  ],
};

/** Les sons du jeu : leur durée, pour vérifier qu'ils arrivent entiers à Web Audio. */
export const SOUND_FILES = {
  bip: { freq: 880, ms: 400 },
  gong: { freq: 330, ms: 500 },
  air: { freq: 440, ms: 1000 },
} as const;

export function soundGame(): Uint8Array {
  return writeGame({
    name: SOUND_GAME,
    version: '1.0.0',
    madeWith: 'Forge',
    entry: 'main',
    scenes: [{ id: 'main', name: SOUND_GAME, objects: SOUND_OBJECTS, play: SOUND_PLAY }],
    assets: Object.entries(SOUND_FILES).map(([key, { freq, ms }]) => ({ key, kind: 'sound' as const, files: [{ name: `${key}.wav`, bytes: wav(freq, ms) }] })),
  });
}
