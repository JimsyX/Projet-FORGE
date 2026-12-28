import { AGENTS, designFromGoal, proposeFix, runAnalyst, suggestFixes, toolbox, type AgentDeps, type AnalysisReport, type ArchitectFix } from '@eco/ai-agents';
import { SENSITIVITIES, type Sensitivity } from '@eco/contracts';
import { GateRefusedError } from '@eco/core';
import { BLUEPRINT_FILE, type Evolution, type StagedChange, type VerificationReport } from '@eco/evolution';
import type { Project } from '@eco/forge';
import { useEffect, useMemo, useState } from 'react';
import type { CodeWorkspace } from '@eco/code-studio';
import { DeveloperPanel } from '../components/DeveloperPanel.tsx';
import { Badge, Card } from '../components/ui.tsx';
import { evolutionFor, workspaceFor } from '../evolution.ts';
import { SENSITIVITY_TEXT, useIntelligence } from '../intelligence.ts';
import { href } from '../router.ts';

const explain = (e: unknown) => (e instanceof GateRefusedError ? 'Refusé : rien n’a été modifié.' : e instanceof Error ? e.message : String(e));
const LEVEL: Record<string, ['ok' | 'warn' | 'danger' | 'info', string]> = { info: ['info', 'Info'], warning: ['warn', 'À voir'], risk: ['danger', 'Risque'] };

/**
 * Onglet Agents : l'Analyste (lecture seule) et l'Architecte (propose, tu décides).
 * Les propositions arrivent dans l'onglet Blueprint, où tu les intègres ou les abandonnes.
 */
export default function AgentsTab({ project }: { project: Project }) {
  const intel = useIntelligence();
  const [evo, setEvo] = useState<Evolution>();
  const [stable, setStable] = useState<string>();
  const [rev, setRev] = useState(0);
  const [report, setReport] = useState<AnalysisReport>();
  const [proposal, setProposal] = useState<{ change: StagedChange; report: VerificationReport; note?: string }>();
  const [goal, setGoal] = useState('');
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const [ws, setWs] = useState<CodeWorkspace>();

  useEffect(() => {
    let alive = true;
    void workspaceFor(project).then((w) => alive && setWs(w), () => undefined);
    return () => {
      alive = false;
    };
  }, [project]);

  useEffect(() => {
    let alive = true;
    void evolutionFor(project).then(async (e) => {
      const { tree } = await e.current();
      if (alive) {
        setEvo(e);
        setStable(tree[BLUEPRINT_FILE] ?? '');
      }
    }, (e: unknown) => alive && setError(explain(e)));
    return () => {
      alive = false;
    };
  }, [project, rev]);

  const deps = useMemo<AgentDeps | undefined>(
    () =>
      evo && {
        projectId: project.id,
        readBlueprint: async () => (await evo.current()).tree[BLUEPRINT_FILE] ?? '',
        evolution: evo,
        ...(intel && { hub: intel.hub }),
      },
    [evo, intel, project.id],
  );
  const fixes = useMemo<ArchitectFix[]>(() => {
    try {
      return stable ? suggestFixes(stable) : [];
    } catch {
      return [];
    }
  }, [stable]);

  async function run(label: string, fn: () => Promise<void>) {
    setBusy(label);
    setError(undefined);
    try {
      await fn();
    } catch (e) {
      setError(explain(e));
    } finally {
      setBusy(undefined);
    }
  }

  const sensitivity = intel?.policy.projectPatch(project.id).dataSensitivity;
  const setSensitivity = (value: Sensitivity | '') =>
    run('sensibilité', async () => {
      const { dataSensitivity: _old, ...rest } = intel!.policy.projectPatch(project.id);
      await intel!.policy.set(value ? { ...rest, dataSensitivity: value } : rest, project.id);
    });

  return (
    <>
      <Card title="Agents" icon="🤖">
        <p className="muted">
          Des assistants spécialisés, chacun avec ses outils et ses limites. Ils lisent et proposent ; <strong>ils n’intègrent jamais</strong> :
          les propositions de l’Architecte attendent ta décision dans l’onglet Blueprint, celles du Développeur vont dans le brouillon du Code Studio, après ton clic.
        </p>
        <div className="agent-grid">
          {Object.values(AGENTS).filter((a) => a.status === 'active').map((a) => (
            <div key={a.role}>
              <strong>{a.icon} {a.label}</strong>
              <p className="muted">{a.mission}</p>
            </div>
          ))}
        </div>
        {intel && (
          <label className="field" style={{ marginTop: '1rem' }}>
            <span>Données de ce projet</span>
            <select aria-label="Sensibilité des données du projet" value={sensitivity ?? ''} onChange={(e) => void setSensitivity(e.target.value as Sensitivity | '')}>
              <option value="">Détection automatique</option>
              {SENSITIVITIES.filter((s) => s !== 'secret').map((s) => <option key={s} value={s}>{SENSITIVITY_TEXT[s]}</option>)}
            </select>
          </label>
        )}
        {error && <p className="error" role="alert">{error}</p>}
      </Card>

      <Card title="🔎 Analyste" actions={<Badge tone="info">lecture seule</Badge>}>
        <div className="row">
          <button className="btn" disabled={!deps || !!busy} onClick={() => void run('analyse', async () => setReport(await runAnalyst(toolbox('analyst', deps!))))}>Analyser le projet</button>
          <button className="btn" disabled={!deps || !intel || !!busy} onClick={() => void run('résumé', async () => setReport(await runAnalyst(toolbox('analyst', deps!), { summarize: true })))}>
            {busy === 'résumé' ? 'L’IA rédige…' : 'Analyser avec un résumé de l’IA'}
          </button>
        </div>
        {report && (
          <div aria-label="Rapport de l’Analyste">
            <p className="muted">
              {report.name} · version {report.version} · {report.counts.goals} objectif(s), {report.counts.features} fonctionnalité(s), {report.counts.suites} suite(s) de tests
            </p>
            <ul className="findings">
              {report.findings.map((f, i) => <li key={i}><Badge tone={LEVEL[f.level]![0]}>{LEVEL[f.level]![1]}</Badge> {f.text}</li>)}
            </ul>
            {report.summary && (
              <>
                <h3>Résumé</h3>
                <p className="pre">{report.summary.text}</p>
                <p className="muted"><Badge tone={report.summary.location === 'local' ? 'ok' : 'warn'}>{report.summary.location === 'local' ? '💻 Local' : '☁️ Distant'}</Badge> {report.summary.model}</p>
              </>
            )}
            {report.summaryNote && <p className="muted">Pas de résumé : {report.summaryNote}</p>}
          </div>
        )}
      </Card>

      <Card title="📐 Architecte" actions={<Badge tone="accent">propose, tu décides</Badge>}>
        <h3>Améliorations sûres (sans IA)</h3>
        {fixes.length === 0 ? (
          <p className="muted">Rien à proposer : le Blueprint suit déjà les conseils de base.</p>
        ) : (
          <ul className="findings">
            {fixes.map((f) => (
              <li key={f.id}>
                <span>
                  <strong>{f.title}</strong> — <span className="muted">{f.explanation}</span>{' '}
                  <button className="btn btn-small" disabled={!deps || !!busy} onClick={() => void run(f.id, async () => {
                    setProposal(await proposeFix(toolbox('architect', deps!), f.id));
                    setRev((r) => r + 1);
                  })}>Préparer</button>
                </span>
              </li>
            ))}
          </ul>
        )}
        <h3>À partir d’un objectif (avec l’IA)</h3>
        <form className="ask" onSubmit={(e) => {
          e.preventDefault();
          void run('architecte', async () => {
            const r = await designFromGoal(toolbox('architect', deps!), goal);
            setProposal({ ...r, note: r.plan.explanation });
            setGoal('');
            setRev((x) => x + 1);
          });
        }}>
          <input value={goal} onChange={(e) => setGoal(e.target.value)} placeholder="Ex. : permettre de retrouver vite ses recettes préférées" aria-label="Objectif pour l’Architecte" maxLength={300} />
          <button className="btn btn-primary" disabled={!deps || !intel || !!busy || goal.trim().length < 5}>{busy === 'architecte' ? 'L’Architecte réfléchit…' : 'Demander à l’Architecte'}</button>
        </form>
        {proposal && (
          <div className="notice" role="status">
            <p>
              <Badge tone={proposal.report.ok ? 'ok' : 'danger'}>{proposal.report.ok ? 'Vérifiée' : 'À corriger'}</Badge> Proposition préparée : <strong>{proposal.change.title}</strong>
            </p>
            {proposal.note && <p className="muted">{proposal.note}</p>}
            <p className="muted">
              {proposal.report.diff.files.length} fichier(s) modifié(s). Rien n’est intégré : <a href={href({ name: 'projet', id: project.id, tab: 'blueprint' })}>ouvre l’onglet Blueprint</a> pour l’examiner, l’intégrer ou l’abandonner.
            </p>
          </div>
        )}
      </Card>

      {ws && <DeveloperPanel ws={ws} projectId={project.id} />}
    </>
  );
}
