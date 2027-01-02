import { Badge } from '../../components/ui.tsx';
import type { Where } from '../../chat.ts';
import { href } from '../../router.ts';

/** Sous la zone d'écriture, donc toujours visible : où partirait ce que tu écris. */
export function WhereBadge({ where, settings = false }: { where: Where | undefined; settings?: boolean }) {
  if (!where) return <p className="where muted" role="status">Recherche de l’IA…</p>;
  return (
    <p className="where" role="status" data-where={where.kind}>
      {where.kind === 'local' && <span className="muted">Sur ton appareil · {where.model} · rien ne sort</span>}
      {where.kind === 'cloud' && <><Badge tone="warn">☁️ Distant</Badge> <span className="muted">{where.asks ? 'ton accord sera demandé à chaque envoi' : `${where.model} · tes messages partent sur Internet`}</span></>}
      {where.kind === 'none' && <span className="muted">Sans IA · tout reste sur ton appareil{!settings && <> · <a href={href({ name: 'ia' })}>Ajouter une IA</a></>}</span>}
    </p>
  );
}
