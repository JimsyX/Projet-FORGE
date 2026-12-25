import { readGame, type EnginePhoto } from '@eco/engine';
import { useState } from 'react';
import { desktopAppOf } from './engine/desktop-publish.ts';
import PublishApk from './PublishApk.tsx';
import PublishDesktop from './PublishDesktop.tsx';
import PublishGoogle from './PublishGoogle.tsx';
import { androidIcon } from './PublishKey.tsx';
import PublishListing from './PublishListing.tsx';
import PublishWeb from './PublishWeb.tsx';

/**
 * Où un jeu peut être publié. Le premier choix est le plus simple : ni clé, ni compte, ni installation.
 * Le dernier, la fiche, est ce qu'un magasin demande pour présenter le jeu (14l-3b).
 */
const PLACES = [
  { id: 'page', label: '🌐 Page web' },
  { id: 'desktop', label: '🖥️ Windows et Linux' },
  { id: 'apk', label: '📦 Application Android' },
  { id: 'google', label: '▶️ Google Play' },
  { id: 'listing', label: '📁 Fiche' },
] as const;

/** « 🚀 Publier » (14l) : un seul endroit pour toutes les façons de donner son jeu. */
export default function Publish({ name, version, projectId, makeGame, viewPhoto, onClose }: { name: string; version: string; projectId: string; makeGame: (version?: string) => Promise<Uint8Array>; viewPhoto: () => Promise<EnginePhoto>; onClose: () => void }) {
  const [place, setPlace] = useState<(typeof PLACES)[number]['id']>('page');
  const makeAndroid = async (wanted: string) => {
    const game = await makeGame(wanted);
    return { game, icon: await androidIcon(readGame(game).cover) };
  };
  return (
    <section className="publish-panel" aria-label="Publier le jeu">
      <div className="row" role="tablist" aria-label="Où publier">
        {PLACES.map((p) => (
          <button key={p.id} className={place === p.id ? 'btn btn-small btn-primary' : 'btn btn-small'} role="tab" aria-selected={place === p.id} onClick={() => setPlace(p.id)} data-testid={`publish-to-${p.id}`}>
            {p.label}
          </button>
        ))}
      </div>
      {place === 'page' && <PublishWeb name={name} projectId={projectId} makeGame={() => makeGame()} onClose={onClose} />}
      {place === 'desktop' && <PublishDesktop makeApp={async (system) => desktopAppOf(await makeGame(), projectId, system)} onClose={onClose} />}
      {place === 'apk' && <PublishApk name={name} version={version} projectId={projectId} makeGame={makeAndroid} onClose={onClose} />}
      {place === 'google' && <PublishGoogle name={name} version={version} projectId={projectId} makeGame={makeAndroid} onClose={onClose} />}
      {place === 'listing' && <PublishListing name={name} projectId={projectId} makeGame={() => makeGame()} viewPhoto={viewPhoto} onClose={onClose} />}
    </section>
  );
}
