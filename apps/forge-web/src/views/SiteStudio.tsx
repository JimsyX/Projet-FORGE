import type { Project } from '@eco/forge';
import {
  addBlock, addItem, addPage, addPhotos, BLOCK_KINDS, blockLabel, changePhoto, checkSite, copyBlock, describePhoto, findBlock, isEmptyBlock, moveBlock, movePhoto, pageName, pageOf, photoRoom, removeBlock, removeItem, sendBlock,
  setButton, setSharePhoto, setText, setTheme, setWhole, SITE_LIMITS, THEMES, type BlockKind, type PageKind, type Site, type SiteRemark,
} from '@eco/site';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Card, Empty } from '../components/ui.tsx';
import { forge, useAsync } from '../forge.ts';
import { href } from '../router.ts';
import { record, redo, start, undo } from './site/history.ts';
import { PagesCard, PageTabs } from './site/PagesCard.tsx';
import { lightenPhoto } from './site/photo.ts';
import { PhotoCard } from './site/PhotoCard.tsx';
import { ShareCard } from './site/ShareCard.tsx';
import { SCREENS, SiteFrame, type ScreenId } from './site/SiteFrame.tsx';
import { SiteRemarks } from './site/SiteRemarks.tsx';
import { SortList } from './site/SortList.tsx';
import { dropAside, isNewer, isSiteProject, keepDraft, openSite, putPhoto, saveSite } from './site/store.ts';
import { usePhotos } from './site/usePhotos.ts';

/**
 * Le constructeur de site (15-3) : on écrit directement dans la page, on empile des blocs, on ajoute des
 * pages, on choisit un thème. La page montrée est celle qui sera publiée, à la taille d'un téléphone ou
 * d'un ordinateur.
 */
export default function SiteStudio({ id }: { id: string }) {
  const { data: project, loading } = useAsync(() => forge.core().projects.get(id), [id]);
  if (loading && !project) return <Empty>Chargement…</Empty>;
  if (!project) return <Empty>Projet introuvable. <a href="#/projets">Retour aux projets</a></Empty>;
  if (!isSiteProject(project)) return <Empty>Ce projet n’est pas un site. <a href={href({ name: 'projet', id })}>Retour au projet</a></Empty>;
  if (isNewer(project)) return <Empty>Ce site a été fait avec une version plus récente de Forge. Mets Forge à jour pour l’ouvrir : ici, on risquerait d’en perdre un morceau. <a href={href({ name: 'projet', id })}>Retour au projet</a></Empty>;
  return <Studio project={project} />;
}

const NOTE_MS = 8_000;
type Note = { ok: boolean; text: string; undo?: boolean };
/** Pour quoi l'on choisit des photos : l'image du lien partagé, ou un bloc (`at` : à la place de celle-ci). */
type PhotoPlace = 'share' | { block: string; at?: number };

const blockIcon = (kind: BlockKind): string => BLOCK_KINDS.find((k) => k.kind === kind)!.icon;

/** Ce que fait un bouton du site publié, dit dans l'aperçu où il ne mène nulle part. */
function linkText(link: string): string {
  const to = decodeURIComponent(link.replace(/^(tel|mailto):/, ''));
  if (link.startsWith('tel:')) return `Sur le site publié, ce bouton appelle le ${to}.`;
  if (link.startsWith('mailto:')) return `Sur le site publié, ce bouton prépare un e-mail pour ${to}.`;
  return 'Sur le site publié, ce bouton ouvre l’itinéraire vers ton adresse, dans l’application de cartes.';
}

function Studio({ project }: { project: Project }) {
  const [opened] = useState(() => openSite(project));
  const [history, setHistory] = useState(() => start(opened.site));
  const latest = useRef(history);
  const site = history.now;
  const [aside, setAside] = useState(opened.aside);
  const [open, setOpen] = useState(site.pages[0]!.id);
  /** La page montrée : l'accueil, si celle qu'on regardait n'existe plus. */
  const page = site.pages.find((p) => p.id === open) ?? site.pages[0]!;
  const [chosen, setChosen] = useState<string | undefined>(page.blocks[0]?.id);
  const [reveal, setReveal] = useState<{ block: string; focus?: string }>();
  const [screen, setScreen] = useState<ScreenId>(() => (window.innerWidth < 900 ? 'phone' : 'computer'));
  const [editing, setEditing] = useState(true);
  const [adding, setAdding] = useState(false);
  const [note, setNote] = useState<Note>();
  const [kept, setKept] = useState<boolean>();
  const [busy, setBusy] = useState<string>();
  const { src, gone, add } = usePhotos(project.id, site);
  const files = useRef<HTMLInputElement>(null);
  const wanted = useRef<PhotoPlace>(undefined);
  /** Les photos en préparation, et si l'éditeur a été quitté entre-temps. */
  const work = useRef<Promise<void>>(Promise.resolve());
  const left = useRef(false);

  // Une bonne nouvelle s'en va toute seule ; un problème reste jusqu'à ce qu'on le ferme.
  useEffect(() => {
    if (!note?.ok) return;
    const timer = setTimeout(() => setNote(undefined), NOTE_MS);
    return () => clearTimeout(timer);
  }, [note]);

  // En quittant l'éditeur, le brouillon devient une version du projet. Une photo en préparation y entre
  // encore ; les suivantes, non.
  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
      void work.current.then(() => saveSite(project.id)).catch((e: unknown) => console.warn('Site pas encore enregistré dans le projet (son brouillon est gardé) :', e));
    };
  }, [project.id]);

  const put = (next: typeof history) => {
    if (next === latest.current) return;
    latest.current = next;
    setHistory(next);
    setKept(keepDraft(project, next.now));
  };
  /** Un geste sur le site ; `typing` : le texte que l'on écrit, et sa place. Rend le site obtenu. */
  const change = (make: (site: Site) => Site, typing?: { path: string; text: string }): Site => {
    put(record(latest.current, make(latest.current.now), typing && { path: typing.path, at: Date.now(), size: typing.text.length }));
    return latest.current.now;
  };
  const travel = (back: boolean) => {
    const before = latest.current.now;
    put(back ? undo(latest.current) : redo(latest.current));
    setNote(undefined);
    // Ce qui change se voit : si c'est sur une autre page, elle s'ouvre.
    const after = latest.current.now;
    const same = (id: string) => before.pages.find((p) => p.id === id) === after.pages.find((p) => p.id === id);
    const changed = after.pages.find((p) => !before.pages.includes(p));
    if (changed && same(page.id)) show(changed.id);
  };

  const block = page.blocks.find((b) => b.id === chosen);
  const at = page.blocks.findIndex((b) => b.id === chosen);
  /** Montre une page, et choisit son premier bloc. */
  const show = (id: string) => {
    setOpen(id);
    setChosen(latest.current.now.pages.find((p) => p.id === id)?.blocks[0]?.id);
  };
  const choose = (id: string, focus?: string) => {
    setOpen(pageOf(latest.current.now, id)?.id ?? page.id);
    setChosen(id);
    setReveal({ block: id, ...(focus ? { focus } : {}) });
  };
  const visit = (remark: SiteRemark) => {
    setEditing(true);
    if (remark.block) choose(remark.block);
    else show(remark.page!);
  };

  const insertPage = (kind: PageKind) => {
    const made = addPage(latest.current.now, kind);
    if (!made) return setNote({ ok: false, text: `Le site est plein : ${SITE_LIMITS.pages} pages et ${SITE_LIMITS.allBlocks} blocs au plus.` });
    change(() => made.site);
    const added = made.site.pages.find((p) => p.id === made.id)!;
    setEditing(true);
    show(added.id);
    setNote({ ok: true, text: `La page « ${added.name} » est ajoutée, ${added.foot ? 'en bas de chaque page' : 'et dans le menu'}. Elle sera publiée dès qu’elle aura quelque chose à montrer.` });
  };
  const removeOpen = (make: (site: Site) => Site) => {
    const name = pageName(site, page);
    const next = site.pages[site.pages.indexOf(page) - 1] ?? site.pages[1]!;
    change(make);
    show(next.id);
    setNote({ ok: true, text: `La page « ${name} » est retirée.`, undo: true });
  };

  const insert = (kind: BlockKind) => {
    const made = addBlock(latest.current.now, page.id, kind, chosen);
    setAdding(false);
    if (!made) return setNote({ ok: false, text: `Il n’y a plus de place : une page a ${SITE_LIMITS.blocks} blocs au plus, et le site ${SITE_LIMITS.allBlocks}.` });
    change(() => made.site);
    setNote({ ok: true, text: `« ${blockLabel(kind)} » est ajouté.` });
    choose(made.id, '[data-f]');
  };
  const copy = () => {
    const made = block && copyBlock(latest.current.now, block.id);
    if (!made) return setNote({ ok: false, text: 'Ce bloc ne peut pas être copié : il n’y a plus de place.' });
    change(() => made.site);
    choose(made.id);
  };
  const move = (id: string, to: number) => {
    change((s) => moveBlock(s, id, to));
    choose(id);
  };
  const remove = () => {
    if (!block) return;
    const left = change((s) => removeBlock(s, block.id)).pages.find((p) => p.id === page.id)!.blocks;
    setNote({ ok: true, text: `« ${blockLabel(block.kind)} » est retiré.`, undo: true });
    setChosen(left[Math.min(at, left.length - 1)]?.id);
  };
  const send = (to: string) => {
    const next = block && sendBlock(latest.current.now, block.id, to);
    if (!next) return setNote({ ok: false, text: 'Cette page est pleine.' });
    change(() => next);
    choose(block.id);
    setNote({ ok: true, text: `« ${blockLabel(block.kind)} » est maintenant ici, sur la page « ${pageName(next, next.pages.find((p) => p.id === to)!)} ».`, undo: true });
  };

  /** Combien de photos cette place peut recevoir. */
  const roomFor = (to: PhotoPlace) => (to === 'share' || to.at !== undefined ? 1 : photoRoom(latest.current.now, to.block));
  const pick = (to: PhotoPlace) => {
    const room = roomFor(to);
    if (!room) return setNote({ ok: false, text: `Ce bloc est plein (${SITE_LIMITS.photosPerBlock} photos par bloc, ${SITE_LIMITS.photos} dans le site).` });
    wanted.current = to;
    files.current!.multiple = room > 1;
    files.current!.click();
  };
  const placePhoto = (s: Site, to: PhotoPlace, photo: Parameters<typeof addPhotos>[2][number]): Site => {
    if (to === 'share') return setSharePhoto(s, photo);
    return to.at === undefined ? addPhotos(s, to.block, [photo]) : changePhoto(s, to.block, to.at, (old) => ({ ...photo, alt: old.alt }));
  };
  const receive = async (list: FileList | null) => {
    const to = wanted.current;
    const chosenFiles = [...(list ?? [])];
    if (!to || !chosenFiles.length) return;
    const room = roomFor(to);
    const problems = chosenFiles.length > room ? [`Il y avait de la place pour ${room} photo${room > 1 ? 's' : ''} : les autres ne sont pas ajoutées.`] : [];
    setNote(undefined);
    let done = 0;
    for (const [i, file] of chosenFiles.slice(0, room).entries()) {
      if (left.current) return;
      setBusy(chosenFiles.length > 1 ? `Photo ${i + 1} sur ${Math.min(room, chosenFiles.length)}…` : 'Préparation de la photo…');
      try {
        const { photo, kept: image } = await lightenPhoto(file);
        await putPhoto(project.id, photo.id, image).catch(() => {
          throw new Error(`« ${file.name} » : cet appareil n’a plus de place pour la garder.`);
        });
        add(photo.id, new Blob([image.bytes as BlobPart], { type: image.type }));
        change((s) => placePhoto(s, to, photo));
        done++;
      } catch (e) {
        problems.push(e instanceof Error ? e.message : String(e));
      }
    }
    setBusy(undefined);
    if (problems.length) setNote({ ok: false, text: problems.join(' ') });
    else setNote({ ok: true, text: done > 1 ? `${done} photos sont ajoutées, allégées.` : 'La photo est en place, allégée.' });
    if (to === 'share') return;
    // Une autre page a pu être ouverte pendant la préparation : on n'en sort pas.
    const now = latest.current.now;
    setChosen((id) => (id && pageOf(now, id) !== pageOf(now, to.block) ? id : to.block));
  };

  const act = (action: string) => {
    const [name, id, n] = action.split(':') as [string, string, string?];
    if (name === 'page') show(id);
    if (name === 'photos') pick({ block: id });
    if (name === 'item-add') {
      const b = findBlock(change((s) => addItem(s, id)), id);
      if (b && 'items' in b) setReveal({ block: id, focus: `[data-f^="${id}.items.${b.items.length - 1}."]` });
    }
    if (name === 'item-remove') {
      change((s) => removeItem(s, id, Number(n)));
      setNote({ ok: true, text: 'La ligne est retirée.', undo: true });
    }
  };

  const remarks = useMemo(() => checkSite(site, (photo) => !gone.has(photo)), [site, gone]);
  const hasPhoto = block && 'photo' in block && !!block.photo;

  return (
    <div className="page site-page">
      <header className="page-head site-head">
        <div>
          <p className="eyebrow"><a href={href({ name: 'projet', id: project.id })}>← {project.name}</a></p>
          <h1>Ton site</h1>
        </div>
        <a className="btn btn-primary" href={href({ name: 'projet', id: project.id, tab: 'diffuser' })} data-testid="site-publish">🚀 Publier</a>
      </header>

      {aside && (
        <div className="alert alert-warn" role="alert" data-testid="site-aside">
          <p>Le site de ce projet a changé ailleurs (synchronisation, ou retour à une ancienne version). Ce que tu avais écrit ici n’est pas perdu.</p>
          <div className="row">
            <button className="btn" onClick={() => (change(() => aside), setAside(dropAside(project.id)), show(aside.pages[0]!.id))}>Reprendre ce que j’avais écrit ici</button>
            <button className="btn" onClick={() => setAside(dropAside(project.id))}>Garder celui du projet</button>
          </div>
        </div>
      )}

      <div className="site-tools">
        <div className="segmented" role="group" aria-label="Affichage">
          <button className={editing ? 'selected' : undefined} aria-pressed={editing} onClick={() => setEditing(true)}><span aria-hidden>✏️</span> Modifier</button>
          <button className={editing ? undefined : 'selected'} aria-pressed={!editing} onClick={() => setEditing(false)}><span aria-hidden>👁</span> Voir</button>
        </div>
        <div className="segmented" role="group" aria-label="Taille de l’écran">
          {(Object.keys(SCREENS) as ScreenId[]).map((s) => (
            <button key={s} className={screen === s ? 'selected' : undefined} aria-pressed={screen === s} onClick={() => setScreen(s)}><span aria-hidden>{SCREENS[s].icon}</span> <span className="word">{SCREENS[s].label}</span></button>
          ))}
        </div>
        <div className="segmented" role="group" aria-label="Annuler ou refaire">
          <button disabled={!history.past.length} onClick={() => travel(true)}>↶ <span className="word">Annuler</span></button>
          <button disabled={!history.next.length} onClick={() => travel(false)} aria-label="Refaire">↷</button>
        </div>
        <p className={kept === false ? 'status-warn' : 'muted'} role={kept === false ? 'alert' : 'status'} data-testid="site-kept">
          {kept === false ? '⚠ Cet appareil n’a pas pu garder ton travail (stockage plein ou refusé) : publie-le avant de fermer.' : kept ? '✔ Gardé sur cet appareil' : ''}
        </p>
      </div>

      <div className="site-desk">
        <div className="site-work">
          <PageTabs site={site} page={page} onOpen={show} onAdd={insertPage} />
          {editing && block && (
            <div className="site-bar" role="group" aria-label={`Le bloc choisi : ${blockLabel(block.kind)}`} data-testid="site-bar">
              <strong><span aria-hidden>{blockIcon(block.kind)}</span> {blockLabel(block.kind)}</strong>
              <button className="btn btn-small" disabled={at === 0} onClick={() => move(block.id, at - 1)} aria-label="Monter ce bloc">↑</button>
              <button className="btn btn-small" disabled={at === page.blocks.length - 1} onClick={() => move(block.id, at + 1)} aria-label="Descendre ce bloc">↓</button>
              {(block.kind === 'banner' || block.kind === 'text') && <button className="btn btn-small" onClick={() => pick({ block: block.id })} disabled={!!busy}>📷 {hasPhoto ? 'Changer la photo' : 'Ajouter une photo'}</button>}
              {block.kind === 'photos' && <button className="btn btn-small" onClick={() => pick({ block: block.id })} disabled={!!busy}>📷 Ajouter des photos</button>}
              <button className="btn btn-small" onClick={copy}>⧉ Copier</button>
              <button className="btn btn-small" onClick={remove}>🗑 Retirer</button>
            </div>
          )}
          <SiteFrame
            site={site}
            name={project.name}
            page={page.id}
            src={src}
            screen={screen}
            editing={editing}
            chosen={editing ? chosen : undefined}
            reveal={reveal}
            onSelect={setChosen}
            onText={(path, text) => change((s) => setText(s, path, text), { path, text })}
            onAct={act}
            onPage={show}
            onFollow={(link) => setNote({ ok: true, text: linkText(link) })}
            onUndo={travel}
          />
          {(busy || note) && (
            <div className={`toast ${busy || note?.ok ? '' : 'toast-warn'}`} role={busy || note?.ok ? 'status' : 'alert'} data-testid="site-note">
              <span>{busy ?? note?.text}</span>
              {!busy && note?.undo && <button className="btn btn-small" onClick={() => travel(true)}>↶ Annuler</button>}
              {!busy && <button className="btn btn-small btn-ghost" onClick={() => setNote(undefined)} aria-label="Fermer ce message">✕</button>}
            </div>
          )}
          <input ref={files} type="file" accept="image/*" hidden aria-label="Photos du site" onChange={(e) => (work.current = receive(e.target.files).finally(() => (files.current ? (files.current.value = '') : undefined)))} data-testid="site-files" />
        </div>

        <aside className="site-panel stack" aria-label="Réglages du site">
          <PagesCard site={site} page={page} onOpen={show} onChange={change} onRemove={removeOpen} />
          <Card title={site.pages.length > 1 ? `Les blocs de « ${pageName(site, page)} »` : 'Les blocs'} icon="🧱">
            <SortList items={page.blocks.map((b) => ({ id: b.id, icon: blockIcon(b.kind), label: blockLabel(b.kind), note: isEmptyBlock(b) ? 'vide' : b.title }))} chosen={chosen} what="ce bloc" onChoose={(id) => choose(id)} onMove={move} testId="site-blocks" />
            <button className="btn" onClick={() => setAdding((a) => !a)} aria-expanded={adding} data-testid="site-add">＋ Ajouter un bloc</button>
            {adding && (
              <div className="site-kinds" role="group" aria-label="Quel bloc ajouter ?">
                {BLOCK_KINDS.map((k) => (
                  <button key={k.kind} className="btn" onClick={() => insert(k.kind)}>
                    <span aria-hidden>{k.icon}</span>
                    <span><strong>{k.label}</strong><small>{k.hint}</small></span>
                  </button>
                ))}
              </div>
            )}
            {block && site.pages.length > 1 && (
              <label className="site-send">
                Envoyer « {blockLabel(block.kind)} » sur une autre page
                <select value="" onChange={(e) => send(e.target.value)} data-testid="site-send">
                  <option value="" disabled>Choisir une page…</option>
                  {site.pages.filter((p) => p !== page).map((p) => <option key={p.id} value={p.id}>{pageName(site, p)}</option>)}
                </select>
              </label>
            )}
          </Card>
          {block?.kind === 'banner' && site.pages.length > 1 && (
            <Card title="Le bouton de la bannière" icon="👉">
              <label>
                Il mène
                <select value={block.to ?? ''} onChange={(e) => change((s) => setButton(s, block.id, e.target.value || undefined))} data-testid="site-button-to">
                  <option value="">au bloc Contact</option>
                  {site.pages.filter((p) => p !== page).map((p) => <option key={p.id} value={p.id}>à la page « {pageName(site, p)} »</option>)}
                </select>
              </label>
              {!block.button.trim() && <p className="muted">Écris d’abord son texte dans la bannière : sans texte, il n’y a pas de bouton.</p>}
            </Card>
          )}
          {block && (
            <PhotoCard
              block={block}
              src={src}
              gone={gone}
              onDescribe={(n, alt) => change((s) => describePhoto(s, block.id, n, alt), { path: `${block.id}.photo.${n}`, text: alt })}
              onMove={(from, to) => change((s) => movePhoto(s, block.id, from, to))}
              onRemove={(n) => (change((s) => changePhoto(s, block.id, n, () => undefined)), setNote({ ok: true, text: 'La photo est retirée.', undo: true }))}
              onReplace={(n) => pick({ block: block.id, at: n })}
              onWhole={(whole) => change((s) => setWhole(s, block.id, whole))}
            />
          )}
          <Card title="Thème" icon="🎨">
            <div className="site-themes" role="radiogroup" aria-label="Thème du site">
              {THEMES.map((t) => (
                <label key={t.id} className={site.theme === t.id ? 'selected' : undefined}>
                  <input type="radio" name="theme-du-site" checked={site.theme === t.id} onChange={() => change((s) => setTheme(s, t.id))} />
                  <span className="look" aria-hidden style={{ background: `linear-gradient(135deg, ${t.hero[0]}, ${t.hero[1]})`, color: t.heroInk, fontFamily: t.head }}>
                    Aa
                    <i style={{ background: t.heroButton?.[0] ?? t.accent }} />
                  </span>
                  <span>{t.name}</span>
                </label>
              ))}
            </div>
          </Card>
          <ShareCard
            projectId={project.id}
            name={project.name}
            site={site}
            gone={gone}
            busy={!!busy}
            onText={(path, text) => change((s) => setText(s, path, text), { path, text })}
            onPick={() => pick('share')}
            onAuto={() => change((s) => setSharePhoto(s, undefined))}
          />
          <Card title="Avant de publier" icon="✅">
            <SiteRemarks remarks={remarks} onShow={visit} />
          </Card>
        </aside>
      </div>
    </div>
  );
}
