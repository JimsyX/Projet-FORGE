/**
 * Les touches à l'écran (B4), dessinées par-dessus le jeu, dans sa boîte.
 *
 * En clair : une croix pour le pouce gauche, des touches pour le droit. Le jeu reçoit « cette touche est appuyée,
 * répétée, relâchée », comme d'un clavier. Le doigt posé sur une touche, lui, reste ici : le jeu ne le voit pas,
 * et un autre doigt peut jouer dedans en même temps. C'est pour cela que les touches sont dans la boîte : posées à
 * côté du cadre, le navigateur ne donnerait plus au jeu qu'une partie des gestes du second doigt.
 */
import { keyNamed, MOVES, type Key, type Pad, type PadWish } from '../keys.ts';

/** Une touche tenue se répète, comme sur un clavier : des jeux (ceux de Scratch, souvent) avancent à chaque répétition. */
const REPEAT_AFTER_MS = 400;
const REPEAT_MS = 33;
/** Au milieu de la croix, on n'appuie nulle part (en part de son côté). */
const CENTER = 0.12;
/** Entre deux directions, les deux : la diagonale prend le tiers de chaque quart (sinus de 30°). */
const DIAGONAL = 0.5;

const GESTURES = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'pointerover', 'pointerout', 'mousedown', 'mousemove', 'mouseup', 'mouseover', 'mouseout', 'click', 'dblclick', 'contextmenu', 'touchstart', 'touchmove', 'touchend', 'touchcancel', 'wheel'];

const STYLE = `
:host { --t: clamp(42px, min(14vw, 14.5vh), 62px); --e: calc(var(--t) * 0.14); }
* { box-sizing: border-box; touch-action: none; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; -webkit-tap-highlight-color: transparent; }
.croix, .touches, .coin { position: absolute; pointer-events: auto; opacity: 0.7; }
[hidden] { display: none !important; }
.croix { left: calc(var(--gauche) + 10px); bottom: calc(var(--bas) + 12px); width: calc(var(--t) * 3); height: calc(var(--t) * 3); }
.croix i { position: absolute; width: 34%; height: 34%; display: grid; place-items: center; }
.croix i::after { content: ''; width: 34%; height: 34%; background: currentColor; clip-path: polygon(50% 12%, 100% 88%, 0 88%); }
.croix i:nth-child(1) { left: 33%; top: 0; border-radius: 28% 28% 0 0; }
.croix i:nth-child(2) { left: 0; top: 33%; border-radius: 28% 0 0 28%; }
.croix i:nth-child(2)::after { rotate: -90deg; }
.croix i:nth-child(3) { left: 33%; bottom: 0; border-radius: 0 0 28% 28%; }
.croix i:nth-child(3)::after { rotate: 180deg; }
.croix i:nth-child(4) { right: 0; top: 33%; border-radius: 0 28% 28% 0; }
.croix i:nth-child(4)::after { rotate: 90deg; }
.croix::before { content: ''; position: absolute; inset: 33%; background: #3b4766; }
.touches { right: calc(var(--droite) + 10px); bottom: calc(var(--bas) + 12px); width: calc(var(--t) * 3 + var(--e) * 2); display: flex; flex-flow: row-reverse wrap-reverse; gap: var(--e); pointer-events: none; }
@media (orientation: landscape) { .touches { width: calc(var(--t) * 2 + var(--e)); } }
i, b { background: #3b4766; color: #fff; font: 600 calc(var(--t) * 0.3)/1 system-ui, sans-serif; }
b { flex: none; min-width: var(--t); padding: 0 calc(var(--t) * 0.14); height: var(--t); display: grid; place-items: center; border-radius: calc(var(--t) * 0.3); box-shadow: 0 0 0 1px #ffffff40 inset; pointer-events: auto; }
b.large { width: calc(var(--t) * 2 + var(--e)); }
.bas { background: #2bc8ff; color: #04121a; }
.coin { left: var(--gauche); top: calc(var(--haut) + 24%); display: grid; gap: 6px; opacity: 0.5; }
.coin b { min-width: 30px; width: 30px; padding: 0; height: 42px; border-radius: 0 12px 12px 0; }
.coin svg { width: 20px; height: 20px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; pointer-events: none; }
`;
const icon = (path: string) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
const KEYBOARD = icon('M3 6h18v12H3zM7 10h.01M11 10h.01M15 10h.01M8 14h8');
const SLIDERS = icon('M4 7h9M19 7h1M4 17h1M11 17h9M16 4.5v5M8 14.5v5');

/** `ask` : ce que le joueur demande à l'application, en touchant la languette. */
export function makePad(ask: (wish: PadWish) => void): { set(pad: Pad): void; listen(): void } {
  const host = document.createElement('div');
  host.style.cssText = 'all:initial!important;position:fixed!important;inset:0!important;z-index:2147483647!important;pointer-events:none!important';
  const inside = host.attachShadow({ mode: 'open' });
  inside.innerHTML = `<style>${STYLE}</style><div class="coin"><b role="button" data-wish="toggle">${KEYBOARD}</b><b role="button" data-wish="choose" aria-label="Choisir les touches">${SLIDERS}</b></div><div class="croix" role="group" aria-label="Directions"><i></i><i></i><i></i><i></i></div><div class="touches"></div>`;
  const part = (name: string) => inside.querySelector<HTMLElement>(name)!;
  const [cross, others, toggle, choose] = [part('.croix'), part('.touches'), part('[data-wish="toggle"]'), part('[data-wish="choose"]')];
  const arms = [...cross.children] as HTMLElement[];

  // ------------------------------------------------------------------ Ce que le jeu reçoit

  let pad: Pad | undefined;
  /** Les touches appuyées, la dernière à la fin : c'est elle qui se répète. */
  const down = new Map<string, Key>();
  let repeat: ReturnType<typeof setTimeout> | undefined;
  const say = (type: 'keydown' | 'keypress' | 'keyup', key: Key, again = false): boolean => {
    const code = type === 'keypress' && key.key.length === 1 ? key.key.charCodeAt(0) : key.keyCode;
    const event = new KeyboardEvent(type, { key: key.key, code: key.code, location: /Left$/.test(key.code) && !key.code.startsWith('Arrow') ? 1 : 0, repeat: again, shiftKey: down.has('ShiftLeft'), ctrlKey: down.has('ControlLeft'), bubbles: true, cancelable: true, composed: true, view: window });
    // Beaucoup de jeux lisent encore ces nombres, que le navigateur laisse à zéro.
    for (const [name, value] of Object.entries({ keyCode: code, which: code, charCode: type === 'keypress' ? code : 0 })) Object.defineProperty(event, name, { value });
    return (document.activeElement ?? document.body ?? document).dispatchEvent(event);
  };
  const strike = (key: Key, again = false) => {
    if (say('keydown', key, again) && (key.key.length === 1 || key.key === 'Enter')) say('keypress', key, again);
  };
  const hold = () => {
    clearTimeout(repeat);
    const last = [...down.values()].at(-1);
    if (!last) return;
    const turn = () => {
      strike(last, true);
      repeat = setTimeout(turn, REPEAT_MS);
    };
    repeat = setTimeout(turn, REPEAT_AFTER_MS);
  };
  const press = (key: Key) => {
    if (down.has(key.code)) return;
    down.set(key.code, key);
    strike(key);
    hold();
  };
  const release = (key: Key) => {
    if (!down.delete(key.code)) return;
    say('keyup', key);
    hold();
  };

  // ------------------------------------------------------------------ Les doigts

  /** Chaque doigt posé sur une touche, et ce qu'il tient. */
  const fingers = new Map<number, { at: HTMLElement; keys: Key[] }>();
  const show = () => {
    const held = new Set([...fingers.values()].flatMap((f) => f.keys));
    const moves = pad?.keys.move ? MOVES[pad.keys.move] : [];
    arms.forEach((arm, i) => arm.classList.toggle('bas', moves[i] !== undefined && held.has(moves[i])));
    for (const b of others.children) b.classList.toggle('bas', [...held].some((key) => key.label === b.textContent));
  };
  const hand = (id: number, at: HTMLElement, keys: Key[]) => {
    const before = fingers.get(id)?.keys ?? [];
    fingers.set(id, { at, keys });
    for (const key of before) if (!keys.includes(key)) release(key);
    for (const key of keys) press(key);
    show();
  };
  const lift = (id: number) => {
    const finger = fingers.get(id);
    fingers.delete(id);
    for (const key of finger?.keys ?? []) release(key);
    show();
  };
  const letGo = () => [...fingers.keys()].forEach(lift);
  /** Où est le doigt sur la croix : une direction, deux entre les deux, aucune au milieu. */
  const directions = (e: PointerEvent): Key[] => {
    const box = cross.getBoundingClientRect();
    const [x, y] = [(e.clientX - box.x) / box.width - 0.5, (e.clientY - box.y) / box.height - 0.5];
    const far = Math.hypot(x, y);
    if (far < CENTER || !pad?.keys.move) return [];
    const [up, left, below, right] = MOVES[pad.keys.move];
    return [...(y / far < -DIAGONAL ? [up] : []), ...(x / far < -DIAGONAL ? [left] : []), ...(y / far > DIAGONAL ? [below] : []), ...(x / far > DIAGONAL ? [right] : [])];
  };

  const gesture = (e: Event) => {
    const at = (e.composedPath()[0] as Element).closest?.<HTMLElement>('.croix, [data-key], [data-wish]');
    // Ni défilement, ni zoom, ni clic à la suite : et le jeu garde le clavier.
    if (e.cancelable) e.preventDefault();
    if (!at || !(e instanceof PointerEvent)) return;
    const id = e.pointerId;
    if (e.type === 'pointerdown' && e.button === 0) {
      at.setPointerCapture?.(id);
      const key = keyNamed(at.dataset.key ?? '');
      hand(id, at, at === cross ? directions(e) : key ? [key] : []);
    } else if (e.type === 'pointermove' && fingers.get(id)?.at === cross) hand(id, cross, directions(e));
    else if (e.type === 'pointerup' || e.type === 'pointercancel') {
      const wish = fingers.get(id)?.at.dataset.wish as PadWish | undefined;
      lift(id);
      if (e.type === 'pointercancel') return;
      wakeSounds();
      if (wish) ask(wish);
    }
  };

  // ------------------------------------------------------------------ Ce que le jeu ne doit pas voir

  /**
   * Safari ne donne le son qu'à un vrai geste. Celui-ci s'arrête ici, et la touche que le jeu reçoit n'en est pas un :
   * on réveille donc nous-mêmes les sons qui n'ont pas encore pu démarrer. Une seule fois : ensuite, le jeu les gère.
   */
  const asleep = new Set<AudioContext>();
  const followSounds = () => {
    for (const name of ['AudioContext', 'webkitAudioContext'] as const) {
      const own = window as unknown as Record<string, typeof AudioContext | undefined>;
      if (own[name]) own[name] = new Proxy(own[name], {
        construct(target, args, newTarget) {
          const sound = Reflect.construct(target, args, newTarget) as AudioContext;
          asleep.add(sound);
          return sound;
        },
      });
    }
  };
  const wakeSounds = () => {
    for (const sound of asleep) {
      if (sound.state === 'suspended') void sound.resume().catch(() => undefined);
      asleep.delete(sound);
    }
  };

  /** Un jeu qui compte les doigts ne compte pas ceux des touches. */
  const hideFingers = () => {
    if (typeof TouchEvent === 'undefined') return;
    for (const name of ['touches', 'changedTouches'] as const) {
      const native = Object.getOwnPropertyDescriptor(TouchEvent.prototype, name);
      if (!native?.get) continue;
      Object.defineProperty(TouchEvent.prototype, name, {
        ...native,
        get(this: TouchEvent) {
          const all = native.get!.call(this) as TouchList;
          const own = [...all].filter((touch) => touch.target !== host);
          return own.length === all.length ? all : Object.assign(own, { item: (i: number) => own[i] ?? null });
        },
      });
    }
  };

  const place = () => {
    if (pad && document.documentElement && !host.isConnected) document.documentElement.append(host);
  };
  return {
    /** À l'ouverture de la page du jeu, avant ses programmes : ces gestes passent ici d'abord. */
    listen() {
      hideFingers();
      followSounds();
      for (const type of GESTURES)
        window.addEventListener(type, (e) => {
          if (e.target !== host) return;
          e.stopImmediatePropagation();
          gesture(e);
        }, { capture: true, passive: false });
      document.addEventListener('visibilitychange', () => document.hidden && letGo());
      document.addEventListener('DOMContentLoaded', place);
    },
    set(next) {
      letGo();
      pad = next;
      for (const [name, px] of [['haut', 0], ['droite', 1], ['bas', 2], ['gauche', 3]] as const) host.style.setProperty(`--${name}`, `${Number(next.edges[px]) || 0}px`);
      others.replaceChildren(
        ...next.keys.buttons.flatMap((name) => {
          const key = keyNamed(name);
          if (!key) return [];
          const b = document.createElement('b');
          b.setAttribute('role', 'button');
          b.dataset.key = name;
          b.textContent = key.label;
          b.classList.toggle('large', name === 'Space');
          return [b];
        }),
      );
      cross.hidden = !next.shown || !next.keys.move;
      others.hidden = choose.hidden = !next.shown;
      toggle.hidden = !next.shown && !next.tab;
      toggle.setAttribute('aria-label', next.shown ? 'Cacher les touches' : 'Montrer les touches');
      show();
      place();
    },
  };
}
