import type { Page } from '@playwright/test';

/** Les boutons d'une manette « standard » (W3C), par leur nom. */
export const BUTTONS = { a: 0, b: 1, x: 2, far: 6, near: 7, start: 9, up: 12, down: 13, left: 14, right: 15 } as const;
type Button = keyof typeof BUTTONS;

interface FakePad {
  plugged: boolean;
  /** Combien de fois la page a lu la manette. */
  reads: number;
  axes: number[];
  down: number[];
}

/**
 * Une manette simulée (14n-3) : la page croit en avoir une vraie. Elle se branche comme dans un vrai
 * navigateur, au premier appui, et la page la lit elle-même à chaque image.
 */
export async function fakeGamepad(page: Page) {
  await page.addInitScript(() => {
    const pad: FakePad = { plugged: false, reads: 0, axes: [0, 0, 0, 0], down: [] };
    (window as unknown as { __pad: FakePad }).__pad = pad;
    navigator.getGamepads = () => {
      pad.reads++;
      if (!pad.plugged) return [null];
      const buttons = Array.from({ length: 17 }, (_, i) => ({ pressed: pad.down.includes(i), touched: false, value: pad.down.includes(i) ? 1 : 0 }));
      return [{ id: 'Manette simulée', index: 0, connected: true, mapping: 'standard', axes: [...pad.axes], buttons, timestamp: performance.now() } as unknown as Gamepad];
    };
  });
  const change = (to: Partial<FakePad>) => page.evaluate((next) => void Object.assign((window as unknown as { __pad: FakePad }).__pad, next), to);
  const reads = () => page.evaluate(() => (window as unknown as { __pad: FakePad }).__pad.reads);
  /** Attend que la page ait lu la manette telle qu'elle est maintenant. */
  const seen = () =>
    page.evaluate(async () => {
      const pad = (window as unknown as { __pad: FakePad }).__pad;
      const from = pad.reads;
      while (pad.reads < from + 2) await new Promise((r) => setTimeout(r, 5));
    });
  const plug = async (on: boolean) => {
    await change({ plugged: on, axes: [0, 0, 0, 0], down: [] });
    await page.evaluate((type) => void window.dispatchEvent(new Event(type)), on ? 'gamepadconnected' : 'gamepaddisconnected');
    if (on) await seen();
  };
  return {
    plug: () => plug(true),
    unplug: () => plug(false),
    reads,
    /** Garde ces boutons enfoncés. */
    hold: async (...names: Button[]) => {
      await change({ down: names.map((n) => BUTTONS[n]) });
      await seen();
    },
    /** Presse et relâche un bouton. */
    press: async (name: Button) => {
      await change({ down: [BUTTONS[name]] });
      await seen();
      await change({ down: [] });
      await seen();
    },
    /** Pousse les sticks (de -1 à 1, Y vers le bas, comme une vraie manette). */
    sticks: async ({ left = [0, 0], right = [0, 0] }: { left?: [number, number]; right?: [number, number] }) => {
      await change({ axes: [...left, ...right] });
      await seen();
    },
  };
}
