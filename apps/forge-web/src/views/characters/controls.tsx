import type { Recipe, Slider } from '@boreal/characters-core';
import type { ReactNode } from 'react';
import { NAMED_COLORS, wordOf } from './choices.ts';

/** Un curseur, avec ce qu'il vaut en mots plutôt qu'en chiffres. */
export function CharacterSlider({ id, label, value, slider, onSlide }: { id: string; label: string; value: number; slider: Pick<Slider, 'less' | 'more' | 'both'>; onSlide: (value: number) => void }) {
  const word = wordOf(slider, value);
  return (
    <div className="conception-param">
      <label htmlFor={id}>{label}</label>
      <small className="muted conception-value">{word}</small>
      <input id={id} type="range" min={slider.both ? -1 : 0} max={1} step={0.01} value={value} onChange={(e) => onSlide(Number(e.target.value))} aria-valuetext={word} data-testid={id} />
    </div>
  );
}

/** Un choix parmi quelques-uns. */
export function Picks<K extends keyof Recipe>({ name, label, options, recipe, onPick }: { name: K; label: string; options: Readonly<Record<string, string>>; recipe: Recipe; onPick: (value: string) => void }) {
  return (
    <div className="character-choice" role="group" aria-label={label}>
      <p>{label}</p>
      <div className="chips">
        {Object.entries(options).map(([id, text]) => (
          <button key={id} type="button" className="chip" aria-pressed={recipe[name] === id} onClick={() => onPick(id)} data-testid={`${name}-${id || 'none'}`}>
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Une couleur parmi celles proposées, ou n'importe quelle autre. */
export function Swatches({ name, label, colors, value, onPick, free = true }: { name: string; label: string; colors: Readonly<Record<string, string>>; value: string; onPick: (value: string) => void; free?: boolean }) {
  const own = free && !Object.hasOwn(colors, value);
  return (
    <div className="character-choice" role="group" aria-label={label}>
      <p>{label}</p>
      <div className="character-swatches">
        {Object.entries(colors).map(([id, text]) => (
          <button key={id} type="button" style={{ background: id.startsWith('#') ? id : NAMED_COLORS[id] }} aria-label={text} title={text} aria-pressed={value === id} onClick={() => onPick(id)} data-testid={`${name}-${id.replace('#', '') || 'none'}`} />
        ))}
        {free && (
          <label className="character-own" aria-label="Une autre couleur" title="Une autre couleur" data-on={own || undefined}>
            <input type="color" value={value || NAMED_COLORS[value]} onChange={(e) => onPick(e.target.value)} data-testid={`${name}-own`} />
          </label>
        )}
      </div>
    </div>
  );
}

/** Ce qui est moins souvent changé : plié au départ. */
export function Fine({ children, testId }: { children: ReactNode; testId: string }) {
  return (
    <details className="conception-panel" data-testid={testId}>
      <summary>Réglages fins</summary>
      {children}
    </details>
  );
}
