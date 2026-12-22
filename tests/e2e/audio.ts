import type { Page } from '@playwright/test';

// Écouter une page (14j) : chaque son que Web Audio lance (sa durée, en boucle ou non), le niveau de
// chaque oreille, et chaque texte de la partie. Rien n'est changé à ce que la page fait entendre.
//
// Le niveau est relu par tranches de 10 ms d'**horloge audio** : un analyseur, branché juste avant les
// haut-parleurs, garde les 32 768 dernières notes de chaque oreille (≈ 0,7 s). À chaque lecture, la
// page reprend tout ce qui a été joué depuis la précédente. Même quand elle est très occupée (la carte
// logicielle de la CI la bloque parfois 0,5 s), rien n'est perdu, et chaque tranche garde son heure
// audio. (Un AudioWorklet mesurerait sur le fil du son, mais il faudrait un module que la CSP de la
// page refuse, et à juste titre : on ne l'affaiblit pas pour un test.)

export interface Heard {
  /** `t` : heure de la page (ms) ; `at` : heure audio (ms) où le son part. */
  starts: { t: number; at: number; loop: boolean; frames: number; rate: number }[];
  /** Le niveau de chaque oreille sur une tranche de 10 ms qui commence à `at` (heure audio, ms). */
  levels: { at: number; l: number; r: number }[];
  messages: { t: number; text: string }[];
}

/** Écoute ce que la page fait entendre : chaque son lancé, le niveau de chaque oreille, chaque texte. */
export const listen = (page: Page) =>
  page.addInitScript(() => {
    const heard = { starts: [], levels: [], messages: [] } as unknown as Heard;
    const w = window as unknown as { __heard: Heard; __audioNow: () => number };
    w.__heard = heard;
    w.__audioNow = () => (tap?.ctx.currentTime ?? 0) * 1000;
    const SIZE = 32_768;
    const SLICE = 10;
    const connect = AudioNode.prototype.connect as (this: AudioNode, ...args: unknown[]) => unknown;
    const mixes = new WeakMap<BaseAudioContext, GainNode>();
    let tap: { ctx: BaseAudioContext; l: AnalyserNode; r: AnalyserNode; done: number } | null = null;
    AudioNode.prototype.connect = function (this: AudioNode, ...args: unknown[]) {
      if (args[0] instanceof AudioDestinationNode) {
        const ctx = this.context;
        let mix = mixes.get(ctx);
        if (!mix) {
          // Comme les haut-parleurs : un son mono va dans les deux oreilles.
          mix = ctx.createGain();
          mix.channelCount = 2;
          mix.channelCountMode = 'explicit';
          mix.channelInterpretation = 'speakers';
          const split = ctx.createChannelSplitter(2);
          const l = ctx.createAnalyser();
          const r = ctx.createAnalyser();
          l.fftSize = r.fftSize = SIZE;
          connect.call(mix, split);
          connect.call(split, l, 0);
          connect.call(split, r, 1);
          mixes.set(ctx, mix);
          tap = { ctx, l, r, done: ctx.currentTime * 1000 };
        }
        connect.call(this, mix);
      }
      return connect.apply(this, args);
    } as typeof AudioNode.prototype.connect;
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (this: AudioBufferSourceNode, ...args: Parameters<typeof start>) {
      heard.starts.push({ t: performance.now(), at: this.context.currentTime * 1000, loop: this.loop, frames: this.buffer?.length ?? 0, rate: this.buffer?.sampleRate ?? 0 });
      return start.apply(this, args);
    };
    const left = new Float32Array(SIZE);
    const right = new Float32Array(SIZE);
    // Reprend ce qui a été joué depuis la dernière lecture, par tranches de 10 ms d'heure audio.
    const read = () => {
      if (!tap) return;
      const { ctx, l, r } = tap;
      const end = ctx.currentTime * 1000;
      if (end - tap.done < 50) return;
      l.getFloatTimeDomainData(left);
      r.getFloatTimeDomainData(right);
      const perMs = ctx.sampleRate / 1000;
      const first = end - SIZE / perMs;
      // Une page bloquée plus longtemps que l'analyseur ne garde : le trou reste un trou (compté).
      let at = Math.max(tap.done, Math.ceil(first / SLICE) * SLICE);
      for (; at + SLICE <= end; at += SLICE) {
        const from = Math.round((at - first) * perMs);
        const to = Math.round((at + SLICE - first) * perMs);
        let sl = 0;
        let sr = 0;
        for (let i = from; i < to; i++) {
          sl += left[i]! * left[i]!;
          sr += right[i]! * right[i]!;
        }
        heard.levels.push({ at, l: Math.sqrt(sl / (to - from)), r: Math.sqrt(sr / (to - from)) });
      }
      tap.done = at;
    };
    setInterval(read, 20);
    // Le texte est noté au moment même où il change (à part du dessin : avec une carte logicielle, une
    // image peut durer 100 ms).
    let said = '';
    new MutationObserver(() => {
      const text = document.querySelector('[data-testid="play-message"]')?.textContent ?? '';
      if (text !== said) heard.messages.push({ t: performance.now(), text: (said = text) });
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });

export const heardOf = (page: Page) => page.evaluate(() => (window as unknown as { __heard: Heard }).__heard);

/** L'heure audio de la page (ms), celle de `starts` et de `levels`. */
export const audioNow = (page: Page) => page.evaluate(() => (window as unknown as { __audioNow: () => number }).__audioNow());

/** Attend un texte de la partie, à l'image près (`toHaveText` ne regarde parfois qu'une fois par seconde). */
export const untilSaid = (page: Page, text: string, timeout: number) =>
  page.waitForFunction((t) => (window as unknown as { __heard: Heard }).__heard.messages.some((m) => m.text === t), text, { timeout });

/** Le niveau moyen de chaque oreille pendant un son, `from` et `ms` en heure audio (sans le tout début). */
export function ears(h: Heard, from: number, ms: number) {
  const window = h.levels.filter((s) => s.at >= from + 30 && s.at + 10 <= from + ms);
  const mean = (k: 'l' | 'r') => window.reduce((a, s) => a + s[k], 0) / Math.max(1, window.length);
  return { l: mean('l'), r: mean('r'), samples: window.length };
}
