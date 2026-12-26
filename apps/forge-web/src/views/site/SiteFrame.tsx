import { editorPage, hasLines, previewLinks, renderPage, siteCss, siteName, type PhotoSource, type Site } from '@eco/site';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

/** Les deux tailles d'écran de l'éditeur : un téléphone courant, un ordinateur courant. */
export const SCREENS = {
  phone: { icon: '📱', label: 'Téléphone', width: 390 },
  computer: { icon: '🖥️', label: 'Ordinateur', width: 1280 },
} as const;
export type ScreenId = keyof typeof SCREENS;

const PAGE = editorPage();

/** Ce qui est écrit dans une zone : ses lettres, et un retour à la ligne pour chaque ligne. */
export function textOf(node: Node): string {
  let text = '';
  for (const child of node.childNodes) {
    if (child.nodeType === 3) text += child.nodeValue ?? '';
    else if (child.nodeName === 'BR') text += '\n';
    else text += `${/^(DIV|P|LI)$/.test(child.nodeName) && text ? '\n' : ''}${textOf(child)}`;
  }
  return text;
}

/** Rend un texte modifiable, sans mise en forme : un collage ne laisse que ses mots. */
function open(el: HTMLElement): boolean {
  try {
    el.contentEditable = 'plaintext-only';
    return true;
  } catch {
    // Un navigateur plus ancien : le même résultat, tenu à la main (voir `guard`).
    el.contentEditable = 'true';
    return false;
  }
}

function caretToEnd(el: HTMLElement) {
  el.focus({ preventScroll: true });
  const doc = el.ownerDocument;
  const range = doc.createRange();
  range.selectNodeContents(el);
  range.collapse(false);
  const selection = doc.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

export interface FrameEvents {
  onSelect(block: string): void;
  /** Un texte a changé ; rend le site obtenu : la page le montre déjà, elle n'est pas redessinée. */
  onText(path: string, text: string): Site;
  /** Un bouton de la page à modifier : `item-add:b3`, `item-remove:b3:1`, `photos:b4`, `page:p2`. */
  onAct(action: string): void;
  /** Dans l'aperçu, un lien vers une autre page du site : elle s'ouvre. */
  onPage(id: string): void;
  /** Un lien qui sort du site : il n'est pas suivi, on dit où il mène. */
  onFollow(href: string): void;
  onUndo(back: boolean): void;
}

/**
 * Une page du site, dans un cadre à part (15-3) : la vraie page, à la vraie taille d'un téléphone ou d'un
 * ordinateur. En mode « Modifier », on écrit directement dedans.
 *
 * Le cadre ne peut exécuter aucun programme : c'est Forge, autour, qui écoute ses gestes.
 */
export function SiteFrame({ site, name, page, src, screen, editing, chosen, reveal, ...events }: { site: Site; /** Le nom du projet : celui du site tant qu'il n'en a pas d'autre. */ name: string; /** La page montrée. */ page: string; src: PhotoSource; screen: ScreenId; editing: boolean; chosen: string | undefined; /** Change quand le bloc choisi doit venir à l'écran ; `focus` : son premier texte s'ouvre. */ reveal: { block: string; focus?: string } | undefined } & FrameEvents) {
  const stage = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [doc, setDoc] = useState<Document>();
  const [room, setRoom] = useState({ w: 0, h: 0 });
  /** Le site obtenu en écrivant dans la page : elle le montre déjà. */
  const typed = useRef<Site>(undefined);
  /** La page dessinée, et l'endroit de la suivante où aller. */
  const drawn = useRef<string>(undefined);
  const goal = useRef<string>(undefined);
  const now = useRef({ site, ...events });
  now.current = { site, ...events };

  useEffect(() => {
    const el = stage.current!;
    const watch = new ResizeObserver(() => setRoom({ w: el.clientWidth, h: el.clientHeight }));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  // Dessiner, sauf ce qui vient d'être écrit dans la page : la redessiner ferait perdre le curseur.
  useLayoutEffect(() => {
    const turned = drawn.current !== page;
    const already = typed.current === site && !turned;
    typed.current = undefined;
    if (!doc) return;
    if (already) {
      // Le nom du site suit le titre de l'accueil, tant qu'on ne lui en a pas donné un.
      doc.querySelector('[data-f="site.name"]')?.setAttribute('data-hint', siteName(site, name));
      const foot = doc.querySelector('.foot .in>span');
      if (foot) foot.textContent = siteName(site, name);
      return;
    }
    drawn.current = page;
    const root = doc.scrollingElement!;
    const at = turned ? 0 : root.scrollTop;
    const writing = document.activeElement === frame.current ? doc.activeElement?.getAttribute('data-f') : undefined;
    doc.getElementById('mise-en-page')!.textContent = siteCss(site, editing ? 'edit' : 'page');
    const main = doc.getElementById('site')!;
    main.innerHTML = renderPage(site, page, editing ? 'edit' : 'page', { name, src, links: previewLinks });
    for (const el of main.querySelectorAll<HTMLElement>('[data-f]')) {
      open(el);
      el.setAttribute('role', 'textbox');
      if (hasLines(site, el.dataset.f!)) el.setAttribute('aria-multiline', 'true');
      el.spellcheck = true;
    }
    root.scrollTop = at;
    if (turned && goal.current) doc.getElementById(goal.current)?.scrollIntoView();
    goal.current = undefined;
    const back = writing && main.querySelector<HTMLElement>(`[data-f="${writing}"]`);
    if (back) caretToEnd(back);
  }, [doc, site, name, page, src, editing]);

  useLayoutEffect(() => {
    for (const el of doc?.querySelectorAll('[data-b]') ?? []) el.toggleAttribute('data-on', el.getAttribute('data-b') === chosen);
  }, [doc, chosen, site, page, src, editing]);

  useEffect(() => {
    if (!doc || !reveal) return;
    const block = doc.querySelector<HTMLElement>(`[data-b="${reveal.block}"]`);
    if (!block) return;
    const root = doc.scrollingElement!;
    root.scrollTop += block.getBoundingClientRect().top - 24;
    const field = reveal.focus && block.querySelector<HTMLElement>(reveal.focus);
    if (field) {
      frame.current?.focus();
      caretToEnd(field);
    }
  }, [doc, reveal]);

  // Les gestes dans la page ; `now` donne toujours les réponses à jour. Écoutés dès qu'elle se dessine
  // (`useLayoutEffect`) : une touche frappée aussitôt compte déjà.
  useLayoutEffect(() => {
    if (!doc) return;
    const until = new AbortController();
    const fieldOf = (e: Event) => (e.target as Element | null)?.closest?.<HTMLElement>('[data-f]') ?? undefined;
    const on = <K extends keyof DocumentEventMap>(type: K, run: (e: DocumentEventMap[K]) => void) => doc.addEventListener(type, run, { signal: until.signal });

    on('focusin', (e) => {
      const block = (e.target as Element).closest('[data-b]')?.getAttribute('data-b');
      if (block) now.current.onSelect(block);
    });
    on('click', (e) => {
      const target = e.target as Element;
      const link = target.closest('a');
      if (link) {
        e.preventDefault();
        const href = link.getAttribute('href') ?? '';
        const [, id, place] = href.split('/');
        if (href.startsWith('#/')) {
          goal.current = place;
          now.current.onPage(id!);
        } else if (href.startsWith('#')) doc.getElementById(href.slice(1))?.scrollIntoView();
        else now.current.onFollow(href);
        return;
      }
      const action = target.closest<HTMLElement>('[data-act]')?.dataset.act;
      if (action) return now.current.onAct(action);
      const block = target.closest('[data-b]')?.getAttribute('data-b');
      if (block) now.current.onSelect(block);
    });
    on('input', (e) => {
      const el = fieldOf(e);
      if (!el) return;
      const text = textOf(el);
      // Vidée, une zone garde parfois un retour à la ligne invisible, qui cacherait son aide.
      if (!text.trim() && el.childNodes.length) el.replaceChildren();
      const next = now.current.onText(el.dataset.f!, text.trim() ? text : '');
      if (next !== now.current.site) typed.current = next;
    });
    on('keydown', (e) => {
      const el = fieldOf(e);
      if ((e.ctrlKey || e.metaKey) && !e.altKey && /^[zy]$/i.test(e.key)) {
        e.preventDefault();
        now.current.onUndo(e.key.toLowerCase() === 'z' && !e.shiftKey);
      } else if (e.key === 'Enter' && el && !e.isComposing && !hasLines(now.current.site, el.dataset.f!)) {
        // Une seule ligne : Entrée passe au texte suivant.
        e.preventDefault();
        const all = [...doc.querySelectorAll<HTMLElement>('[data-f]')];
        const next = all[all.indexOf(el) + 1];
        if (next) {
          caretToEnd(next);
          next.scrollIntoView({ block: 'nearest' });
        }
      }
    });
    // Sans « texte seul » dans le navigateur : pas de gras, pas d'image collée, rien que des mots.
    const plain = (el: HTMLElement) => el.contentEditable === 'plaintext-only';
    on('beforeinput', (e) => {
      const el = fieldOf(e);
      if (!el || plain(el)) return;
      if (e.inputType.startsWith('format')) e.preventDefault();
      if (e.inputType === 'insertParagraph') {
        e.preventDefault();
        doc.execCommand('insertLineBreak');
      }
    });
    on('paste', (e) => {
      const el = fieldOf(e);
      if (!el || plain(el)) return;
      e.preventDefault();
      doc.execCommand('insertText', false, e.clipboardData?.getData('text/plain') ?? '');
    });
    // Un fichier ou un morceau de page glissé ici n'y entre pas, et n'emmène pas le cadre ailleurs.
    on('dragover', (e) => e.preventDefault());
    on('drop', (e) => e.preventDefault());
    return () => until.abort();
  }, [doc]);

  // Le téléphone garde sa taille ; l'ordinateur est réduit pour tenir dans la place.
  const wanted = SCREENS[screen].width;
  const width = screen === 'phone' ? Math.min(wanted, room.w) : Math.max(wanted, room.w);
  const scale = screen === 'phone' ? 1 : Math.min(1, room.w / wanted);

  return (
    <div className={`site-stage ${screen}`} ref={stage} data-testid="site-stage">
      <div className="site-screen" style={{ width: width * scale }}>
        <iframe
          ref={frame}
          title={editing ? 'Ton site, à modifier' : 'Ton site, comme tes visiteurs le verront'}
          srcDoc={PAGE}
          onLoad={(e) => setDoc(e.currentTarget.contentDocument ?? undefined)}
          style={{ width, height: scale ? room.h / scale : room.h, transform: scale === 1 ? undefined : `scale(${scale})` }}
          data-testid="site-frame"
        />
      </div>
    </div>
  );
}
