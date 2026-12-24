import { FORGE_MODULES, type Project, type VersionsAPI } from '@eco/forge';
import { useMemo, useState } from 'react';
import { Badge, Card, Empty } from '../../components/ui.tsx';
import { download, forge } from '../../forge.ts';
import { href } from '../../router.ts';
import { slug } from './inputs.ts';

/** Espace « Publier », l'essentiel : donner son jeu (14l), où publier, télécharger l'archive, enregistrer une version. */
export function PublishSpace({ project, readme, hasGame, web }: { project: Project; readme: string; hasGame: boolean; web: boolean }) {
  const network = forge.network();
  const plan = useMemo(() => network.publishPlan(project.blueprint), [network, project.blueprint]);
  const [note, setNote] = useState('');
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

  return (
    <div className="grid-2">
      <Card title="Où publier" icon="🚀">
        {hasGame && (
          <p>
            <a className="btn btn-primary" href={href({ name: 'moteur', scene: 'editeur', project: project.id })} data-testid="publish-game">
              🚀 Publier le jeu
            </a>{' '}
            <small className="muted">Dans la scène, « 🚀 Publier » en fait une page web ou une application Android.</small>
          </p>
        )}
        {web && (
          <p data-testid="publish-web">
            <strong>Dans Boreal, dès maintenant</strong> : ajoute à la ludothèque le même <strong>.zip</strong> que tu as donné à Forge. L’application Android et la version Windows de ce jeu sont l’étape suivante de Forge (15-2).
          </p>
        )}
        {web ? null : plan.length ? (
          <ul className="list">
            {plan.map((p) => (
              <li key={p.target.id}>
                <span aria-hidden>{p.target.icon}</span>
                <span>
                  <strong>{p.target.name}</strong> {p.target.external && <Badge tone="warn">compte tiers</Badge>}
                  <small>{p.steps.length} étape{p.steps.length > 1 ? 's' : ''} : {p.steps[0]}{p.steps.length > 1 ? '…' : ''}</small>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <Empty>Ce projet reste pour toi : aucune publication prévue.</Empty>
        )}
      </Card>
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
          <p className="muted">Tout le projet dans un seul fichier, sans service externe.</p>
          <button className="btn" onClick={() => download(`${slug(project.name)}-v${project.version}.forge.json`, network.bundle(forge.builder().scaffold(project, readme)))}>⬇ Télécharger l’archive</button>
        </Card>
      </div>
    </div>
  );
}
