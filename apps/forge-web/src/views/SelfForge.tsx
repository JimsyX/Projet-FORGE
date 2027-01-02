import type { CodeWorkspace } from '@eco/code-studio';
import type { StagedChange } from '@eco/evolution';
import type { LabStep, LabTrack, TrackState } from '@eco/lab';
import { useCallback, useEffect, useState } from 'react';
import { explain } from '../components/Draft.tsx';
import { DeveloperPanel } from '../components/DeveloperPanel.tsx';
import { NewModule } from '../components/NewModule.tsx';
import { Badge, Card } from '../components/ui.tsx';
import { loadDesktop, saveFile } from '../platform.ts';
import { selfProject } from '../self.ts';
import { SELF_ID, SELF_REF, SELF_REPO, type LabExport, type LabRecord, type SelfSource } from '../self-project.ts';
import { Studio } from './CodeStudio.tsx';
import Suggestions from './Suggestions.tsx';

const date = (iso: string) => (iso ? new Date(iso).toLocaleString('fr-CA', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const writable = (path: string) => selfProject().writable(path);
const locked = (path: string) => !writable(path);

/** Page « Améliorer Forge » : le code de Forge ouvert dans Forge (Forge Builder et le Core ouvert modifiables, le coffre en lecture seule). */
export default function SelfForge() {
  const [source, setSource] = useState<SelfSource | null>();
  const [ws, setWs] = useState<CodeWorkspace>();
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();

  const open = useCallback(async () => {
    const s = await selfProject().source();
    setSource(s);
    if (s) setWs(await selfProject().workspace());
  }, []);

  useEffect(() => {
    open().catch((e: unknown) => setError(explain(e)));
  }, [open]);

  async function download() {
    setError(undefined);
    setBusy('Demande d’autorisation…');
    try {
      await selfProject().importSource((done, total) => setBusy(`Téléchargement et vérification : ${done} / ${total} fichiers`));
      await open();
    } catch (e) {
      setError(explain(e));
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Améliorer Forge</h1>
          <p className="lead">
            Le code de Forge, ouvert dans Forge. Tu peux modifier <strong>Forge Builder</strong> (pages, composants, éditeurs, studios, agents, modules,
            documentation) et, dans l’application installée, le <strong>Core ouvert</strong>. Le <strong>coffre</strong> (permissions, clés, mises à jour,
            confidentialité, et la garde elle-même) reste en lecture seule : Forge ne peut jamais le modifier.
          </p>
        </div>
      </header>

      <Suggestions />

      <Card
        title="Code source"
        icon="⬇️"
        actions={
          <button className="btn btn-primary" onClick={() => void download()} disabled={!!busy || source === undefined}>
            {source ? 'Mettre à jour depuis GitHub' : 'Télécharger depuis GitHub'}
          </button>
        }
      >
        {source === undefined && !error && <p className="muted">Chargement…</p>}
        {source === null && (
          <p className="muted">
            Le code de Forge n’est pas encore sur cet appareil. Le téléchargement lit seulement le dépôt public <code>{SELF_REPO}</code> (branche {SELF_REF}),
            après ton accord « Télécharger depuis Internet ». Chaque fichier est vérifié par son empreinte Git.
          </p>
        )}
        {source && (
          <dl className="summary">
            <dt>Version</dt>
            <dd>
              <code>{source.commit.slice(0, 7)}</code> — {source.message} <span className="muted">({date(source.committedAt)})</span>
            </dd>
            <dt>Copié le</dt>
            <dd>{date(source.importedAt)}</dd>
            <dt>Fichiers</dt>
            <dd>
              {source.files} fichiers copiés
              {source.skipped.length > 0 && (
                <details>
                  <summary>{source.skipped.length} fichier(s) ignoré(s)</summary>
                  <ul>
                    {source.skipped.map((s) => (
                      <li key={s.path}>
                        <code>{s.path}</code> : {s.reason}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </dd>
          </dl>
        )}
        {busy && <p role="status">{busy}</p>}
        {error && <p className="error" role="alert">{error}</p>}
        <p className="row">
          <Badge tone="ok">✏️ Forge Builder : modifiable</Badge>
          <Badge tone={selfProject().openCore ? 'ok' : 'neutral'}>{selfProject().openCore ? '✏️ Core ouvert : modifiable, sous le contrôle des tests' : 'Core ouvert : dans l’application installée'}</Badge>
          <Badge tone="warn">🔒 Coffre : lecture seule</Badge>
        </p>
      </Card>

      {ws && <LabCard ws={ws} />}
      {ws && selfProject().lab.canSend && <GitHubCard />}
      {ws && <NewModule />}
      {ws && <DeveloperPanel ws={ws} projectId={SELF_ID} canWrite={writable} />}

      {ws && (
        <Studio
          ws={ws}
          name="Forge"
          projectId={SELF_ID}
          readOnly={locked}
          canRun={false}
          notice={
            <p className="muted">
              Tu modifies un <strong>brouillon</strong> du code de Forge : cette application ne change pas. Une proposition
              qui toucherait le coffre, ou qui supprimerait un test du Core, est refusée par le contrôle « Zones », puis par la garde du noyau sur GitHub.
            </p>
          }
          checksText={
            <p className="muted">
              Contrôles du projet « Forge » : zones (aucun fichier du coffre), tests du Core gardés, aucun secret, syntaxe. Après « Proposer », Forge Lab éprouve la
              proposition ; les tests de Forge tournent sur GitHub (niveau 2).
            </p>
          }
          proposeAfter={
            <p className="muted">
              Proposition enregistrée : cette application n’a pas changé. Elle apparaît dans <strong>Forge Lab</strong>, plus haut : éprouve-la, puis
              décide.
            </p>
          }
        />
      )}
    </div>
  );
}

const ICON: Record<LabStep['status'], string> = { ok: '✅', warn: '⚠️', fail: '❌', waiting: '⏳' };
const TRACK_ICON: Record<TrackState, string> = { ok: '✅', fail: '❌', running: '🔄', waiting: '⏳' };
const PHASE: Record<LabTrack['phase'], string> = {
  'en-cours': 'Vérifications en cours sur GitHub',
  bloquee: 'Bloquée : ne pas fusionner en l’état',
  prete: 'Tout est vert : à toi de relire et de fusionner sur GitHub',
  fusionnee: 'Fusionnée dans main',
  construite: 'Fusionnée, et la nouvelle version de Forge est construite : installe-la',
  installee: 'Installée : cette application contient l’amélioration',
  fermee: 'Fermée sans fusion',
};

/**
 * Forge Lab, niveau 2 : le jeton GitHub. Il part dans le trousseau du système et n'en revient jamais :
 * seul le backend s'en sert, pour envoyer une amélioration autorisée et lire ses résultats.
 */
function GitHubCard() {
  const [state, setState] = useState<{ configured: boolean; canPush: boolean; problem?: string }>();
  const [value, setValue] = useState('');
  const [message, setMessage] = useState<string>();

  const reload = useCallback(async () => {
    const d = await loadDesktop();
    setState(await d.githubTokenStatus());
  }, []);
  useEffect(() => {
    reload().catch((e: unknown) => setMessage(explain(e)));
  }, [reload]);

  async function act(fn: () => Promise<void>, done: string) {
    setMessage(undefined);
    try {
      await fn();
      setMessage(done);
    } catch (e) {
      setMessage(explain(e));
    } finally {
      await reload().catch(() => undefined);
    }
  }

  return (
    <Card title="GitHub (Forge Lab, niveau 2)" icon="🚀">
      <p className="muted">
        Pour envoyer une amélioration autorisée sur GitHub, Forge a besoin d’un <strong>jeton à accès limité</strong> que tu crées sur GitHub
        (Settings → Developer settings → Fine-grained tokens) : <strong>seulement le dépôt {SELF_REPO}</strong>, droits « Contents » et « Pull requests »
        en lecture et écriture, <strong>sans</strong> le droit « Workflows », expiration 90 jours. Il est rangé dans le trousseau de ton système :
        l’interface ne peut jamais le relire.
      </p>
      {state === undefined && !message && <p className="muted">Vérification…</p>}
      {state && (
        <p role="status">
          {!state.configured
            ? 'Aucun jeton enregistré.'
            : state.canPush
              ? '✅ Jeton enregistré : il permet d’envoyer une amélioration sur une branche forge/lab/….'
              : `⚠️ Jeton enregistré, mais il ne permet pas d’écrire dans ${SELF_REPO}${state.problem ? ` (${state.problem})` : ''}.`}
        </p>
      )}
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          const token = value.trim();
          setValue('');
          void act(async () => (await loadDesktop()).saveSecret((await loadDesktop()).GITHUB_TOKEN_REF, token), 'Jeton rangé dans le trousseau du système.');
        }}
      >
        <label className="field grow">
          <span>Jeton GitHub</span>
          <input type="password" autoComplete="off" spellCheck={false} value={value} onChange={(e) => setValue(e.target.value)} placeholder="github_pat_…" />
        </label>
        <button className="btn btn-primary" type="submit" disabled={!value.trim()}>
          {state?.configured ? 'Remplacer le jeton' : 'Enregistrer le jeton'}
        </button>
        {state?.configured && (
          <button className="btn" type="button" onClick={() => void act(async () => (await loadDesktop()).deleteSecret((await loadDesktop()).GITHUB_TOKEN_REF), 'Jeton retiré du trousseau.')}>
            Retirer
          </button>
        )}
      </form>
      {message && <p className="notice" role="status">{message}</p>}
    </Card>
  );
}

/** Suivi d'une amélioration envoyée : Garde du noyau, tests, comparaison, APK, puis ta décision. */
function Track({ record }: { record: LabRecord }) {
  const [track, setTrack] = useState<LabTrack>();
  const [error, setError] = useState<string>();
  const refresh = useCallback(() => {
    setError(undefined);
    selfProject()
      .lab.track(record)
      .then(setTrack, (e: unknown) => setError(explain(e)));
  }, [record]);
  useEffect(refresh, [refresh]);
  const sent = record.sent!;
  return (
    <div className="track" aria-label="Suivi sur GitHub">
      <p>
        Envoyée le {date(sent.sentAt)} sur la branche <code>{sent.branch}</code> :{' '}
        <a href={sent.url} target="_blank" rel="noreferrer">demande de fusion n°{sent.pr}</a>
      </p>
      {track && <p><strong>{PHASE[track.phase]}</strong></p>}
      {track && (
        <ol className="issues">
          {track.steps.map((s) => (
            <li key={s.id}>
              <span aria-hidden>{TRACK_ICON[s.state]}</span> <strong>{s.title}</strong> : {s.summary}{' '}
              {s.url && <a href={s.url} target="_blank" rel="noreferrer">Voir</a>}
            </li>
          ))}
        </ol>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn" onClick={refresh}>Actualiser</button>
    </div>
  );
}

/** Forge Lab, niveau 1 : éprouver une proposition, voir le rapport, autoriser et exporter le .patch. */
function LabCard({ ws }: { ws: CodeWorkspace }) {
  const [items, setItems] = useState<{ change: StagedChange; record: LabRecord | null }[]>();
  const [busy, setBusy] = useState<string>();
  const [message, setMessage] = useState<string>();
  const [exported, setExported] = useState<LabExport & { id: string }>();

  const reload = useCallback(() => selfProject().lab.list().then(setItems), []);
  // Une proposition faite dans le Code Studio vide le brouillon : la liste se met à jour.
  useEffect(() => {
    void reload();
    return ws.subscribe(() => void reload());
  }, [ws, reload]);

  async function act(id: string, fn: () => Promise<void>) {
    setBusy(id);
    setMessage(undefined);
    try {
      await fn();
    } catch (e) {
      setMessage(explain(e));
    } finally {
      setBusy(undefined);
      await reload();
    }
  }

  const approve = (change: StagedChange) =>
    act(change.id, async () => {
      const out = await selfProject().lab.approve(change);
      setExported({ ...out, id: change.id });
      const saved = await saveFile(out.filename, out.text, 'text/x-diff');
      setMessage(saved ? `Fichier « ${out.filename} » enregistré.` : 'Enregistrement annulé : le patch reste affiché ci-dessous.');
    });

  return (
    <Card title="Forge Lab" icon="🧪">
      <p className="muted">
        Chaque proposition passe par six étapes : copie de travail, application, contrôles, fonctionnalités existantes, résultats, puis{' '}
        <strong>ton autorisation</strong>. Rien du code proposé n’est exécuté sur cet appareil, et rien n’est intégré ici. Une amélioration autorisée
        devient un fichier <code>.patch</code>.{' '}
        {selfProject().lab.canSend ? (
          <>
            Avec <strong>« Envoyer sur GitHub »</strong> (niveau 2), Forge la place sur une branche <code>forge/lab/…</code> : tous les tests tournent sur
            les machines jetables de GitHub, sont comparés avec le départ, et un APK « Forge Lab » est construit. Tu décides ensuite de la fusion, sur GitHub.
          </>
        ) : (
          <>Transmets-le à Claude Code, qui le vérifie et l’envoie sur GitHub, où tu décides de la fusion. L’envoi direct sur GitHub (niveau 2) est disponible dans Forge pour ordinateur.</>
        )}
      </p>
      {items === undefined && <p className="muted">Chargement…</p>}
      {items?.length === 0 && <p className="muted">Aucune proposition. Modifie des fichiers ci-dessous, puis « Proposer ».</p>}
      {message && <p className="notice" role="status">{message}</p>}
      {items?.map(({ change, record }) => (
        <section key={change.id} className="card" aria-label={`Proposition : ${change.title}`}>
          <h3>
            {change.title} {record?.status === 'approved' && <Badge tone="ok">Autorisée</Badge>}
          </h3>
          <p className="muted"><small>Préparée le {date(change.at)}</small></p>
          {record && (
            <ol className="issues" aria-label="Rapport de Forge Lab">
              {record.report.steps.map((s) => (
                <li key={s.n}>
                  <span aria-hidden>{ICON[s.status]}</span> <strong>{s.n}. {s.title}</strong> : {s.summary}
                  {s.details.length > 0 && (
                    <details>
                      <summary>Détails</summary>
                      <ul>
                        {s.details.map((d, i) => (
                          <li key={i}>{d}</li>
                        ))}
                      </ul>
                    </details>
                  )}
                </li>
              ))}
            </ol>
          )}
          {record?.sha256 && (
            <p className="muted"><small>Dernier patch autorisé le {date(record.approvedAt ?? '')} · empreinte <code>{record.sha256.slice(0, 16)}…</code></small></p>
          )}
          <div className="row">
            <button className="btn" disabled={!!busy} onClick={() => void act(change.id, async () => void (await selfProject().lab.trial(change)))}>
              {record ? 'Éprouver à nouveau' : 'Éprouver dans Forge Lab'}
            </button>
            {record?.report.ready && (
              <button className="btn btn-primary" disabled={!!busy} onClick={() => void approve(change)}>
                Autoriser et exporter le .patch
              </button>
            )}
            {record?.status === 'approved' && !record.sent && selfProject().lab.canSend && (
              <button
                className="btn btn-primary"
                disabled={!!busy}
                onClick={() =>
                  void act(change.id, async () => {
                    const out = await selfProject().lab.send(change);
                    setMessage(`Envoyée : demande de fusion n°${out.pr} sur GitHub. Les vérifications démarrent.`);
                  })
                }
              >
                Envoyer sur GitHub
              </button>
            )}
            <button className="btn" disabled={!!busy} onClick={() => void act(change.id, () => selfProject().lab.discard(change))}>
              Abandonner
            </button>
          </div>
          {record?.sent && <Track record={record} />}
          {exported?.id === change.id && (
            <details>
              <summary>Voir le patch (empreinte {exported.sha256.slice(0, 16)}…)</summary>
              <pre className="code" tabIndex={0} aria-label="Contenu du patch">{exported.text}</pre>
            </details>
          )}
        </section>
      ))}
    </Card>
  );
}
