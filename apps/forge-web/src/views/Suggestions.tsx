import { PROPOSED_MODELS } from '@eco/ai-hub';
import { GateRefusedError } from '@eco/core';
import { useEffect, useState } from 'react';
import { BUILD_COMMIT } from '../build-info.ts';
import { installModel, useChat } from '../chat.ts';
import { Badge, Card } from '../components/ui.tsx';
import { useIntelligence } from '../intelligence.ts';
import { isDesktop } from '../platform.ts';
import { readDevice, suggest, type Suggestion } from '../suggest.ts';
import { isPhone } from './assistant/ModelGuide.tsx';

const model = (s: Suggestion) => (s.action?.kind === 'install-model' ? s.action.model : '');

/** « Forge propose » : ce que Forge voit sur cet appareil, et ce qui l'améliorerait. Un clic, jamais de code. */
export default function Suggestions() {
  const intel = useIntelligence();
  const { download } = useChat();
  const [list, setList] = useState<Suggestion[]>();
  const [note, setNote] = useState<string>();
  const installing = download !== null;

  useEffect(() => {
    if (!intel) return;
    let alive = true;
    void intel.hub.status(true).then(({ providers, models }) => {
      if (!alive) return;
      const engine = providers.some((p) => p.location === 'local' && p.available);
      const downloader = providers.some((p) => p.id === 'ollama' && p.location === 'local' && p.available);
      const installed = models.filter((m) => m.location === 'local').map((m) => m.name);
      // La mise à jour est cherchée sur la page Mises à jour (avec ton accord) ; ici on ne touche pas au réseau.
      setList(suggest(readDevice({ engine, downloader, installed, phone: isPhone, updateAvailable: false }), PROPOSED_MODELS));
    });
    return () => {
      alive = false;
    };
  }, [intel, installing]);

  const install = async (model: string) => {
    setNote(undefined);
    try {
      await installModel(model);
    } catch (e) {
      setNote(e instanceof GateRefusedError ? 'Refusé : rien n’a été téléchargé.' : e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Card title="Forge propose" icon="💡">
      <p className="muted">Ce que Forge remarque sur cet appareil. Rien ne change sans ton clic ; rien ne quitte l’appareil.</p>
      {!list && <p className="muted" role="status">Observation…</p>}
      {list?.length === 0 && <p>Rien à proposer : tout est en ordre.</p>}
      <ul className="plain">
        {list?.map((s) => (
          <li key={s.id} data-testid={`suggestion-${s.id}`}>
            <strong>{s.title}</strong> {s.need && <Badge tone="warn">besoin</Badge>}
            <p className="muted">{s.why}</p>
            {s.action?.kind === 'install-model' && (
              <button className="btn btn-small" disabled={!!download} onClick={() => void install(model(s))}>
                Télécharger
              </button>
            )}
            {s.action?.kind === 'open-engine' && <a className="btn btn-small" href="#/assistant">Voir comment l’installer</a>}
            {s.action?.kind === 'update' && isDesktop && <a className="btn btn-small" href="#/mises-a-jour">Mettre à jour</a>}
          </li>
        ))}
      </ul>
      {note && <p className="status-warn" role="alert">⚠ {note}</p>}
      <small className="muted">Version {BUILD_COMMIT.slice(0, 7)}.</small>
    </Card>
  );
}
