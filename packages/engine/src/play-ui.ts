/**
 * L'écran de jeu (14i), le même dans Forge et dans Boreal : les compteurs, le texte du moment, la
 * fin de partie (« Rejouer »), la croix et le bouton d'action à l'écran, le clavier (flèches ou
 * ZQSD, espace), et le bouton qui coupe le son (14j). Il est posé par-dessus le canvas du lecteur
 * universel.
 *
 * 14n-1 : un jeu à plusieurs niveaux a aussi son menu ({@link attachLevelMenu}) : la liste des niveaux,
 * et « Suivant » dès que le suivant est ouvert (sur l'écran de fin, ou à tout moment dans une visite).
 *
 * 14n-2 : à l'ouverture d'un jeu déjà commencé, {@link attachOpening} propose « Continuer » ou
 * « Recommencer » ; l'écran de fin dit le record, et « Tout effacer » demande deux touchers.
 *
 * Tout est écrit avec `textContent` : un texte du jeu n'est jamais lu comme du HTML.
 */
import type { GameAudio } from './audio.ts';
import type { LevelChoice, LevelOutcome } from './flow.ts';
import type { EngineHandle } from './index.ts';
import { ACTION_KEYS, DIRECTION_KEYS, keysDirection, padDirection, playSoundKeys, usesButton, type PlaySetup, type PlayState } from './play.ts';
import type { RecordLine } from './record.ts';

export interface PlayOverlayOptions {
  /** Appelé chaque fois que ce qu'il faut afficher change (compteurs, texte, fin). */
  onState?: (state: PlayState) => void;
  /** Le son de la partie (14j) : nourri à chaque image, avec un bouton pour le couper. */
  audio?: GameAudio;
  /** Les niveaux du jeu (14n-1), s'il en a plusieurs. */
  levels?: LevelControls;
  /** À la fin d'une partie (une fois par fin), ce qu'il faut dire du record (14n-2). */
  record?: (state: PlayState) => RecordLine | null;
  /** Efface la partie gardée et les records, et repart du début : proposé avec le record. */
  onErase?: () => void;
}

/** Ce que l'écran de jeu demande au lecteur pour changer de niveau (14n-1). */
export interface LevelControls {
  /** `best` : le record de ce niveau (14n-2), si chacun a le sien. */
  list(): (LevelChoice & { best?: string })[];
  /** Ce qui s'ouvre avec cet état de la partie (`null` : une scène à visiter). */
  outcome(state: PlayState | null): LevelOutcome;
  next(): void;
  go(id: string): void;
  /** Reprend le jeu au premier niveau, compteurs remis à zéro. */
  restartGame(): void;
}

/** Taille de la croix à l'écran (pixels CSS). */
export const PAD_SIZE = 132;
/** Taille du bouton d'action. */
export const ACTION_SIZE = 72;

type Style = Partial<Record<keyof CSSStyleDeclaration, string>>;

function element(doc: Document, tag: string, style: Style, testId?: string): HTMLElement {
  const el = doc.createElement(tag);
  Object.assign(el.style, style);
  if (testId) el.dataset.testid = testId;
  return el;
}

const PANEL: Style = {
  background: 'rgba(12, 11, 20, 0.62)',
  borderRadius: '10px',
  padding: '4px 12px',
  fontWeight: '600',
};

const BUTTON: Style = { font: 'inherit', fontSize: '0.9em', padding: '8px 18px', borderRadius: '999px', border: 'none', cursor: 'pointer', maxWidth: '100%' };
const PRIMARY: Style = { ...BUTTON, color: '#0C0B14', background: 'linear-gradient(90deg, #FF9A3D, #F0508A)' };
const SECONDARY: Style = { ...BUTTON, color: '#EFEDF6', background: 'rgba(239, 237, 246, 0.18)' };

/** Sous cette hauteur (un téléphone tenu droit : l'image 16:9 y est petite), les panneaux se serrent. */
const TIGHT_HEIGHT = 260;
/** La mise en page d'un panneau de l'écran de jeu ; s'il ne tient toujours pas, il défile. */
function panelStyle(container: HTMLElement): { panel: Style; button: Style } {
  const tight = container.clientHeight > 0 && container.clientHeight < TIGHT_HEIGHT;
  return {
    panel: { ...PANEL, background: 'rgba(12, 11, 20, 0.92)', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: tight ? '5px' : '10px', padding: tight ? '6px 14px' : '16px 24px', maxHeight: '96%', maxWidth: '90%', overflowY: 'auto', boxSizing: 'border-box', textAlign: 'center', ...(tight ? { fontSize: '13px' } : {}) },
    button: tight ? { padding: '4px 14px' } : {},
  };
}

function button(doc: Document, style: Style, testId: string, onClick: () => void): HTMLButtonElement {
  const el = element(doc, 'button', style, testId) as HTMLButtonElement;
  el.type = 'button';
  el.addEventListener('click', onClick);
  return el;
}

/** Le temps de confirmer « Tout effacer » ; ensuite, le bouton redevient comme avant. */
const ERASE_CONFIRM_MS = 5000;

/** « Tout effacer » : le premier toucher demande, le deuxième efface. */
function eraseButton(doc: Document, style: Style, onErase: () => void): HTMLButtonElement {
  const win = doc.defaultView ?? window;
  let asked = 0;
  const el = button(doc, { ...BUTTON, padding: '6px 12px', color: '#EFEDF6', background: 'transparent', textDecoration: 'underline', fontWeight: '400', ...style }, 'save-erase', () => {
    if (asked) {
      calm();
      onErase();
      return;
    }
    el.textContent = '🗑 Vraiment tout effacer ?';
    asked = win.setTimeout(calm, ERASE_CONFIRM_MS);
  });
  const calm = () => {
    win.clearTimeout(asked);
    asked = 0;
    el.textContent = '🗑 Tout effacer';
  };
  calm();
  return el;
}

/** Après la fin d'une partie, espace et Entrée attendent un peu : on les tapait encore pour jouer. */
const END_KEYS_WAIT_MS = 500;

/** Le texte d'un compteur : « Score : 3 ». */
export const counterText = (c: { name: string; value: number }) => `${c.name} : ${c.value.toLocaleString('fr-FR')}`;

/**
 * Pose l'écran de jeu dans `container` (l'élément qui contient le canvas) et écoute le clavier.
 * Renvoie de quoi tout retirer.
 */
export function attachPlayOverlay(container: HTMLElement, engine: EngineHandle, setup: PlaySetup, options: PlayOverlayOptions = {}): () => void {
  const doc = container.ownerDocument;
  const win = doc.defaultView ?? window;
  const position = container.style.position;
  if (win.getComputedStyle(container).position === 'static') container.style.position = 'relative';

  const root = element(
    doc,
    'div',
    { position: 'absolute', inset: '0', pointerEvents: 'none', color: '#EFEDF6', font: '600 clamp(14px, 3.4vmin, 22px)/1.3 system-ui, sans-serif', textShadow: '0 1px 2px rgba(0,0,0,0.6)', userSelect: 'none', zIndex: '2' },
    'play-hud',
  );
  const counters = element(doc, 'div', { position: 'absolute', top: '10px', left: '10px', display: 'flex', flexDirection: 'column', gap: '6px', alignItems: 'flex-start' });
  const message = element(doc, 'div', { ...PANEL, position: 'absolute', top: '10px', left: '50%', transform: 'translateX(-50%)', maxWidth: '70%', textAlign: 'center', display: 'none' }, 'play-message');
  message.setAttribute('role', 'status');
  const end = element(doc, 'div', { position: 'absolute', inset: '0', display: 'none', alignItems: 'center', justifyContent: 'center', background: 'rgba(12, 11, 20, 0.55)' }, 'play-end');
  const look = panelStyle(container);
  const endPanel = element(doc, 'div', { ...look.panel, pointerEvents: 'auto' });
  const endText = element(doc, 'div', { fontSize: '1.6em', textAlign: 'center' }, 'play-end-text');
  endText.setAttribute('role', 'alert');
  const replay = button(doc, { ...PRIMARY, ...look.button }, 'play-replay', () => engine.play.restart());
  replay.textContent = '↻ Rejouer';
  // Le niveau suivant, ou le jeu repris du début après le dernier (14n-1).
  const { levels } = options;
  const forward = button(doc, { ...PRIMARY, ...look.button }, 'play-next', () => levels?.next());
  const again = button(doc, { ...PRIMARY, ...look.button }, 'play-restart-game', () => levels?.restartGame());
  again.textContent = '⏮ Recommencer le jeu';
  const finale = element(doc, 'div', { fontWeight: '400' }, 'play-last');
  finale.textContent = 'C’était le dernier niveau.';
  // Le record (14n-2), et de quoi l'effacer.
  const record = element(doc, 'div', { textAlign: 'center' }, 'play-record');
  const erase = options.onErase ? eraseButton(doc, look.button, options.onErase) : null;
  endPanel.append(endText, record, finale, forward, again, replay, ...(erase ? [erase] : []));
  end.append(endPanel);
  root.append(counters, message);

  // La croix (si le jeu a un héros) et le bouton d'action (si une règle s'en sert).
  let padDir = { dx: 0, dy: 0 };
  let padPointer: number | null = null;
  const pressed = new Set<string>();
  const send = () => {
    const d = padPointer !== null ? padDir : keysDirection(pressed);
    engine.play.input(d.dx, d.dy);
  };
  const cleanups: (() => void)[] = [];
  if (setup.hero) {
    const pad = element(
      doc,
      'div',
      { position: 'absolute', left: '16px', bottom: '16px', width: `${PAD_SIZE}px`, height: `${PAD_SIZE}px`, borderRadius: '50%', background: 'rgba(239, 237, 246, 0.16)', border: '2px solid rgba(239, 237, 246, 0.45)', pointerEvents: 'auto', touchAction: 'none' },
      'play-pad',
    );
    pad.setAttribute('aria-label', 'Croix de direction');
    const knob = element(doc, 'div', { position: 'absolute', left: '50%', top: '50%', width: '48px', height: '48px', margin: '-24px 0 0 -24px', borderRadius: '50%', background: 'rgba(239, 237, 246, 0.55)' });
    pad.append(knob);
    const follow = (e: PointerEvent) => {
      const box = pad.getBoundingClientRect();
      const radius = box.width / 2;
      let x = e.clientX - (box.left + radius);
      let y = e.clientY - (box.top + radius);
      padDir = padDirection(x, y, radius);
      const far = Math.hypot(x, y);
      if (far > radius) {
        x = (x / far) * radius;
        y = (y / far) * radius;
      }
      knob.style.transform = `translate(${x}px, ${y}px)`;
      send();
    };
    const release = (e: PointerEvent) => {
      if (e.pointerId !== padPointer) return;
      padPointer = null;
      padDir = { dx: 0, dy: 0 };
      knob.style.transform = '';
      send();
    };
    const down = (e: PointerEvent) => {
      e.preventDefault();
      padPointer = e.pointerId;
      pad.setPointerCapture?.(e.pointerId);
      follow(e);
    };
    const move = (e: PointerEvent) => e.pointerId === padPointer && follow(e);
    pad.addEventListener('pointerdown', down);
    pad.addEventListener('pointermove', move);
    pad.addEventListener('pointerup', release);
    pad.addEventListener('pointercancel', release);
    root.append(pad);
  }
  if (usesButton(setup)) {
    const action = element(
      doc,
      'button',
      // Au-dessus du coin bas droit, où le lecteur Android met le bouton 📷.
      { position: 'absolute', right: '16px', bottom: '60px', width: `${ACTION_SIZE}px`, height: `${ACTION_SIZE}px`, borderRadius: '50%', border: '2px solid rgba(239, 237, 246, 0.6)', background: 'rgba(255, 122, 69, 0.55)', color: '#EFEDF6', font: 'inherit', pointerEvents: 'auto', touchAction: 'none', cursor: 'pointer' },
      'play-action',
    );
    action.textContent = 'A';
    action.setAttribute('type', 'button');
    action.setAttribute('aria-label', 'Action');
    action.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      engine.play.button();
    });
    // Le clavier sur le bouton lui-même (Entrée, espace) passe par l'écoute ci-dessous.
    action.addEventListener('click', (e) => e.preventDefault());
    root.append(action);
  }

  // Le son (14j) : un bouton pour le couper, en haut à droite, si les règles jouent des sons.
  const audio = options.audio;
  if (audio) {
    cleanups.push(audio.listen(win));
    if (playSoundKeys(setup).length > 0) {
      const mute = element(
        doc,
        'button',
        { ...PANEL, position: 'absolute', top: '10px', right: '10px', border: 'none', color: 'inherit', font: 'inherit', padding: '6px 10px', pointerEvents: 'auto', cursor: 'pointer' },
        'play-mute',
      );
      mute.setAttribute('type', 'button');
      const show = () => {
        mute.textContent = audio.muted ? '🔇' : '🔊';
        mute.setAttribute('aria-label', audio.muted ? 'Remettre le son' : 'Couper le son');
        mute.setAttribute('aria-pressed', String(audio.muted));
      };
      mute.addEventListener('click', () => {
        audio.setMuted(!audio.muted);
        show();
        // Espace redevient aussitôt le bouton d'action.
        mute.blur();
      });
      show();
      root.append(mute);
    }
  }

  // Par-dessus la croix et les boutons : sur un petit écran, ils passaient devant « Suivant ».
  root.append(end);

  // Le clavier : les flèches ou ZQSD (par position des touches), espace ou Entrée pour l'action.
  const typing = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement | null;
    return !!t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName));
  };
  // Un bouton de l'écran de jeu choisi au clavier (« Suivant », la liste des niveaux…) garde ses touches.
  const onControl = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement | null;
    return t?.tagName === 'BUTTON' && container.contains(t) && t.dataset.testid !== 'play-action';
  };
  let endedAt: number | null = null;
  const keydown = (e: KeyboardEvent) => {
    if (typing(e) || e.ctrlKey || e.metaKey || e.altKey) return;
    if (ACTION_KEYS.includes(e.code) && (endedAt !== null || onControl(e))) {
      if (endedAt !== null && (e.repeat || win.performance.now() - endedAt < END_KEYS_WAIT_MS)) e.preventDefault();
      return;
    }
    if (DIRECTION_KEYS[e.code]) {
      e.preventDefault();
      pressed.add(e.code);
      send();
    } else if (ACTION_KEYS.includes(e.code)) {
      e.preventDefault();
      if (!e.repeat) engine.play.button();
    }
  };
  const keyup = (e: KeyboardEvent) => {
    if (pressed.delete(e.code)) send();
  };
  const blur = () => {
    pressed.clear();
    send();
  };
  win.addEventListener('keydown', keydown);
  win.addEventListener('keyup', keyup);
  win.addEventListener('blur', blur);
  cleanups.push(() => {
    win.removeEventListener('keydown', keydown);
    win.removeEventListener('keyup', keyup);
    win.removeEventListener('blur', blur);
  });

  // Ce qu'il faut afficher, relu à chaque image (seulement redessiné quand il change).
  let last = -1;
  const render = (state: PlayState) => {
    counters.replaceChildren(
      ...state.counters
        .filter((c) => c.shown)
        .map((c) => {
          const el = element(doc, 'div', PANEL, 'play-counter');
          el.dataset.counter = String(c.id);
          el.dataset.value = String(c.value);
          el.textContent = counterText(c);
          return el;
        }),
    );
    message.textContent = state.message ?? '';
    message.style.display = state.message ? '' : 'none';
    end.style.display = state.ended ? 'flex' : 'none';
    end.dataset.win = state.ended ? String(state.ended.win) : '';
    // L'empreinte de la partie finie : deux appareils qui ont joué la même partie ont la même.
    end.dataset.fingerprint = state.ended ? state.fingerprint : '';
    endText.textContent = state.ended ? state.ended.text || (state.ended.win ? 'Gagné !' : 'Perdu…') : '';
    const { next, over } = (state.ended && levels?.outcome(state)) || { next: null, over: false };
    forward.style.display = next ? '' : 'none';
    forward.textContent = next ? `Suivant ▶ ${next.name}` : '';
    again.style.display = finale.style.display = over ? '' : 'none';
    Object.assign(replay.style, next || over ? SECONDARY : PRIMARY, look.button);
    if (state.ended && endedAt === null) {
      const line = options.record?.(state) ?? null;
      record.textContent = line?.text ?? '';
      record.dataset.beaten = String(line?.beaten ?? false);
      record.style.display = line ? '' : 'none';
      if (erase) erase.style.display = line ? '' : 'none';
      endedAt = win.performance.now();
      (next ? forward : over ? again : replay).focus({ preventScroll: true });
    } else if (!state.ended) {
      endedAt = null;
      if (endPanel.contains(doc.activeElement)) (doc.activeElement as HTMLElement).blur();
    }
  };
  let frame = 0;
  const tick = () => {
    frame = win.requestAnimationFrame(tick);
    audio?.update(engine.play.sounds());
    const state = engine.play.state();
    if (!state || state.revision === last) return;
    last = state.revision;
    render(state);
    options.onState?.(state);
  };
  tick();

  container.append(root);
  return () => {
    win.cancelAnimationFrame(frame);
    for (const c of cleanups) c();
    root.remove();
    container.style.position = position;
  };
}

/** Le menu des niveaux posé sur l'écran de jeu (14n-1). */
export interface LevelMenu {
  /** À chaque changement de la partie (`null` : une scène à visiter) : « Suivant » apparaît ou disparaît. */
  update(state: PlayState | null): void;
  detach(): void;
}

/**
 * Le menu d'un jeu à plusieurs niveaux (14n-1) : le bouton « ☰ 2/5 » ouvre la liste (un niveau pas
 * encore ouvert porte un cadenas ; le jeu attend pendant ce temps), et « Suivant » est proposé dès que
 * le niveau n'a plus rien à gagner. Le même dans une partie et dans une scène à visiter.
 */
export function attachLevelMenu(container: HTMLElement, engine: Pick<EngineHandle, 'pause' | 'resume'>, levels: LevelControls): LevelMenu {
  const doc = container.ownerDocument;
  const win = doc.defaultView ?? window;
  const position = container.style.position;
  if (win.getComputedStyle(container).position === 'static') container.style.position = 'relative';
  const root = element(
    doc,
    'div',
    { position: 'absolute', inset: '0', pointerEvents: 'none', color: '#EFEDF6', font: '600 clamp(14px, 3.4vmin, 22px)/1.3 system-ui, sans-serif', userSelect: 'none', zIndex: '3' },
    'level-menu',
  );
  const choices = levels.list();
  const here = choices.findIndex((l) => l.current);
  root.dataset.level = choices[here]?.id ?? '';

  const panel = element(doc, 'div', { position: 'absolute', inset: '0', display: 'none', alignItems: 'center', justifyContent: 'center', background: 'rgba(12, 11, 20, 0.7)', pointerEvents: 'auto' }, 'level-list');
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Les niveaux du jeu');
  const box = element(doc, 'div', { ...PANEL, background: 'rgba(12, 11, 20, 0.92)', display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: '8px', padding: '16px 20px', maxHeight: '90%', maxWidth: '90%', overflowY: 'auto', boxSizing: 'border-box' });
  panel.append(box);

  const isOpen = () => panel.style.display !== 'none';
  /** Revenir sur la page réveille le moteur (`followPage`) : tant que la liste est ouverte, le jeu attend quand même. */
  const hold = () => engine.pause();
  const close = () => {
    if (!isOpen()) return;
    doc.removeEventListener('visibilitychange', hold);
    panel.style.display = 'none';
    open.setAttribute('aria-expanded', 'false');
    engine.resume();
  };
  const show = () => {
    const rows = levels.list().map((l, i) => {
      const row = button(doc, { ...(l.current ? PRIMARY : SECONDARY), textAlign: 'left', ...(l.open ? {} : { opacity: '0.5', cursor: 'not-allowed' }) }, 'level-choice', () => {
        close();
        levels.go(l.id);
      });
      row.dataset.level = l.id;
      row.disabled = !l.open;
      row.textContent = `${l.open ? '' : '🔒 '}${i + 1}. ${l.name}${l.best ? ` · 🏆 ${l.best}` : ''}`;
      if (l.current) row.setAttribute('aria-current', 'step');
      return row;
    });
    const again = button(doc, SECONDARY, 'level-restart-game', () => {
      close();
      levels.restartGame();
    });
    again.textContent = '⏮ Recommencer le jeu';
    const back = button(doc, SECONDARY, 'level-close', close);
    back.textContent = '✕ Fermer';
    box.replaceChildren(...rows, again, back);
    panel.style.display = 'flex';
    open.setAttribute('aria-expanded', 'true');
    doc.addEventListener('visibilitychange', hold);
    engine.pause();
    (rows[here] ?? back).focus({ preventScroll: true });
  };
  // Sous le bouton du son.
  const open = button(doc, { ...PANEL, position: 'absolute', top: '56px', right: '10px', border: 'none', color: 'inherit', font: 'inherit', padding: '6px 10px', pointerEvents: 'auto', cursor: 'pointer' }, 'level-open', () => {
    if (isOpen()) close();
    else show();
  });
  open.textContent = `☰ ${here + 1}/${choices.length}`;
  open.setAttribute('aria-label', `Niveau ${here + 1} sur ${choices.length} : voir la liste`);
  open.setAttribute('aria-expanded', 'false');

  const forward = button(doc, { ...PRIMARY, position: 'absolute', bottom: '16px', left: '50%', transform: 'translateX(-50%)', maxWidth: '50%', pointerEvents: 'auto', display: 'none' }, 'level-next', () => levels.next());
  root.append(open, forward, panel);

  const keydown = (e: KeyboardEvent) => {
    if (!isOpen()) return;
    if (e.key === 'Escape') {
      // Seule la liste se ferme (Boreal, lui, quitterait le jeu).
      e.preventDefault();
      e.stopImmediatePropagation();
      close();
    }
    // La partie attend : ses touches aussi.
    if (DIRECTION_KEYS[e.code]) e.stopImmediatePropagation();
  };
  win.addEventListener('keydown', keydown, { capture: true });
  container.append(root);
  return {
    update(state) {
      // Sur l'écran de fin, « Suivant » est déjà proposé avec « Rejouer ».
      const next = state?.ended ? null : levels.outcome(state).next;
      forward.style.display = next ? '' : 'none';
      forward.textContent = next ? `Suivant ▶ ${next.name}` : '';
    },
    detach() {
      close();
      win.removeEventListener('keydown', keydown, { capture: true });
      root.remove();
      container.style.position = position;
    },
  };
}

/** Ce que dit l'écran d'ouverture d'un jeu déjà commencé (14n-2). */
export interface OpeningOptions {
  /** Où l'on en était : « Niveau 3/5 : La cave ». */
  where: string;
  /** Les compteurs avec lesquels on reprend. */
  counters: { name: string; value: number }[];
  /** Le jeu a été fini : on propose d'abord de recommencer. */
  done: boolean;
  /** Le record, s'il y en a un. */
  record?: string;
  onContinue: () => void;
  onRestart: () => void;
  onErase: () => void;
}

/**
 * L'écran d'ouverture d'un jeu déjà commencé (14n-2) : « Continuer », « Recommencer », « Tout effacer ».
 * La partie attend derrière. Renvoie de quoi le retirer.
 */
export function attachOpening(container: HTMLElement, options: OpeningOptions): () => void {
  const doc = container.ownerDocument;
  const win = doc.defaultView ?? window;
  const position = container.style.position;
  if (win.getComputedStyle(container).position === 'static') container.style.position = 'relative';
  const root = element(
    doc,
    'div',
    { position: 'absolute', inset: '0', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(12, 11, 20, 0.7)', color: '#EFEDF6', font: '600 clamp(14px, 3.4vmin, 22px)/1.3 system-ui, sans-serif', userSelect: 'none', zIndex: '4' },
    'opening',
  );
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', options.where);
  const look = panelStyle(container);
  const box = element(doc, 'div', look.panel);
  const text = (content: string, style: Style, testId: string) => {
    const el = element(doc, 'div', style, testId);
    el.textContent = content;
    return el;
  };
  const go = button(doc, { ...(options.done ? SECONDARY : PRIMARY), ...look.button }, 'opening-continue', options.onContinue);
  go.textContent = options.done ? '▶ Revenir où j’en étais' : '▶ Continuer';
  const again = button(doc, { ...(options.done ? PRIMARY : SECONDARY), ...look.button }, 'opening-restart', options.onRestart);
  again.textContent = '⏮ Recommencer du début';
  const first = options.done ? again : go;
  box.append(
    text(options.done ? 'Tu as fini ce jeu !' : 'Te revoilà !', { fontSize: '1.3em' }, 'opening-title'),
    text([options.where, ...options.counters.map(counterText)].join(' · '), { fontWeight: '400' }, 'opening-where'),
    ...(options.record ? [text(options.record, { fontWeight: '400' }, 'opening-record')] : []),
    first,
    options.done ? go : again,
    eraseButton(doc, look.button, options.onErase),
  );
  root.append(box);
  container.append(root);
  first.focus({ preventScroll: true });
  return () => {
    root.remove();
    container.style.position = position;
  };
}
