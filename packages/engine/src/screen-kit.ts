/**
 * Les briques des écrans posés par-dessus le jeu : l'écran de jeu, la liste des niveaux, l'ouverture et la
 * pause ont les mêmes boutons et les mêmes panneaux.
 *
 * Un **panneau** est un écran qui attend un choix. Il se marque ({@link asPanel}) pour que le clavier et la
 * manette sachent s'y déplacer (`controls.ts`), sans que chacun ait à les écouter.
 */
export type Style = Partial<Record<keyof CSSStyleDeclaration, string>>;

export function element(doc: Document, tag: string, style: Style, testId?: string): HTMLElement {
  const el = doc.createElement(tag);
  Object.assign(el.style, style);
  if (testId) el.dataset.testid = testId;
  return el;
}

export const PANEL: Style = {
  background: 'rgba(12, 11, 20, 0.62)',
  borderRadius: '10px',
  padding: '4px 12px',
  fontWeight: '600',
};

export const BUTTON: Style = { font: 'inherit', fontSize: '0.9em', padding: '8px 18px', borderRadius: '999px', border: 'none', cursor: 'pointer', maxWidth: '100%' };
export const PRIMARY: Style = { ...BUTTON, color: '#0C0B14', background: 'linear-gradient(90deg, #FF9A3D, #F0508A)' };
export const SECONDARY: Style = { ...BUTTON, color: '#EFEDF6', background: 'rgba(239, 237, 246, 0.18)' };

/** À tant de pixels d'un bord de l'écran de jeu, hors de ce que l'appareil y cache (caméra, coins ronds, barres). */
export const fromEdge = (side: 'top' | 'right' | 'bottom' | 'left', px: number): string => `calc(${px}px + var(--game-${side}, 0px))`;

/** Rappelle `fit` maintenant, puis chaque fois que l'écran de jeu change de taille (l'appareil se tourne, se plie). */
export function onSize(container: HTMLElement, fit: () => void): () => void {
  fit();
  const Observer = (container.ownerDocument.defaultView ?? globalThis).ResizeObserver;
  if (!Observer) return () => undefined;
  const observer = new Observer(fit);
  observer.observe(container);
  return () => observer.disconnect();
}

/**
 * L'écran de jeu est étroit et assez haut (un téléphone tenu droit, un écran partagé) : ce qui est au milieu
 * passe au-dessus ou au-dessous de ce qui est dans les coins, au lieu d'être à côté.
 */
export const isNarrow = ({ clientWidth: width, clientHeight: height }: Pick<HTMLElement, 'clientWidth' | 'clientHeight'>): boolean => height >= 360 && (width < 560 || width < height);

/** Sous cette hauteur (un petit aperçu dans une page, un écran partagé en deux), les panneaux se serrent. */
const TIGHT_HEIGHT = 260;
/** La mise en page d'un panneau de l'écran de jeu ; s'il ne tient toujours pas, il défile. */
function panelStyle(container: HTMLElement): { panel: Style; button: Style } {
  const tight = container.clientHeight > 0 && container.clientHeight < TIGHT_HEIGHT;
  return {
    panel: { ...PANEL, background: 'rgba(12, 11, 20, 0.92)', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: tight ? '5px' : '10px', padding: tight ? '6px 14px' : '16px 24px', maxHeight: '96%', maxWidth: '90%', overflowY: 'auto', boxSizing: 'border-box', textAlign: 'center', fontSize: tight ? '13px' : '' },
    button: { padding: tight ? '4px 14px' : '' },
  };
}

/** Met en page un panneau et ses boutons, et les garde à la bonne taille. Renvoie de quoi arrêter. */
export function fitPanel(container: HTMLElement, panel: HTMLElement): () => void {
  const buttons = [...panel.querySelectorAll('button')].map((el) => ({ el, padding: el.style.padding }));
  return onSize(container, () => {
    const look = panelStyle(container);
    Object.assign(panel.style, look.panel);
    for (const { el, padding } of buttons) el.style.padding = look.button.padding || padding;
  });
}

export function button(doc: Document, style: Style, testId: string, onClick: () => void): HTMLButtonElement {
  const el = element(doc, 'button', style, testId) as HTMLButtonElement;
  el.type = 'button';
  el.addEventListener('click', onClick);
  return el;
}

/** Après la fin d'une partie, l'action attend un peu : on la pressait encore pour jouer. */
export const END_KEYS_WAIT_MS = 500;

/** Ce qu'un panneau montre. `end` : la fin d'une partie, où un appui de trop attend un peu. */
export type PanelKind = 'opening' | 'levels' | 'pause' | 'end';

/** Marque un panneau ; `back` est le bouton qui le referme (Échap, B). */
export function asPanel(panel: HTMLElement, kind: PanelKind, back?: HTMLElement): void {
  panel.dataset.panel = kind;
  if (back) back.dataset.back = '';
}

const shown = (el: Element) => el.getClientRects().length > 0;

/** Le panneau ouvert par-dessus le jeu, s'il y en a un. */
export const openPanel = (container: HTMLElement): HTMLElement | null => [...container.querySelectorAll<HTMLElement>('[data-panel]')].filter(shown).at(-1) ?? null;

/** Les boutons qu'on peut y choisir, dans l'ordre. */
export const panelChoices = (panel: HTMLElement): HTMLButtonElement[] => [...panel.querySelectorAll<HTMLButtonElement>('button:not([disabled])')].filter(shown);

/** Le bouton qui referme ce panneau. */
export const panelBack = (panel: HTMLElement): HTMLElement | null => panel.querySelector<HTMLElement>('[data-back]');

/** Un écran couvre l'élément du jeu : il lui faut une place de référence. Renvoie de quoi la rendre. */
export function overIt(container: HTMLElement): () => void {
  const position = container.style.position;
  const win = container.ownerDocument.defaultView ?? window;
  if (win.getComputedStyle(container).position === 'static') container.style.position = 'relative';
  return () => void (container.style.position = position);
}

/** L'écriture commune des écrans de jeu, lisible du téléphone au grand écran. */
export const SCREEN_FONT = '600 clamp(14px, 3.4vmin, 22px)/1.3 system-ui, sans-serif';
