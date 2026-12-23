import { describe, expect, it } from 'vitest';
import { GameAudio, LATE_STEPS, listenerUp, MAX_VOICES, MUTE_KEY, REF_DISTANCE, type PlaySounds } from '../src/index.ts';

// Un faux Web Audio : il retient ce qui est branché, joué et arrêté.
class Param {
  value = 0;
}
class Node {
  out: Node[] = [];
  connect(n: Node) {
    this.out.push(n);
    return n;
  }
  disconnect() {
    this.out = [];
  }
}
class Gain extends Node {
  gain = new Param();
}
class Panner extends Node {
  panningModel = '';
  distanceModel = '';
  refDistance = 0;
  rolloffFactor = 0;
  positionX = new Param();
  positionY = new Param();
  positionZ = new Param();
}
class Source extends Node {
  buffer: Buffer | null = null;
  loop = false;
  started = false;
  stopped = false;
  onended: (() => void) | null = null;
  start() {
    this.started = true;
  }
  stop() {
    this.stopped = true;
  }
  end() {
    this.onended?.();
  }
}
class Buffer {
  readonly data: Float32Array[];
  constructor(
    readonly channels: number,
    readonly length: number,
    readonly sampleRate: number,
  ) {
    this.data = Array.from({ length: channels }, () => new Float32Array(length));
  }
  getChannelData(c: number) {
    return this.data[c]!;
  }
}
class Context {
  state: 'suspended' | 'running' | 'closed' = 'suspended';
  destination = new Node();
  listener = { positionX: new Param(), positionY: new Param(), positionZ: new Param(), forwardX: new Param(), forwardY: new Param(), forwardZ: new Param(), upX: new Param(), upY: new Param(), upZ: new Param() };
  sources: Source[] = [];
  panners: Panner[] = [];
  gains: Gain[] = [];
  createGain() {
    const g = new Gain();
    this.gains.push(g);
    return g;
  }
  createPanner() {
    const p = new Panner();
    this.panners.push(p);
    return p;
  }
  createBufferSource() {
    const s = new Source();
    this.sources.push(s);
    return s;
  }
  createBuffer(channels: number, length: number, rate: number) {
    if (rate < 3000) throw new Error('NotSupportedError');
    return new Buffer(channels, length, rate);
  }
  resume() {
    if (this.state !== 'closed') this.state = 'running';
    return Promise.resolve();
  }
  suspend() {
    if (this.state !== 'closed') this.state = 'suspended';
    return Promise.resolve();
  }
  close() {
    this.state = 'closed';
    return Promise.resolve();
  }
}

function memory() {
  const items = new Map<string, string>();
  return { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v), items };
}

function setup(storage = memory()) {
  const contexts: Context[] = [];
  const audio = new GameAudio({
    createContext: () => {
      const c = new Context();
      contexts.push(c);
      return c as unknown as AudioContext;
    },
    storage,
  });
  const ctx = () => contexts[0]!;
  return { audio, ctx, contexts, storage };
}

const mono = (n = 4) => ({ sampleRate: 8000, channels: 1, samples: new Float32Array(n).fill(0.25) });
const frame = (sounds: PlaySounds['sounds'], extra: Partial<PlaySounds> = {}): PlaySounds => ({ listener: [0, 1, 5, 0, 0, -1], music: null, sounds, step: 10, ...extra });

describe('sons d’une partie (14j)', () => {
  it('rien avant le premier geste : les sons d’avant sont oubliés, pas joués plus tard', () => {
    const { audio, contexts, ctx } = setup();
    audio.add('ding', mono());
    audio.update(frame([{ sound: 'ding', at: [1, 0, 0], step: 9 }]));
    expect(contexts).toHaveLength(0);
    expect(audio.audible).toBe(false);
    audio.unlock();
    expect(contexts).toHaveLength(1);
    expect(ctx().state).toBe('running');
    expect(ctx().sources).toHaveLength(0);
    audio.update(frame([{ sound: 'ding', at: [1, 0, 0], step: 10 }]));
    expect(ctx().sources).toHaveLength(1);
    // Un deuxième geste ne refait pas de contexte.
    audio.unlock();
    expect(contexts).toHaveLength(1);
  });

  it('un son s’entend depuis son objet, la caméra écoute ; sans objet, partout pareil', () => {
    const { audio, ctx } = setup();
    audio.unlock();
    audio.add('ding', mono());
    audio.add('fanfare', mono());
    audio.update(frame([{ sound: 'ding', at: [-2, 0.25, 0], step: 10 }, { sound: 'fanfare', at: null, step: 10 }, { sound: 'inconnu', at: null, step: 10 }], { listener: [1, 2, 3, 0, 0, -1] }));
    const [ding, fanfare] = ctx().sources;
    expect(ctx().sources).toHaveLength(2);
    const panner = ctx().panners[0]!;
    expect(ding!.out).toEqual([panner]);
    expect([panner.positionX.value, panner.positionY.value, panner.positionZ.value]).toEqual([-2, 0.25, 0]);
    expect(panner).toMatchObject({ panningModel: 'equalpower', distanceModel: 'inverse', refDistance: REF_DISTANCE, rolloffFactor: 1 });
    const master = ctx().gains[0]!;
    expect(panner.out).toEqual([master]);
    expect(fanfare!.out).toEqual([master]);
    expect(master.out).toEqual([ctx().destination]);
    const l = ctx().listener;
    expect([l.positionX.value, l.positionY.value, l.positionZ.value]).toEqual([1, 2, 3]);
    expect([l.forwardX.value, l.forwardY.value, l.forwardZ.value]).toEqual([0, 0, -1]);
    expect([l.upX.value, l.upY.value, l.upZ.value]).toEqual([0, 1, 0]);
    expect(ding!.started && fanfare!.started).toBe(true);
  });

  it('les échantillons entrelacés du moteur sont rangés canal par canal ; une fréquence refusée reste muette', () => {
    const { audio, ctx } = setup();
    audio.add('stereo', { sampleRate: 44100, channels: 2, samples: new Float32Array([0.1, -0.1, 0.2, -0.2, 0.3, -0.3]) });
    audio.add('grave', { sampleRate: 100, channels: 1, samples: new Float32Array([0.5]) });
    expect(audio.has('stereo')).toBe(true);
    audio.unlock();
    expect(audio.has('grave')).toBe(false);
    audio.update(frame([{ sound: 'stereo', at: null, step: 10 }]));
    const buffer = ctx().sources[0]!.buffer!;
    expect(buffer.sampleRate).toBe(44100);
    expect([...buffer.data[0]!].map((n) => Math.round(n * 10))).toEqual([1, 2, 3]);
    expect([...buffer.data[1]!].map((n) => Math.round(n * 10))).toEqual([-1, -2, -3]);
  });

  it('un son trop en retard n’est plus joué ; 16 sons à la fois au plus, le plus ancien s’arrête', () => {
    const { audio, ctx } = setup();
    audio.unlock();
    audio.add('ding', mono());
    audio.update(frame([{ sound: 'ding', at: null, step: 100 - LATE_STEPS - 1 }, { sound: 'ding', at: null, step: 100 - LATE_STEPS }], { step: 100 }));
    expect(ctx().sources).toHaveLength(1);
    const many = Array.from({ length: MAX_VOICES + 3 }, () => ({ sound: 'ding', at: null, step: 100 }));
    audio.update(frame(many, { step: 100 }));
    expect(audio.voices).toBe(MAX_VOICES);
    expect(ctx().sources.filter((s) => s.stopped)).toEqual(ctx().sources.slice(0, 4));
    // Un son fini laisse sa place.
    ctx().sources.at(-1)!.end();
    expect(audio.voices).toBe(MAX_VOICES - 1);
  });

  it('la musique tourne en boucle, change, s’arrête ; elle attend son son s’il n’est pas encore prêt', () => {
    const { audio, ctx } = setup();
    audio.unlock();
    audio.update(frame([], { music: 'air' }));
    expect(audio.music).toBeNull();
    audio.add('air', mono());
    audio.add('autre', mono());
    audio.update(frame([], { music: 'air' }));
    const air = ctx().sources[0]!;
    expect(audio.music).toBe('air');
    expect(air.loop && air.started).toBe(true);
    expect(air.out).toEqual([ctx().gains[0]]);
    audio.update(frame([], { music: 'air' }));
    expect(ctx().sources).toHaveLength(1);
    audio.update(frame([], { music: 'autre' }));
    expect(air.stopped).toBe(true);
    expect(audio.music).toBe('autre');
    audio.update(frame([], { music: null }));
    expect(ctx().sources[1]!.stopped).toBe(true);
    expect(audio.music).toBeNull();
    // Plus de partie : plus de musique.
    audio.update(frame([], { music: 'air' }));
    audio.update(null);
    expect(ctx().sources[2]!.stopped).toBe(true);
  });

  it('couper le son ne change que le volume, et l’appareil s’en souvient', () => {
    const storage = memory();
    const first = setup(storage);
    first.audio.unlock();
    expect(first.ctx().gains[0]!.gain.value).toBe(1);
    first.audio.setMuted(true);
    expect(first.ctx().gains[0]!.gain.value).toBe(0);
    expect(storage.items.get(MUTE_KEY)).toBe('1');
    const second = setup(storage);
    expect(second.audio.muted).toBe(true);
    second.audio.unlock();
    expect(second.ctx().gains[0]!.gain.value).toBe(0);
    second.audio.add('ding', mono());
    second.audio.update(frame([{ sound: 'ding', at: null, step: 10 }]));
    expect(second.ctx().sources).toHaveLength(1);
    second.audio.setMuted(false);
    expect(storage.items.get(MUTE_KEY)).toBe('0');
    // Un stockage qui refuse : le choix vaut pour la partie.
    const broken = new GameAudio({ createContext: () => null, storage: { getItem: () => { throw new Error('refusé'); }, setItem: () => { throw new Error('plein'); } } });
    expect(broken.muted).toBe(false);
    broken.setMuted(true);
    expect(broken.muted).toBe(true);
  });

  it('page cachée : tout se tait et les sons de l’attente sont oubliés ; au retour, ça reprend', () => {
    const { audio, ctx } = setup();
    audio.unlock();
    audio.add('ding', mono());
    audio.setHidden(true);
    expect(ctx().state).toBe('suspended');
    audio.update(frame([{ sound: 'ding', at: null, step: 10 }]));
    expect(ctx().sources).toHaveLength(0);
    // Un geste pendant que la page est cachée ne rallume rien.
    audio.unlock();
    expect(ctx().state).toBe('suspended');
    audio.setHidden(false);
    expect(ctx().state).toBe('running');
    audio.update(frame([{ sound: 'ding', at: null, step: 10 }]));
    expect(ctx().sources).toHaveLength(1);
  });

  it('écoute la page : premier geste et visibilité', () => {
    const { audio, contexts, ctx } = setup();
    const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
    const win = Object.assign(new EventTarget(), { document: doc }) as unknown as Window;
    const stop = audio.listen(win);
    expect(contexts).toHaveLength(0);
    win.dispatchEvent(new Event('pointerdown'));
    expect(ctx().state).toBe('running');
    doc.visibilityState = 'hidden';
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(ctx().state).toBe('suspended');
    doc.visibilityState = 'visible';
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(ctx().state).toBe('running');
    stop();
    doc.visibilityState = 'hidden';
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(ctx().state).toBe('running');
    // Une page où l'on a déjà cliqué (« ▶ Jouer ») : le son part sans attendre un autre geste.
    const other = setup();
    const active = Object.assign(new EventTarget(), { document: Object.assign(new EventTarget(), { visibilityState: 'visible' }), navigator: { userActivation: { hasBeenActive: true } } }) as unknown as Window;
    other.audio.listen(active)();
    expect(other.ctx().state).toBe('running');
  });

  it('14n-3 · en pause, tout se tait ; un geste ou le retour de la page ne le réveille pas', () => {
    const { audio, ctx } = setup();
    // La pause peut venir avant le premier son : il commence en attendant.
    audio.setWaiting(true);
    audio.unlock();
    expect([ctx().state, audio.audible]).toEqual(['suspended', false]);
    audio.setHidden(true);
    audio.setHidden(false);
    audio.unlock();
    expect(ctx().state).toBe('suspended');
    audio.setWaiting(false);
    expect([ctx().state, audio.audible]).toEqual(['running', true]);
    // Reprendre pendant que la page est cachée attend son retour.
    audio.setWaiting(true);
    audio.setHidden(true);
    audio.setWaiting(false);
    expect(ctx().state).toBe('suspended');
    audio.setHidden(false);
    expect(ctx().state).toBe('running');
  });

  it('14n-3 · les deux boutons du son disent la même chose', () => {
    const { audio } = setup();
    const seen: boolean[] = [];
    const stop = audio.onMuted(() => seen.push(audio.muted));
    audio.setMuted(true);
    audio.setMuted(false);
    stop();
    audio.setMuted(true);
    expect(seen).toEqual([true, false]);
  });

  it('fermé : tout s’arrête, et plus rien ne joue ; sans Web Audio, rien ne casse', () => {
    const { audio, ctx } = setup();
    audio.unlock();
    audio.add('ding', mono());
    audio.update(frame([{ sound: 'ding', at: null, step: 10 }], { music: 'ding' }));
    audio.close();
    expect(ctx().state).toBe('closed');
    expect(ctx().sources.every((s) => s.stopped)).toBe(true);
    audio.unlock();
    audio.add('ding', mono());
    audio.update(frame([{ sound: 'ding', at: null, step: 10 }]));
    expect(ctx().sources).toHaveLength(2);
    expect(audio.has('ding')).toBe(false);
    audio.close();
    const none = new GameAudio({ createContext: () => null, storage: null });
    none.unlock();
    none.add('ding', mono());
    none.update(frame([{ sound: 'ding', at: null, step: 10 }]));
    expect(none.audible).toBe(false);
  });

  it('l’éditeur fait écouter un son tout de suite, partout pareil', () => {
    const { audio, ctx } = setup();
    expect(audio.preview('ding')).toBe(false);
    audio.unlock();
    audio.add('ding', mono());
    expect(audio.preview('ding')).toBe(true);
    expect(audio.preview('inconnu')).toBe(false);
    expect(ctx().sources[0]!.out).toEqual([ctx().gains[0]]);
    expect(ctx().panners).toHaveLength(0);
  });

  it('le haut de l’auditeur reste perpendiculaire au regard, même vers le bas', () => {
    expect(listenerUp([0, 0, -1])).toEqual([0, 1, 0]);
    expect(listenerUp([0, -1, 0])).toEqual([0, 0, -1]);
    const f: [number, number, number] = [0, -0.6, -0.8];
    const up = listenerUp(f);
    expect(Math.abs(up[0] * f[0] + up[1] * f[1] + up[2] * f[2])).toBeLessThan(1e-9);
    expect(up[1]).toBeGreaterThan(0);
    expect(Math.hypot(...up)).toBeCloseTo(1, 9);
  });
});
