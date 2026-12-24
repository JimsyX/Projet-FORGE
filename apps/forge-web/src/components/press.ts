/**
 * L'appui long (14f) : maintenir le doigt (ou la souris) sur une création ou un projet fait
 * apparaître la corbeille. Un doigt qui glisse (pour faire défiler la page) n'est pas un appui
 * long, et un appui long ne compte pas comme un simple toucher (rien ne s'ouvre).
 */
export const LONG_PRESS_MS = 550;
/** Au-delà de ce déplacement, en pixels CSS, le doigt fait défiler : ce n'est plus un appui. */
export const PRESS_SLOP_PX = 10;

export interface Timer {
  set(run: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

const browserTimer: Timer = {
  set: (run, ms) => setTimeout(run, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export class LongPress {
  private handle: unknown = null;
  private start: { x: number; y: number } | null = null;
  private fired = false;

  constructor(
    private readonly onLong: () => void,
    private readonly timer: Timer = browserTimer,
    private readonly ms = LONG_PRESS_MS,
  ) {}

  down(x: number, y: number): void {
    this.cancel();
    this.fired = false;
    this.start = { x, y };
    this.handle = this.timer.set(() => {
      this.handle = null;
      this.start = null;
      this.fired = true;
      this.onLong();
    }, this.ms);
  }

  move(x: number, y: number): void {
    if (this.start && Math.hypot(x - this.start.x, y - this.start.y) > PRESS_SLOP_PX) this.cancel();
  }

  /** Le doigt se lève : `true` si c'était un appui long (le toucher qui suit est ignoré). */
  up(): boolean {
    this.cancel();
    const fired = this.fired;
    this.fired = false;
    return fired;
  }

  cancel(): void {
    if (this.handle !== null) this.timer.clear(this.handle);
    this.handle = null;
    this.start = null;
  }
}
