import { useEffect, useRef, useState } from 'react';
import { Card } from '../components/ui.tsx';
import { isMobileApp, saveBytes } from '../platform.ts';
import { desktopAppOf, type DesktopSystem } from './engine/desktop-publish.ts';

const mb = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} Mo`;

const NEXT: Record<DesktopSystem, string> = {
  windows: 'ouvre-le d’un double clic : le jeu démarre dans sa fenêtre. Si Windows affiche un avertissement, lis l’explication plus bas.',
  linux: 'ouvre l’archive, puis lance le jeu qu’elle contient (un mode d’emploi est dedans).',
};

/**
 * Ce que Windows dit d'un programme sans signature payante. Lu chez Microsoft le 23/12/2026 (à relire
 * avant de changer ces phrases) :
 * https://support.microsoft.com/windows/security/threat-malware-protection/smart-app-control-frequently-asked-questions
 * https://learn.microsoft.com/windows/apps/package-and-deploy/code-signing-options
 */
function WindowsRule() {
  return (
    <details className="publish-rule" data-testid="publish-windows-rule">
      <summary>🛡️ Windows peut afficher un avertissement</summary>
      <p>
        Windows se méfie des programmes <strong>sans signature payante</strong>, comme ceux que tu fais ici. Ce n’est pas un virus : il ne connaît pas encore ton jeu.
      </p>
      <ul>
        <li>
          <strong>« Windows a protégé votre ordinateur » :</strong> le joueur clique sur « Informations complémentaires », puis sur « Exécuter quand même ».
        </li>
        <li>
          <strong>Sur certains Windows 11, le jeu est bloqué</strong> par le « contrôle intelligent des applications ». Il n’y a pas d’exception possible pour un seul programme. Donne alors la page web du jeu.
        </li>
      </ul>
      <p className="muted">
        <small>
          Une signature reconnue par Microsoft coûte environ 10 $ par mois (États-Unis et Canada pour une personne seule), et l’avertissement ne disparaît qu’avec le temps. Rien ne presse : attends d’avoir des joueurs. Règles lues le 23/12/2026 :{' '}
          <a href="https://learn.microsoft.com/windows/apps/package-and-deploy/code-signing-options" target="_blank" rel="noreferrer noopener">
            learn.microsoft.com
          </a>
          .
        </small>
      </p>
    </details>
  );
}

/**
 * « 🖥️ Windows et Linux » (14l-2) : le jeu devient une application, avec son nom, son icône et sa
 * fenêtre. Sans clé, sans compte et sans outil : le même dans un navigateur, sur ordinateur et sur téléphone.
 */
export default function PublishDesktop({ projectId, makeGame, onClose }: { projectId: string; makeGame: () => Promise<Uint8Array>; onClose: () => void }) {
  const [busy, setBusy] = useState<DesktopSystem>();
  const [note, setNote] = useState<{ ok: boolean; text: string }>();
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => void (mounted.current = false);
  }, []);

  const publish = async (system: DesktopSystem) => {
    setBusy(system);
    setNote(undefined);
    try {
      const app = await desktopAppOf(await makeGame(), projectId, system);
      const saved = await saveBytes(app.name, app.bytes);
      if (!mounted.current) return;
      const where = isMobileApp ? 'Envoie-le sur l’ordinateur, puis ' : 'Sur l’ordinateur, ';
      setNote(saved ? { ok: true, text: `${app.name} est enregistré (${mb(app.bytes.length)}). ${where}${NEXT[system]}` } : { ok: false, text: 'Rien n’a été enregistré (tu as annulé).' });
    } catch (e) {
      if (mounted.current) setNote({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      if (mounted.current) setBusy(undefined);
    }
  };

  return (
    <Card title="Publier pour Windows et Linux" icon="🖥️" className="publish-apk" actions={<button className="btn btn-small btn-ghost" onClick={onClose}>Fermer</button>}>
      <div data-testid="publish-desktop">
        <p>
          Ton jeu devient une <strong>application</strong>, avec son nom, son image et sa propre fenêtre. Il se joue sans Internet, et la partie de chaque joueur reste sur son ordinateur.
        </p>
        <div className="publish-choices">
          <div>
            <button className="btn btn-primary" disabled={!!busy} onClick={() => void publish('windows')} data-testid="publish-windows">
              🪟 Enregistrer pour Windows
            </button>
            <small className="muted">Un seul fichier .exe, sans rien à installer. Windows 10 ou 11.</small>
          </div>
          <div>
            <button className="btn" disabled={!!busy} onClick={() => void publish('linux')} data-testid="publish-linux">
              🐧 Enregistrer pour Linux
            </button>
            <small className="muted">Une archive à ouvrir, avec le jeu et son mode d’emploi. Ordinateurs 64 bits (Intel ou AMD).</small>
          </div>
        </div>
        {busy && (
          <p className="muted" role="status">
            Le jeu, son moteur et son lecteur sont mis dans une application…
          </p>
        )}
        {note && (
          <p className={note.ok ? 'status-ok' : 'status-warn'} role={note.ok ? 'status' : 'alert'} data-testid="publish-desktop-note">
            {note.ok ? '✔ ' : '⚠ '}
            {note.text}
          </p>
        )}
        <WindowsRule />
      </div>
    </Card>
  );
}
