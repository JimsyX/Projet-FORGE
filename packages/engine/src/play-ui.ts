/**
 * L'écran de jeu (14i), le même dans Forge et dans Boreal : les compteurs, le texte du moment, la
 * fin de partie (« Rejouer »), la croix et le bouton d'action à l'écran, le clavier (flèches ou
 * ZQSD, espace), et le bouton qui coupe le son (14j). Il est posé par-dessus le canvas du lecteur
 * universel.
 *
 * Tout est écrit avec `textContent` : un texte du jeu n'est jamais lu comme du HTML.
 */
import type { GameAudio } from './audio.ts';
import type { EngineHandle } from './index.ts';
import { ACTION_KEYS, DIRECTION_KEYS, keysDirection, padDirection, playSoundKeys, usesButton, type PlaySetup, type PlayState } from './play.ts';

export interface PlayOverlayOptions {
  /** Appelé chaque fois que ce qu'il faut afficher change (compteurs, texte, fin). */
  onState?: (state: PlayState) => void;
  /** Le son de la partie (14j) : nourri à chaque image, avec un bouton pour le couper. */
  audio?: GameAudio;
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
  const endPanel = element(doc, 'div', { ...PANEL, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '14px', padding: '20px 28px', pointerEvents: 'auto' });
  const endText = element(doc, 'div', { fontSize: '1.6em', textAlign: 'center' }, 'play-end-text');
  endText.setAttribute('role', 'alert');
  const replay = element(doc, 'button', { font: 'inherit', fontSize: '0.9em', padding: '8px 18px', borderRadius: '999px', border: 'none', cursor: 'pointer', color: '#0C0B14', background: 'linear-gradient(90deg, #FF9A3D, #F0508A)' }, 'play-replay');
  replay.textContent = '↻ Rejouer';
  replay.setAttribute('type', 'button');
  replay.addEventListener('click', () => engine.play.restart());
  endPanel.append(endText, replay);
  end.append(endPanel);
  root.append(counters, message, end);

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
      });
      show();
      root.append(mute);
    }
  }

  // Le clavier : les flèches ou ZQSD (par position des touches), espace ou Entrée pour l'action.
  const typing = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement | null;
    return !!t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName));
  };
  const keydown = (e: KeyboardEvent) => {
    if (typing(e) || e.ctrlKey || e.metaKey || e.altKey) return;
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
