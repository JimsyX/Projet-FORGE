import { answerLabel, FORGE_MODULES, type ChangeKind, type Project, type VersionsAPI } from '@eco/forge';
import { lazy, Suspense, useMemo, useRef, useState } from 'react';
import { Icon } from '../components/Icon.tsx';
import { Markdown } from '../components/Markdown.tsx';
import { ProgressRing } from '../components/ProgressRing.tsx';
import { Badge, Card, Empty, maturityTone, Meter } from '../components/ui.tsx';
import { download, forge, useAsync, useForgeTick } from '../forge.ts';
import { href, navigate } from '../router.ts';
import { levelShelf } from './engine/levels.ts';
import { CreateSpace } from './project/CreateSpace.tsx';
import { projectProgress, slug } from './project/inputs.ts';
import { setMode, useMode } from './project/mode.ts';
import { ModeSwitch } from './project/ModeSwitch.tsx';
import { useDone } from './project/progress.ts';
import { PublishSpace } from './project/PublishSpace.tsx';
import { removeProject } from './project/remove.ts';
import { isBeyond, locate, sectionsFor, spacesFor } from './project/spaces.ts';
import { TestSpace } from './project/TestSpace.tsx';
import { currentSite, isSiteProject } from './site/store.ts';
import { webGameOf } from './webgame/about.ts';
import { WebGameSpace } from './webgame/WebGameSpace.tsx';

// Chargé à la demande : la validation (Zod) n'alourdit pas l'ouverture d'un projet.
const BlueprintTab = lazy(() => import('./BlueprintTab.tsx'));
const AgentsTab = lazy(() => import('./AgentsTab.tsx'));
const CodeStudio = lazy(() => import('./CodeStudio.tsx'));
const VisualStudio = lazy(() => import('./VisualStudio.tsx'));

export default function ProjectView({ id, tab }: { id: string; tab?: string }) {
  const tick = useForgeTick();
  const { data: project, loading } = useAsync(() => forge.core().projects.get(id), [id, tick]);
  if (loading && !project) return <Empty>Chargement…</Empty>;
  if (!project) return <Empty>Projet introuvable. <a href="#/projets">Retour aux projets</a></Empty>;
  return <ProjectBody project={project} tab={locate(tab).section.id} />;
}

function ProjectBody({ project, tab }: { project: Project; tab: string }) {
  const bp = project.blueprint;
  const dossier = useMemo(() => forge.ai().dossier(project.name, bp), [project.name, bp]);
  const type = forge.core().catalogs.projectTypes.get(bp.projectType);
  const mode = useMode();
  const done = useDone(project.id);
  const progress = useMemo(() => projectProgress(project, done), [project, done]);
  const { space, section } = locate(tab);
  const sections = sectionsFor(space, mode);
  const beyond = isBeyond(tab, mode);
  const link = (section: string) => href({ name: 'projet', id: project.id, tab: section });
  // ▶ Jouer (14g) : dès qu'une scène du projet a des objets.
  const hasScene = useAsync(() => levelShelf().playable(project.id), [project.id]).data;
  const web = webGameOf(project);
  const isSite = !web && isSiteProject(project);
  const [problem, setProblem] = useState<string>();
  const trash = useRef<HTMLButtonElement>(null);
  const remove = async () => {
    setProblem(undefined);
    try {
      if (await removeProject(project.id)) navigate({ name: 'projets' });
      else trash.current?.focus();
    } catch (e) {
      setProblem(`Le projet n’a pas pu être supprimé : ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  return (
    <div className="page">
      <header className="page-head project-head">
        <div>
          <p className="eyebrow">{type?.icon} {type?.name}</p>
          <h1>{project.name} <Badge tone="accent">v{project.version}</Badge></h1>
          <p className="lead">{dossier.vision.pitch}</p>
          {isSite && (
            <p className="row project-play">
              <a className="btn btn-primary" href={href({ name: 'site', project: project.id })} data-testid="project-site">
                ✏️ {currentSite(project) ? 'Modifier le site' : 'Faire le site'}
              </a>
            </p>
          )}
          {(hasScene || web) && (
            <p className="row project-play">
              <a className="btn btn-primary" href={href({ name: 'jouer', project: project.id })} data-testid="project-play">
                ▶ Jouer
              </a>
              {hasScene && (
                <a className="btn" href={href({ name: 'moteur', scene: 'editeur', project: project.id })}>
                  ✏️ Modifier la scène
                </a>
              )}
            </p>
          )}
        </div>
        <div className="project-head-side">
          <ProgressRing ratio={progress.ratio} size={64} label={`Avancement du projet : ${Math.round(progress.ratio * 100)} %`} />
          <ModeSwitch />
          <button ref={trash} className="icon-btn project-trash" onClick={() => void remove()} aria-label={`Supprimer le projet « ${project.name} »`} title="Supprimer ce projet" data-testid="project-page-trash">
            <Icon name="trash" size={20} />
          </button>
        </div>
      </header>
      {problem && <p className="alert alert-warn" role="alert">{problem}</p>}

      <nav className="spaces" aria-label="Espaces du projet">
        {spacesFor(mode).map((s) => (
          <a key={s.id} href={link(s.sections[0]!.id)} className={s === space ? 'active' : undefined} aria-current={s === space ? 'page' : undefined}>
            <strong>{s.label}</strong>
            <small>{s.hint}</small>
          </a>
        ))}
        {mode === 'beginner' && (
          <button className="spaces-more" onClick={() => setMode('expert')}>
            <strong>Voir tout</strong>
            <small>Mode Expert</small>
          </button>
        )}
      </nav>

      {sections.length > 1 && (
        <nav className="tabs" aria-label="Sections de l’espace">
          {sections.map((x) => (
            <a key={x.id} href={link(x.id)} className={x.id === tab ? 'active' : undefined} aria-current={x.id === tab ? 'page' : undefined}>
              {x.label}
            </a>
          ))}
        </nav>
      )}

      {beyond && (
        <p className="alert alert-info beyond" role="note">
          Cette section fait partie du mode Expert.{' '}
          <button className="link" onClick={() => setMode('expert')}>Passer en mode Expert</button>
          <a className="link" href={link(space.expertOnly ? 'etapes' : space.sections[0]!.id)}>Revenir à l’essentiel</a>
        </p>
      )}

      {/* Titre de niveau 2 pour les lecteurs d’écran : les cartes en dessous sont des h3. */}
      <h2 className="visually-hidden">{space.label} · {section.label}</h2>

      {tab === 'etapes' && web && <WebGameSpace project={project} web={web} />}
      {tab === 'etapes' && !web && <CreateSpace project={project} vision={dossier.vision} />}
      {tab === 'diffuser' && <PublishSpace project={project} readme={dossier.readme} hasGame={!!hasScene} web={web} />}

      {tab === 'plan' && (
        <div className="grid-2">
          <Card title="Outils Forge" icon="🧰">
            <ul className="list">
              {bp.tools.map(({ item, reasons }) => (
                <li key={item.id}>
                  <span aria-hidden>{item.icon}</span>
                  <span>
                    <strong>{item.name}</strong> <Badge tone={maturityTone(item.maturity)}>{item.maturity}</Badge>
                    <small>{item.description}</small>
                    <small className="why">Pourquoi : {reasons.map((r) => r.because ?? r.ruleId).join(' · ')}</small>
                  </span>
                </li>
              ))}
            </ul>
          </Card>
          <div className="stack">
            {bp.warnings.length > 0 && (
              <Card title="Points d’attention" icon="⚠️">
                {bp.warnings.map((w) => <p key={w.text} className={`alert ${w.level === 'attention' ? 'alert-warn' : 'alert-info'}`}>{w.text}</p>)}
              </Card>
            )}
            <Card title="Technologies pilotées par Forge" icon="⚙️">
              <p className="muted">Tu ne les manipules jamais : Forge s’en charge.</p>
              <div className="chips">
                {bp.technologies.map(({ item }) => (
                  <a key={item.id} className="chip" href={item.url} target="_blank" rel="noreferrer noopener" title={item.description}>
                    {item.name}{item.external && ' 💳'}
                  </a>
                ))}
              </div>
            </Card>
            <Card title="Modules utilisés" icon="🧩">
              <div className="chips">
                {bp.modules.map(({ item }) => {
                  const m = forge.kernel.registry.manifest(item);
                  return <a key={item} className="chip" href={href({ name: 'documentation', page: `module.${item}` })}>{m?.icon} {m?.name} <small>v{m?.version}</small></a>;
                })}
              </div>
            </Card>
            <Card title="Plan de construction" icon="🛠️">
              <ol className="steps">
                {forge.builder().plan(bp).map((s) => (
                  <li key={s.id}>
                    <strong>{s.title}</strong>
                    <small>{s.tasks.map((t) => t.title).join(' · ')}</small>
                  </li>
                ))}
              </ol>
            </Card>
          </div>
        </div>
      )}

      {tab === 'vision' && (
        <div className="grid-2">
          <Card title="Vision" icon="🔭">
            <blockquote>{dossier.vision.pitch}</blockquote>
            <dl className="summary">
              <div><dt>Public</dt><dd>{dossier.vision.audience}</dd></div>
              <div><dt>Plateformes</dt><dd>{dossier.vision.platforms.join(', ')}</dd></div>
              <div><dt>Objectif</dt><dd>{answerLabel(bp, 'goal')}</dd></div>
            </dl>
          </Card>
          <div className="stack">
            <Card title="Objectifs" icon="🎯"><ul>{dossier.vision.goals.map((g) => <li key={g}>{g}</li>)}</ul></Card>
            <Card title="Piliers" icon="🏛️"><div className="chips">{dossier.vision.pillars.map((p) => <span key={p} className="chip">{p}</span>)}</div></Card>
            <Card title="Critères de réussite" icon="🏁"><ul>{dossier.vision.successCriteria.map((c) => <li key={c}>{c}</li>)}</ul></Card>
          </div>
        </div>
      )}

      {tab === 'analyse' && (
        <div className="grid-2">
          <Card title="Ampleur" icon="📊">
            <p>Complexité <strong>{dossier.analysis.complexity}/10</strong></p>
            <Meter value={dossier.analysis.complexity} label="Complexité" />
            <p>Effort estimé : <strong>{dossier.analysis.effortWeeks[0]} à {dossier.analysis.effortWeeks[1]} semaines</strong></p>
            <p>Délai souhaité : <Badge tone={dossier.analysis.feasibility === 'réaliste' ? 'ok' : dossier.analysis.feasibility === 'serré' ? 'warn' : 'danger'}>{dossier.analysis.feasibility}</Badge></p>
            {dossier.analysis.strengths.length > 0 && <><h4>Points forts</h4><ul>{dossier.analysis.strengths.map((s) => <li key={s}>{s}</li>)}</ul></>}
            {dossier.analysis.gaps.length > 0 && <><h4>À clarifier</h4><ul>{dossier.analysis.gaps.map((s) => <li key={s}>{s}</li>)}</ul></>}
            {dossier.analysis.pendingTools.length > 0 && <p className="muted">Outils encore en construction dans Forge : {dossier.analysis.pendingTools.join(', ')}.</p>}
          </Card>
          <Card title="Risques" icon="⚠️">
            {dossier.analysis.risks.length ? (
              <ul className="list">
                {dossier.analysis.risks.map((r) => (
                  <li key={r.text}>
                    <Badge tone={r.level === 'élevé' ? 'danger' : r.level === 'moyen' ? 'warn' : 'neutral'}>{r.level}</Badge>
                    <span><strong>{r.text}</strong><small>Parade : {r.mitigation}</small></span>
                  </li>
                ))}
              </ul>
            ) : <Empty>Aucun risque majeur détecté.</Empty>}
          </Card>
        </div>
      )}

      {tab === 'architecture' && (
        <Card title={dossier.architecture.style} icon="🏗️">
          <div className="layers">
            {dossier.architecture.layers.map((l, i) => (
              <div key={l.id} className="layer-wrap">
                {i > 0 && <span className="arrow" aria-hidden>→</span>}
                <div className="layer">
                  <strong>{l.name}</strong>
                  <small className="muted">{l.role}</small>
                  <ul>{l.components.map((c) => <li key={c}>{c}</li>)}</ul>
                  {l.technologies.length > 0 && <div className="chips">{l.technologies.map((t) => <span key={t} className="chip chip-small">{t}</span>)}</div>}
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {tab === 'prototype' && (
        <div className="grid-2">
          <Card title={`Objectif : ${dossier.prototype.goal}`} icon="🧪">
            <ol className="steps">
              {dossier.prototype.steps.map((s) => (
                <li key={s.title}>
                  <strong>{s.title}</strong>
                  <small>{s.deliverable}{s.tool && ` · ${s.tool}`} · {s.days} j</small>
                </li>
              ))}
            </ol>
            <p className="muted">Total : {dossier.prototype.steps.reduce((n, s) => n + s.days, 0)} jours</p>
          </Card>
          <div className="stack">
            <Card title="On garde" icon="✅"><ul>{dossier.prototype.keep.map((k) => <li key={k}>{k}</li>)}</ul></Card>
            <Card title="Plus tard" icon="⏳">{dossier.prototype.later.length ? <ul>{dossier.prototype.later.map((k) => <li key={k}>{k}</li>)}</ul> : <Empty>Rien à reporter.</Empty>}</Card>
          </div>
        </div>
      )}

      {tab === 'blueprint' && (
        <Suspense fallback={<p className="empty">Chargement du Blueprint…</p>}>
          <BlueprintTab project={project} />
        </Suspense>
      )}
      {tab === 'code' && (
        <Suspense fallback={<p className="empty">Ouverture du Code Studio…</p>}>
          <CodeStudio project={project} />
        </Suspense>
      )}
      {tab === 'visuel' && (
        <Suspense fallback={<p className="empty">Ouverture du Visual Studio…</p>}>
          <VisualStudio project={project} />
        </Suspense>
      )}
      {tab === 'agents' && (
        <Suspense fallback={<p className="empty">Chargement des agents…</p>}>
          <AgentsTab project={project} />
        </Suspense>
      )}
      {tab === 'versions' && <VersionsTab project={project} />}

      {tab === 'tests' && <TestSpace project={project} />}

      {tab === 'donnees' && <DataTab project={project} />}
      {tab === 'rendu' && <RenderTab project={project} readme={dossier.readme} />}
      {tab === 'publication' && <PublishTab project={project} readme={dossier.readme} />}

      {tab === 'securite' && (
        <Card title="Audit de sécurité" icon="🛡️">
          <ul className="list">
            {forge.security().audit(project).map((f) => (
              <li key={f.title}>
                <Badge tone={f.severity === 'critique' || f.severity === 'élevé' ? 'danger' : f.severity === 'moyen' ? 'warn' : 'info'}>{f.severity}</Badge>
                <span><strong>{f.title}</strong><small>{f.detail}</small><small className="why">À faire : {f.fix}</small></span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {tab === 'documentation' && (
        <Card title="README du projet" icon="📝" actions={<button className="btn" onClick={() => download(`${slug(project.name)}-README.md`, dossier.readme, 'text/markdown')}>⬇ Télécharger</button>}>
          <Markdown source={dossier.readme} />
        </Card>
      )}

      {tab === 'references' && (
        <Card title="Références" icon="📚">
          <ul className="list">
            {dossier.references.map((r) => (
              <li key={r.id}>
                <Badge tone={r.kind === 'officiel' ? 'accent' : r.kind === 'norme' ? 'info' : 'neutral'}>{r.kind}</Badge>
                <span><a href={r.url} target="_blank" rel="noreferrer noopener">{r.name}</a>{r.description && <small>{r.description}</small>}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

const CHANGES: { kind: ChangeKind; label: string }[] = [
  { kind: 'correction', label: 'Correction' },
  { kind: 'contenu', label: 'Contenu' },
  { kind: 'fonction', label: 'Nouvelle fonction' },
  { kind: 'rupture', label: 'Changement majeur' },
];

function VersionsTab({ project }: { project: Project }) {
  const core = forge.core();
  const versionsApi = forge.kernel.registry.api<VersionsAPI>(FORGE_MODULES.versions);
  const [kind, setKind] = useState<ChangeKind>('contenu');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const history = core.projects.history(project.id);

  const save = async () => {
    setError('');
    try {
      await core.projects.update(project.id, { content: { ...project.content, lastNote: note } }, { bump: versionsApi.suggestBump([kind]), note: note || CHANGES.find((c) => c.kind === kind)?.label });
      setNote('');
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const rollback = async () => {
    setError('');
    try {
      await core.projects.rollback(project.id);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <div className="grid-2">
      <div className="stack">
        <Card title="Nouvelle version" icon="🏷️">
          <p className="muted">Forge choisit le numéro selon la nature du changement (versionnement sémantique).</p>
          <div className="segmented" role="radiogroup" aria-label="Nature du changement">
            {CHANGES.map((c) => (
              <button key={c.kind} role="radio" aria-checked={kind === c.kind} className={kind === c.kind ? 'selected' : undefined} onClick={() => setKind(c.kind)}>{c.label}</button>
            ))}
          </div>
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Qu’est-ce qui change ?" maxLength={200} />
          <div className="row">
            <button className="btn btn-primary" onClick={save}>Enregistrer la version</button>
            <button className="btn" disabled={!history.some((h) => h.to === project.version && h.action !== 'rollback')} onClick={rollback}>↩ Revenir à la version précédente</button>
          </div>
          {error && <p className="error">{error}</p>}
        </Card>
        <Card title="Feuille de route" icon="🗺️">
          <ol className="steps">
            {versionsApi.roadmap(project.blueprint).map((m) => (
              <li key={m.version}><strong>{m.version} — {m.title}</strong><small>{m.goals.join(' · ')}</small></li>
            ))}
          </ol>
        </Card>
      </div>
      <Card title="Journal des versions" icon="📜">
        <Markdown source={versionsApi.changelog(project.name, history)} />
      </Card>
    </div>
  );
}

function DataTab({ project }: { project: Project }) {
  const data = forge.data();
  const model = data.suggest(project.blueprint);
  const problems = data.checkModel(model);
  if (!model.collections.length) return <Card title="Données" icon="🗃️"><Empty>Ce projet n’a pas besoin de données structurées.</Empty></Card>;
  return (
    <div className="grid-2">
      {problems.length > 0 && <div className="alert alert-warn">{problems.join(' · ')}</div>}
      {model.collections.map((c) => (
        <Card key={c.id} title={c.name} icon="🗃️" actions={<button className="btn btn-small" onClick={() => download(`${c.id}.schema.json`, JSON.stringify(data.toJSONSchema(c), null, 2))}>⬇ Schéma</button>}>
          <table>
            <thead><tr><th>Champ</th><th>Type</th><th>Obligatoire</th></tr></thead>
            <tbody>
              {c.fields.map((f) => (
                <tr key={f.id}><td>{f.label}</td><td>{f.type}{f.options ? ` (${f.options.join(', ')})` : ''}{f.ref ? ` → ${f.ref}` : ''}</td><td>{f.required ? 'oui' : ''}</td></tr>
              ))}
            </tbody>
          </table>
        </Card>
      ))}
    </div>
  );
}

function RenderTab({ project, readme }: { project: Project; readme: string }) {
  useForgeTick();
  const render = forge.render();
  const profiles = render.profiles(project.blueprint);
  const tasks = render.tasks();

  const exportProject = () => {
    render.queue.add(`Archive de « ${project.name} » v${project.version}`, async ({ progress, signal }) => {
      const steps = ['squelette', 'documentation', 'archive'];
      const files = forge.builder().scaffold(project, readme);
      for (let i = 0; i < steps.length; i++) {
        if (signal.aborted) throw new Error('annulé');
        progress((i + 1) / steps.length);
        await new Promise((r) => setTimeout(r, 150));
      }
      download(`${slug(project.name)}-v${project.version}.forge.json`, forge.network().bundle(files));
    }, 5);
  };

  return (
    <div className="grid-2">
      <Card title="Profils d’export" icon="🎨">
        {profiles.length ? (
          <ul className="list">
            {profiles.map((p) => (
              <li key={p.id}>
                <Badge tone="info">{p.kind}</Badge>
                <span>
                  <strong>{p.name}</strong>
                  <small>{Object.entries(p.settings).map(([k, v]) => `${k} : ${v}`).join(' · ')}</small>
                  {p.formats.length > 0 && <small className="why">Formats : {p.formats.join(', ')}</small>}
                </span>
              </li>
            ))}
          </ul>
        ) : <Empty>Aucun profil spécifique.</Empty>}
      </Card>
      <Card title="File de rendu" icon="⏱️" actions={<button className="btn btn-small" onClick={exportProject}>Exporter l’archive</button>}>
        <p className="muted">Les rendus et exports passent par une file à priorités : progression visible, annulation possible.</p>
        {tasks.length ? (
          <ul className="list">
            {tasks.map((t) => (
              <li key={t.id}>
                <Badge tone={t.status === 'terminée' ? 'ok' : t.status === 'échouée' ? 'danger' : t.status === 'en cours' ? 'warn' : 'neutral'}>{t.status}</Badge>
                <span>
                  <strong>{t.label}</strong>
                  <Meter value={t.progress} max={1} label="Progression" />
                </span>
                {(t.status === 'en cours' || t.status === 'en attente') && <button className="btn btn-small" onClick={() => render.queue.cancel(t.id)}>Annuler</button>}
              </li>
            ))}
          </ul>
        ) : <Empty>Aucune tâche.</Empty>}
      </Card>
    </div>
  );
}

function PublishTab({ project, readme }: { project: Project; readme: string }) {
  const network = forge.network();
  const plan = network.publishPlan(project.blueprint);
  const conn = network.connectivity(project.blueprint);
  return (
    <div className="grid-2">
      <div className="stack">
        <Card title="Connectivité" icon="🔌">
          <p>Mode : <Badge tone="info">{conn.mode}</Badge></p>
          <p>Hébergement : {conn.hosting}</p>
          {conn.services.length > 0 && <div className="chips">{conn.services.map((s) => <span key={s} className="chip">{s}</span>)}</div>}
        </Card>
        <Card title="Archive portable" icon="📦">
          <p className="muted">Toujours disponible, sans service externe : manifeste forge.json, schémas de données, README et dossiers du projet.</p>
          <button className="btn" onClick={() => download(`${slug(project.name)}-v${project.version}.forge.json`, network.bundle(forge.builder().scaffold(project, readme)))}>⬇ Télécharger l’archive</button>
        </Card>
      </div>
      <Card title="Plan de publication" icon="🚀">
        {plan.length ? plan.map((p) => (
          <div key={p.target.id} className="publish">
            <h4>{p.target.icon} {p.target.name} {p.target.external && <Badge tone="warn">compte tiers</Badge>}</h4>
            <ol>{p.steps.map((s) => <li key={s}>{s}</li>)}</ol>
          </div>
        )) : <Empty>Aucune publication prévue.</Empty>}
      </Card>
    </div>
  );
}
