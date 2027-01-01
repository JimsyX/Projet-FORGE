import type { RenderStats } from '@eco/characters-contract';

/** Lisse les mesures d'images pour l'affichage (moyenne mobile exponentielle). */
export class FrameMeter {
  #last: number | undefined;
  #frameMs = 0;
  #cpuMs = 0;
  #gpuMs: number | null = null;

  constructor(private readonly smoothing = 0.1) {}

  /** `now` : horloge en ms ; `cpuMs` : temps passé à préparer l'image ; `gpuMs` : mesure du GPU si disponible. */
  frame(now: number, cpuMs: number, gpuMs: number | null = null): void {
    const a = this.smoothing;
    if (this.#last !== undefined && now > this.#last) this.#frameMs = this.#frameMs === 0 ? now - this.#last : this.#frameMs + a * (now - this.#last - this.#frameMs);
    this.#last = now;
    this.#cpuMs += a * (cpuMs - this.#cpuMs);
    if (gpuMs !== null) this.#gpuMs = this.#gpuMs === null ? gpuMs : this.#gpuMs + a * (gpuMs - this.#gpuMs);
  }

  stats(): RenderStats {
    return { fps: this.#frameMs > 0 ? Math.round(10000 / this.#frameMs) / 10 : 0, cpuMs: Math.round(this.#cpuMs * 100) / 100, gpuMs: this.#gpuMs === null ? null : Math.round(this.#gpuMs * 100) / 100 };
  }
}
