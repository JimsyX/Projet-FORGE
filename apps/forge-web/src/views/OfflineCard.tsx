import { useState, useSyncExternalStore } from 'react';
import { Badge, Card } from '../components/ui.tsx';
import { keepEverything, lookForUpdate, offlineState, onOffline } from '../offline/index.ts';

/** Forge dans un navigateur : l'ouvrir sans connexion, et prendre la dernière version. Absent de l'application installée. */
export default function OfflineCard() {
  const state = useSyncExternalStore(onOffline, offlineState, () => 'none' as const);
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState<{ ok: boolean; text: string }>();
  if (state === 'none') return null;

  const run = async (label: string, work: () => Promise<string>) => {
    setBusy(label);
    setNote(undefined);
    try {
      setNote({ ok: true, text: await work() });
    } catch (e) {
      setNote({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy('');
    }
  };
  return (
    <Card title="Forge dans ce navigateur" icon="📴">
      <p>
        Forge s’ouvre aussi sans connexion, avec ce que tu as déjà utilisé.{' '}
        {state === 'preparing' ? <Badge tone="info">préparation…</Badge> : <Badge tone="ok">prêt hors connexion</Badge>}
      </p>
      {state === 'fresh' && (
        <p className="status-ok" role="status" data-testid="offline-fresh">
          Une nouvelle version de Forge est là. <button className="btn btn-small btn-primary" onClick={() => location.reload()}>Recharger la page</button>
        </p>
      )}
      <div className="row">
        <button
          className="btn"
          disabled={!!busy || state === 'preparing'}
          onClick={() => void run('Recherche d’une nouvelle version…', async () => ((await lookForUpdate()) ? 'Une nouvelle version est prête : recharge la page.' : 'Forge est à jour.'))}
          data-testid="offline-check"
        >
          Chercher une mise à jour
        </button>
        <button
          className="btn"
          disabled={!!busy || state === 'preparing'}
          onClick={() => void run('Téléchargement…', () => keepEverything((done, total) => setBusy(`Téléchargement : ${done} / ${total} fichiers`)).then(() => 'Tout Forge est gardé sur cet appareil.'))}
          data-testid="offline-keep"
        >
          Tout garder hors connexion
        </button>
      </div>
      {busy && <p className="muted" role="status">{busy}</p>}
      {note && <p className={note.ok ? 'status-ok' : 'status-warn'} role={note.ok ? 'status' : 'alert'} data-testid="offline-note">{note.ok ? '✔ ' : '⚠ '}{note.text}</p>}
    </Card>
  );
}
