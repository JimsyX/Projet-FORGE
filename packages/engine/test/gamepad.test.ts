import { describe, expect, it } from 'vitest';
import { MENU_FIRST_MS, MENU_NEXT_MS, MenuSteps, PAD_AT_REST, padAtRest, readPads, STICK_DEAD_ZONE, watchGamepads, type PadInput, type PadLike } from '../src/index.ts';

/** Une manette « standard » : 4 axes, 17 boutons. */
function pad({ axes = [], down = [], index = 0, connected = true, value }: { axes?: number[]; down?: number[]; index?: number; connected?: boolean; value?: number } = {}): PadLike {
  return {
    id: `Manette ${index}`,
    index,
    connected,
    axes: [0, 1, 2, 3].map((i) => axes[i] ?? 0),
    buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: down.includes(i) && value === undefined, value: down.includes(i) ? (value ?? 1) : 0 })),
  };
}
const direction = (p: PadInput) => [p.dx, p.dy];

describe('14n-3 · lire une manette', () => {
  it('au repos, un stick usé ne demande rien', () => {
    expect(readPads([])).toEqual(PAD_AT_REST);
    const rest = readPads([null, pad({ axes: [0.12, -0.2, 0.15, 0.1] })]);
    expect(rest).toEqual(PAD_AT_REST);
    expect(padAtRest(rest)).toBe(true);
  });

  it('le stick gauche va dans huit directions, le haut est vers le haut', () => {
    expect(direction(readPads([pad({ axes: [1, 0] })]))).toEqual([1, 0]);
    expect(direction(readPads([pad({ axes: [0, -1] })]))).toEqual([0, 1]);
    expect(direction(readPads([pad({ axes: [-0.7, 0.7] })]))).toEqual([-1, -1]);
    // Presque tout droit reste tout droit.
    expect(direction(readPads([pad({ axes: [0.9, 0.2] })]))).toEqual([1, 0]);
  });

  it('la croix passe avant le stick, et deux flèches font une diagonale', () => {
    expect(direction(readPads([pad({ axes: [1, 0], down: [14] })]))).toEqual([-1, 0]);
    expect(direction(readPads([pad({ down: [12, 15] })]))).toEqual([1, 1]);
    // Les deux côtés à la fois : la croix ne dit rien, le stick décide.
    expect(direction(readPads([pad({ axes: [0, 1], down: [14, 15] })]))).toEqual([0, -1]);
  });

  it('le stick droit est doux, de 0 au bord de sa zone de repos jusqu’à 1', () => {
    const look = (x: number, y = 0) => readPads([pad({ axes: [0, 0, x, y] })]);
    expect(look(STICK_DEAD_ZONE + 0.001).lookX).toBeCloseTo(0, 2);
    expect(look((1 + STICK_DEAD_ZONE) / 2).lookX).toBeCloseTo(0.5, 5);
    expect([look(-1).lookX, look(0, -1).lookY]).toEqual([-1, 1]);
    // Au coin, pas plus vite qu'au bord.
    const corner = look(1, 1);
    expect(Math.hypot(corner.lookX, corner.lookY)).toBeCloseTo(1, 5);
  });

  it('les boutons et les gâchettes, même à moitié pressées', () => {
    expect([...readPads([pad({ down: [0, 1, 2, 9] })]).pressed].sort()).toEqual(['a', 'b', 'start', 'x']);
    // Les boutons sans usage ne disent rien.
    expect(padAtRest(readPads([pad({ down: [3, 4, 5, 8, 16] })]))).toBe(true);
    expect(readPads([pad({ down: [7], value: 0.7 })]).zoom).toBe(1);
    expect(readPads([pad({ down: [6] })]).zoom).toBe(-1);
    expect(readPads([pad({ down: [6, 7] })]).zoom).toBe(0);
    expect(readPads([pad({ down: [7], value: 0.3 })]).zoom).toBe(0);
  });

  it('à plusieurs manettes, n’importe laquelle joue ; une manette absente ou étrange ne casse rien', () => {
    const both = readPads([pad(), pad({ index: 1, axes: [0, -1], down: [0] })]);
    expect([direction(both), both.pressed.has('a')]).toEqual([[0, 1], true]);
    expect(padAtRest(readPads([pad({ axes: [1, 0], down: [0], connected: false })]))).toBe(true);
    expect(readPads([{ id: 'nue', index: 0, connected: true, axes: [Number.NaN], buttons: [] }])).toEqual(PAD_AT_REST);
  });
});

describe('14n-3 · avancer dans un menu', () => {
  const to = (dx: number, dy: number) => ({ dx, dy });

  it('un pas tout de suite, puis d’autres si l’on garde la direction', () => {
    const menu = new MenuSteps();
    expect(menu.step(to(0, 0), 0)).toBe(0);
    expect(menu.step(to(0, -1), 10)).toBe(1);
    expect(menu.step(to(0, -1), 10 + MENU_FIRST_MS - 1)).toBe(0);
    expect(menu.step(to(0, -1), 10 + MENU_FIRST_MS)).toBe(1);
    expect(menu.step(to(0, -1), 10 + MENU_FIRST_MS + MENU_NEXT_MS - 1)).toBe(0);
    expect(menu.step(to(0, -1), 10 + MENU_FIRST_MS + MENU_NEXT_MS)).toBe(1);
    // Changer de sens compte aussitôt ; gauche et droite aussi avancent.
    expect(menu.step(to(0, 1), 600)).toBe(-1);
    expect(menu.step(to(1, 0), 610)).toBe(1);
    expect(menu.step(to(-1, 0), 620)).toBe(-1);
  });

  it('la direction qui menait le héros ne choisit rien : il faut d’abord la relâcher', () => {
    const menu = new MenuSteps();
    menu.reset();
    expect(menu.step(to(0, -1), 0)).toBe(0);
    expect(menu.step(to(0, -1), 5000)).toBe(0);
    expect(menu.step(to(0, 0), 5010)).toBe(0);
    expect(menu.step(to(0, -1), 5020)).toBe(1);
  });
});

describe('14n-3 · suivre les manettes de la page', () => {
  function page(getGamepads?: () => (PadLike | null)[]) {
    const frames = new Map<number, (now: number) => void>();
    let id = 0;
    const win = Object.assign(new EventTarget(), {
      navigator: { getGamepads },
      requestAnimationFrame: (f: (now: number) => void) => (frames.set(++id, f), id),
      cancelAnimationFrame: (n: number) => void frames.delete(n),
    });
    const heard: string[] = [];
    const stop = watchGamepads(win as unknown as Window, {
      input: (p) => heard.push(`${p.dx},${p.dy}`),
      connected: (name) => heard.push(`+ ${name}`),
      lost: () => heard.push('-'),
    });
    const step = (now: number) => {
      const due = [...frames.values()];
      frames.clear();
      for (const f of due) f(now);
    };
    return { win, frames, heard, stop, step };
  }

  it('sans manette, rien ne tourne ; branchée, elle est lue à chaque image ; débranchée, tout s’arrête', () => {
    let pads: (PadLike | null)[] = [null];
    const { win, frames, heard, stop, step } = page(() => pads);
    expect(frames.size).toBe(0);
    pads = [null, pad({ index: 1 })];
    win.dispatchEvent(new Event('gamepadconnected'));
    expect([heard, frames.size]).toEqual([['+ Manette 1'], 1]);
    pads = [null, pad({ index: 1, axes: [1, 0] })];
    step(16);
    step(32);
    expect(heard).toEqual(['+ Manette 1', '1,0', '1,0']);
    pads = [null, null];
    win.dispatchEvent(new Event('gamepaddisconnected'));
    // Tout de suite : pas une lecture de plus, même si l'image suivante tarde.
    expect([heard.at(-1), frames.size]).toEqual(['-', 0]);
    step(48);
    expect([heard.length, frames.size]).toEqual([4, 0]);
    // Une autre arrive : on repart.
    pads = [pad()];
    win.dispatchEvent(new Event('gamepadconnected'));
    expect([heard.at(-1), frames.size]).toEqual(['+ Manette 0', 1]);
    stop();
    expect(frames.size).toBe(0);
    win.dispatchEvent(new Event('gamepadconnected'));
    expect(frames.size).toBe(0);
  });

  it('une manette déjà là au lancement du jeu sert tout de suite', () => {
    const { heard, frames } = page(() => [pad()]);
    expect([heard, frames.size]).toEqual([['+ Manette 0'], 1]);
  });

  it('un navigateur qui ne connaît pas les manettes, ou qui les refuse, n’empêche pas de jouer', () => {
    expect(page().frames.size).toBe(0);
    const refused = page(() => {
      throw new DOMException('refusé', 'SecurityError');
    });
    refused.win.dispatchEvent(new Event('gamepadconnected'));
    expect([refused.heard, refused.frames.size]).toEqual([[], 0]);
  });
});
