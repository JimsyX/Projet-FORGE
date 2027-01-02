import { FORGE_MODULES, type Project, type VersionsAPI } from '@eco/forge';
import { lazy, Suspense, useMemo, useState } from 'react';
import { Badge, Card, Empty } from '../../components/ui.tsx';
import { download, forge } from '../../forge.ts';
import { href } from '../../router.ts';
import { PublishSite } from '../site/PublishSite.tsx';
import { isSiteProject } from '../site/store.ts';
import type { WebGameAbout } from '../webgame/about.ts';
import { slug } from './inputs.ts';

const PublishWebGame = lazy(() => import('../webgame/PublishWebGame.tsx'));

/** Espace « Publier », l'essentiel : donner son jeu (14l), où publier, télécharger l'archive, enregistrer une version. */
export function PublishSpace({ project, readme, hasGame, web }: { project: Project; readme: string; hasGame: boolean; web: WebGameAbout | undefined }) {
  const network = forge.network();
  const plan = useMemo(() => network.publishPlan(project.blueprint), [network, project.blueprint]);
  const [note, setNote] = useState('');
  const [publishing, setPublishing] = useState(false);
  const [state, setState] = useState<{ ok?: string; error?: string }>({});

  const save = async () => {
    setState({});
    try {
      const versions = forge.kernel.registry.api<VersionsAPI>(FORGE_MODULES.versions);
      const next = await forge.core().projects.update(project.id, { content: { ...project.content, lastNote: note } }, { bump: versions.suggestBump(['contenu']), note: note || 'Contenu' });
      setNote('');
      setState({ ok: `Version ${next.version} enregistrée.` });
    } catch (e) {
      setState({ error: (e as Error).message });
    }
  };

  const cards = (
    <div className="grid-2">
      {!web && isSiteProject(project) ? <PublishSite project={project} /> : <Card title="Où publier" icon="🚀">
        {hasGame && (
          <p>
            <a className="btn btn-primary" href={href({ name: 'moteur', scene: 'editeur', project: project.id })} data-testid="publish-game">
              🚀 Publier le jeu
            </a>{' '}
            <small className="muted">Dans la scène, « 🚀 Publier » en fait une page web ou une application Android.</small>
          </p>
        )}
        {web && (
          <>
            <p>
              <button className="btn btn-primary" onClick={() => setPublishing(true)} disabled={publishing} data-testid="publish-web-game">
                🚀 Publier le jeu
              </button>{' '}
              <small className="muted">Une application Android, un programme Windows ou Linux, ou le fichier pour Google Play.</small>
            </p>
            <p className="muted" data-testid="publish-web">
              Pour y jouer toi-même, sans rien publier : ajoute à la <a href={href({ name: 'ludotheque' })}>ludothèque</a> le même fichier que tu as donné à Forge.
            </p>
          </>
        )}
        {web ? null : plan.length ? (
          <ul className="list">
            {plan.map((p) => (
              <li key={p.target.id}>
                <span aria-hidden>{p.target.icon}</span>
                <span>
                  <strong>{p.target.name}</strong> {p.target.external && <Badge tone="warn">compte tiers</Badge>}
                  <details>
                    <summary>{p.steps.length} étapes à suivre</summary>
                    <ol>{p.steps.map((x) => <li key={x}>{x}</li>)}</ol>
                  </details>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <Empty>Ce projet reste pour toi : aucune publication prévue.</Empty>
        )}
      </Card>}
      <div className="stack">
        <Card title="Enregistrer une version" icon="🏷️">
          <p className="muted">Une sauvegarde de l’état actuel : tu pourras toujours y revenir.</p>
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Qu’est-ce qui a changé ?" maxLength={200} aria-label="Ce qui a changé" />
          <div className="row">
            <button className="btn btn-primary" onClick={save}>Enregistrer la version</button>
          </div>
          {state.ok && <p className="ok" role="status">{state.ok}</p>}
          {state.error && <p className="error">{state.error}</p>}
        </Card>
        <Card title="Archive portable" icon="📦">
          <p className="muted">Tout le projet dans un seul fichier, sans service externe{isSiteProject(project) && ' (les photos de ton site restent sur cet appareil)'}.</p>
          <button className="btn" onClick={() => download(`${slug(project.name)}-v${project.version}.forge.json`, network.bundle(forge.builder().scaffold(project, readme)))}>⬇ Télécharger l’archive</button>
        </Card>
      </div>
    </div>
  );

  if (!web || !publishing) return cards;
  return (
    <div className="stack">
      <Suspense fallback={<p className="muted">Ouverture…</p>}>
        <PublishWebGame project={project} web={web} onClose={() => setPublishing(false)} />
      </Suspense>
      {cards}
    </div>
  );
}
