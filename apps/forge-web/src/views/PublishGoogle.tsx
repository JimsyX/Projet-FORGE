import { useState } from 'react';
import { Card } from '../components/ui.tsx';
import { isDesktop, isMobileApp, loadDesktop } from '../platform.ts';
import type { PublishedGame } from '../desktop.ts';
import { androidIcon, apkVersionProblem, CreateOrRestore, FirstKey, groups, KeyLine, mb, PublishActions, PublishCard, usePublishing, type Publishing } from './PublishKey.tsx';

/**
 * « 🚀 Publier » → « ▶️ Google Play » (14l-3) : le fichier (AAB) que Google demande pour son magasin.
 *
 * - Google demande une clé d'une autre sorte que celle des APK : elle est créée seulement si tu le
 *   demandes, rangée au même endroit, et jointe à la copie de secours (voir PublishKey.tsx).
 * - Forge fait et vérifie le fichier sur l'appareil. Il n'envoie jamais rien à Google : c'est toi qui le
 *   déposes, avec ton compte.
 */

interface Props {
  name: string;
  version: string;
  projectId: string;
  makeGame: (version: string) => Promise<Uint8Array>;
  onClose: () => void;
}

const Link = ({ href, children }: { href: string; children: string }) => (
  <a href={href} target="_blank" rel="noreferrer noopener">
    {children}
  </a>
);

/**
 * Ce que Google demande, en clair. D'après les extraits de son aide officielle trouvés par recherche le
 * 23/12/2026 (à relire avant de changer ces phrases) :
 * https://support.google.com/googleplay/android-developer/answer/6112435 (compte et prix), …/14151465
 * (testeurs : comptes personnels créés après le 13/11/2023) et …/9842756 (clé d'envoi).
 */
function GoogleRule({ fingerprint }: { fingerprint?: string | undefined }) {
  return (
    <details className="publish-rule" data-testid="publish-google-rule">
      <summary>💳 Ce que Google demande : un compte à 25 $, une seule fois</summary>
      <ul>
        <li>
          <strong>Le prix :</strong> 25 $ (américains), une seule fois, pour ton compte. Ni par mois, ni par année, ni par jeu. Une carte prépayée n’est pas acceptée.
        </li>
        <li>
          <strong>Ton identité :</strong> Google la vérifie avant de te laisser publier. Si elle ne peut pas l’être, il ne rembourse pas.
        </li>
        <li>
          <strong>Des testeurs :</strong> un compte personnel récent doit d’abord faire essayer le jeu par 12 personnes, inscrites pendant 14 jours de suite.
        </li>
      </ul>
      <p>
        <strong>Sans rien payer</strong>, tu peux donner ton jeu en page web (sur ton site ou sur itch.io), pour Windows et Linux, ou en application Android : ce sont les autres choix, juste au-dessus.
      </p>
      {fingerprint && (
        <p>
          Empreinte complète de ta clé Google Play, la même que dans la Play Console : <code className="publish-fingerprint">{groups(fingerprint)}</code>
        </p>
      )}
      <p className="muted">
        <small>
          D’après l’aide officielle de Google, le 23/12/2026 : <Link href="https://support.google.com/googleplay/android-developer/answer/6112435">compte et prix</Link>,{' '}
          <Link href="https://support.google.com/googleplay/android-developer/answer/14151465">testeurs</Link>.
        </small>
      </p>
    </details>
  );
}

export default function PublishGoogle(props: Props) {
  if (isDesktop) return <PublishInApp {...props} />;
  return (
    <Card title="Publier sur Google Play" icon="▶️" className="publish-apk" actions={<button className="btn btn-small btn-ghost" onClick={props.onClose}>Fermer</button>}>
      <p data-testid="publish-google-web">
        Le fichier pour Google Play se fait dans l’<strong>application Forge</strong> (ordinateur ou téléphone Android) : tes clés d’auteur y sont gardées dans le coffre-fort de l’appareil. Une page web ne pourrait pas les protéger.
      </p>
      <GoogleRule />
    </Card>
  );
}

/** La deuxième clé, celle que Google demande. */
function GoogleKey({ publishing }: { publishing: Publishing }) {
  const { busy, step, setStatus } = publishing;
  const create = () =>
    step('Création de ta clé Google Play… (quelques secondes sur un petit téléphone)', async () => {
      const d = await loadDesktop();
      setStatus(await d.publishGoogleKeyCreate());
      return { ok: true, text: 'Ta clé Google Play est créée et rangée dans le coffre-fort de cet appareil. Refais maintenant ta copie de secours : la nouvelle contiendra tes deux clés.' };
    });
  return (
    <>
      <p>
        Google Play demande une <strong>deuxième clé</strong>, d’une autre sorte que celle de tes APK. Elle prouve à Google que le fichier vient bien de toi. Elle est rangée dans le même coffre-fort, et jamais affichée.
      </p>
      <CreateOrRestore publishing={publishing} label="Clé Google Play">
        <button className="btn btn-primary" disabled={!!busy} onClick={() => void create()} data-testid="publish-google-create">
          🔑 Créer ma clé Google Play
        </button>
      </CreateOrRestore>
    </>
  );
}

function PublishInApp({ name, version: projectVersion, projectId, makeGame, onClose }: Props) {
  const publishing = usePublishing();
  const { status, busy, step } = publishing;
  const [version, setVersion] = useState(projectVersion);
  const [done, setDone] = useState<PublishedGame>();

  const publish = () =>
    step('Préparation du fichier…', async () => {
      const bad = apkVersionProblem(version);
      if (bad) return { ok: false, text: bad };
      const game = await makeGame(version.trim());
      const d = await loadDesktop();
      const out = await d.publishGame('google', { game, icon: await androidIcon(game) }, { projectId, name, version: version.trim() });
      setDone(out);
      if (!out.saved) return { ok: false, text: 'Le fichier a été fait, mais pas enregistré (tu as annulé).' };
      const where = isMobileApp ? 'Envoie-le sur un ordinateur, plus pratique pour la Play Console de Google.' : 'Dépose-le dans la Play Console de Google, avec ton compte.';
      return { ok: true, text: `Fichier Google Play enregistré : ${out.saved} (${mb(out.bytes)}). Rien n’a été envoyé à Google. ${where}` };
    });

  return (
    <PublishCard title="Publier sur Google Play" icon="▶️" publishing={publishing} onClose={onClose} testId="publish-google">
      {status && !status.exists && <FirstKey publishing={publishing} next="Il reste à créer celle que Google demande ; la copie de secours prendra les deux." />}
      {status?.exists && !status.google && <GoogleKey publishing={publishing} />}
      {status?.exists && status.google && (
        <>
          <KeyLine label="Clé Google Play" owner={status.owner} created={status.google.created} fingerprint={status.google.fingerprint}>
            publique, la Play Console montre la même
          </KeyLine>
          <PublishActions
            publishing={publishing}
            version={version}
            onVersion={setVersion}
            hint="Augmente la version à chaque envoi (par exemple 0.1.0 → 0.1.1) : Google Play refuse deux fois le même numéro."
          >
            <button className="btn btn-primary" disabled={!!busy} onClick={() => void publish()} data-testid="publish-google-go">
              ▶️ Préparer « {name} » pour Google Play
            </button>
          </PublishActions>
          {done && (
            <p className="muted" data-testid="publish-google-done">
              <small>
                Identifiant Google Play : <code>{done.appId}</code> (définitif une fois le jeu en ligne) · version {version.trim()} (n° {done.versionCode}) · empreinte du fichier <code>{done.sha256.slice(0, 16)}…</code>
              </small>
            </p>
          )}
          <p className="muted">
            <small>Ce fichier ne s’ouvre pas sur un téléphone : Google en fait l’application que les joueurs installent. Elle est séparée de ton APK ; un joueur qui a les deux a deux jeux, avec chacun sa partie.</small>
          </p>
        </>
      )}
      <GoogleRule fingerprint={status?.google?.fingerprint} />
    </PublishCard>
  );
}
