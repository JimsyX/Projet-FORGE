/**
 * Le jeu prend tout l'écran (14o) : le même geste dans Forge et dans Boreal.
 *
 * Un navigateur sait donner tout l'écran à un élément. Dans une application Android, la fenêtre de la
 * page ne le permet pas : le jeu prend alors toute la page, qui y occupe déjà presque tout l'écran.
 * La page marque alors le jeu avec `data-filled`, et sa racine avec `data-page-filled` : sa feuille de style étend
 * le jeu, et passe ce qui le contient devant le reste (barres, pied de page), qui prendrait sinon le doigt à sa place.
 */
export interface FillOptions {
  /** La page est dans une application qui ne sait pas donner tout l'écran : prendre toute la page. */
  inPage?: boolean;
  onChange?: (filled: boolean) => void;
}

export interface ScreenFill {
  readonly filled: boolean;
  /** Prend tout l'écran, ou le rend. */
  toggle(): void;
  /** Rend l'écran s'il est pris : la page a quelque chose à dire (une erreur). */
  leave(): void;
  detach(): void;
}

export function attachFill(view: HTMLElement, { inPage = false, onChange }: FillOptions = {}): ScreenFill {
  const doc = view.ownerDocument;
  const root = doc.documentElement;
  const scroll = root.style.overflow;
  let page = false;
  const filled = () => page || doc.fullscreenElement === view;
  const changed = () => onChange?.(filled());
  const setPage = (on: boolean) => {
    if (page === on) return;
    page = on;
    if (on) view.dataset.filled = '';
    else delete view.dataset.filled;
    // La page ne défile pas derrière le jeu.
    root.style.overflow = on ? 'hidden' : scroll;
    root.toggleAttribute('data-page-filled', on);
    changed();
  };
  doc.addEventListener('fullscreenchange', changed);
  const leave = () => {
    if (page) setPage(false);
    else if (doc.fullscreenElement === view) void doc.exitFullscreen().catch(() => undefined);
  };
  return {
    get filled() {
      return filled();
    },
    leave,
    toggle() {
      if (filled()) leave();
      else if (!inPage && doc.fullscreenEnabled) view.requestFullscreen().catch(() => setPage(true));
      else setPage(true);
    },
    detach() {
      doc.removeEventListener('fullscreenchange', changed);
      if (page) {
        delete view.dataset.filled;
        root.style.overflow = scroll;
        root.removeAttribute('data-page-filled');
      }
      page = false;
    },
  };
}
