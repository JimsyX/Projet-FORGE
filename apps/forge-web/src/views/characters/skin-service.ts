/**
 * Demande les peaux au worker, pour que l'écran ne se fige jamais pendant le calcul. Si l'appareil ne sait pas
 * dessiner dans un worker, ou si le worker s'arrête, la page fait le même calcul : le personnage a toujours sa peau.
 */
import { createSkinMaker, filesOf, type MadeSkin, type SkinJob } from './skin-maker.ts';
import type { SkinReply, SkinRequest } from './skin.worker.ts';

/** Ce qu'il faut d'un `Worker` (remplacé dans les tests). */
export interface SkinWorker {
  onmessage: ((e: { data: SkinReply }) => void) | null;
  onerror: ((e: unknown) => void) | null;
  postMessage(request: SkinRequest): void;
  terminate(): void;
}

export interface SkinService {
  make(job: SkinJob): Promise<MadeSkin>;
  /** Où se fait le calcul : `null` tant que rien n'a été demandé. */
  readonly place: 'worker' | 'page' | null;
  /** Rend toute la mémoire ; la prochaine demande repart de zéro. */
  close(): void;
}

/** Au-delà, le worker est tenu pour mort (une peau demande une seconde sur un petit téléphone). */
const SILENCE_MS = 20_000;

export function createSkinService(read: (name: string) => Promise<Uint8Array<ArrayBuffer>>, start: () => SkinWorker | null, inPage: () => (job: SkinJob) => Promise<MadeSkin>): SkinService {
  let place: SkinService['place'] = null;
  let broken = false;
  let worker: SkinWorker | null = null;
  let page: ((job: SkinJob) => Promise<MadeSkin>) | null = null;
  let sent = new Set<string>();
  let count = 0;
  const waiting = new Map<number, { done(made: MadeSkin): void; failed(closed: boolean): void }>();

  const stop = (closed: boolean) => {
    worker?.terminate();
    worker = null;
    sent = new Set();
    const lost = [...waiting.values()];
    waiting.clear();
    for (const w of lost) w.failed(closed);
  };
  const giveUp = () => {
    broken = true;
    stop(false);
  };
  const ready = (): SkinWorker | null => {
    if (worker || broken) return worker;
    try {
      worker = start();
    } catch {
      worker = null;
    }
    if (!worker) {
      broken = true;
      return null;
    }
    worker.onmessage = ({ data }) => {
      const wait = waiting.get(data.id);
      waiting.delete(data.id);
      if ('made' in data) wait?.done(data.made);
      // Une panne dans le worker (dessin impossible) : la page prend la suite, pour de bon.
      else if (wait) {
        wait.failed(false);
        giveUp();
      }
    };
    worker.onerror = giveUp;
    return worker;
  };

  const aside = async (job: SkinJob): Promise<MadeSkin | null> => {
    const files = await Promise.all(filesOf(job.recipe).map(async (name) => [name, await read(name)] as [string, Uint8Array<ArrayBuffer>]));
    const to = ready();
    if (!to) return null;
    const fresh = files.filter(([name]) => !sent.has(name));
    for (const [name] of fresh) sent.add(name);
    return new Promise((resolve, reject) => {
      const id = ++count;
      const timer = setTimeout(giveUp, SILENCE_MS);
      waiting.set(id, {
        done: (made) => (clearTimeout(timer), resolve(made)),
        // L'écran s'est fermé : inutile de refaire le calcul dans la page.
        failed: (closed) => (clearTimeout(timer), closed ? reject(new Error('L’écran des personnages est fermé.')) : resolve(null)),
      });
      to.postMessage({ id, job, files: fresh });
    });
  };

  return {
    get place() {
      return place;
    },
    async make(job) {
      const made = await aside(job);
      place = made ? 'worker' : 'page';
      return made ?? (page ??= inPage())(job);
    },
    close() {
      stop(true);
      page = null;
    },
  };
}

/** Celui de l'application. */
export const skinService = (read: (name: string) => Promise<Uint8Array<ArrayBuffer>>): SkinService =>
  createSkinService(
    read,
    () => (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined' ? null : (new Worker(new URL('./skin.worker.ts', import.meta.url), { type: 'module', name: 'forge-peau' }) as unknown as SkinWorker)),
    () =>
      createSkinMaker(
        {
          open(size) {
            const canvas = document.createElement('canvas');
            canvas.width = canvas.height = size;
            return canvas.getContext('2d', { willReadFrequently: true });
          },
          encode: (drawing, quality) => new Promise((done) => (drawing.canvas as HTMLCanvasElement).toBlob(done, 'image/jpeg', quality)),
        },
        read,
      ),
  );
