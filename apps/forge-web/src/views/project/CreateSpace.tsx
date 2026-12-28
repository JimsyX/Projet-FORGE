import { livePlan, type Dossier, type Project } from '@eco/forge';
import { useMemo, useState } from 'react';
import { Card } from '../../components/ui.tsx';
import { href } from '../../router.ts';
import { stepView, type StepView } from './next-action.ts';
import { projectInputs } from './inputs.ts';
import { AUTO_DONE, isDone, progressOf, setDone, stepId, useDone } from './progress.ts';

const NOT_KEPT = 'Cochée, mais cet appareil n’a pas pu la garder (stockage plein ou refusé) : elle sera perdue à la fermeture.';

/** Espace « Créer », l'essentiel : la prochaine étape, le plan à cocher et les outils choisis. */
export function CreateSpace({ project, vision }: { project: Project; vision: Dossier['vision'] }) {
  const done = useDone(project.id);
  const { plan, groups } = useMemo(() => projectInputs(project), [project]);
  const tools = useMemo(() => livePlan(project.blueprint).tools, [project.blueprint]);
  const progress = progressOf(plan, groups, done);
  const next = progress.next;
  const view = next && stepView(next, project);
  const [note, setNote] = useState<string>();
  const check = (id: string, on: boolean) => setNote(setDone(project.id, id, on) ? undefined : NOT_KEPT);

  return (
    <div className="grid-2 create-space">
      <div className="stack">
        <Card className="next-step" title="Prochaine étape" icon="➜">
          {next && view ? (
            <>
              <p className="eyebrow">{next.group}</p>
              <p className="next-title">{view.title}</p>
              {view.detail && <p className="muted next-detail">{view.detail}</p>}
              <NextAction view={view} vision={vision} plan={plan} />
              <div className="row">
                {view.action.kind === 'open' && <a className="btn btn-primary" href={view.action.href}>{view.action.label} →</a>}
                <button className={view.action.kind === 'open' ? 'btn' : 'btn btn-primary'} onClick={() => check(next.id, true)}>C’est fait ✓</button>
              </div>
            </>
          ) : (
            <>
              <p className="next-title">Toutes les étapes sont faites 🎉</p>
              <p className="muted">Il reste à vérifier le projet, puis à le publier.</p>
              <div className="row">
                <a className="btn btn-primary" href={href({ name: 'projet', id: project.id, tab: 'tests' })}>Tester →</a>
                <a className="btn" href={href({ name: 'projet', id: project.id, tab: 'diffuser' })}>Publier</a>
              </div>
            </>
          )}
          {note && <p className="alert alert-warn" role="alert">{note}</p>}
        </Card>
        <Card title="Outils choisis pour toi" icon="🧰">
          <ul className="list">
            {tools.map(({ item, reasons }) => (
              <li key={item.id}>
                <span aria-hidden>{item.icon}</span>
                <span>
                  <strong>{item.name}</strong>
                  {reasons[0]?.because && <small>{reasons[0].because}</small>}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      </div>
      <Card title="Les étapes" icon="🛠️">
        <ol className="stages">
          {plan
            .filter((s) => s.tasks.length)
            .map((s) => (
              <li key={s.id}>
                <strong>{s.title}</strong>
                <ul className="checklist">
                  {s.tasks.map((t) => {
                    const id = stepId(s.id, t.title);
                    const auto = AUTO_DONE.has(id);
                    const v = stepView({ id, title: t.title, group: s.title, tool: t.tool }, project);
                    return (
                      <li key={id} className={isDone(done, id) ? 'is-done' : undefined}>
                        <label>
                          <input type="checkbox" checked={isDone(done, id)} disabled={auto} onChange={(e) => check(id, e.target.checked)} />
                          <span>
                            {v.title}
                            {t.tool && t.tool !== v.title && <small> · {t.tool}</small>}
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </li>
            ))}
        </ol>
      </Card>
    </div>
  );
}

/** Ce qui aide à faire l'étape, sous son titre. */
function NextAction({ view, vision, plan }: { view: StepView; vision: Dossier['vision']; plan: readonly { id: string; title: string; tasks: readonly unknown[] }[] }) {
  if (view.action.kind === 'review') {
    return (
      <>
        <p className="muted">Forge a préparé ton plan et ta vision sur cet appareil, sans IA externe. Lis-les ; s’ils te conviennent, valide.</p>
        <details className="next-review" data-testid="next-review">
          <summary>Voir le plan et la vision</summary>
          <blockquote>{vision.pitch}</blockquote>
          <dl className="summary">
            <div><dt>Public</dt><dd>{vision.audience}</dd></div>
            <div><dt>Plateformes</dt><dd>{vision.platforms.join(', ')}</dd></div>
          </dl>
          {vision.goals.length > 0 && (
            <>
              <strong>Objectifs</strong>
              <ul>{vision.goals.map((g) => <li key={g}>{g}</li>)}</ul>
            </>
          )}
          <strong>Le plan</strong>
          <ol>{plan.map((s) => <li key={s.id}>{s.title} <small className="muted">· {s.tasks.length} étape{s.tasks.length > 1 ? 's' : ''}</small></li>)}</ol>
          <p className="muted">Le détail, et de quoi le changer, est en mode Expert : Avancé → Vision et Blueprint.</p>
        </details>
      </>
    );
  }
  if (view.action.kind === 'check') return <p className="muted">Fais-le à ta façon, puis dis-le à Forge.</p>;
  return null;
}
