import { useState } from 'react';
import { Card } from '../components/ui.tsx';
import { isDesktop, isMobileApp, loadDesktop } from '../platform.ts';
import type { PublishedGame } from '../desktop.ts';
import { apkVersionProblem, FirstKey, groups, KeyLine, mb, PublishActions, PublishCard, usePublishing, type AndroidProps } from './PublishKey.tsx';

/**
 * « 🚀 Publier » → « 📦 Application Android » (14h) : la scène devient une application Android à part entière, qui
 * s'installe sur un téléphone et lance le jeu tout de suite. Les clés : voir PublishKey.tsx.
 *
 * Dans un navigateur, rien de tout cela : une page web ne peut pas garder une clé en sécurité.
 */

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
          Les pages web et les programmes d’ordinateur ne sont pas concernés. Règles lues le 23/12/2026 :{' '}
          <a href="https://developer.android.com/developer-verification" target="_blank" rel="noreferrer noopener">
            developer.android.com/developer-verification
          </a>
          .
        </small>
      </p>
    </details>
  );
}

export default function PublishApk(props: AndroidProps) {
  if (isDesktop) return <PublishInApp {...props} />;
  return (
    <Card title="Publier en APK" icon="📦" className="publish-apk" actions={<button className="btn btn-small btn-ghost" onClick={props.onClose}>Fermer</button>}>
      <p data-testid="publish-web">
        La publication en application Android se fait dans l’<strong>application Forge</strong> (ordinateur ou téléphone Android). Ta clé de publication, ta signature d’auteur, y est gardée dans le coffre-fort de l’appareil : une page web ne
        pourrait pas la protéger.
      </p>
      <p className="muted">
        <small>
          {props.web ? 'Ici, tu peux déjà l’enregistrer pour Windows et Linux, ou y jouer sur ton téléphone dans la ludothèque BoréalFX, avec son .zip.' : 'Ici, tu peux publier ton jeu en page web, ou l’exporter en fichier .forgejeu (« 🎮 Exporter le jeu ») pour y jouer dans la ludothèque BoréalFX.'}
        </small>
      </p>
      <AndroidRule />
    </Card>
  );
}

function PublishInApp({ name, version: projectVersion, projectId, makeGame, onClose }: AndroidProps) {
  const publishing = usePublishing();
  const { status, busy, step } = publishing;
  const [version, setVersion] = useState(projectVersion);
  const [done, setDone] = useState<PublishedGame>();

  const publish = () =>
    step('Publication…', async () => {
      const bad = apkVersionProblem(version);
      if (bad) return { ok: false, text: bad };
      const game = await makeGame(version.trim());
      const d = await loadDesktop();
      const out = await d.publishGame('apk', game, { projectId, name, version: version.trim() });
      setDone(out);
      if (!out.saved) return { ok: false, text: 'L’application a été faite, mais pas enregistrée (tu as annulé).' };
      return {
        ok: true,
        text: isMobileApp
          ? `Application enregistrée : ${out.saved} (${mb(out.bytes)}). Pour l’installer, ouvre ce fichier depuis l’application Fichiers du téléphone : Android te demandera d’autoriser l’installation.`
          : `Application enregistrée : ${out.saved} (${mb(out.bytes)}). Copie-la sur ton téléphone Android (câble, clé USB, Drive…) puis ouvre-la pour l’installer.`,
      };
    });

  return (
    <PublishCard title="Publier en APK" icon="📦" publishing={publishing} onClose={onClose} testId="publish-apk">
      {status && !status.exists && <FirstKey publishing={publishing} next="Fais maintenant une copie de secours." />}
      {status?.exists && (
        <>
          <KeyLine label="Clé de publication" owner={status.owner} created={status.created} fingerprint={status.fingerprint}>
            publique, elle identifie tes applications
          </KeyLine>
          <PublishActions
            publishing={publishing}
            version={version}
            onVersion={setVersion}
            hint="Pour mettre à jour une application déjà installée, augmente la version (par exemple 0.1.0 → 0.1.1) : Android refuse de remplacer par une version plus petite."
          >
            <button className="btn btn-primary" disabled={!!busy} onClick={() => void publish()} data-testid="publish-go">
              📦 Publier « {name} » en APK
            </button>
          </PublishActions>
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
    </PublishCard>
  );
}
