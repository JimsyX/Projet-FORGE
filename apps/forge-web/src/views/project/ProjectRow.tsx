import type { Project } from '@eco/forge';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { Icon } from '../../components/Icon.tsx';
import { ProgressRing } from '../../components/ProgressRing.tsx';
import { useTrash } from '../../components/useTrash.ts';
import { forge } from '../../forge.ts';
import { href } from '../../router.ts';
import { webGameOf } from '../webgame/about.ts';
import { projectProgress } from './inputs.ts';
import { stepView } from './next-action.ts';
import { useDone } from './progress.ts';
import { removeProject } from './remove.ts';

/**
 * Un projet dans une liste (« Reprendre », « Projets ») : avancement et prochaine étape. Le
 * toucher ouvre ; maintenir le doigt (clic droit, Suppr) fait apparaître sa corbeille.
 */
export function ProjectRow({ project, after }: { project: Project; after?: ReactNode }) {
  const done = useDone(project.id);
  const progress = useMemo(() => projectProgress(project, done), [project, done]);
  const type = forge.core().catalogs.projectTypes.get(project.blueprint.projectType);
  const { armed, setArmed, hold } = useTrash();
  const [problem, setProblem] = useState<string>();
  const row = useRef<HTMLDivElement>(null);

  const remove = async () => {
    setProblem(undefined);
    // Pour le clavier et les lecteurs d'écran : où aller une fois le projet parti.
    const links = [...document.querySelectorAll<HTMLElement>('a.project')];
    const at = links.findIndex((l) => row.current?.contains(l));
    const next = links[at + 1] ?? links[at - 1] ?? document.querySelector<HTMLElement>('main :is(a, input)');
    try {
      const gone = await removeProject(project.id);
      setArmed(null);
      (gone ? next : links[at])?.focus();
    } catch (e) {
      setProblem(`Le projet n’a pas pu être supprimé : ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  return (
    <div className={`project-item${armed ? ' armed' : ''}`} data-trash={project.id} ref={row}>
      <a className="project" href={href({ name: 'projet', id: project.id })} draggable={false} aria-keyshortcuts="Delete" {...hold(project.id)}>
        <ProgressRing ratio={progress.ratio} size={48} label={`${project.name} : avancement ${Math.round(progress.ratio * 100)} %`} />
        <span>
          <strong>{project.name}</strong>
          <small>
            {type?.icon} {type?.name} · {webGameOf(project) ? 'Jeu web, prêt à jouer' : progress.next ? `Prochaine étape : ${stepView(progress.next, project).title}` : progress.waiting.length ? 'Le reste attend de nouveaux outils' : 'Plan terminé'}
          </small>
        </span>
        {after}
      </a>
      {armed && (
        <button className="trash" onClick={() => void remove()} aria-label={`Supprimer « ${project.name} »`} autoFocus data-testid="project-trash">
          <Icon name="trash" size={20} />
        </button>
      )}
      {problem && <p className="alert alert-warn" role="alert">{problem}</p>}
    </div>
  );
}
