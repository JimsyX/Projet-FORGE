import { PROPOSED_MODELS } from '@eco/ai-hub';
import { GateRefusedError } from '@eco/core';
import { useState } from 'react';
import { installModel, useChat } from '../../chat.ts';
import { isDesktop } from '../../platform.ts';

const go = (n: number) => `${n.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} Go`;

/** Téléphone ou tablette : pas encore d'IA sur l'appareil, et rien à installer. */
export const isPhone = typeof navigator !== 'undefined' && /Android|iPhone|iPad/i.test(navigator.userAgent);

/** Une page ouverte depuis Internet ne peut pas joindre un moteur de cet appareil : Ollama le refuse. */
const fromInternet = !isDesktop && typeof location !== 'undefined' && !['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);

/** Comment avoir une IA ici : dit ce qui manque, ce que ça pèse, et ne télécharge rien sans accord. */
export function ModelGuide({ engine, onCheck }: { engine: boolean; onCheck: () => void }) {
  if (isPhone) {
    return (
      <p>
        Sur un téléphone, l’IA n’est pas encore possible : elle est en préparation. Forge répond déjà, sans IA, aux questions proposées
        ci-dessous.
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
    </>
  );
}

/** Les modèles que Forge propose et qui ne sont pas encore là. */
export function ProposedModels({ installed }: { installed: readonly string[] }) {
  const { download } = useChat();
  const [error, setError] = useState<string>();
  const missing = PROPOSED_MODELS.filter((m) => !installed.includes(m.name));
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
              <button className="btn" disabled={!!download} onClick={() => void install(m.name)}>Télécharger ({go(m.sizeGb)})</button>
            )}
          </li>
        ))}
      </ul>
      {error && <p className="error" role="alert">{error}</p>}
    </>
  );
}
