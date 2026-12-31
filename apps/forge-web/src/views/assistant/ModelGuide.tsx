import { engineAddress, LOCAL_ENGINES, PROPOSED_MODELS, type ProposedModel } from '@eco/ai-hub';
import { GateRefusedError } from '@eco/core';
import { useState } from 'react';
import { installModel, useChat } from '../../chat.ts';
import { isAndroidApp, isDesktop } from '../../platform.ts';
import { PhoneGuide } from './Phone.tsx';

const go = (n: number) => `${n.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} Go`;

/** Téléphone ou tablette. L'IA y fonctionne dans Forge pour Android ; pas dans un navigateur, ni sur iPhone. */
export const isPhone = typeof navigator !== 'undefined' && /Android|iPhone|iPad/i.test(navigator.userAgent);

/** Une page ouverte depuis Internet ne peut pas joindre un moteur de cet appareil : Ollama le refuse. */
const fromInternet = !isDesktop && typeof location !== 'undefined' && !['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);

/** Comment avoir une IA ici : dit ce qui manque, ce que ça pèse, et ne télécharge rien sans accord. */
export function ModelGuide({ engine, onCheck }: { engine: boolean; onCheck: () => void }) {
  if (isAndroidApp) return <PhoneGuide />;
  if (isPhone) {
    return (
      <p>
        Sur un téléphone, l’IA fonctionne dans l’application Forge pour Android, pas dans un navigateur. Ici, Forge répond sans IA aux
        questions proposées ci-dessous.
      </p>
    );
  }
  if (engine) {
    return (
      <>
        <p>Ollama est prêt sur cet ordinateur. Il manque un modèle, c’est lui qui répond. Une fois téléchargé, il fonctionne sans Internet.</p>
        <ProposedModels installed={[]} />
      </>
    );
  }
  return (
    <>
      <p>L’IA de Forge fonctionne sur ton ordinateur, sans compte ni abonnement. Il lui faut un moteur gratuit, Ollama :</p>
      <ol className="chat-steps">
        <li>
          Installe Ollama depuis <a href="https://ollama.com/download" target="_blank" rel="noreferrer noopener">ollama.com</a>, puis ouvre-le.
        </li>
        <li>Reviens ici : Forge te proposera un modèle, avec sa taille, avant de télécharger.</li>
      </ol>
      {fromInternet && <p className="muted">Cette page vient d’Internet : elle ne peut pas joindre l’IA de ton ordinateur. Fais-le dans l’application Forge installée.</p>}
      <button className="btn btn-small" onClick={onCheck}>Vérifier à nouveau</button>
      <OtherEngines />
    </>
  );
}

/** D'autres IA locales : des liens vers leur site, et comment Forge les joint. Rien n'est installé à ta place. */
export function OtherEngines() {
  return (
    <details className="engines">
      <summary>Autres IA locales</summary>
      <ul className="models" aria-label="IA locales">
        {LOCAL_ENGINES.map((e) => {
          const address = engineAddress(e);
          return (
            <li key={e.id}>
              <div>
                <strong>{e.name}</strong> <span className="muted">· {e.licence}</span>
                <p className="muted">{e.hint}</p>
                {e.link === 'native' && <p className="muted">Forge le détecte tout seul.</p>}
                {address && <p className="muted">Pour l’utiliser dans Forge : lance son serveur local, puis démarre Forge avec <code>FORGE_LLAMACPP_URL={address}</code>.</p>}
                {e.link === 'app' && <p className="muted">Application à part : elle ne se branche pas sur Forge.</p>}
              </div>
              <a className="btn btn-small" href={e.url} target="_blank" rel="noreferrer noopener">Site de {e.name}</a>
            </li>
          );
        })}
      </ul>
    </details>
  );
}

interface ProposedModelsProps {
  installed: readonly string[];
  /** Défaut : ceux d'Ollama. */
  models?: readonly ProposedModel[];
  /** Octets déjà reçus : un téléchargement coupé reprend où il en était. */
  received?: Readonly<Record<string, number>>;
}

/** Les modèles que Forge propose et qui ne sont pas encore là. */
export function ProposedModels({ installed, models = PROPOSED_MODELS, received = {} }: ProposedModelsProps) {
  const { download } = useChat();
  const [error, setError] = useState<string>();
  const missing = models.filter((m) => !installed.includes(m.name));
  if (!missing.length) return null;

  const install = async (name: string) => {
    setError(undefined);
    try {
      await installModel(name);
    } catch (e) {
      setError(e instanceof GateRefusedError ? 'Refusé : rien n’a été téléchargé.' : e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <>
      <ul className="models" aria-label="Modèles proposés">
        {missing.map((m) => (
          <li key={m.name}>
            <div>
              <strong>{m.label}</strong>
              <p className="muted">{m.hint}</p>
              <p className="muted">
                Téléchargement : {go(m.sizeGb)} · mémoire utilisée : {go(m.memoryGb)} · licence {m.licence}, usage commercial permis
              </p>
            </div>
            {download?.model === m.name ? (
              <div className="models-progress">
                <progress max={download.total || 1} value={download.done} aria-label={`Téléchargement de ${m.label}`} />
                <span className="muted">{download.total ? `${Math.floor((download.done / download.total) * 100)} %` : 'Préparation…'}</span>
                <button className="btn btn-small" onClick={download.stop}>Annuler</button>
              </div>
            ) : (
              <button className="btn" disabled={!!download} onClick={() => void install(m.name)}>
                {received[m.name] ? `Reprendre (${go(received[m.name]! / 1e9)} sur ${go(m.sizeGb)})` : `Télécharger (${go(m.sizeGb)})`}
              </button>
            )}
          </li>
        ))}
      </ul>
      {error && <p className="error" role="alert">{error}</p>}
    </>
  );
}
