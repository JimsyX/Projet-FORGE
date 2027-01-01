import type { Recipe } from '@boreal/characters-core';
import { useEffect, useRef, useState } from 'react';
import { QUALITIES, type Quality } from './quality.ts';
import { adviseQuality, type SkinSpeed } from './skin-speed.ts';
import { skinSpeed } from './studio.ts';

const line = (s: SkinSpeed) => `${QUALITIES[s.quality].label} : ${s.ms} ms (calcul ${s.paint}, images ${s.encode})`;

/** « Mesurer sur cet appareil » : le temps d'une peau, et la qualité qui reste agréable ici. */
export function SkinSpeedCheck({ recipe, quality, onPick }: { recipe: Recipe; quality: Quality; onPick(quality: Quality): void }) {
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<Awaited<ReturnType<typeof skinSpeed>>>();
  const [problem, setProblem] = useState('');
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);
  const measure = async () => {
    setBusy(true);
    setProblem('');
    try {
      const result = await skinSpeed(recipe);
      if (alive.current) setFound(result);
    } catch (e) {
      if (alive.current) setProblem(e instanceof Error ? e.message : String(e));
    } finally {
      if (alive.current) setBusy(false);
    }
  };
  const advice = found && adviseQuality(found.speeds);
  return (
    <div className="skin-speed">
      <button type="button" className="btn btn-small" disabled={busy} onClick={() => void measure()} data-testid="skin-measure">
        {busy ? 'Mesure en cours…' : 'Mesurer sur cet appareil'}
      </button>
      {problem && <p className="status-warn" role="alert">⚠ {problem}</p>}
      {found && advice && (
        <div role="status" data-testid="skin-speed" data-aside={found.aside} data-ms={found.speeds.map((s) => s.ms).join(' ')} data-pause={found.pause}>
          <p className="muted">
            {found.speeds.map((s) => (
              <span key={s.quality}>{line(s)}<br /></span>
            ))}
            {found.aside ? 'Calculé à côté de l’écran.' : 'Calculé dans la page : cet appareil ne sait pas faire autrement.'} Plus longue pause de l’écran : {found.pause} ms.
          </p>
          <p>
            Conseil : <strong>{QUALITIES[advice].label}</strong>.{' '}
            {advice !== quality && (quality !== 'detaille' || advice === 'leger') && (
              <button type="button" className="btn btn-small" onClick={() => onPick(advice)} data-testid="skin-advice">Choisir {QUALITIES[advice].label}</button>
            )}
          </p>
        </div>
      )}
    </div>
  );
}
