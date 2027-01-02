import { useWhere } from '../../chat.ts';
import { Card } from '../../components/ui.tsx';
import { useIntelligence } from '../../intelligence.ts';
import HubPanel from '../HubPanel.tsx';
import { Journal } from './Actions.tsx';
import { isPhone, ModelGuide } from './ModelGuide.tsx';
import { WhereBadge } from './Where.tsx';

/** Réglages de l'IA : en avoir une, ses modèles, sa confidentialité, ses règles et ce qu'elle a fait. */
export default function AISettings() {
  const intel = useIntelligence();
  const { where, check } = useWhere(intel, undefined);
  return (
    <div className="page page-narrow ai-settings">
      <header className="page-head">
        <div>
          <h1>Réglages de l’IA</h1>
          <WhereBadge where={where} settings />
        </div>
      </header>
      {where?.kind === 'none' && <Card title={isPhone ? 'Forge répond sans IA' : 'Pas encore d’IA sur cet appareil'} icon="💡"><ModelGuide engine={where.engine} onCheck={check} /></Card>}
      <Journal />
      {intel ? <HubPanel intel={intel} /> : <p className="empty">Chargement des réglages…</p>}
    </div>
  );
}
