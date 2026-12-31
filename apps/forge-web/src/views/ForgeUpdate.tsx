import { GateRefusedError } from '@eco/core';
import { useState } from 'react';
import { BUILD_COMMIT } from '../build-info.ts';
import { Badge, Card } from '../components/ui.tsx';
import { localUserGate } from '../control.ts';
import { isDesktop, loadDesktop, saveBytes } from '../platform.ts';
import { FORGE_RELEASES, FORGE_REPO, isNewer, MANIFEST_FILE, matchesManifest, parseManifest, systemOf, type ForgeManifest } from '../self-update.ts';
import OfflineCard from './OfflineCard.tsx';
import { weight } from './webgame/about.ts';

const INSTALL = {
  ubuntu: 'Ouvre un terminal, puis : sudo apt install ./forge-ubuntu.deb (dans le dossier où tu l’as enregistré). Tes créations sont gardées.',
  android: 'Ouvre le fichier enregistré pour l’installer (autorise l’installation depuis Forge si Android le demande). Tes créations sont gardées.',
} as const;

/**
 * Mettre à jour Forge lui-même, sans passer par GitHub : la fiche publiée avec chaque installateur dit quelle version
 * est la dernière acceptée (branche principale au vert) ; l'installateur n'est gardé que s'il correspond à la fiche.
 * Chaque lecture demande ton accord « net.download » ; rien n'est installé sans toi.
 */
export default function ForgeUpdate() {
  const system = typeof navigator === 'undefined' ? null : systemOf(navigator.userAgent);
  const [manifest, setManifest] = useState<ForgeManifest>();
  const [busy, setBusy] = useState<string>();
  const [note, setNote] = useState<{ ok: boolean; text: string }>();
  if (!isDesktop) return <OfflineCard />;
  if (!system) return null;

  /** Lit un fichier de la publication, avec ton accord pour ce dépôt. */
  const read = async (file: string, reason: string) => {
    const desktop = await loadDesktop();
    const token = await localUserGate.authorize({ kind: 'net.download', target: `github.com/${FORGE_REPO}`, reason, consumeLater: true });
    if (typeof token !== 'string') throw new Error('Autorisation manquante.');
    const latest = await desktop.gameUpdateLook(token, { github: FORGE_REPO, tag: FORGE_RELEASES[system].tag, file });
    if (latest.state === 'closed') throw new Error('La publication de Forge n’est pas visible : réessaie plus tard.');
    return { latest, desktop };
  };

  const run = async (label: string, work: () => Promise<void>) => {
    setBusy(label);
    setNote(undefined);
    try {
      await work();
    } catch (e) {
      setNote({ ok: false, text: e instanceof GateRefusedError ? 'Refusé : rien n’a été téléchargé.' : e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(undefined);
    }
  };

  const check = () =>
    run('Recherche d’une nouvelle version…', async () => {
      const { desktop } = await read(MANIFEST_FILE, 'Chercher une mise à jour de Forge');
      const found = parseManifest(await (await desktop.gameUpdateGet()).text());
      if (found.system !== system) throw new Error('La fiche reçue est celle d’un autre système : rien n’est pris.');
      setManifest(found);
      setNote(isNewer(found, BUILD_COMMIT) ? undefined : { ok: true, text: 'Forge est à jour.' });
    });

  const download = (m: ForgeManifest) =>
    run(`Téléchargement (${weight(m.bytes)})…`, async () => {
      const { latest, desktop } = await read(m.file, `Télécharger Forge ${m.version}`);
      if (!matchesManifest(m, { digest: latest.digest, bytes: latest.bytes })) throw new Error('L’installateur publié ne correspond pas à la fiche : rien n’est pris.');
      const bytes = new Uint8Array(await (await desktop.gameUpdateGet()).arrayBuffer());
      const saved = await saveBytes(m.file, bytes);
      setNote(saved ? { ok: true, text: `Forge ${m.version} est enregistré et vérifié. ${INSTALL[system]}` } : { ok: false, text: 'Enregistrement annulé : rien n’a changé.' });
    });

  const fresh = manifest && isNewer(manifest, BUILD_COMMIT);
  return (
    <Card title="Forge" icon="⬆️">
      <p>Cherche la dernière version de Forge sans ouvrir GitHub. Elle n’est proposée que si la branche principale est au vert.</p>
      <div className="row">
        <button className="btn" disabled={!!busy} onClick={() => void check()} data-testid="forge-update-check">Chercher une mise à jour</button>
        {fresh && (
          <button className="btn btn-primary" disabled={!!busy} onClick={() => void download(manifest)} data-testid="forge-update-download">
            Télécharger Forge {manifest.version} ({weight(manifest.bytes)})
          </button>
        )}
        {fresh && <Badge tone="ok">v{manifest.version}</Badge>}
      </div>
      {busy && <p className="muted" role="status">{busy}</p>}
      {note && <p className={note.ok ? 'status-ok' : 'status-warn'} role={note.ok ? 'status' : 'alert'} data-testid="forge-update-note">{note.ok ? '✔ ' : '⚠ '}{note.text}</p>}
    </Card>
  );
}
