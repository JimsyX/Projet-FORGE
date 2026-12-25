import { gameFileName } from '@eco/engine';
import type { Project } from '@eco/forge';
import { checkSite } from '@eco/site';
import { useMemo, useState } from 'react';
import { Card } from '../../components/ui.tsx';
import { useAsync } from '../../forge.ts';
import { isMobileApp, saveBytes } from '../../platform.ts';
import { href } from '../../router.ts';
import { siteInOnePage, siteZip } from './publish.ts';
import { SiteRemarks } from './SiteRemarks.tsx';
import { currentSite, getPhoto, photosHere } from './store.ts';

const weight = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} Mo` : `${Math.max(1, Math.round(bytes / 1024))} ko`);

type Form = 'page' | 'zip';

/** « 🚀 Publier » un site (15-3a) : une page seule à ouvrir ou envoyer, ou un .zip pour un hébergeur. Sans compte, sans clé. */
export function PublishSite({ project }: { project: Project }) {
  const site = useMemo(() => currentSite(project), [project]);
  const { data: here } = useAsync(() => photosHere(project.id), [project.id, project.version]);
  const [busy, setBusy] = useState<Form>();
  const [note, setNote] = useState<{ ok: boolean; text: string }>();
  const editor = href({ name: 'site', project: project.id });

  if (!site) {
    return (
      <Card title="Publier ton site" icon="🌐">
        <p>Ton site n’a encore rien à publier.</p>
        <a className="btn btn-primary" href={editor}>✏️ Faire le site</a>
      </Card>
    );
  }

  const remarks = here ? checkSite(site, (id) => here.has(id)) : [];
  const stopped = !here || remarks.some((r) => r.level === 'stop');

  const publish = async (form: Form) => {
    setBusy(form);
    setNote(undefined);
    try {
      const find = (id: string) => getPhoto(project.id, id);
      const file =
        form === 'page'
          ? { name: gameFileName(project.name, '.html'), bytes: await siteInOnePage(site, project.name, find), type: 'text/html' }
          : { name: gameFileName(`${project.name} - site`, '.zip'), bytes: await siteZip(site, project.name, find), type: 'application/zip' };
      const saved = await saveBytes(file.name, file.bytes, file.type);
      setNote(
        !saved
          ? { ok: false, text: 'Rien n’a été enregistré (tu as annulé).' }
          : {
              ok: true,
              text: `${file.name} est enregistré (${weight(file.bytes.length)}). ${
                form === 'zip'
                  ? 'Donne-le à ton hébergeur ; s’il refuse un .zip, décompresse-le et donne le dossier. Ton site aura alors une adresse à partager.'
                  : isMobileApp
                    ? 'Envoie-le à quelqu’un, ou ouvre-le sur un ordinateur.'
                    : 'Ouvre-le d’un double clic : c’est ton site, tel que tes visiteurs le verront.'
              }`,
            },
      );
    } catch (e) {
      setNote({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(undefined);
    }
  };

  return (
    <Card title="Publier ton site" icon="🌐" actions={<a className="btn btn-small" href={editor}>✏️ Modifier</a>}>
      <div data-testid="publish-site">
        <div className="publish-choices">
          <div>
            <button className="btn btn-primary" disabled={!!busy || stopped} onClick={() => void publish('zip')} data-testid="publish-site-zip">🗜 Enregistrer pour le mettre en ligne</button>
            <small className="muted">Un .zip à donner à un hébergeur de sites. Netlify Drop, Cloudflare Drop et Vercel Drop, par exemple, mettent un site en ligne par simple dépôt ; ils peuvent demander un compte.</small>
          </div>
          <div>
            <button className="btn" disabled={!!busy || stopped} onClick={() => void publish('page')} data-testid="publish-site-page">🌐 Enregistrer en une seule page</button>
            <small className="muted">Un fichier .html avec tes photos dedans : pour le montrer, ou l’envoyer.</small>
          </div>
        </div>
        {busy && <p className="muted" role="status">Forge écrit la page…</p>}
        {note && (
          <p className={note.ok ? 'status-ok' : 'status-warn'} role={note.ok ? 'status' : 'alert'} data-testid="publish-site-note">
            {note.ok ? '✔ ' : '⚠ '}
            {note.text}
          </p>
        )}
        <h4>Avant de publier</h4>
        {here && <SiteRemarks remarks={remarks} />}
        <p className="muted">
          <small>Le site ne pose aucun cookie, ne contient aucun programme et ne demande rien à d’autres sites. Tout ce que tu y écris sera public, comme ton numéro ou ton adresse. Pour le changer, modifie-le ici, puis remets-le en ligne.</small>
        </p>
      </div>
    </Card>
  );
}
