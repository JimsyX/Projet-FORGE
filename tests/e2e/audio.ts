import type { Page } from '@playwright/test';

// Écouter une page (14j) : chaque son que Web Audio lance (sa durée, en boucle ou non), le niveau de
// chaque oreille à chaque image (un analyseur branché juste avant les haut-parleurs), et chaque
// texte de la partie. Rien n'est changé à ce que la page fait entendre.

export interface Heard {
  starts: { t: number; loop: boolean; frames: number; rate: number }[];
  levels: { t: number; l: number; r: number }[];
  messages: { t: number; text: string }[];
}

/** Écoute ce que la page fait entendre : chaque son lancé, le niveau de chaque oreille, chaque texte. */
export const listen = (page: Page) =>
  page.addInitScript(() => {
    const heard = { starts: [], levels: [], messages: [] } as unknown as Heard;
    (window as unknown as { __heard: Heard }).__heard = heard;
    const connect = AudioNode.prototype.connect as (this: AudioNode, ...args: unknown[]) => unknown;
    const taps = new WeakMap<BaseAudioContext, { l: AnalyserNode; r: AnalyserNode; mix: GainNode }>();
    let tap: { l: AnalyserNode; r: AnalyserNode } | null = null;
    AudioNode.prototype.connect = function (this: AudioNode, ...args: unknown[]) {
      if (args[0] instanceof AudioDestinationNode) {
        const ctx = this.context;
        let t = taps.get(ctx);
        if (!t) {
          // Comme les haut-parleurs : un son mono va dans les deux oreilles.
          const mix = ctx.createGain();
          mix.channelCount = 2;
          mix.channelCountMode = 'explicit';
          mix.channelInterpretation = 'speakers';
          const split = ctx.createChannelSplitter(2);
          const l = ctx.createAnalyser();
          const r = ctx.createAnalyser();
          connect.call(mix, split);
          connect.call(split, l, 0);
          connect.call(split, r, 1);
          t = { l, r, mix };
          taps.set(ctx, t);
          tap = t;
        }
        connect.call(this, t.mix);
      }
      return connect.apply(this, args);
    } as typeof AudioNode.prototype.connect;
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (this: AudioBufferSourceNode, ...args: Parameters<typeof start>) {
      heard.starts.push({ t: performance.now(), loop: this.loop, frames: this.buffer?.length ?? 0, rate: this.buffer?.sampleRate ?? 0 });
      return start.apply(this, args);
    };
    const data = new Float32Array(1024);
    const rms = (a: AnalyserNode) => {
      a.getFloatTimeDomainData(data);
      let sum = 0;
      for (const x of data) sum += x * x;
      return Math.sqrt(sum / data.length);
    };
    let said = '';
    const sample = () => {
      const now = performance.now();
      if (tap) heard.levels.push({ t: now, l: rms(tap.l), r: rms(tap.r) });
      const text = document.querySelector('[data-testid="play-message"]')?.textContent ?? '';
      if (text !== said) heard.messages.push({ t: now, text: (said = text) });
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });

export const heardOf = (page: Page) => page.evaluate(() => (window as unknown as { __heard: Heard }).__heard);

/** Le niveau moyen de chaque oreille pendant un son (en laissant passer le tout début). */
export function ears(h: Heard, from: number, ms: number) {
  const window = h.levels.filter((s) => s.t >= from + 60 && s.t <= from + ms);
  const mean = (k: 'l' | 'r') => window.reduce((a, s) => a + s[k], 0) / Math.max(1, window.length);
  return { l: mean('l'), r: mean('r'), samples: window.length };
}
