import type { Project } from '@eco/forge';
import { useMemo, type ReactNode } from 'react';
import { ProgressRing } from '../../components/ProgressRing.tsx';
import { forge } from '../../forge.ts';
import { href } from '../../router.ts';
import { projectProgress } from './inputs.ts';
import { stepView } from './next-action.ts';
import { useDone } from './progress.ts';

/** Un projet dans une liste (« Reprendre », « Projets ») : avancement et prochaine étape. */
export function ProjectRow({ project, after }: { project: Project; after?: ReactNode }) {
  const done = useDone(project.id);
  const progress = useMemo(() => projectProgress(project, done), [project, done]);
  const type = forge.core().catalogs.projectTypes.get(project.blueprint.projectType);
  return (
    <a className="project" href={href({ name: 'projet', id: project.id })}>
      <ProgressRing ratio={progress.ratio} size={48} label={`${project.name} : avancement ${Math.round(progress.ratio * 100)} %`} />
      <span>
        <strong>{project.name}</strong>
        <small>
          {type?.icon} {type?.name} · {progress.next ? `Prochaine étape : ${stepView(progress.next, project).title}` : progress.waiting.length ? 'Le reste attend de nouveaux outils' : 'Plan terminé'}
        </small>
      </span>
      {after}
    </a>
  );
}
