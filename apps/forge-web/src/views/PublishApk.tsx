import { useEffect, useRef, useState } from 'react';
import { Card } from '../components/ui.tsx';
import { isDesktop, isMobileApp, loadDesktop } from '../platform.ts';
import type { PublishedApk, PublishKeyStatus } from '../desktop.ts';

/**
 * « 🚀 Publier » → « 📦 Application Android » (14h) : la scène devient une application Android à part entière, qui
 * s'installe sur un téléphone et lance le jeu tout de suite.
 *
 * - La clé de publication (la signature de l'auteur) est créée sur l'appareil quand tu le demandes,
 *   rangée dans son coffre-fort, et jamais montrée : la page ne voit que son auteur et son empreinte.
 * - Chaque étape (créer la clé, en faire une copie, la reprendre, publier) ouvre une fenêtre du
 *   système : permission « app.publish », toi seulement, jamais une IA.
 * - Dans un navigateur, rien de tout cela : une page web ne peut pas garder une clé en sécurité.
 */

const VERSION = /^(\d{1,4})\.(\d{1,3})\.(\d{1,3})$/;
const MIN_PASSWORD = 10;
const MAX_OWNER = 64;

/** Même règle que le backend (`forge_apk::version_code`) : x.y.z, y et z de 0 à 999, x de 0 à 2000. */
export function apkVersionProblem(version: string): string | undefined {
  const m = VERSION.exec(version.trim());
  if (!m || Number(m[1]) > 2000) return 'La version s’écrit x.y.z, par exemple 0.1.0 (trois nombres ; les deux derniers de 0 à 999).';
  return undefined;
}

/** « 3b73b50d… » → « 3B:73:B5:0D … » : l'empreinte, plus facile à comparer à l'œil. */
const groups = (hex: string) => (hex.toUpperCase().match(/.{1,2}/g) ?? []).join(':');
const mb = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} Mo`;
const when = (seconds: number | null) => (seconds ? new Date(seconds * 1000).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }) : '');
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

type Note = { ok: boolean; text: string };

/**
 * La vérification des développeurs Android (14l-1), en clair. Lu dans les pages officielles de Google
 * le 23/12/2026 : https://developer.android.com/developer-verification (et sa FAQ). Google ajoute des
 * pays petit à petit : à relire avant de changer ces phrases.
 */
function AndroidRule({ fingerprint }: { fingerprint?: string | null }) {
  return (
    <details className="publish-rule" data-testid="publish-rule">
      <summary>📢 Android change ses règles en 2027</summary>
      <p>
        Google veut savoir qui fait les applications installées <strong>hors de son magasin</strong>. C’est commencé au Brésil, en Indonésie, à Singapour et en Thaïlande, et prévu dans le reste du monde à partir de 2027. Là où la règle s’applique, il y a
        trois chemins :
      </p>
      <ul>
        <li>
          <strong>Sans compte :</strong> chaque joueur fait une fois un réglage spécial d’Android, avec un jour d’attente, puis accepte un avertissement.
        </li>
        <li>
          <strong>Compte gratuit chez Google :</strong> 50 appareils au plus, pour partager sans but commercial.
        </li>
        <li>
          <strong>Compte complet :</strong> 25 $ une seule fois, avec une pièce d’identité. Un compte Google Play convient aussi.
        </li>
      </ul>
      <p>
        Pour les deux comptes, Google demande l’identifiant de l’application (affiché ici après la publication) et la preuve de ta clé.
        {fingerprint && (
          <>
            {' '}
            Empreinte complète de ta clé, sans danger à partager : <code className="publish-fingerprint">{groups(fingerprint)}</code>
          </>
        )}
      </p>
      <p className="muted">
        <small>
          La page web n’est pas concernée. Règles lues le 23/12/2026 :{' '}
          <a href="https://developer.android.com/developer-verification" target="_blank" rel="noreferrer noopener">
            developer.android.com/developer-verification
          </a>
          .
        </small>
      </p>
    </details>
  );
}

export default function PublishApk({ name, version, projectId, makeGame, onClose }: { name: string; version: string; projectId: string; makeGame: (version: string) => Promise<Uint8Array>; onClose: () => void }) {
  if (!isDesktop) {
    return (
      <Card title="Publier en APK" icon="📦" className="publish-apk" actions={<button className="btn btn-small btn-ghost" onClick={onClose}>Fermer</button>}>
        <p data-testid="publish-web">
          La publication en application Android se fait dans l’<strong>application Forge</strong> (ordinateur ou téléphone Android). Ta clé de publication, ta signature d’auteur, y est gardée dans le coffre-fort de l’appareil : une page web ne
          pourrait pas la protéger.
        </p>
        <p className="muted">
          <small>Ici, tu peux publier ton jeu en page web, ou l’exporter en fichier .forgejeu (« 🎮 Exporter le jeu ») pour y jouer dans Boreal.</small>
        </p>
        <AndroidRule />
      </Card>
    );
  }
  return <PublishInApp name={name} version={version} projectId={projectId} makeGame={makeGame} onClose={onClose} />;
}

function PublishInApp({ name, version: projectVersion, projectId, makeGame, onClose }: { name: string; version: string; projectId: string; makeGame: (version: string) => Promise<Uint8Array>; onClose: () => void }) {
  const [status, setStatus] = useState<PublishKeyStatus>();
  const [busy, setBusy] = useState<string>();
  const [note, setNote] = useState<Note>();
  const [mode, setMode] = useState<'create' | 'restore'>('create');
  const [owner, setOwner] = useState('');
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [backupOpen, setBackupOpen] = useState(false);
  const [restoreFile, setRestoreFile] = useState<File>();
  const [version, setVersion] = useState(projectVersion);
  const [done, setDone] = useState<PublishedApk>();
  const fileInput = useRef<HTMLInputElement>(null);
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );

  useEffect(() => {
    void loadDesktop()
      .then((d) => d.publishKeyStatus())
      .then((s) => mounted.current && setStatus(s))
      .catch((e) => mounted.current && setNote({ ok: false, text: `La clé de publication n’a pas pu être lue : ${message(e)}` }));
  }, []);

  /** Lance une étape ; un refus (ou ta réponse « non » dans la fenêtre) devient un message clair. */
  const step = async (what: string, run: () => Promise<Note | undefined>) => {
    setBusy(what);
    setNote(undefined);
    try {
      const out = await run();
      if (mounted.current && out) setNote(out);
    } catch (e) {
      if (mounted.current) setNote({ ok: false, text: message(e) });
    } finally {
      if (mounted.current) setBusy(undefined);
    }
  };

  const forget = () => {
    setPassword('');
    setAgain('');
  };

  const create = () =>
    step('Création de ta clé…', async () => {
      const d = await loadDesktop();
      const s = await d.publishKeyCreate(owner.trim());
      setStatus(s);
      return { ok: true, text: 'Ta clé de publication est créée et rangée dans le coffre-fort de cet appareil. Fais maintenant une copie de secours.' };
    });

  const restore = () =>
    step('Reprise de ta clé…', async () => {
      if (!restoreFile) return { ok: false, text: 'Choisis d’abord ta copie de secours (fichier .forgecle).' };
      const d = await loadDesktop();
      const s = await d.publishKeyRestore(new Uint8Array(await restoreFile.arrayBuffer()), password);
      forget();
      setStatus(s);
      return { ok: true, text: `La clé de ${s.owner ?? 'son auteur'} est de retour sur cet appareil : tes jeux déjà publiés pourront être mis à jour.` };
    });

  const backup = () =>
    step('Copie de secours…', async () => {
      if (password !== again) return { ok: false, text: 'Les deux mots de passe ne sont pas les mêmes.' };
      const d = await loadDesktop();
      const saved = await d.publishKeyBackup(password);
      forget();
      if (!saved) return { ok: false, text: 'Copie de secours non enregistrée (tu as annulé).' };
      setBackupOpen(false);
      return { ok: true, text: `Copie de secours enregistrée : ${saved}. Garde-la hors de cet appareil (clé USB, autre ordinateur), et n’oublie pas son mot de passe : personne ne peut le retrouver.` };
    });

  const publish = () =>
    step('Publication…', async () => {
      const bad = apkVersionProblem(version);
      if (bad) return { ok: false, text: bad };
      const game = await makeGame(version.trim());
      const d = await loadDesktop();
      const out = await d.publishApk(game, { projectId, name, version: version.trim() });
      setDone(out);
      if (!out.saved) return { ok: false, text: 'L’application a été faite, mais pas enregistrée (tu as annulé).' };
      return {
        ok: true,
        text: isMobileApp
          ? `Application enregistrée : ${out.saved} (${mb(out.bytes)}). Pour l’installer, ouvre ce fichier depuis l’application Fichiers du téléphone : Android te demandera d’autoriser l’installation.`
          : `Application enregistrée : ${out.saved} (${mb(out.bytes)}). Copie-la sur ton téléphone Android (câble, clé USB, Drive…) puis ouvre-la pour l’installer.`,
      };
    });

  const ownerOk = owner.trim().length > 0 && owner.trim().length <= MAX_OWNER;
  const passwordOk = password.length >= MIN_PASSWORD;

  return (
    <Card title="Publier en APK" icon="📦" className="publish-apk" actions={<button className="btn btn-small btn-ghost" onClick={onClose}>Fermer</button>}>
      <div data-testid="publish-apk">
        {!status && !note && <p className="muted">Lecture de ta clé de publication…</p>}

        {status && !status.exists && (
          <>
            <p>
              Pour publier, Forge a besoin de ta <strong>clé de publication</strong> : c’est ta signature d’auteur. Android s’en sert pour savoir que chaque nouvelle version de ton jeu vient bien de toi. Elle est créée sur cet appareil, rangée
              dans son coffre-fort, et jamais affichée.
            </p>
            <div className="row" role="tablist" aria-label="Clé de publication">
              <button className={mode === 'create' ? 'btn btn-small btn-primary' : 'btn btn-small'} role="tab" aria-selected={mode === 'create'} onClick={() => setMode('create')}>
                Créer ma clé
              </button>
              <button className={mode === 'restore' ? 'btn btn-small btn-primary' : 'btn btn-small'} role="tab" aria-selected={mode === 'restore'} onClick={() => setMode('restore')}>
                J’ai déjà une clé (copie de secours)
              </button>
            </div>
            {mode === 'create' ? (
              <>
                <label className="field">
                  <span>Ton nom d’auteur (écrit dans la signature de tes applications)</span>
                  <input value={owner} maxLength={MAX_OWNER} onChange={(e) => setOwner(e.target.value)} placeholder="Camille Aurore" data-testid="publish-owner" />
                </label>
                <button className="btn btn-primary" disabled={!ownerOk || !!busy} onClick={() => void create()} data-testid="publish-create">
                  🔑 Créer ma clé de publication
                </button>
              </>
            ) : (
              <>
                <div className="row">
                  <button className="btn btn-small" onClick={() => fileInput.current?.click()}>
                    📂 {restoreFile ? restoreFile.name : 'Choisir le fichier .forgecle'}
                  </button>
                  <input ref={fileInput} type="file" accept=".forgecle" hidden onChange={(e) => setRestoreFile(e.target.files?.[0])} />
                </div>
                <label className="field">
                  <span>Mot de passe de la copie</span>
                  <input type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} />
                </label>
                <button className="btn btn-primary" disabled={!restoreFile || !password || !!busy} onClick={() => void restore()}>
                  Reprendre ma clé
                </button>
              </>
            )}
          </>
        )}

        {status?.exists && (
          <>
            <p data-testid="publish-key">
              🔑 Clé de publication de <strong>{status.owner}</strong>
              {status.created ? `, créée le ${when(status.created)}` : ''}.
              <br />
              <small className="muted">
                Empreinte (publique, elle identifie tes applications) : <code>{groups((status.fingerprint ?? '').slice(0, 16))}…</code>
              </small>
            </p>
            <div className="row">
              <label className="field">
                <span>Version publiée</span>
                <input value={version} onChange={(e) => setVersion(e.target.value)} inputMode="decimal" data-testid="publish-version" />
              </label>
            </div>
            <p className="muted">
              <small>Pour mettre à jour une application déjà installée, augmente la version (par exemple 0.1.0 → 0.1.1) : Android refuse de remplacer par une version plus petite.</small>
            </p>
            <div className="row">
              <button className="btn btn-primary" disabled={!!busy} onClick={() => void publish()} data-testid="publish-go">
                📦 Publier « {name} » en APK
              </button>
              <button className="btn btn-small" disabled={!!busy} onClick={() => setBackupOpen(!backupOpen)} aria-expanded={backupOpen}>
                💾 Copie de secours de ma clé
              </button>
            </div>
            {backupOpen && (
              <div className="publish-backup">
                <p className="muted">
                  <small>
                    La copie est chiffrée par ce mot de passe ({MIN_PASSWORD} caractères au moins). Sans elle, si tu perds cet appareil, tu ne pourras plus mettre à jour tes jeux déjà installés. Personne, pas même Forge, ne peut retrouver
                    le mot de passe.
                  </small>
                </p>
                <label className="field">
                  <span>Mot de passe</span>
                  <input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
                </label>
                <label className="field">
                  <span>Encore une fois</span>
                  <input type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />
                </label>
                <button className="btn" disabled={!passwordOk || !again || !!busy} onClick={() => void backup()}>
                  Enregistrer la copie de secours
                </button>
              </div>
            )}
            {done && (
              <p className="muted" data-testid="publish-done">
                <small>
                  Identifiant Android : <code>{done.appId}</code> · version {version.trim()} (n° {done.versionCode}) · empreinte du fichier <code>{done.sha256.slice(0, 16)}…</code>
                </small>
              </p>
            )}
          </>
        )}

        <AndroidRule fingerprint={status?.fingerprint} />

        {busy && (
          <p className="muted" role="status">
            {busy}
          </p>
        )}
        {note && (
          <p className={note.ok ? 'status-ok' : 'status-warn'} role={note.ok ? 'status' : 'alert'} data-testid="publish-note">
            {note.ok ? '✔ ' : '⚠ '}
            {note.text}
          </p>
        )}
      </div>
    </Card>
  );
}
