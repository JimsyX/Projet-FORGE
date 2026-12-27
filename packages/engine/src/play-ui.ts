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
 * 14n-3 : le bouton ⏸ ({@link attachPause} en est l'écran), et ce que la manette demande arrive par
 * {@link PlayOverlay}. Les panneaux (fin, niveaux, ouverture, pause) se parcourent au clavier et à la
 * manette (`controls.ts`).
 *
 * 14q-2 : le texte que dit un personnage est dans une bulle au-dessus de sa tête, qui le suit.
 *
 * Tout est écrit avec `textContent` : un texte du jeu n'est jamais lu comme du HTML.
 */
import type { GameAudio } from './audio.ts';
import type { NdcPoint } from './editor.ts';
import type { LevelChoice, LevelOutcome } from './flow.ts';
import type { EngineHandle } from './index.ts';
import { ACTION_KEYS, DIRECTION_KEYS, keysDirection, padDirection, playSoundKeys, upIsAction, usesButton, type PlaySetup, type PlayState } from './play.ts';
import type { RecordLine } from './record.ts';
import { asPanel, button, BUTTON, element, END_KEYS_WAIT_MS, fitPanel, fromEdge, isNarrow, onSize, overIt, PANEL, PRIMARY, SCREEN_FONT, SECONDARY, type Style } from './screen-kit.ts';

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
  /** Met le jeu en pause (14n-3) : le bouton ⏸ est là. */
  onPause?: () => void;
}

/** L'écran de jeu posé, et ce que la manette y fait (14n-3). */
export interface PlayOverlay {
  /** Quand la partie a fini (l'heure de la page) ; `null` : elle continue. */
  readonly endedAt: number | null;
  /** Le jeu a un héros : la direction le mène. Sinon, elle tourne la vue. */
  readonly hero: boolean;
  /** Une règle attend le bouton d'action ; une autre, qu'on touche un objet. */
  readonly button: boolean;
  readonly tap: boolean;
  /** La direction de la manette (la croix à l'écran et le clavier passent avant). */
  steer(dx: number, dy: number): void;
  /** Montre le viseur de la manette à cet endroit de l'image, ou le cache (`null`). */
  aim(at: NdcPoint | null): void;
  detach(): void;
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

/** Le texte d'un jeu, en haut au milieu. */
const TOLD: Style = { ...PANEL, color: '', textShadow: '', top: fromEdge('top', 10), left: '50%', transform: 'translateX(-50%)', maxWidth: '70%', width: '' };
/** Celui que dit quelqu'un (14q-2) : une bulle, posée par `transform`. */
const SAID: Style = { ...PANEL, color: '#14121F', background: '#EFEDF6', textShadow: 'none', borderRadius: '14px', padding: '6px 14px', top: '0', left: '0', width: 'max-content', maxWidth: 'min(60%, 22em)' };

/** Où est sa tête sur l'écran de jeu, en parts de sa largeur et de sa hauteur depuis le haut ; `null` : hors de l'image. */
function headOn({ x, y }: NonNullable<PlayState['speaker']>): { x: number; y: number } | null {
  // Le dessus de sa tête peut dépasser un peu en haut : on voit encore son visage.
  if (x === undefined || y === undefined || Math.abs(x) > 1 || y < -1 || y > 1.3) return null;
  return { x: (1 + x) / 2, y: (1 - y) / 2 };
}

/** Le temps de confirmer « Tout effacer » ; ensuite, le bouton redevient comme avant. */
const ERASE_CONFIRM_MS = 5000;

/** « Tout effacer » : le premier toucher demande, le deuxième efface. */
function eraseButton(doc: Document, onErase: () => void): HTMLButtonElement {
  const win = doc.defaultView ?? window;
  let asked = 0;
  const el = button(doc, { ...BUTTON, padding: '6px 12px', color: '#EFEDF6', background: 'transparent', textDecoration: 'underline', fontWeight: '400' }, 'save-erase', () => {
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


/** Le texte d'un compteur : « Score : 3 ». */
export const counterText = (c: { name: string; value: number }) => `${c.name} : ${c.value.toLocaleString('fr-FR')}`;

/** Un petit bouton du coin haut droit : le son, la pause. */
function cornerButton(doc: Document, testId: string, onClick: () => void): HTMLButtonElement {
  const el = button(doc, { ...PANEL, border: 'none', color: 'inherit', font: 'inherit', padding: '6px 10px', minWidth: '40px', minHeight: '36px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '5px', pointerEvents: 'auto', cursor: 'pointer' }, testId, () => {
    onClick();
    // Espace redevient aussitôt le bouton d'action.
    el.blur();
  });
  return el;
}

/** Le bouton ⏸ (14n-3). */
function pauseButton(doc: Document, onPause: () => void): HTMLButtonElement {
  const pause = cornerButton(doc, 'play-pause', onPause);
  // Deux barres dessinées : selon la police, le signe ⏸ est minuscule ou en couleur.
  for (let i = 0; i < 2; i++) pause.append(element(doc, 'span', { width: '5px', height: '16px', borderRadius: '1px', background: 'currentColor' }));
  pause.setAttribute('aria-label', 'Mettre en pause');
  return pause;
}

const CORNER: Style = { position: 'absolute', top: fromEdge('top', 10), right: fromEdge('right', 10), display: 'flex', gap: '6px' };

/**
 * Le bouton ⏸ seul, pour une visite (une scène sans règle, qui n'a pas d'écran de jeu) : sans clavier ni
 * manette, c'est le seul chemin vers l'écran de pause (14l-3b). Renvoie de quoi le retirer.
 */
export function attachPauseButton(container: HTMLElement, onPause: () => void): () => void {
  const doc = container.ownerDocument;
  const uncover = overIt(container);
  const corner = element(doc, 'div', { ...CORNER, color: '#EFEDF6', font: SCREEN_FONT, userSelect: 'none', zIndex: '2' });
  corner.append(pauseButton(doc, onPause));
  container.append(corner);
  return () => {
    corner.remove();
    uncover();
  };
}

/** Pose l'écran de jeu dans `container` (l'élément qui contient le canvas) et écoute le clavier. */
export function attachPlayOverlay(container: HTMLElement, engine: EngineHandle, setup: PlaySetup, options: PlayOverlayOptions = {}): PlayOverlay {
  const doc = container.ownerDocument;
  const win = doc.defaultView ?? window;
  const uncover = overIt(container);

  const root = element(
    doc,
    'div',
    { position: 'absolute', inset: '0', pointerEvents: 'none', color: '#EFEDF6', font: SCREEN_FONT, textShadow: '0 1px 2px rgba(0,0,0,0.6)', userSelect: 'none', zIndex: '2' },
    'play-hud',
  );
  const counters = element(doc, 'div', { position: 'absolute', top: fromEdge('top', 10), left: fromEdge('left', 10), display: 'flex', flexDirection: 'column', gap: '6px', alignItems: 'flex-start' });
  const message = element(doc, 'div', { ...TOLD, position: 'absolute', textAlign: 'center', display: 'none' }, 'play-message');
  message.setAttribute('role', 'status');
  const words = element(doc, 'span', {});
  const tail = element(doc, 'div', { position: 'absolute', bottom: '-5px', width: '12px', height: '12px', transform: 'rotate(45deg)', background: 'inherit', display: 'none' });
  message.append(words, tail);
  const end = element(doc, 'div', { position: 'absolute', inset: '0', display: 'none', alignItems: 'center', justifyContent: 'center', background: 'rgba(12, 11, 20, 0.55)' }, 'play-end');
  const endPanel = element(doc, 'div', { pointerEvents: 'auto' });
  const endText = element(doc, 'div', { fontSize: '1.6em', textAlign: 'center' }, 'play-end-text');
  endText.setAttribute('role', 'alert');
  const replay = button(doc, PRIMARY, 'play-replay', () => engine.play.restart());
  replay.textContent = '↻ Rejouer';
  // Le niveau suivant, ou le jeu repris du début après le dernier (14n-1).
  const { levels } = options;
  const forward = button(doc, PRIMARY, 'play-next', () => levels?.next());
  const again = button(doc, PRIMARY, 'play-restart-game', () => levels?.restartGame());
  again.textContent = '⏮ Recommencer le jeu';
  const finale = element(doc, 'div', { fontWeight: '400' }, 'play-last');
  finale.textContent = 'C’était le dernier niveau.';
  // Le record (14n-2), et de quoi l'effacer.
  const record = element(doc, 'div', { textAlign: 'center' }, 'play-record');
  const erase = options.onErase ? eraseButton(doc, options.onErase) : null;
  endPanel.append(endText, record, finale, forward, again, replay, ...(erase ? [erase] : []));
  end.append(endPanel);
  asPanel(end, 'end');
  root.append(counters, message);
  // Sur un écran étroit, le texte passe sous les compteurs et les boutons du haut.
  const placeMessage = () => {
    const narrow = isNarrow(container);
    const top = narrow ? counters.offsetTop + Math.max(86, counters.offsetHeight) + 8 : counters.offsetTop;
    if (bubble) {
      // Mesuré une fois par texte : suivre celui qui parle ne redemande rien à la page.
      bubble = { width: message.offsetWidth, height: message.offsetHeight, top, across: container.clientWidth, down: container.clientHeight };
    } else {
      message.style.top = narrow ? `${top}px` : fromEdge('top', 10);
      message.style.maxWidth = narrow ? '90%' : '70%';
    }
  };
  /** Le texte est dans la bulle de quelqu'un (14q-2) : sa taille, et la place qu'elle a. */
  let bubble: { width: number; height: number; top: number; across: number; down: number } | null = null;
  // Le texte dit par quelqu'un qu'on voit est dans une bulle, au-dessus de sa tête, et le suit ; hors de l'image,
  // on lit son nom devant.
  const speak = ({ message: text, speaker }: PlayState) => {
    const head = text && speaker ? headOn(speaker) : null;
    const said = text && speaker && !head ? `${speaker.name} : ${text}` : (text ?? '');
    if (said !== words.textContent || (head !== null) !== (bubble !== null)) {
      words.textContent = said;
      message.dataset.speaker = (text && speaker?.name) || '';
      message.style.display = said ? '' : 'none';
      tail.style.display = head ? '' : 'none';
      Object.assign(message.style, head ? SAID : TOLD);
      bubble = head ? { width: 0, height: 0, top: 0, across: 0, down: 0 } : null;
      placeMessage();
    }
    if (!head || !bubble) return;
    const { width, height, top, across, down } = bubble;
    const x = head.x * across;
    const left = Math.max(8, Math.min(across - width - 8, x - width / 2));
    const above = Math.max(top, Math.min(down - height - 14, head.y * down - height - 14));
    message.style.transform = `translate(${left.toFixed(1)}px, ${above.toFixed(1)}px)`;
    tail.style.left = `${(Math.max(16, Math.min(width - 16, x - left)) - 6).toFixed(1)}px`;
  };

  // La croix (si le jeu a un héros) et le bouton d'action (si une règle s'en sert).
  let padDir = { dx: 0, dy: 0 };
  let padPointer: number | null = null;
  const pressed = new Set<string>();
  let stick = { dx: 0, dy: 0 };
  const send = () => {
    const keys = keysDirection(pressed);
    const d = padPointer !== null ? padDir : keys.dx || keys.dy ? keys : stick;
    engine.play.input(d.dx, d.dy);
  };
  const cleanups: (() => void)[] = [fitPanel(container, endPanel), onSize(container, placeMessage)];
  if (setup.hero) {
    const pad = element(
      doc,
      'div',
      { position: 'absolute', left: fromEdge('left', 16), bottom: fromEdge('bottom', 16), width: `${PAD_SIZE}px`, height: `${PAD_SIZE}px`, borderRadius: '50%', background: 'rgba(239, 237, 246, 0.16)', border: '2px solid rgba(239, 237, 246, 0.45)', pointerEvents: 'auto', touchAction: 'none' },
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
      { position: 'absolute', right: fromEdge('right', 16), bottom: fromEdge('bottom', 60), width: `${ACTION_SIZE}px`, height: `${ACTION_SIZE}px`, borderRadius: '50%', border: '2px solid rgba(239, 237, 246, 0.6)', background: 'rgba(255, 122, 69, 0.55)', color: '#EFEDF6', font: 'inherit', pointerEvents: 'auto', touchAction: 'none', cursor: 'pointer' },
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

  // En haut à droite : le son (14j), si les règles en jouent, et la pause (14n-3).
  const audio = options.audio;
  const corner = element(doc, 'div', CORNER);
  let showMute: () => void = () => undefined;
  if (audio) {
    cleanups.push(audio.listen(win));
    if (playSoundKeys(setup).length > 0) {
      const mute = cornerButton(doc, 'play-mute', () => audio.setMuted(!audio.muted));
      corner.append(mute);
      showMute = () => {
        mute.textContent = audio.muted ? '🔇' : '🔊';
        mute.setAttribute('aria-label', audio.muted ? 'Remettre le son' : 'Couper le son');
        mute.setAttribute('aria-pressed', String(audio.muted));
      };
      cleanups.push(audio.onMuted(showMute));
      showMute();
    }
  }
  if (options.onPause) corner.append(pauseButton(doc, options.onPause));
  root.append(corner);

  // Le viseur de la manette (14n-3) : un jeu où l'on touche des objets se joue aussi sans doigt.
  const aim = element(doc, 'div', { position: 'absolute', left: '50%', top: '50%', width: '26px', height: '26px', margin: '-13px 0 0 -13px', boxSizing: 'border-box', borderRadius: '50%', border: '3px solid rgba(239, 237, 246, 0.9)', boxShadow: '0 0 0 2px rgba(12, 11, 20, 0.55), inset 0 0 0 2px rgba(12, 11, 20, 0.55)', display: 'none' }, 'play-aim');
  root.append(aim);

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
  // De côté, « haut » ne déplace pas le héros : il sert à l'action, presque toujours un saut (14p-3).
  const up = upIsAction(setup);
  let endedAt: number | null = null;
  const keydown = (e: KeyboardEvent) => {
    if (typing(e) || e.ctrlKey || e.metaKey || e.altKey) return;
    if (ACTION_KEYS.includes(e.code) && (endedAt !== null || onControl(e))) {
      if (endedAt !== null && (e.repeat || win.performance.now() - endedAt < END_KEYS_WAIT_MS)) e.preventDefault();
      return;
    }
    if (up && DIRECTION_KEYS[e.code]?.[1] === 1) {
      e.preventDefault();
      if (!e.repeat) engine.play.button();
    } else if (DIRECTION_KEYS[e.code]) {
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
    // Un geste commencé avant la fin se termine d'abord (14p-4) : on le voit sauter de joie, puis l'écran de fin.
    const ended = state.acting ? null : state.ended;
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
    placeMessage();
    end.style.display = ended ? 'flex' : 'none';
    end.dataset.win = ended ? String(ended.win) : '';
    // L'empreinte de la partie finie : deux appareils qui ont joué la même partie ont la même.
    end.dataset.fingerprint = ended ? state.fingerprint : '';
    endText.textContent = ended ? ended.text || (ended.win ? 'Gagné !' : 'Perdu…') : '';
    const { next, over } = (ended && levels?.outcome(state)) || { next: null, over: false };
    forward.style.display = next ? '' : 'none';
    forward.textContent = next ? `Suivant ▶ ${next.name}` : '';
    again.style.display = finale.style.display = over ? '' : 'none';
    const { padding } = replay.style;
    Object.assign(replay.style, next || over ? SECONDARY : PRIMARY, { padding });
    if (ended && endedAt === null) {
      const line = options.record?.(state) ?? null;
      record.textContent = line?.text ?? '';
      record.dataset.beaten = String(line?.beaten ?? false);
      record.style.display = line ? '' : 'none';
      if (erase) erase.style.display = line ? '' : 'none';
      endedAt = win.performance.now();
      (next ? forward : over ? again : replay).focus({ preventScroll: true });
    } else if (!ended) {
      endedAt = null;
      if (endPanel.contains(doc.activeElement)) (doc.activeElement as HTMLElement).blur();
    }
  };
  let frame = 0;
  const tick = () => {
    frame = win.requestAnimationFrame(tick);
    audio?.update(engine.play.sounds());
    const state = engine.play.state();
    if (!state) return;
    speak(state);
    if (state.revision === last) return;
    last = state.revision;
    render(state);
    options.onState?.(state);
  };
  tick();

  container.append(root);
  return {
    get endedAt() {
      return endedAt;
    },
    hero: setup.hero !== undefined,
    button: usesButton(setup),
    tap: setup.rules.some((r) => r.when.kind === 'tap'),
    steer(dx, dy) {
      if (dx === stick.dx && dy === stick.dy) return;
      stick = { dx, dy };
      send();
    },
    aim(at) {
      Object.assign(aim.style, at ? { display: '', left: `${50 + 50 * at.x}%`, top: `${50 - 50 * at.y}%` } : { display: 'none' });
    },
    detach() {
      win.cancelAnimationFrame(frame);
      for (const c of cleanups) c();
      root.remove();
      uncover();
    },
  };
}

/** Le menu des niveaux posé sur l'écran de jeu (14n-1). */
export interface LevelMenu {
  /** À chaque changement de la partie (`null` : une scène à visiter) : « Suivant » apparaît ou disparaît. */
  update(state: PlayState | null): void;
  /** Ouvre la liste (la manette et l'écran de pause y mènent aussi, 14n-3). */
  show(): void;
  detach(): void;
}

/** Fait attendre le jeu, puis le relance (14n-3) : le temps, l'image et le son. */
export interface GameWait {
  hold(): void;
  release(): void;
}

/**
 * Le menu d'un jeu à plusieurs niveaux (14n-1) : le bouton « ☰ 2/5 » ouvre la liste (un niveau pas
 * encore ouvert porte un cadenas ; le jeu attend pendant ce temps), et « Suivant » est proposé dès que
 * le niveau n'a plus rien à gagner. Le même dans une partie et dans une scène à visiter.
 */
export function attachLevelMenu(container: HTMLElement, wait: GameWait, levels: LevelControls): LevelMenu {
  const doc = container.ownerDocument;
  const uncover = overIt(container);
  const root = element(
    doc,
    'div',
    { position: 'absolute', inset: '0', pointerEvents: 'none', color: '#EFEDF6', font: SCREEN_FONT, userSelect: 'none', zIndex: '3' },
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
  asPanel(panel, 'levels');

  const isOpen = () => panel.style.display !== 'none';
  const close = () => {
    if (!isOpen()) return;
    panel.style.display = 'none';
    open.setAttribute('aria-expanded', 'false');
    wait.release();
  };
  const show = () => {
    if (isOpen()) return;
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
    asPanel(panel, 'levels', back);
    box.replaceChildren(...rows, again, back);
    panel.style.display = 'flex';
    open.setAttribute('aria-expanded', 'true');
    wait.hold();
    (rows[here] ?? back).focus({ preventScroll: true });
  };
  // Sous les boutons du son et de la pause.
  const open = button(doc, { ...PANEL, position: 'absolute', top: fromEdge('top', 56), right: fromEdge('right', 10), border: 'none', color: 'inherit', font: 'inherit', padding: '6px 10px', pointerEvents: 'auto', cursor: 'pointer' }, 'level-open', () => {
    if (isOpen()) close();
    else show();
  });
  open.textContent = `☰ ${here + 1}/${choices.length}`;
  open.setAttribute('aria-label', `Niveau ${here + 1} sur ${choices.length} : voir la liste`);
  open.setAttribute('aria-expanded', 'false');

  const forward = button(doc, { ...PRIMARY, position: 'absolute', bottom: fromEdge('bottom', 16), left: '50%', transform: 'translateX(-50%)', maxWidth: '50%', pointerEvents: 'auto', display: 'none' }, 'level-next', () => levels.next());
  root.append(open, forward, panel);

  container.append(root);
  // Sur un écran étroit, au-dessus de la croix et du bouton d'action.
  const unfit = onSize(container, () => void (forward.style.bottom = fromEdge('bottom', isNarrow(container) ? 28 + PAD_SIZE : 16)));
  return {
    update(state) {
      // Sur l'écran de fin, « Suivant » est déjà proposé avec « Rejouer ».
      const next = state?.ended ? null : levels.outcome(state).next;
      forward.style.display = next ? '' : 'none';
      forward.textContent = next ? `Suivant ▶ ${next.name}` : '';
    },
    show,
    detach() {
      unfit();
      close();
      root.remove();
      uncover();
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
  const uncover = overIt(container);
  const root = element(
    doc,
    'div',
    { position: 'absolute', inset: '0', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(12, 11, 20, 0.7)', color: '#EFEDF6', font: SCREEN_FONT, userSelect: 'none', zIndex: '4' },
    'opening',
  );
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', options.where);
  asPanel(root, 'opening');
  const box = element(doc, 'div', {});
  const text = (content: string, style: Style, testId: string) => {
    const el = element(doc, 'div', style, testId);
    el.textContent = content;
    return el;
  };
  const go = button(doc, options.done ? SECONDARY : PRIMARY, 'opening-continue', options.onContinue);
  go.textContent = options.done ? '▶ Revenir où j’en étais' : '▶ Continuer';
  const again = button(doc, options.done ? PRIMARY : SECONDARY, 'opening-restart', options.onRestart);
  again.textContent = '⏮ Recommencer du début';
  const first = options.done ? again : go;
  box.append(
    text(options.done ? 'Tu as fini ce jeu !' : 'Te revoilà !', { fontSize: '1.3em' }, 'opening-title'),
    text([options.where, ...options.counters.map(counterText)].join(' · '), { fontWeight: '400' }, 'opening-where'),
    ...(options.record ? [text(options.record, { fontWeight: '400' }, 'opening-record')] : []),
    first,
    options.done ? go : again,
    eraseButton(doc, options.onErase),
  );
  root.append(box);
  container.append(root);
  const unfit = fitPanel(container, box);
  first.focus({ preventScroll: true });
  return () => {
    unfit();
    root.remove();
    uncover();
  };
}

/** Le bouton de la pause qui quitte le jeu : la page dit où l'on revient. */
export interface QuitChoice {
  label: string;
  go: () => void;
}

/** Ce que propose l'écran de pause (14n-3). */
export interface PauseOptions {
  /** Pourquoi, si personne ne l'a demandée : « La manette n'est plus branchée. » */
  why?: string;
  /** Comment jouer, en une phrase : dans l'application d'un jeu, c'est le seul endroit où le lire. */
  help: string;
  onResume: () => void;
  /** Reprend le niveau (ou le jeu, s'il n'en a qu'un) à son début ; absent dans une visite. */
  onRestart?: () => void;
  /** Le jeu a plusieurs niveaux : leur liste, et le suivant s'il est déjà ouvert. */
  levels?: { show(): void; next?: { name: string; go(): void } };
  /** Le son de la partie, si les règles en jouent. */
  sound?: Pick<GameAudio, 'muted' | 'setMuted'>;
  /** Quitte le jeu (« ← Ludothèque » dans Boreal). */
  quit?: QuitChoice;
  /** Un jeu publié dit ce qu'il fait des données du joueur (14l-3b, {@link GAME_PRIVACY}). */
  privacy?: string;
}

/**
 * Ce qu'un jeu publié par Forge dit au joueur, dans l'écran de pause : Google Play le demande dans le jeu
 * lui-même, même s'il ne collecte rien. Vrai pour tous : la page web et les applications n'ont pas accès à
 * Internet (vérifié par leurs essais). La page à mettre en ligne dit la même chose (`listing.ts`, Forge).
 */
export const GAME_PRIVACY = 'Confidentialité : ce jeu n’envoie rien et ne collecte rien. Ta partie reste sur cet appareil.';

/** L'écran de pause (14n-3). Le jeu attend derrière. Renvoie de quoi le retirer. */
export function attachPause(container: HTMLElement, options: PauseOptions): () => void {
  const doc = container.ownerDocument;
  const uncover = overIt(container);
  const root = element(
    doc,
    'div',
    { position: 'absolute', inset: '0', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(12, 11, 20, 0.7)', color: '#EFEDF6', font: SCREEN_FONT, userSelect: 'none', zIndex: '4' },
    'pause',
  );
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', 'Le jeu est en pause');
  const box = element(doc, 'div', {});
  const title = element(doc, 'div', { fontSize: '1.3em' }, 'pause-title');
  title.textContent = 'Pause';
  const why = element(doc, 'div', { fontWeight: '400', display: options.why ? '' : 'none' }, 'pause-why');
  why.textContent = options.why ?? '';
  const choice = (testId: string, text: string, onClick: () => void, style: Style = SECONDARY) => {
    const el = button(doc, style, testId, onClick);
    el.textContent = text;
    return el;
  };
  const resume = choice('pause-resume', '▶ Reprendre', options.onResume, PRIMARY);
  const { levels, sound } = options;
  // Côte à côte : sur un téléphone tenu droit, l'image est basse, et tout tient quand même.
  const row = element(doc, 'div', { display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 'inherit' });
  if (options.onRestart) row.append(choice('pause-restart', levels ? '↻ Recommencer le niveau' : '↻ Recommencer', options.onRestart));
  if (levels) row.append(choice('pause-levels', '☰ Les niveaux', levels.show));
  if (sound) {
    const text = () => (sound.muted ? '🔇 Remettre le son' : '🔊 Couper le son');
    const mute = choice('pause-mute', text(), () => {
      sound.setMuted(!sound.muted);
      mute.textContent = text();
    });
    row.append(mute);
  }
  if (options.quit) row.append(choice('pause-quit', options.quit.label, options.quit.go));
  const help = element(doc, 'div', { fontWeight: '400', fontSize: '0.8em', maxWidth: '34em' }, 'pause-help');
  help.textContent = options.help;
  const privacy = element(doc, 'div', { fontWeight: '400', fontSize: '0.75em', maxWidth: '36em', opacity: '0.85', display: options.privacy ? '' : 'none' }, 'pause-privacy');
  privacy.textContent = options.privacy ?? '';
  box.append(title, why, resume, ...(levels?.next ? [choice('pause-next', `Suivant ▶ ${levels.next.name}`, levels.next.go)] : []), row, help, privacy);
  root.append(box);
  asPanel(root, 'pause', resume);
  container.append(root);
  const unfit = fitPanel(container, box);
  resume.focus({ preventScroll: true });
  return () => {
    unfit();
    root.remove();
    uncover();
  };
}
