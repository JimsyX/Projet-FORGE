import { cardName, drawnBy, type DrawnBy, type EngineInfo } from '@eco/engine';

const LABELS: Record<DrawnBy, string> = { carte: '⚡ Carte graphique', integree: '⚡ Carte du processeur', processeur: '🖥️ Processeur seul', inconnu: '🎨 Qui dessine ?' };

/** Qui dessine l'image (ADR-177). Sans carte graphique, comment en activer une s'il y en a une. */
export function DrawnByNote({ info }: { info: EngineInfo }) {
  const by = drawnBy(info);
  const name = cardName(info.adapter);
  return (
    <details className="drawn-by" data-by={by} data-testid="drawn-by">
      <summary>{LABELS[by]}</summary>
      {by === 'processeur' ? (
        <>
          <p>Aucune carte graphique ne répond : c’est le processeur qui dessine. L’image est allégée pendant les mouvements, puis redevient fine dès que rien ne bouge.</p>
          <p>
            Si ton ordinateur a une carte graphique, active-la : dans Chrome ou Edge, ouvre Paramètres, puis Système, et active « Utiliser l’accélération graphique si disponible ». Ensuite, relance le navigateur. Dans Forge installé, mets à jour le pilote de la carte.
          </p>
        </>
      ) : by === 'inconnu' ? (
        <p>Ici, le navigateur ne dit pas si c’est la carte graphique ou le processeur qui dessine. Le moteur demande la carte la plus puissante, et baisse la finesse tout seul si l’image ralentit.</p>
      ) : (
        <p>
          L’accélération matérielle est active{name && ` : ${name}`}.{by === 'integree' && ' Cette carte est rangée dans le processeur : les réglages sont allégés pour rester fluides.'}
        </p>
      )}
    </details>
  );
}
