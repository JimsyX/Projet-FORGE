import { gameFileName, WEB_PAGE_EXTENSION, webPageZip } from '@eco/engine';
import { useEffect, useRef, useState } from 'react';
import { Card } from '../components/ui.tsx';
import { isMobileApp, saveBytes } from '../platform.ts';
import { webPageOf } from './engine/web-publish.ts';

const mb = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} Mo`;

/** Comment la page est enregistrée : seule, ou dans un ZIP pour un site. */
type Form = 'page' | 'zip';

/**
 * « 🌐 Page web » (14l-1) : le jeu, son moteur et son lecteur dans un seul fichier. Sans clé, sans
 * compte et sans installation ; le même dans un navigateur, sur ordinateur et sur téléphone.
 */
export default function PublishWeb({ name, projectId, makeGame, onClose }: { name: string; projectId: string; makeGame: () => Promise<Uint8Array>; onClose: () => void }) {
  const [busy, setBusy] = useState<Form>();
  const [note, setNote] = useState<{ ok: boolean; text: string }>();
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => void (mounted.current = false);
  }, []);

  const publish = async (form: Form) => {
    setBusy(form);
    setNote(undefined);
    try {
      const page = await webPageOf(await makeGame(), projectId);
      const file = form === 'page' ? { name: gameFileName(name, WEB_PAGE_EXTENSION), bytes: page, type: 'text/html' } : { name: gameFileName(`${name} - site`, '.zip'), bytes: webPageZip(page), type: 'application/zip' };
      const saved = await saveBytes(file.name, file.bytes, file.type);
      if (!mounted.current) return;
      setNote(
        !saved
          ? { ok: false, text: 'Rien n’a été enregistré (tu as annulé).' }
          : {
              ok: true,
              text: `${file.name} est enregistré (${mb(file.bytes.length)}). ${
                form === 'zip'
                  ? 'Sur itch.io, choisis le type de projet « HTML », envoie ce ZIP, puis coche « This file will be played in the browser ».'
                  : isMobileApp
                    ? 'Envoie-le sur un ordinateur pour l’ouvrir d’un double clic.'
                    : 'Sur un ordinateur, ouvre-le d’un double clic : le jeu démarre dans le navigateur.'
              }`,
            },
      );
    } catch (e) {
      if (mounted.current) setNote({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      if (mounted.current) setBusy(undefined);
    }
  };

  return (
    <Card title="Publier en page web" icon="🌐" className="publish-apk" actions={<button className="btn btn-small btn-ghost" onClick={onClose}>Fermer</button>}>
      <div data-testid="publish-page">
        <p>
          Ton jeu tient dans <strong>un seul fichier</strong>. Il s’ouvre dans un navigateur, sur Windows, Linux ou Mac, sans installation et même sans Internet. La partie de chaque joueur reste sur son appareil.
        </p>
        <div className="publish-choices">
          <div>
            <button className="btn btn-primary" disabled={!!busy} onClick={() => void publish('page')} data-testid="publish-page-go">
              🌐 Enregistrer la page
            </button>
            <small className="muted">Pour l’ouvrir sur un ordinateur, ou l’envoyer à quelqu’un.</small>
          </div>
          <div>
            <button className="btn" disabled={!!busy} onClick={() => void publish('zip')} data-testid="publish-page-zip">
              🗜 Enregistrer pour un site
            </button>
            <small className="muted">Un ZIP pour itch.io ou ton propre site : ton jeu se joue alors avec un simple lien.</small>
          </div>
        </div>
        <p className="muted">
          <small>
            Sur un téléphone, une page enregistrée ne s’ouvre pas toujours bien : passe par un site, ou publie une application Android. Comme pour tout jeu web, une personne qui reçoit le fichier peut aussi le copier.
          </small>
        </p>
        {busy && (
          <p className="muted" role="status">
            Le jeu, le moteur et le lecteur sont mis dans une seule page…
          </p>
        )}
        {note && (
          <p className={note.ok ? 'status-ok' : 'status-warn'} role={note.ok ? 'status' : 'alert'} data-testid="publish-page-note">
            {note.ok ? '✔ ' : '⚠ '}
            {note.text}
          </p>
        )}
      </div>
    </Card>
  );
}
