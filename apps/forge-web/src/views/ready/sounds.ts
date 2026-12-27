/**
 * Les bruitages des jeux prêts à modifier (14p) : quelques notes calculées ici, en WAV. Rien n'est
 * téléchargé, il n'y a donc aucune licence à respecter, et ils pèsent moins de 100 Ko en tout.
 */
const RATE = 22_050;

/** Une note : sa hauteur au début et à la fin (Hz), quand elle commence et combien elle dure (ms). */
export interface Note {
  from: number;
  to?: number;
  at: number;
  ms: number;
}

/** Des notes → un fichier WAV mono de 16 bits. Chaque note s'éteint en douceur, comme une petite cloche. */
export function notesWav(notes: readonly Note[]): Uint8Array {
  const frames = Math.ceil((Math.max(...notes.map((n) => n.at + n.ms)) * RATE) / 1000);
  const mix = new Float64Array(frames);
  for (const { from, to = from, at, ms } of notes) {
    const start = Math.round((at * RATE) / 1000);
    const count = Math.round((ms * RATE) / 1000);
    let phase = 0;
    for (let i = 0; i < count; i++) {
      const t = i / count;
      phase += (2 * Math.PI * (from + (to - from) * t)) / RATE;
      const level = Math.min(1, i / 60) * (1 - t) ** 2;
      if (start + i < frames) mix[start + i]! += level * (Math.sin(phase) + 0.35 * Math.sin(2 * phase) + 0.12 * Math.sin(3 * phase));
    }
  }
  const bytes = new Uint8Array(44 + frames * 2);
  const v = new DataView(bytes.buffer);
  const text = (at: number, s: string) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  v.setUint32(4, 36 + frames * 2, true);
  text(8, 'WAVEfmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, RATE, true);
  v.setUint32(28, RATE * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  text(36, 'data');
  v.setUint32(40, frames * 2, true);
  const peak = mix.reduce((m, x) => Math.max(m, Math.abs(x)), 1e-9);
  mix.forEach((x, i) => v.setInt16(44 + i * 2, Math.round((x / peak) * 0.55 * 32767), true));
  return bytes;
}

export const SOUNDS = {
  piece: () => notesWav([{ from: 988, at: 0, ms: 90 }, { from: 1319, at: 70, ms: 260 }]),
  boum: () => notesWav([{ from: 190, to: 45, at: 0, ms: 420 }, { from: 97, to: 38, at: 0, ms: 420 }, { from: 311, to: 60, at: 10, ms: 200 }]),
  rebond: () => notesWav([{ from: 210, to: 640, at: 0, ms: 190 }, { from: 420, to: 1040, at: 40, ms: 150 }]),
  aie: () => notesWav([{ from: 420, to: 140, at: 0, ms: 320 }]),
  gagne: () => notesWav([523, 659, 784, 1047].map((from, i) => ({ from, at: i * 110, ms: i === 3 ? 520 : 200 }))),
} as const;
