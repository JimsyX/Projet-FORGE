import type { AvailableUpdate, UpdateChannel, UpdateTarget } from '@eco/core';
import { useState } from 'react';
import { Badge, Card, Empty } from '../components/ui.tsx';
import { forge, useAsync, useForgeTick } from '../forge.ts';
import ForgeUpdate from './ForgeUpdate.tsx';

const KINDS: { kind: string; title: string; icon: string }[] = [
  { kind: 'module', title: 'Modules', icon: '🧩' },
  { kind: 'tool', title: 'Outils', icon: '🧰' },
  { kind: 'project', title: 'Projets', icon: '🗂️' },
];

export default function Updates() {
  const tick = useForgeTick();
  const update = forge.update();
  const { data: available, reload } = useAsync(() => update.check(), [tick]);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState('');

  /** Exécute une action ; `ok` est le message de succès (ou une fonction du résultat). */
  const run = async <T,>(key: string, fn: () => Promise<T>, ok: string | ((result: T) => string)) => {
    setBusy(key);
    setMessage('');
    try {
      const result = await fn();
      setMessage(typeof ok === 'function' ? ok(result) : ok);
    } catch (e) {
      setMessage(`⚠️ ${(e as Error).message}`);
    } finally {
      setBusy(null);
      reload();
    }
  };

  const byId = new Map<string, AvailableUpdate>((available ?? []).map((u) => [u.target.id, u]));

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Mises à jour</h1>
          <p className="lead">Chaque module, outil et projet a sa propre version. Mets à jour un élément sans toucher aux autres, et reviens en arrière à tout moment.</p>
        </div>
        <button className="btn btn-primary" disabled={!available?.length || !!busy} onClick={() => run('all', () => update.applySafe(), (r) =>
          `${r.applied.length} mise(s) à jour appliquée(s)${r.skipped.length ? ` ; ${r.skipped.length} à valider toi-même (version majeure ou bêta)` : ''}.`,
        )}>
          Tout mettre à jour (sans rupture)
        </button>
      </header>
      {message && <p className="alert alert-info" role="status">{message}</p>}
      <ForgeUpdate />

      {KINDS.map(({ kind, title, icon }) => {
        const targets = update.list(kind);
        return (
          <Card key={kind} title={`${title} (${targets.length})`} icon={icon}>
            {!targets.length ? <Empty>Rien à suivre pour l’instant.</Empty> : (
              <div className="table-scroll">
                <table className="updates">
                  <thead><tr><th>Nom</th><th>Version</th><th>Canal</th><th>Disponible</th><th /></tr></thead>
                  <tbody>
                    {targets.map((t) => <Row key={t.id} target={t} available={byId.get(t.id)} busy={busy} run={run} />)}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        );
      })}
    </div>
  );
}

function Row({ target: t, available: u, busy, run }: { target: UpdateTarget; available?: AvailableUpdate; busy: string | null; run: (k: string, fn: () => Promise<unknown>, ok: string) => Promise<void> }) {
  const update = forge.update();
  const history = update.history(t.id);
  const canRollback = history.some((h) => h.to === t.version && h.action !== 'rollback');
  return (
    <tr>
      <td>
        <strong>{t.name}</strong>
        <small className="muted"> {t.id}</small>
        {u?.release.notes && <small className="why">{u.release.notes}</small>}
      </td>
      <td><Badge tone="accent">v{t.version}</Badge>{t.pinned && ' 📌'}</td>
      <td>
        {t.kind !== 'project' && (
          <select aria-label={`Canal de ${t.name}`} value={t.channel} onChange={(e) => run(t.id, () => update.setChannel(t.id, e.target.value as UpdateChannel), `Canal de ${t.name} : ${e.target.value}`)}>
            <option value="stable">stable</option>
            <option value="beta">bêta</option>
            <option value="dev">dev</option>
          </select>
        )}
      </td>
      <td>{u ? <Badge tone={u.breaking ? 'danger' : 'ok'}>v{u.release.version}{u.breaking ? ' · majeure' : ''}</Badge> : <small className="muted">à jour</small>}</td>
      <td className="actions">
        {u && <button className="btn btn-small btn-primary" disabled={!!busy} onClick={() => run(t.id, () => update.apply(t.id, u.release.version), `${t.name} → v${u.release.version}`)}>Mettre à jour</button>}
        {canRollback && <button className="btn btn-small" disabled={!!busy} onClick={() => run(t.id, () => update.rollback(t.id), `${t.name} : retour à la version précédente`)}>↩</button>}
        {t.kind !== 'project' && <button className="btn btn-small" disabled={!!busy} title={t.pinned ? 'Désépingler' : 'Épingler (bloque les mises à jour)'} onClick={() => run(t.id, () => update.pin(t.id, !t.pinned), t.pinned ? `${t.name} désépinglé` : `${t.name} épinglé`)}>📌</button>}
      </td>
    </tr>
  );
}
