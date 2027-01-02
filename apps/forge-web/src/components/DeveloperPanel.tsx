import { applyToDraft, developChange, toolbox, type AgentDeps, type DeveloperProposal } from '@eco/ai-agents';
import type { CodeWorkspace } from '@eco/code-studio';
import { BLUEPRINT_FILE, diffTrees } from '@eco/evolution';
import { useMemo, useState } from 'react';
import { useIntelligence } from '../intelligence.ts';
import { DiffView } from './Diff.tsx';
import { explain } from './Draft.tsx';
import { Badge, Card } from './ui.tsx';

/**
 * L'agent Développeur (12e) : tu lui montres des fichiers et tu décris la modification ; il propose,
 * tu relis les différences, et rien ne va dans le brouillon sans ton clic. Il n'intègre jamais.
 */
export function DeveloperPanel({ ws, projectId, canWrite }: { ws: CodeWorkspace; projectId: string; canWrite?: (path: string) => boolean }) {
  const intel = useIntelligence();
  const [goal, setGoal] = useState('');
  const [query, setQuery] = useState('');
  const [paths, setPaths] = useState<string[]>([]);
  const [proposal, setProposal] = useState<DeveloperProposal>();
  const [written, setWritten] = useState<string[]>();
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();

  const deps = useMemo<AgentDeps>(
    () => ({
      projectId,
      readBlueprint: async () => ws.read(BLUEPRINT_FILE) ?? '',
      ...(intel && { hub: intel.hub }),
      draft: { files: () => ws.files(), read: (p) => ws.read(p), write: (p, c) => ws.write(p, c), ...(canWrite && { canWrite }) },
    }),
    [ws, projectId, intel, canWrite],
  );
  const tools = useMemo(() => toolbox('developer', deps), [deps]);
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? ws.files().filter((f) => f.toLowerCase().includes(q)).slice(0, 30) : [];
  }, [ws, query]);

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
  const toggle = (p: string) => setPaths((list) => (list.includes(p) ? list.filter((x) => x !== p) : [...list, p]));

  return (
    <Card title="🛠️ Développeur" actions={<Badge tone="accent">propose, tu décides</Badge>}>
      <p className="muted">
        Montre-lui les fichiers concernés et décris la modification. Il propose ; tu relis les différences ; rien ne va dans le brouillon sans
        ton clic. Il ne supprime rien, n’ajoute aucune dépendance{canWrite ? ' et ne touche jamais le coffre de Forge' : ''}. Les fichiers montrés suivent
        les règles de confidentialité du projet (IA locale d’abord).
      </p>
      {!intel?.hub && <p className="muted">Branche d’abord une IA (locale de préférence) dans l’Intelligence Hub.</p>}
      <form
        className="form-grid"
        onSubmit={(e) => {
          e.preventDefault();
          void run('developpeur', async () => {
            setWritten(undefined);
            setProposal(await developChange(tools, { goal, paths }));
          });
        }}
      >
        <label className="span-all">
          Modification demandée
          <textarea value={goal} onChange={(e) => setGoal(e.target.value)} rows={2} maxLength={600} placeholder="Ex. : ajouter un bouton « Tout effacer » à la liste" />
        </label>
        <label>
          Fichiers à lui montrer
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Chercher un fichier…" aria-label="Chercher un fichier à montrer au Développeur" />
        </label>
        <button className="btn btn-primary" disabled={!intel?.hub || !!busy || goal.trim().length < 5 || paths.length === 0}>
          {busy === 'developpeur' ? 'Le Développeur travaille…' : 'Demander au Développeur'}
        </button>
        {(matches.length > 0 || paths.length > 0) && (
          <fieldset className="span-all">
            <legend className="muted">{paths.length} fichier(s) choisi(s)</legend>
            {[...new Set([...paths, ...matches])].map((p) => (
              <label key={p} className="row">
                <input type="checkbox" checked={paths.includes(p)} onChange={() => toggle(p)} /> <code>{p}</code>
                {tools.writeProblem(p) && <Badge tone="warn">lecture seule</Badge>}
              </label>
            ))}
          </fieldset>
        )}
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      {proposal && (
        <section aria-label="Proposition du Développeur">
          <p>
            <Badge tone={proposal.problems.length ? 'danger' : 'ok'}>{proposal.problems.length ? 'Refusée' : 'Vérifiée'}</Badge> {proposal.summary}
          </p>
          {proposal.problems.length > 0 && <ul className="error">{proposal.problems.map((p) => <li key={p}>{p}</li>)}</ul>}
          {proposal.warnings.length > 0 && <ul className="muted">{proposal.warnings.map((p) => <li key={p}>{p}</li>)}</ul>}
          <DiffView files={diffTrees(Object.fromEntries(proposal.files.filter((f) => f.before !== undefined).map((f) => [f.path, f.before!])), Object.fromEntries(proposal.files.map((f) => [f.path, f.after]))).files} />
          <p className="row">
            <button
              className="btn btn-primary"
              disabled={!!busy || proposal.problems.length > 0 || !!written}
              onClick={() => void run('brouillon', async () => setWritten(await applyToDraft(tools, proposal)))}
            >
              Mettre dans le brouillon
            </button>
            <button className="btn" disabled={!!busy} onClick={() => setProposal(undefined)}>Abandonner</button>
          </p>
          {written && (
            <p role="status">
              {written.length} fichier(s) dans le brouillon. Relis-les dans le Code Studio, puis « Proposer » : rien n’est intégré sans toi.
            </p>
          )}
        </section>
      )}
    </Card>
  );
}
