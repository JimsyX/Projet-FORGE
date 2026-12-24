import { Badge, Empty } from '../components/ui.tsx';
import { forge, useAsync, useForgeTick } from '../forge.ts';
import { ProjectRow } from './project/ProjectRow.tsx';

export default function Projects() {
  const tick = useForgeTick();
  const core = forge.core();
  const { data: projects, loading } = useAsync(() => core.projects.list(), [tick]);

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Projets</h1>
          <p className="lead">Chaque projet est versionné : tu peux toujours revenir en arrière.</p>
        </div>
        <a className="btn btn-primary" href="#/">Créer un projet</a>
      </header>
      {loading && !projects && <Empty>Chargement…</Empty>}
      {projects && !projects.length && <Empty>Aucun projet pour l’instant. Commence par décrire ton idée : Forge choisira les outils pour toi.</Empty>}
      {!!projects?.length && (
        <p className="muted">
          <small>Touche un projet pour l’ouvrir. Maintiens le doigt dessus (ou appuie sur Suppr) pour faire apparaître la corbeille.</small>
        </p>
      )}
      <div className="projects">
        {projects?.map((p) => (
          <ProjectRow key={p.id} project={p} after={<Badge tone="accent">v{p.version}</Badge>} />
        ))}
      </div>
    </div>
  );
}
