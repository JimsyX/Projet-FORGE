import { movePage, pageFile, pageName, PAGE_KINDS, removePage, setFoot, setText, shownPages, type PageKind, type Site, type SitePage } from '@eco/site';
import { useEffect, useRef, useState } from 'react';
import { Card } from '../../components/ui.tsx';
import type { Typing } from './history.ts';
import { SortList } from './SortList.tsx';

/** Les pages, en onglets au-dessus du site, et de quoi en ajouter une. */
export function PageTabs({ site, page, onOpen, onAdd }: { site: Site; page: SitePage; onOpen: (id: string) => void; onAdd: (kind: PageKind) => void }) {
  const [adding, setAdding] = useState(false);
  const row = useRef<HTMLElement>(null);
  // Sur un téléphone, la rangée déborde vite : l'onglet ouvert y reste visible.
  useEffect(() => {
    const open = row.current?.querySelector('[aria-current]');
    if (!row.current || !open) return;
    const [all, one] = [row.current.getBoundingClientRect(), open.getBoundingClientRect()];
    row.current.scrollLeft += one.left + one.width / 2 - (all.left + all.width / 2);
  }, [page.id, site.pages.length]);
  return (
    <>
      <nav className="site-tabs" ref={row} aria-label="Pages du site" data-testid="site-tabs">
        {site.pages.map((p) => (
          <button key={p.id} className={p === page ? 'selected' : undefined} aria-current={p === page ? 'page' : undefined} onClick={() => onOpen(p.id)}>{pageName(site, p)}</button>
        ))}
        <button className="more" onClick={() => setAdding((a) => !a)} aria-expanded={adding} data-testid="site-page-add">＋ Page</button>
      </nav>
      {adding && (
        <div className="site-kinds site-page-kinds" role="group" aria-label="Quelle page ajouter ?">
          {PAGE_KINDS.map((k) => (
            <button key={k.kind} className="btn" onClick={() => (setAdding(false), onAdd(k.kind))}>
              <span aria-hidden>{k.icon}</span>
              <span><strong>{k.name}</strong><small>{k.hint}</small></span>
            </button>
          ))}
        </div>
      )}
    </>
  );
}

/** Les réglages des pages : leur ordre, et le nom, la place et l'adresse de celle que l'on voit. */
export function PagesCard({ site, page, onOpen, onChange, onRemove }: { site: Site; page: SitePage; onOpen: (id: string) => void; onChange: (make: (site: Site) => Site, typing?: Pick<Typing, 'path'> & { text: string }) => void; onRemove: (next: (site: Site) => Site) => void }) {
  if (site.pages.length < 2) return null;
  const shown = shownPages(site);
  const home = page === site.pages[0];
  const name = pageName(site, page);
  return (
    <Card title="Les pages" icon="📑">
      <SortList
        items={site.pages.map((p, i) => ({ id: p.id, icon: i === 0 ? '🏠' : p.foot ? '⬇️' : '📄', label: pageName(site, p), note: !shown.includes(p) ? 'vide' : i === 0 ? 'la première que l’on voit' : p.foot ? 'en bas de page' : '' }))}
        chosen={page.id}
        what="cette page"
        onChoose={onOpen}
        onMove={(id, to) => (onChange((s) => movePage(s, id, to)), onOpen(id))}
        testId="site-pages"
      />
      <div className="stack site-page-settings">
        <label>
          Son nom dans le menu
          <input value={page.name} onChange={(e) => onChange((s) => setText(s, `${page.id}.name`, e.target.value), { path: `${page.id}.name`, text: e.target.value })} maxLength={40} data-testid="site-page-name" />
        </label>
        <p className="muted"><small>Son adresse : <code>{pageFile(site, page.id)}</code>. Elle suit son nom.</small></p>
        {!home && (
          <div className="segmented" role="group" aria-label={`Où trouver la page « ${name} »`}>
            <button className={page.foot ? undefined : 'selected'} aria-pressed={!page.foot} onClick={() => onChange((s) => setFoot(s, page.id, false))}>Dans le menu</button>
            <button className={page.foot ? 'selected' : undefined} aria-pressed={!!page.foot} onClick={() => onChange((s) => setFoot(s, page.id, true))}>En bas de page</button>
          </div>
        )}
        <button className="btn btn-small" onClick={() => onRemove((s) => removePage(s, page.id))} data-testid="site-page-remove">🗑 Retirer la page « {name} »</button>
      </div>
    </Card>
  );
}
