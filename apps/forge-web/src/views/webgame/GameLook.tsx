import { gameLook, withLook, type Look, type LookSetting, type WebApp } from '@eco/web-app';
import { useState } from 'react';
import { Card } from '../../components/ui.tsx';
import { useAsync } from '../../forge.ts';
import { webGames } from './shelf.ts';

const LABELS: Record<LookSetting, string> = {
  exposure: 'Image',
  sun: 'Soleil et lune',
  sky: 'Ciel et reflets',
  lamps: 'Lampes',
  fog: 'Brouillard',
  style: 'Teintes de BoréalFX',
  relief: 'Relief des murs et des sols',
  wet: 'Surfaces mouillées',
  grain: 'Grain des matières',
};

/** La lumière et les textures d'un jeu apporté tout fait (16-2). Seulement s'il le permet (sa fiche `rendu.json`). */
export default function GameLook({ project, print, onChange }: { project: string; print: string; onChange: (app: WebApp, note: string) => Promise<void> }) {
  const { data: look } = useAsync(async () => {
    const app = await webGames().get(project);
    return app?.print === print ? gameLook(app) : undefined;
  }, [project, print]);
  const [change, setChange] = useState<Look>({});
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  if (!look) return null;

  const now = { ...look, ...change };
  const keys = Object.keys(look) as LookSetting[];
  const changed = keys.some((key) => now[key] !== look[key]);

  const keep = async () => {
    setBusy(true);
    setProblem(undefined);
    try {
      const app = await webGames().get(project);
      if (app?.print !== print) throw new Error('Les fichiers de ce jeu ne sont plus sur cet appareil.');
      await onChange(await withLook(app, now), 'Lumière et textures réglées');
      setChange({});
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title="Lumière et textures" icon="💡">
      <p>Le jeu les calcule comme BoréalFX. Au milieu, il est tel qu’il a été fait.</p>
      <form
        className="game-look"
        data-testid="game-look"
        onSubmit={(e) => {
          e.preventDefault();
          void keep();
        }}
      >
        {keys.map((key) => (
          <label key={key}>
            <span>{LABELS[key]}</span>
            <input type="range" min={0} max={100} value={now[key]} disabled={busy} onChange={(e) => setChange({ ...change, [key]: e.target.valueAsNumber })} />
            <output>{now[key]}</output>
          </label>
        ))}
        <div className="row">
          <button className="btn btn-primary" disabled={busy || !changed}>
            Garder ces réglages
          </button>
          <button className="btn" type="button" disabled={busy} onClick={() => setChange(Object.fromEntries(keys.map((key) => [key, key === 'style' ? 100 : 50])))}>
            Comme au départ
          </button>
        </div>
      </form>
      {problem && (
        <p className="status-warn" role="alert">
          ⚠ {problem}
        </p>
      )}
    </Card>
  );
}
