import { useId } from 'react';
import { ANVIL_GRADIENT, ANVIL_PATH, ANVIL_SCALE, ANVIL_STOPS } from './brand.ts';

/**
 * Icônes de Forge (phase 13a) : traits SVG dessinés à la main, qui prennent la couleur du texte.
 * Elles remplacent les émojis de la navigation (rendu identique sur tous les appareils).
 */
const PATHS = {
  create: 'M12 3l2.2 5.3L20 9l-4.4 3.8L17 19l-5-3-5 3 1.4-6.2L4 9l5.8-.7z',
  projects: 'M3 6a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM13 6a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2h-4a2 2 0 0 1-2-2zM3 16a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM13 16a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2h-4a2 2 0 0 1-2-2z',
  ai: 'M12 3a6 6 0 0 0-6 6c0 2.2 1.2 3.6 2 4.6.6.8 1 1.6 1 2.4h6c0-.8.4-1.6 1-2.4.8-1 2-2.4 2-4.6a6 6 0 0 0-6-6zM9.5 19h5M10.5 21.5h3',
  backstage: 'M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1.5 14h5M9.5 8h5M17.5 16h5',
  updates: 'M20 11a8 8 0 0 0-14.6-4.5L4 8M4 4v4h4M4 13a8 8 0 0 0 14.6 4.5L20 16M20 20v-4h-4',
  sync: 'M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zM11 18h2',
  engine: 'M12 2.5l8.5 4.75v9.5L12 21.5l-8.5-4.75v-9.5zM12 21.5V12M20.5 7.25L12 12 3.5 7.25',
  lab: 'M9 3h6M10 3v6l-5.5 9.2A1.8 1.8 0 0 0 6 21h12a1.8 1.8 0 0 0 1.5-2.8L14 9V3M7.5 15h9',
  control: 'M12 3l7 3v5c0 4.6-3 8.4-7 10-4-1.6-7-5.4-7-10V6zM9 12l2 2 4-4',
  docs: 'M4 5a2 2 0 0 1 2-2h12v16H6a2 2 0 0 0-2 2zM4 21a2 2 0 0 1 2-2h12v2zM8 7h6M8 11h6',
  upcoming: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3.5 2',
  menu: 'M4 7h16M4 12h16M4 17h10',
  plus: 'M12 5v14M5 12h14',
  send: 'M12 19V5M6 11l6-6 6 6',
  stop: 'M8 8h8v8H8z',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4',
  close: 'M6 6l12 12M18 6L6 18',
  arrow: 'M5 12h14M13 6l6 6-6 6',
  /** Une chaise de face : la Conception 3D. */
  design: 'M8 3h8a1 1 0 0 1 1 1v7H7V4a1 1 0 0 1 1-1zM5 11h14v3H5zM7 14v7M17 14v7',
  person: 'M12 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4.5 21c0-4.4 3.3-7 7.5-7s7.5 2.6 7.5 7',
  /** Une manette : la ludothèque. */
  play: 'M7 7h10a5 5 0 0 1 4.8 6.4l-.8 2.8a2.4 2.4 0 0 1-4.2.8L15 15H9l-1.8 2a2.4 2.4 0 0 1-4.2-.8l-.8-2.8A5 5 0 0 1 7 7zM8 9.5v3M6.5 11h3M15.5 10h.01M17.5 12h.01',
  back: 'M19 12H5M11 6l-6 6 6 6',
  undo: 'M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',
  redo: 'M15 14l5-5-5-5M20 9H10a6 6 0 0 0 0 12h3',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13M9 7V4h6v3',
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 22, label }: { name: IconName; size?: number; label?: string }) {
  const thick = name === 'more';
  return (
    <svg
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={thick ? 3 : 1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
    >
      <path d={PATHS[name]} />
    </svg>
  );
}

/** Marque de Forge : l'enclume « Vif », de l'orange au turquoise, sur sa tuile noire (voir brand.ts). */
export function ForgeMark({ size = 40 }: { size?: number }) {
  // Un identifiant de dégradé par marque affichée (la marque est à la fois sur l'accueil et dans le menu).
  const gradient = `forge-anvil-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  return (
    <span className="forge-mark" style={{ width: size, height: size }} aria-hidden>
      <svg width={size * ANVIL_SCALE} height={size * ANVIL_SCALE} viewBox="0 0 64 64">
        <defs>
          <linearGradient id={gradient} gradientUnits="userSpaceOnUse" x1="32" y1={ANVIL_GRADIENT.y1} x2="32" y2={ANVIL_GRADIENT.y2}>
            {ANVIL_STOPS.map(([offset, color]) => (
              <stop key={offset} offset={offset} stopColor={color} />
            ))}
          </linearGradient>
        </defs>
        <path d={ANVIL_PATH} fill={`url(#${gradient})`} />
      </svg>
    </span>
  );
}
