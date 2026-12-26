import type { SiteRemark } from '@eco/site';

const ICONS = { stop: '⛔', warn: '⚠', info: 'ℹ' } as const;

/** Ce qui manque au site avant de le publier ; toucher une remarque montre la page ou le bloc concerné. */
export function SiteRemarks({ remarks, onShow }: { remarks: readonly SiteRemark[]; onShow?: (remark: SiteRemark) => void }) {
  if (!remarks.length) return <p className="status-ok" data-testid="site-remarks">✔ Rien ne manque.</p>;
  return (
    <ul className="site-remarks" data-testid="site-remarks">
      {remarks.map((r) => (
        <li key={`${r.page ?? ''}${r.block ?? ''}${r.text}`} className={r.level}>
          <span aria-hidden>{ICONS[r.level]}</span>
          <span>
            {r.text} {r.page && onShow && <button className="link" onClick={() => onShow(r)}>{r.block ? 'Voir ce bloc' : 'Voir cette page'}</button>}
          </span>
        </li>
      ))}
    </ul>
  );
}
