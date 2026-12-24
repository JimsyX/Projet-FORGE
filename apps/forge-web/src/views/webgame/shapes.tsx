import type { CSSProperties } from 'react';

/** Les formes d'écran à essayer (14o), en largeur / hauteur. La première est celle de la page. */
export const SHAPES = [
  { id: 'ordinateur', label: 'Ordinateur', ratio: 16 / 9 },
  { id: 'telephone', label: 'Téléphone', ratio: 20 / 9 },
  { id: 'telephone-debout', label: 'Téléphone debout', ratio: 9 / 20 },
  { id: 'tablette', label: 'Tablette', ratio: 16 / 10 },
  { id: 'tablette-debout', label: 'Tablette debout', ratio: 10 / 16 },
  { id: 'pliable', label: 'Pliable ouvert', ratio: 1 },
] as const;
export type ScreenShape = (typeof SHAPES)[number];
const shapeStyle = (ratio: number) => ({ '--shape': ratio.toFixed(4) }) as CSSProperties;

/** Ce que la vue du jeu porte pour prendre cette forme. */
export const shaped = (shape: ScreenShape) => (shape === SHAPES[0] ? {} : { 'data-shape': shape.id, style: shapeStyle(shape.ratio) });

/** « Essayer une forme d'écran » : le jeu se refait à la forme choisie. */
export function ShapeButtons({ shape, onShape }: { shape: ScreenShape; onShape: (shape: ScreenShape) => void }) {
  return (
    <div className="player-shapes" role="group" aria-label="Essayer une forme d’écran">
      {SHAPES.map((s) => (
        <button key={s.id} className={s === shape ? 'btn btn-small btn-primary' : 'btn btn-small'} aria-pressed={s === shape} onClick={(e) => (e.currentTarget.blur(), onShape(s))} data-testid={`shape-${s.id}`}>
          <span className="shape" style={shapeStyle(s.ratio)} aria-hidden="true" />
          {s.label}
        </button>
      ))}
    </div>
  );
}
