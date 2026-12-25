import type { Project } from '@eco/forge';
import type { WebScreen } from '@eco/web-app';
import { useState } from 'react';
import { forge, useAsync } from '../../forge.ts';
import PublishApk from '../PublishApk.tsx';
import PublishDesktop from '../PublishDesktop.tsx';
import PublishGoogle from '../PublishGoogle.tsx';
import { webScreenOf, type WebGameAbout } from './about.ts';
import { androidWebGame, desktopWebGame, suggestedScreen, type WebGameSource } from './publish.ts';

const PLACES = [
  { id: 'apk', label: '📦 Application Android' },
  { id: 'desktop', label: '🖥️ Windows et Linux' },
  { id: 'google', label: '▶️ Google Play' },
] as const;

const SCREENS: readonly { id: WebScreen; label: string }[] = [
  { id: 'landscape', label: '▭ Couché' },
  { id: 'portrait', label: '▯ Debout' },
  { id: 'any', label: '🔄 Comme le joueur veut' },
];

/** « 🚀 Publier » un jeu web apporté à Forge (15-2) : les mêmes écrans que pour un jeu fait dans Forge. */
export default function PublishWebGame({ project, web, onClose }: { project: Project; web: WebGameAbout; onClose: () => void }) {
  const [place, setPlace] = useState<(typeof PLACES)[number]['id']>('apk');
  const [error, setError] = useState<string>();
  const { data: suggested } = useAsync(() => suggestedScreen(project.id), [project.id, web.print]);
  const chosen = webScreenOf(project);
  const screen = chosen ?? suggested;
  const source: WebGameSource = { projectId: project.id, print: web.print, name: project.name, version: project.version, screen };

  /** Rangé dans le projet : le même choix à la prochaine version, et sur les autres appareils. */
  const choose = async (next: WebScreen) => {
    if (next === screen) return;
    setError(undefined);
    try {
      await forge.core().projects.update(project.id, { content: { ...project.content, webScreen: next } }, { bump: 'patch', note: 'Sens de l’écran' });
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const common = { name: project.name, version: project.version, projectId: project.id, onClose, web: true };

  return (
    <section className="publish-panel" aria-label="Publier le jeu">
      <div className="row" role="tablist" aria-label="Où publier">
        {PLACES.map((p) => (
          <button key={p.id} className={place === p.id ? 'btn btn-small btn-primary' : 'btn btn-small'} role="tab" aria-selected={place === p.id} onClick={() => setPlace(p.id)} data-testid={`publish-to-${p.id}`}>
            {p.label}
          </button>
        ))}
      </div>
      {place !== 'desktop' && (
        <div className="row web-screen">
          <span id="sens-ecran">Sur un téléphone, le jeu se tient :</span>
          <div className="segmented" role="radiogroup" aria-labelledby="sens-ecran" data-testid="web-screen">
            {SCREENS.map((s) => (
              <button key={s.id} role="radio" aria-checked={s.id === screen} className={s.id === screen ? 'selected' : undefined} onClick={() => void choose(s.id)}>
                {s.label}
              </button>
            ))}
          </div>
          {error && <p className="error">{error}</p>}
        </div>
      )}
      {/* `key` : quand le numéro du projet change, l'écran de publication repart de celui-là. */}
      {place === 'apk' && <PublishApk key={project.version} {...common} makeGame={() => androidWebGame(source)} />}
      {place === 'desktop' && <PublishDesktop makeApp={(system) => desktopWebGame(source, system)} onClose={onClose} />}
      {place === 'google' && <PublishGoogle key={project.version} {...common} makeGame={() => androidWebGame(source)} />}
    </section>
  );
}
