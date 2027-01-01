// Garde du noyau (phase 12a, voir docs/DOGFOODING.md).
//
// Exécutée par .github/workflows/core-guard.yml (« workflow_run », au lancement de la CI d'une demande
// de fusion) : ce script, la carte des zones et la logique de décision viennent toujours de main, jamais
// de la demande jugée. Il ne lit que la LISTE des fichiers modifiés et leurs différences (API GitHub), comme du
// texte : aucun fichier proposé n'est téléchargé ni exécuté. Son verdict est publié sur le dernier commit de la demande (statut
// « Garde du noyau »), que la protection de main peut exiger.
//
// Les noms de fichiers viennent de la demande : ils ne sont jamais écrits dans le journal (où ils pourraient
// imiter une commande GitHub), seulement dans le résumé, échappés.
import { appendFileSync, readFileSync } from 'node:fs';
import { guardDecision, parseZoneMap, type FileChange, type GuardDecision } from '../../core/src/zones.ts';

interface PullRequest {
  number: number;
  state: string;
  changed_files: number;
  user: { login: string };
  head: { ref: string; sha: string; repo: { full_name: string } | null };
  base: { repo: { full_name: string } };
}

interface WorkflowRunEvent {
  workflow_run: {
    event: string;
    head_sha: string;
    pull_requests: { number: number }[];
  };
}

export const CONTEXT = 'Garde du noyau';
const MAX_PAGES = 30; // l'API GitHub ne liste pas plus de 3 000 fichiers ; au-delà, la liste est incomplète

const env = (name: string): string => {
  const v = process.env[name];
  if (!v) throw new Error(`variable ${name} manquante`);
  return v;
};

async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const base = process.env['GITHUB_API_URL'] ?? 'https://api.github.com';
  const res = await fetch(`${base}/repos/${env('GITHUB_REPOSITORY')}${path}`, {
    method: init.method ?? 'GET',
    headers: { authorization: `Bearer ${env('GITHUB_TOKEN')}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' },
    ...(init.body !== undefined && { body: JSON.stringify(init.body) }),
  });
  if (!res.ok) throw new Error(`API GitHub : réponse ${res.status}`);
  return (await res.json()) as T;
}

async function changedFiles(number: number): Promise<FileChange[]> {
  const out: FileChange[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const batch = await api<{ filename: string; previous_filename?: string; status: string; patch?: string }[]>(`/pulls/${number}/files?per_page=100&page=${page}`);
    for (const f of batch) {
      out.push({
        path: f.filename,
        ...(f.previous_filename !== undefined && { previousPath: f.previous_filename }),
        ...(f.status === 'removed' && { removed: true }),
        ...(f.patch !== undefined && { patch: f.patch }),
      });
    }
    if (batch.length < 100) break;
  }
  return out;
}

/** La demande de fusion dont ce commit est le dernier (celles d'une copie du dépôt ne sont pas listées dans l'événement). */
async function findPullRequest(event: WorkflowRunEvent): Promise<PullRequest | null> {
  const sha = event.workflow_run.head_sha;
  for (const { number } of event.workflow_run.pull_requests) {
    const pr = await api<PullRequest>(`/pulls/${number}`);
    if (pr.head.sha === sha) return pr;
  }
  for (let page = 1; page <= 10; page++) {
    const batch = await api<PullRequest[]>(`/pulls?state=open&per_page=100&page=${page}`);
    const found = batch.find((p) => p.head.sha === sha);
    if (found) return api<PullRequest>(`/pulls/${found.number}`); // la liste ne donne pas changed_files
    if (batch.length < 100) break;
  }
  return null;
}

async function publish(sha: string, state: 'pending' | 'success' | 'failure' | 'error', description: string): Promise<void> {
  const server = process.env['GITHUB_SERVER_URL'] ?? 'https://github.com';
  const run = process.env['GITHUB_RUN_ID'];
  await api(`/statuses/${sha}`, {
    method: 'POST',
    body: { state, context: CONTEXT, description: description.slice(0, 140), ...(run && { target_url: `${server}/${env('GITHUB_REPOSITORY')}/actions/runs/${run}` }) },
  });
}

const html = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`).replace(/[\u0000-\u001f\u007f]/g, '�');

function summary(d: GuardDecision, total: number, number: number): string {
  const lines = [`## Garde du noyau : ${d.ok ? '✅ acceptée' : '❌ refusée'} (demande n°${number})`, ''];
  lines.push(
    d.strict
      ? '- Demande **venant de Forge** (branche `forge/…`, auteur Forge ou copie du dépôt) : le coffre lui est interdit, et aucun test du Core ne peut être supprimé ou désactivé.'
      : '- Demande de la voie de développement habituelle : tout peut changer, avec relecture humaine.',
  );
  lines.push(`- ${total} fichier(s) examiné(s), ${d.vault.length} au coffre, ${d.core.length} dans le Core ouvert.`);
  for (const p of d.problems) lines.push(`- **${html(p)}**`);
  for (const [title, files] of [
    [d.strict ? 'Fichiers du coffre refusés' : 'Fichiers du coffre à relire', d.vault],
    ['Fichiers du Core ouvert à relire', d.core],
  ] as const) {
    if (!files.length) continue;
    lines.push('', `### ${title}`, '');
    for (const v of files.slice(0, 200)) lines.push(`- <code>${html(v.path)}</code> : ${html(v.reason)}`);
    if (files.length > 200) lines.push(`- … et ${files.length - 200} autre(s)`);
  }
  return `${lines.join('\n')}\n`;
}

let sha: string | undefined;

async function main(): Promise<void> {
  const event = JSON.parse(readFileSync(env('GITHUB_EVENT_PATH'), 'utf8')) as WorkflowRunEvent;
  if (event.workflow_run?.event !== 'pull_request') {
    console.log('Garde du noyau : pas une demande de fusion, rien à juger.');
    return;
  }
  sha = event.workflow_run.head_sha;
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error('commit de la demande illisible');
  await publish(sha, 'pending', 'Vérification des zones touchées…');
  const pr = await findPullRequest(event);
  if (!pr) {
    // Un envoi plus récent a remplacé ce commit (sa propre CI relancera la garde) ou la demande est fermée.
    await publish(sha, 'error', 'Aucune demande de fusion ouverte avec ce commit : rien à juger.');
    console.log('Garde du noyau : aucune demande de fusion ouverte ne pointe sur ce commit.');
    return;
  }
  const map = parseZoneMap(JSON.parse(readFileSync('forge.zones.json', 'utf8')));
  const files = await changedFiles(pr.number);
  const decision = guardDecision(
    map,
    { headRef: pr.head.ref, author: pr.user.login, fromFork: !pr.head.repo || pr.head.repo.full_name !== pr.base.repo.full_name, changedFiles: pr.changed_files },
    files,
  );
  const out = process.env['GITHUB_STEP_SUMMARY'];
  if (out) appendFileSync(out, summary(decision, files.length, pr.number));
  console.log(`Garde du noyau : demande n°${pr.number}, ${files.length} fichier(s), ${decision.vault.length} au coffre, ${decision.core.length} dans le Core ouvert, demande ${decision.strict ? 'venant de Forge' : 'habituelle'}.`);
  if (!decision.ok) {
    await publish(sha, 'failure', `Refusée : ${decision.problems.map((p) => p.replace(/[\u0000-\u001f\u007f]/g, '�')).join(' ; ')}`);
    console.log('::error title=Garde du noyau::Cette demande venant de Forge touche au coffre, affaiblit un test du Core, ou sa liste de fichiers est incomplète. Détail dans le résumé de l’exécution.');
    process.exitCode = 1;
    return;
  }
  const review = [...(decision.vault.length ? [`${decision.vault.length} fichier(s) du coffre`] : []), ...(decision.core.length ? [`${decision.core.length} du Core ouvert`] : [])];
  await publish(sha, 'success', review.length ? `Acceptée : ${review.join(' et ')} à relire attentivement.` : 'Acceptée : seulement Forge Builder.');
  if (review.length) console.log('::notice title=Garde du noyau::Cette demande modifie le coffre ou le Core ouvert : relecture humaine attentive avant de fusionner.');
}

main().catch(async (e: unknown) => {
  // Au moindre doute (carte invalide, API indisponible), la garde refuse.
  const why = String((e as Error).message ?? e);
  console.log(`::error title=Garde du noyau::Vérification impossible, demande refusée par prudence : ${html(why)}`);
  process.exitCode = 1;
  if (sha) await publish(sha, 'failure', `Vérification impossible, refusée par prudence : ${why}`).catch(() => undefined);
});
