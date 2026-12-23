/**
 * Les sons d'une partie (14j). Le moteur dit quoi jouer, à quel pas et d'où. La page le fait
 * entendre avec Web Audio, du côté où il est : un son à gauche de la caméra s'entend à gauche.
 *
 * Pas d'IA ni de réseau : ce sont les sons du jeu, décodés par le moteur (WAV, Ogg) et joués tels quels.
 * - Le son ne démarre qu'après un geste sur la page (toucher, clic, touche), comme l'exigent les
 *   navigateurs : « ▶ Jouer » suffit ; un jeu ouvert seul (APK) attend le premier toucher.
 * - Le choix de couper le son (🔇) est retenu sur l'appareil.
 * - Quand la page est cachée (autre onglet, application en arrière-plan), tout se tait, et les
 *   sons arrivés entre-temps sont oubliés au lieu d'être joués d'un coup au retour.
 * - 16 sons à la fois au plus : au-delà, le plus ancien s'arrête.
 */
import type { PlaySounds, SoundSamples } from './play.ts';

/** Sons joués en même temps, au plus (la musique en plus). */
export const MAX_VOICES = 16;
/** Un son plus en retard que ceci (en pas de 1/60 s) n'est plus joué. */
export const LATE_STEPS = 15;
/** Où l'appareil retient que le son est coupé. */
export const MUTE_KEY = 'forge.jeu.muet';
/**
 * Jusqu'à 10 m de la caméra, un son s'entend en plein ; à 20 m, deux fois moins fort, à 40 m,
 * quatre fois (atténuation « inverse »). La caméra du lecteur recule pour montrer toute la scène :
 * avec 1 m, comme dans la vraie vie, presque tout serait à peine audible.
 */
export const REF_DISTANCE = 10;

type Vec3 = [number, number, number];

export interface GameAudioOptions {
  /** Fabrique le contexte audio (pour les essais) ; `null` : pas de son sur cet appareil. */
  createContext?: () => AudioContext | null;
  /** Où retenir « son coupé » (le stockage local par défaut, `null` : nulle part). */
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
}

const defaultContext = (): AudioContext | null => {
  try {
    return typeof AudioContext === 'undefined' ? null : new AudioContext();
  } catch {
    return null;
  }
};

const defaultStorage = (): Pick<Storage, 'getItem' | 'setItem'> | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
};

/** Le haut de l'auditeur : la verticale, redressée pour être perpendiculaire au regard. */
export function listenerUp(forward: Vec3): Vec3 {
  const [fx, fy, fz] = forward;
  const up: Vec3 = [-fy * fx, 1 - fy * fy, -fy * fz];
  const length = Math.hypot(...up);
  // Regard à la verticale : le haut de l'image est alors « vers le fond » (-Z).
  // (`+ 0` : jamais de « -0 », pour des valeurs nettes.)
  return length < 1e-3 ? [0, 0, -1] : (up.map((n) => n / length + 0) as Vec3);
}

/** Les échantillons entrelacés du moteur, rangés dans un tampon Web Audio (un canal à la fois). */
function toBuffer(ctx: BaseAudioContext, s: SoundSamples): AudioBuffer | null {
  const frames = Math.floor(s.samples.length / s.channels);
  if (s.channels < 1 || frames < 1) return null;
  try {
    const buffer = ctx.createBuffer(s.channels, frames, s.sampleRate);
    for (let c = 0; c < s.channels; c++) {
      const out = buffer.getChannelData(c);
      for (let i = 0; i < frames; i++) out[i] = s.samples[i * s.channels + c]!;
    }
    return buffer;
  } catch {
    // Une fréquence que cet appareil refuse : ce son reste muet.
    return null;
  }
}

function setPosition(node: PannerNode | AudioListener, [x, y, z]: Vec3) {
  if (node.positionX) {
    node.positionX.value = x;
    node.positionY.value = y;
    node.positionZ.value = z;
  } else {
    node.setPosition(x, y, z);
  }
}

/** Le son d'une partie : à brancher sur l'écran de jeu, qui l'appelle à chaque image. */
export class GameAudio {
  #ctx: AudioContext | null = null;
  #master: GainNode | null = null;
  /** Les sons pas encore rangés (avant le premier geste, il n'y a pas encore de contexte). */
  readonly #samples = new Map<string, SoundSamples>();
  readonly #buffers = new Map<string, AudioBuffer>();
  #voices: AudioBufferSourceNode[] = [];
  #music: { key: string; source: AudioBufferSourceNode } | null = null;
  #muted: boolean;
  #hidden = false;
  /** Le jeu est en pause (14n-3), ou la liste des niveaux est ouverte. */
  #waiting = false;
  readonly #mutedListeners = new Set<() => void>();
  #closed = false;
  readonly #create: () => AudioContext | null;
  readonly #storage: Pick<Storage, 'getItem' | 'setItem'> | null;

  constructor(options: GameAudioOptions = {}) {
    this.#create = options.createContext ?? defaultContext;
    this.#storage = options.storage === undefined ? defaultStorage() : options.storage;
    this.#muted = this.#read() === '1';
  }

  /** Le son est coupé (choix retenu sur l'appareil). */
  get muted(): boolean {
    return this.#muted;
  }

  /** Le son peut s'entendre maintenant : déjà un geste, page visible, et pas fermé. */
  get audible(): boolean {
    return !this.#closed && !this.#quiet && this.#ctx?.state === 'running';
  }

  /** La page est cachée ou le jeu attend : tout se tait, sans rien perdre. */
  get #quiet(): boolean {
    return this.#hidden || this.#waiting;
  }

  /** Les sons en train de jouer (sans la musique). */
  get voices(): number {
    return this.#voices.length;
  }

  /** La musique qui joue, ou `null`. */
  get music(): string | null {
    return this.#music?.key ?? null;
  }

  /** Ajoute un son du jeu (décodé par le moteur), sous la clé que les règles utilisent. */
  add(key: string, samples: SoundSamples): void {
    if (this.#closed) return;
    if (this.#ctx) this.#store(key, samples);
    else this.#samples.set(key, samples);
  }

  /** Ce son est-il prêt à jouer ? */
  has(key: string): boolean {
    return this.#buffers.has(key) || this.#samples.has(key);
  }

  /**
   * Ne garde que ces sons (14n-1 : ceux du niveau qui commence) et rend la mémoire des autres. Un
   * bruitage déjà lancé finit de jouer ; une musique qui n'en fait plus partie s'arrête.
   */
  keep(keys: ReadonlySet<string>): void {
    for (const store of [this.#samples, this.#buffers]) for (const key of store.keys()) if (!keys.has(key)) store.delete(key);
    if (this.#music && !keys.has(this.#music.key)) this.#playMusic(null);
  }

  /** Un geste de la personne : le son peut commencer (le contexte est créé au premier). */
  unlock(): void {
    if (this.#closed) return;
    if (!this.#ctx) {
      const ctx = this.#create();
      if (!ctx) return;
      this.#ctx = ctx;
      this.#master = ctx.createGain();
      this.#master.gain.value = this.#muted ? 0 : 1;
      this.#master.connect(ctx.destination);
      for (const [key, samples] of this.#samples) this.#store(key, samples);
      this.#samples.clear();
    }
    this.#follow();
  }

  /** Coupe ou remet le son (le temps du jeu continue : seul le volume change). */
  setMuted(muted: boolean): void {
    this.#muted = muted;
    try {
      this.#storage?.setItem(MUTE_KEY, muted ? '1' : '0');
    } catch {
      // Stockage plein ou refusé : le choix vaut pour cette partie seulement.
    }
    if (this.#master) this.#master.gain.value = muted ? 0 : 1;
    for (const heard of this.#mutedListeners) heard();
  }

  /** Prévient quand le son est coupé ou remis (deux boutons le font : l'écran de jeu et la pause). */
  onMuted(heard: () => void): () => void {
    this.#mutedListeners.add(heard);
    return () => void this.#mutedListeners.delete(heard);
  }

  /** La page est cachée (ou revient) : tout se tait, puis reprend. */
  setHidden(hidden: boolean): void {
    if (this.#closed || this.#hidden === hidden) return;
    this.#hidden = hidden;
    this.#follow();
  }

  /** Le jeu est en pause (ou reprend) : sa musique et ses bruitages s'arrêtent net, et reprennent au même endroit. */
  setWaiting(waiting: boolean): void {
    if (this.#closed || this.#waiting === waiting) return;
    this.#waiting = waiting;
    this.#follow();
  }

  #follow() {
    const ctx = this.#ctx;
    if (!ctx) return;
    // Sans regarder l'état : se taire prend un instant, et une pause aussitôt levée laisserait le jeu muet.
    (this.#quiet ? ctx.suspend() : ctx.resume()).catch(() => undefined);
  }

  /**
   * À chaque image : place l'auditeur sur la caméra, joue les sons du moteur depuis leur objet et
   * suit la musique. Sans partie (`null`), la musique s'arrête.
   */
  update(sounds: PlaySounds | null): void {
    if (this.#closed) return;
    if (!sounds) {
      this.#playMusic(null);
      return;
    }
    // Sons arrivés avant le premier geste ou page cachée : ils sont oubliés (le moteur les a rendus).
    if (!this.audible) return;
    const ctx = this.#ctx!;
    const [x, y, z, fx, fy, fz] = sounds.listener;
    const [ux, uy, uz] = listenerUp([fx, fy, fz]);
    const l = ctx.listener;
    setPosition(l, [x, y, z]);
    if (l.forwardX) {
      l.forwardX.value = fx;
      l.forwardY.value = fy;
      l.forwardZ.value = fz;
      l.upX.value = ux;
      l.upY.value = uy;
      l.upZ.value = uz;
    } else {
      l.setOrientation(fx, fy, fz, ux, uy, uz);
    }
    for (const cue of sounds.sounds) if (sounds.step - cue.step <= LATE_STEPS) this.#play(cue.sound, cue.at);
    this.#playMusic(sounds.music);
  }

  /** Joue ce son tout de suite, partout pareil : pour l'écouter dans l'éditeur (après {@link unlock}). */
  preview(key: string): boolean {
    if (this.#closed || this.#hidden || !this.#ctx || !this.#buffers.has(key)) return false;
    this.#play(key, null);
    return true;
  }

  /** Tout s'arrête pour de bon (fin de la partie, lecteur fermé). */
  close(): void {
    if (this.#closed) return;
    this.#playMusic(null);
    for (const v of this.#voices) stop(v);
    this.#voices = [];
    this.#closed = true;
    this.#samples.clear();
    this.#buffers.clear();
    this.#ctx?.close().catch(() => undefined);
    this.#ctx = null;
  }

  /**
   * Écoute la page : le premier geste ouvre le son, et la page cachée le fait taire. Renvoie de
   * quoi arrêter d'écouter.
   */
  listen(win: Window): () => void {
    const doc = win.document;
    const gesture = () => this.unlock();
    const visibility = () => this.setHidden(doc.visibilityState === 'hidden');
    const events = ['pointerdown', 'keydown', 'touchend'] as const;
    for (const e of events) win.addEventListener(e, gesture, { capture: true });
    doc.addEventListener('visibilitychange', visibility);
    visibility();
    // Déjà un geste sur la page (« ▶ Jouer », par exemple) : le son peut partir tout de suite.
    if ((win.navigator as (Navigator & { userActivation?: { hasBeenActive: boolean } }) | undefined)?.userActivation?.hasBeenActive) this.unlock();
    return () => {
      for (const e of events) win.removeEventListener(e, gesture, { capture: true });
      doc.removeEventListener('visibilitychange', visibility);
    };
  }

  #read(): string | null {
    try {
      return this.#storage?.getItem(MUTE_KEY) ?? null;
    } catch {
      return null;
    }
  }

  #store(key: string, samples: SoundSamples) {
    const buffer = toBuffer(this.#ctx!, samples);
    if (buffer) this.#buffers.set(key, buffer);
  }

  #play(key: string, at: Vec3 | null) {
    const ctx = this.#ctx!;
    const buffer = this.#buffers.get(key);
    if (!buffer) return;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    if (at) {
      const panner = ctx.createPanner();
      panner.panningModel = 'equalpower';
      panner.distanceModel = 'inverse';
      panner.refDistance = REF_DISTANCE;
      panner.rolloffFactor = 1;
      setPosition(panner, at);
      source.connect(panner);
      panner.connect(this.#master!);
    } else {
      source.connect(this.#master!);
    }
    source.onended = () => {
      this.#voices = this.#voices.filter((v) => v !== source);
    };
    source.start();
    this.#voices.push(source);
    while (this.#voices.length > MAX_VOICES) stop(this.#voices.shift()!);
  }

  #playMusic(key: string | null) {
    if ((this.#music?.key ?? null) === key) return;
    if (this.#music) stop(this.#music.source);
    this.#music = null;
    const buffer = key === null ? undefined : this.#buffers.get(key);
    // Pas encore prête : on réessaie à l'image suivante.
    if (!buffer || !this.#ctx || key === null) return;
    const source = this.#ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.connect(this.#master!);
    source.start();
    this.#music = { key, source };
  }
}

function stop(source: AudioBufferSourceNode) {
  try {
    source.onended = null;
    source.stop();
    source.disconnect();
  } catch {
    // Déjà arrêté.
  }
}
