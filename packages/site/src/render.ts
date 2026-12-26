/**
 * Les pages d'un site (15-3), écrites en HTML.
 *
 * En clair : une seule fonction dessine la page que l'on modifie dans Forge et celle que l'on publie.
 * Ce que tu vois est donc ce que tes visiteurs verront. La page publiée ne contient **aucun
 * programme** : ni JavaScript, ni cookie, ni police ou image prise ailleurs. Sa politique de sécurité
 * l'interdit d'ailleurs au navigateur. Le menu, les photos que l'on agrandit et les pages d'un site
 * rangé dans un seul fichier marchent avec ce que tout navigateur sait déjà faire.
 *
 * Tout texte passe par `esc` : il s'affiche, il n'est jamais lu comme du code.
 */
import { buttonTarget, isEmptyBlock, shownPages, siteMenu } from './check.ts';
import { mailLink, phoneLink, routeLink } from './contact.ts';
import { fileLinks, innerLinks, pageName, siteAddress, type SiteLinks } from './links.ts';
import { type ContactBlock, type PhotosBlock, type Site, type SiteBlock, type SitePage, type SitePhoto } from './site.ts';
import { themeOf, type Theme } from './themes.ts';

/** Où est l'image d'une photo (dans la page, ou un fichier à côté) ; `undefined` : elle n'est pas là. */
export type PhotoSource = (photo: SitePhoto) => string | undefined;

/** `edit` : la page à modifier, avec ses repères ; `page` : la page telle qu'elle sera publiée. */
export type RenderMode = 'edit' | 'page';

export const esc = (text: string): string => text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** En français, « : », « ! », « € »… ne commencent jamais une ligne : leur espace devient insécable. */
const tidy = (value: string): string => value.trim().replace(/ (?=[:;!?»€%])/g, '\u00a0').replace(/« /g, '«\u00a0');

interface Pen {
  edit: boolean;
  src: PhotoSource;
  site: Site;
  page: SitePage;
  links: SiteLinks;
  /** La bannière qui porte le grand titre de la page : il n'y en a qu'un. */
  first: string | undefined;
}

/** Un texte. En mode `edit`, il porte son adresse (`data-f`) et une aide montrée tant qu'il est vide. */
function text(pen: Pen, tag: string, path: string, value: string, hint: string, extra = ''): string {
  if (pen.edit) return `<${tag}${extra} data-f="${path}" data-hint="${esc(hint)}" aria-label="${esc(hint)}">${esc(value)}</${tag}>`;
  return value.trim() ? `<${tag}${extra}>${esc(tidy(value))}</${tag}>` : '';
}

const act = (pen: Pen, action: string, label: string, cls = 'f-add') => (pen.edit ? `<button type="button" class="${cls}" data-act="${action}"${cls === 'f-x' ? ` aria-label="${esc(label)}" title="${esc(label)}">×` : `>${esc(label)}`}</button>` : '');

function image(pen: Pen, photo: SitePhoto, first = false): string {
  const src = pen.src(photo);
  if (!src) return pen.edit ? '<span class="f-gone">Cette photo n’est pas sur cet appareil</span>' : '';
  return `<img src="${esc(src)}" alt="${esc(photo.alt.trim())}" width="${photo.w}" height="${photo.h}"${first || pen.edit ? '' : ' loading="lazy" decoding="async"'}>`;
}

/** Une photo que l'on touche pour l'agrandir. La même image sert aux deux tailles : elle ne pèse qu'une fois. */
function shot(pen: Pen, b: PhotosBlock, photo: SitePhoto, at: number, last: number): string {
  const img = image(pen, photo);
  const style = ` style="--q:${(photo.w / photo.h).toFixed(3)}"`;
  if (pen.edit || !img || last < 1) return img && `<li${style}>${img}</li>`;
  const id = `photo-${b.id}-${at + 1}`;
  const alt = photo.alt.trim();
  // « Précédente » et « suivante » appuient sur l'autre photo, qui ferme celle-ci ; au clavier, Échap puis Tab y mènent.
  const go = (to: number, cls: string, sign: string) => (to < 0 || to > last ? '' : `<label class="go ${cls}" for="voir-${b.id}-${to + 1}" aria-hidden="true">${sign}</label>`);
  return `<li${style}><div class="shot" id="${id}" popover>${img}<button type="button" class="see" id="voir-${b.id}-${at + 1}" popovertarget="${id}" aria-label="${esc(`Agrandir la photo ${at + 1}${alt ? ` : ${alt}` : ''}`)}"></button>${alt ? `<p class="say" aria-hidden="true">${esc(tidy(alt))}</p>` : ''}${go(at - 1, 'prev', '‹')}${go(at + 1, 'next', '›')}<button type="button" class="go shut" popovertarget="${id}" popovertargetaction="hide" aria-label="Fermer">×</button></div></li>`;
}

const title = (pen: Pen, b: SiteBlock, hint: string) => text(pen, 'h2', `${b.id}.title`, b.title, hint);

function inside(pen: Pen, b: SiteBlock): string {
  const at = (key: string) => `${b.id}.${key}`;
  switch (b.kind) {
    case 'banner': {
      const label = b.button.trim();
      const to = label && !pen.edit ? buttonTarget(pen.site, pen.page, b) : undefined;
      const link = to && (to.contact ? pen.links.contact(to.page, to.page === pen.page.id) : pen.links.page(to.page));
      const big = b.id === pen.first ? text(pen, 'h1', at('title'), b.title, 'Ton nom, ou celui de ton activité') : text(pen, 'h2', at('title'), b.title, 'Titre', ' class="h1"');
      const button = pen.edit ? `<p><span class="btn">${text(pen, 'span', at('button'), b.button, 'Texte du bouton (vide : pas de bouton)')}</span></p>` : link ? `<p><a class="btn" href="${esc(link)}">${esc(label)}</a></p>` : '';
      return `${b.photo ? image(pen, b.photo, true) : ''}<div class="in">${big}${text(pen, 'p', at('subtitle'), b.subtitle, 'Une phrase : ce que tu fais, et où', ' class="lead"')}${button}</div>`;
    }
    case 'text': {
      const words = `<div>${title(pen, b, 'Titre')}${text(pen, 'p', at('body'), b.body, 'Écris ici. La touche Entrée va à la ligne.', ' class="body"')}</div>`;
      return `<div class="in${b.photo ? ' duo' : ''}">${words}${b.photo ? image(pen, b.photo) : ''}</div>`;
    }
    case 'photos': {
      const there = b.photos.filter((p) => pen.edit || pen.src(p));
      const shots = there.map((p, i) => shot(pen, b, p, i, there.length - 1));
      return `<div class="in">${title(pen, b, 'Titre')}<ul class="shots${shots.length === 1 ? ' one' : b.whole ? ' whole' : ''}">${shots.join('')}</ul>${act(pen, `photos:${b.id}`, '＋ Ajouter des photos')}</div>`;
    }
    case 'services': {
      const items = b.items.flatMap((it, i) => {
        if (!pen.edit && !it.name.trim() && !it.detail.trim()) return [];
        const key = (k: string) => at(`items.${i}.${k}`);
        const price = text(pen, 'p', key('price'), it.price, 'Prix (si tu veux)', ' class="price"');
        return [`<li>${text(pen, 'h3', key('name'), it.name, `Service ${i + 1}`)}${text(pen, 'p', key('detail'), it.detail, 'Ce que c’est, en une phrase', ' class="body"')}${price}${act(pen, `item-remove:${b.id}:${i}`, `Retirer le service ${i + 1}`, 'f-x')}</li>`];
      });
      return `<div class="in">${title(pen, b, 'Titre')}<ul class="cards">${items.join('')}</ul>${act(pen, `item-add:${b.id}`, '＋ Ajouter un service')}</div>`;
    }
    case 'hours': {
      const rows = b.items.flatMap((it, i) => {
        if (!pen.edit && !it.hours.trim()) return [];
        const key = (k: string) => at(`items.${i}.${k}`);
        const day = text(pen, 'span', key('day'), it.day, 'Jour') || '';
        const hours = text(pen, 'span', key('hours'), it.hours, '9 h – 18 h, ou Fermé');
        return [`<tr><th scope="row">${day}</th><td>${hours}${act(pen, `item-remove:${b.id}:${i}`, `Retirer la ligne ${i + 1}`, 'f-x')}</td></tr>`];
      });
      return `<div class="in">${title(pen, b, 'Titre')}<table><tbody>${rows.join('')}</tbody></table>${act(pen, `item-add:${b.id}`, '＋ Ajouter une ligne')}${text(pen, 'p', at('note'), b.note, 'Une précision (vacances, sur rendez-vous…)', ' class="body note"')}</div>`;
    }
    case 'contact':
      return `<div class="in">${title(pen, b, 'Titre')}${text(pen, 'p', at('note'), b.note, 'Une phrase pour inviter à te contacter', ' class="body note"')}<ul class="ways">${ways(pen, b)}</ul></div>`;
  }
}

/** Les façons de joindre : le texte écrit, et son bouton quand ce texte permet d'en faire un. */
function ways(pen: Pen, b: ContactBlock): string {
  const all = [
    { key: 'phone', value: b.phone, hint: 'Ton numéro de téléphone', label: 'Appeler', link: phoneLink(b.phone), out: '' },
    { key: 'email', value: b.email, hint: 'Ton adresse e-mail', label: 'Écrire', link: mailLink(b.email), out: '' },
    { key: 'address', value: b.address, hint: 'Ton adresse', label: 'Itinéraire', link: routeLink(b.address), out: ' target="_blank" rel="noopener noreferrer"' },
  ];
  return all
    .filter((w) => pen.edit || w.value.trim())
    .map((w) => {
      const button = pen.edit ? `<span class="btn">${w.label}</span>` : w.link ? `<a class="btn" href="${esc(w.link)}"${w.out} aria-label="${esc(`${w.label} : ${w.value.trim()}`)}">${w.label}</a>` : '';
      return `<li>${text(pen, 'span', `${b.id}.${w.key}`, w.value, w.hint)}${button}</li>`;
    })
    .join('');
}

/** Un lien du menu. En mode `edit`, c'est un bouton : il montre la page, il ne la quitte pas. */
function entry(pen: Pen, page: SitePage, shown: readonly SitePage[]): string {
  const name = esc(pageName(pen.site, page));
  const here = page === pen.page ? ' aria-current="page"' : '';
  if (pen.edit) return `<li><button type="button" data-act="page:${page.id}"${here}${shown.includes(page) ? '' : ' class="f-off" title="Encore vide : pas publiée"'}>${name}</button></li>`;
  return `<li><a href="${esc(pen.links.page(page.id))}"${here}>${name}</a></li>`;
}

/** Le haut d'un site à plusieurs pages : son nom, et le menu. Au-delà de quelques mots, un téléphone le replie. */
function top(pen: Pen, name: string): string {
  const { menu, foot } = siteMenu(pen.site, pen.edit);
  if (menu.length + foot.length < 2) return '';
  const shown = shownPages(pen.site);
  const brand = pen.edit
    ? `<span class="name" data-f="site.name" data-hint="${esc(name)}" aria-label="Le nom du site">${esc(pen.site.name)}</span>`
    : `<a class="name" href="${esc(pen.links.page(pen.site.pages[0]!.id))}">${esc(tidy(name))}</a>`;
  const items = menu.map((p) => entry(pen, p, shown)).join('');
  const long = menu.reduce((sum, p) => sum + pageName(pen.site, p).length + 3, 0) > 32;
  const nav = menu.length < 2 ? '' : `<nav${long ? ' class="long"' : ''} aria-label="Menu"><ul class="links">${items}</ul>${long ? `<details><summary>Menu</summary><ul class="links">${items}</ul></details>` : ''}</nav>`;
  return `<header class="top"><div class="in">${brand}${nav}</div></header>\n`;
}

/** Le bas de chaque page : les pages discrètes, comme les mentions légales. */
function bottom(pen: Pen, name: string): string {
  const { foot } = siteMenu(pen.site, pen.edit);
  if (!foot.length) return '';
  const shown = shownPages(pen.site);
  return `\n<footer class="foot"><div class="in"><span>${esc(tidy(name))}</span><nav aria-label="Bas de page"><ul class="links">${foot.map((p) => entry(pen, p, shown)).join('')}</ul></nav></div></footer>`;
}

/** Une page entière, avec son menu. Les blocs vides ne sont montrés qu'à qui la modifie. */
export function renderPage(site: Site, id: string, mode: RenderMode, { name, src, links }: { name: string; src: PhotoSource; links: SiteLinks }): string {
  const edit = mode === 'edit';
  const page = site.pages.find((p) => p.id === id) ?? site.pages[0]!;
  const home = page === site.pages[0];
  const shown = edit ? page.blocks : page.blocks.filter((b) => !isEmptyBlock(b));
  const contact = shown.find((b) => b.kind === 'contact')?.id;
  const pen: Pen = { edit, src, site, page, links, first: shown.find((b) => b.kind === 'banner' && (edit || b.title.trim()))?.id };
  const own = siteName(site, name);
  let band = false;
  const blocks = shown
    .map((b) => {
      const banner = b.kind === 'banner';
      if (!banner) band = !band;
      const cls = ['b', b.kind, ...(banner ? (b.photo && src(b.photo) ? ['over'] : []) : band ? [] : ['alt'])].join(' ');
      const tag = banner ? 'header' : 'section';
      return `<${tag} class="${cls}"${b.id === contact ? ` id="${links.contactId(page.id)}"` : ''}${edit ? ` data-b="${b.id}"` : ''}>${inside(pen, b)}</${tag}>`;
    })
    .join('\n');
  // Sans bannière, la page garde un grand titre pour qui l'écoute.
  const heading = pen.first || edit ? '' : `<h1 class="sr">${esc(home ? own : pageName(site, page))}</h1>\n`;
  return `${top(pen, own)}<main${home ? '' : ' class="inner"'}>\n${heading}${blocks}\n</main>${bottom(pen, own)}`;
}

const variables = (t: Theme) =>
  `:root{color-scheme:${t.dark ? 'dark' : 'light'};--bg:${t.bg};--bg2:${t.bg2};--ink:${t.ink};--soft:${t.soft};--accent:${t.accent};--on:${t.on};--hero:linear-gradient(135deg,${t.hero[0]},${t.hero[1]});--hero-ink:${t.heroInk};--hero-btn:${t.heroButton?.[0] ?? t.accent};--hero-on:${t.heroButton?.[1] ?? t.on};--font:${t.font};--head:${t.head};--r:${t.round};--line:color-mix(in srgb,var(--ink) 16%,transparent)}`;

/** La mise en page, la même pour tous les thèmes : du téléphone au grand écran. */
const LAYOUT = `
*{box-sizing:border-box}
html{scroll-behavior:smooth;-webkit-text-size-adjust:100%;text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--ink);font:1.0625rem/1.65 var(--font);overflow-wrap:break-word}
h1,h2,h3,p,ul,table{margin:0;padding:0}
button,summary{font:inherit}
h1,h2,h3{font-family:var(--head);font-weight:700;line-height:1.15;text-wrap:balance}
h2{font-size:clamp(1.6rem,1.25rem + 1.6vw,2.5rem);letter-spacing:-.01em;margin-bottom:1.5rem}
h1,.h1{margin:0;font-size:clamp(2.2rem,1.3rem + 4.2vw,4.4rem);letter-spacing:-.02em}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
h3{font-size:1.2rem}
img{display:block;max-width:100%;height:auto;border-radius:var(--r)}
ul{list-style:none}
.b{padding:clamp(3rem,2rem + 5vw,6.5rem) clamp(1.25rem,5vw,4rem)}
.alt{background:var(--bg2)}
.in{max-width:68rem;margin:0 auto}
.body{white-space:pre-line;max-width:42rem}
.btn{display:inline-block;padding:.8em 1.5em;border-radius:var(--r);background:var(--accent);color:var(--on);font-weight:650;line-height:1.2;text-decoration:none}
a.btn:hover{filter:brightness(1.08)}
:focus-visible{outline:3px solid var(--accent);outline-offset:3px}
.top,.foot{position:relative;padding:.7rem clamp(1.25rem,5vw,4rem)}
.top{border-bottom:1px solid var(--line)}
.foot{border-top:1px solid var(--line);color:var(--soft);font-size:.95rem}
.top .in,.foot .in{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:0 2rem}
.name{padding:.5rem 0;color:inherit;font:700 1.25rem/1.3 var(--head);text-decoration:none}
.links{display:flex;flex-wrap:wrap;gap:0 1.5rem}
.links a,.links button{display:block;padding:.65rem 0 .5rem;border:0;border-bottom:3px solid transparent;background:none;color:inherit;text-align:left;text-decoration:none;cursor:pointer}
.links a:hover,.links button:hover{border-color:var(--line)}
.links [aria-current]{border-color:var(--accent)}
.long details{display:none}
summary{display:flex;align-items:center;gap:.6rem;padding:.6rem 0;list-style:none;cursor:pointer}
summary::-webkit-details-marker{display:none}
summary::before{content:"";width:1.15rem;height:.85rem;border-block:2px solid;background:linear-gradient(currentColor,currentColor) center/100% 2px no-repeat}
@media(max-width:759px){
.long>.links{display:none}
.long details{display:block}
.long details .links{position:absolute;z-index:5;inset:100% 0 auto;display:block;padding:.4rem clamp(1.25rem,5vw,4rem) 1rem;border-bottom:1px solid var(--line);background:var(--bg)}
}
.banner{position:relative;display:grid;align-items:center;min-height:min(76vh,44rem);background:var(--hero);color:var(--hero-ink)}
.banner .in{position:relative;width:100%}
.banner .btn{background:var(--hero-btn);color:var(--hero-on)}
.inner .banner{min-height:0;padding-block:clamp(2.5rem,1.5rem + 4vw,5rem)}
.inner .over{min-height:min(48vh,26rem)}
.lead{margin-top:1.2rem;max-width:38rem;font-size:clamp(1.1rem,1rem + .7vw,1.45rem);line-height:1.5}
.banner .in>p:last-child:not(.lead){margin-top:2.2rem}
.over{color:#fff}
.over>img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;border-radius:0}
.over .in{text-shadow:0 1px 14px rgb(0 0 0/.35)}
.over::before{content:"";position:absolute;inset:0;z-index:1;background:rgb(0 0 0/.55)}
.over .in{z-index:2}
.over .btn{text-shadow:none}
.duo{display:grid;gap:clamp(1.5rem,4vw,4rem);align-items:center}
.duo img{width:100%;max-height:34rem;object-fit:cover}
.shots{display:grid;gap:.9rem;grid-template-columns:repeat(auto-fill,minmax(min(100%,15rem),1fr))}
.shots:has(>li:nth-child(4)){grid-template-columns:repeat(auto-fill,minmax(min(calc(50% - .45rem),15rem),1fr))}
.shots li{aspect-ratio:4/3}
.shots img{width:100%;height:100%;object-fit:cover}
.shots.one{display:block}
.shots.one li{aspect-ratio:auto}
.shots.one img{width:auto;height:auto;max-height:40rem}
.whole{display:flex;flex-wrap:wrap}
.whole::after{content:"";flex:10 1 0}
.whole li{flex:var(--q) 1 min(100%,calc(var(--q)*13rem));aspect-ratio:var(--q)}
.shot{display:block;position:relative;inset:auto;width:100%;height:100%;max-width:none;max-height:none;margin:0;border:0;padding:0;overflow:visible;background:none;color:inherit}
.see{position:absolute;inset:0;width:100%;height:100%;padding:0;border:0;border-radius:var(--r);background:none;cursor:zoom-in}
.go,.say{display:none}
.shot:popover-open{position:fixed;inset:0;display:grid;grid-template-rows:minmax(0,1fr) auto;height:100vh;height:100dvh;background:#0b0b0d;color:#fff}
.shot:popover-open img{min-height:0;border-radius:0;object-fit:contain}
.shot:popover-open .see{border-radius:0;outline-offset:-3px;cursor:zoom-out}
.shot:popover-open .say{display:block;max-width:46rem;margin:0 auto;padding:.8rem 1.25rem 1.1rem;text-align:center}
.shot:popover-open .go{position:absolute;z-index:1;display:grid;place-items:center;width:3rem;height:3rem;padding:0;border:0;border-radius:50%;background:rgb(0 0 0/.65);color:#fff;font:1.9rem/1 system-ui,sans-serif;cursor:pointer}
.go.shut{top:max(.8rem,env(safe-area-inset-top));right:.8rem}
.go.prev{left:.8rem;top:calc(50% - 1.5rem)}
.go.next{right:.8rem;top:calc(50% - 1.5rem)}
@supports not selector(:popover-open){.see{display:none}}
.cards{display:grid;gap:1rem;grid-template-columns:repeat(auto-fit,minmax(min(100%,16rem),1fr))}
.cards li{position:relative;display:flex;flex-direction:column;gap:.5rem;padding:1.5rem;border:1px solid var(--line);border-radius:var(--r)}
.cards .body{color:var(--soft)}
.price{margin-top:auto;padding-top:.4rem;color:var(--accent);font-weight:700}
table{width:100%;max-width:34rem;border-collapse:collapse}
th,td{padding:.7rem 0;border-bottom:1px solid var(--line);text-align:left;vertical-align:top;font-weight:inherit}
th{width:40%;padding-right:1rem;color:var(--soft)}
.hours .note{margin-top:1.2rem;color:var(--soft)}
.contact .note{margin-bottom:1.5rem}
.ways{display:grid;gap:.9rem;max-width:42rem}
.ways li{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:.8rem 1.5rem;padding:1.1rem 1.3rem;border:1px solid var(--line);border-radius:var(--r)}
.ways li>span:first-child{flex:1 1 12rem;min-width:0;overflow-wrap:anywhere;font-size:1.1rem}
@media(min-width:760px){.duo{grid-template-columns:1.15fr 1fr}}
@media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}}
html:has(.shot){scroll-behavior:auto}
@media print{.banner{min-height:0}.btn{border:1px solid}.top nav,.foot nav{display:none}}
`;

/** Toutes les pages dans un seul fichier : une seule se voit, celle que l'adresse désigne, sinon l'accueil. */
const TOGETHER = `
.page{display:none}
.page:target,.page:has(:target){display:block}
body:not(:has(.page:target,.page :target))>.page:first-child{display:block}
@supports not selector(:has(*)){.page{display:block}}
`;

/** Les repères de la page à modifier : ce qui s'écrit, ce qui est choisi, ce qui s'ajoute. */
const EDIT = `
html{scroll-behavior:auto}
[data-b]{cursor:pointer}
[data-b][data-on]{box-shadow:inset 0 0 0 3px var(--accent)}
[data-f]{cursor:text;border-radius:4px;outline:1px dashed transparent;outline-offset:5px;min-width:3ch;transition:outline-color .15s}
span[data-f]{display:inline-block}
[data-f]:hover{outline-color:color-mix(in srgb,currentColor 45%,transparent)}
[data-f]:focus{outline:2px solid currentColor}
[data-f]:empty::before{content:attr(data-hint);opacity:.62;font-style:italic;pointer-events:none}
.f-add,.f-x{font:600 .95rem/1.2 system-ui,sans-serif;color:var(--ink);background:transparent;border:1.5px dashed var(--soft);border-radius:.7rem;cursor:pointer}
.f-add{margin-top:1.2rem;padding:.8rem 1.1rem;min-height:44px}
.f-add:hover,.f-x:hover{border-style:solid}
.f-add:focus-visible,.f-x:focus-visible{outline:3px solid var(--accent);outline-offset:2px}
.f-x{width:32px;height:32px;padding:0;border:0;color:var(--soft);font-size:1.2rem}
.cards .f-x{position:absolute;top:.35rem;right:.35rem}
.cards h3{padding-right:1.6rem}
td{position:relative;padding-right:2.4rem}
td .f-x{position:absolute;top:.4rem;right:0}
.name[data-f]:empty::before{opacity:1;font-style:normal}
.f-off{opacity:.55;font-style:italic}
.shots>li:has(.f-gone){aspect-ratio:auto}
.f-gone{display:grid;place-items:center;min-height:9rem;padding:1rem;text-align:center;border:1.5px dashed var(--soft);border-radius:var(--r);color:var(--soft)}
.banner>.f-gone{position:absolute;inset:auto 1rem 1rem auto;min-height:0;color:inherit;border-color:currentColor}
.banner>.in{z-index:2}
`;

/** La mise en page et les couleurs d'un site. */
export const siteCss = (site: Site, mode: RenderMode): string => variables(themeOf(site.theme)) + LAYOUT + (mode === 'edit' ? EDIT : '');

const oneLine = (t: string) => t.replace(/\s+/g, ' ').trim();

/** Le nom du site : celui qu'on lui a donné, sinon le titre de son accueil, sinon le nom du projet. */
export function siteName(site: Site, project: string): string {
  const banner = site.pages[0]!.blocks.find((b) => b.kind === 'banner' && b.title.trim());
  return oneLine(site.name) || oneLine(banner?.title ?? '') || oneLine(project) || 'Mon site';
}

/** La première phrase d'une page : celle de sa bannière, sinon son premier texte. */
function firstWords(page: SitePage): string {
  for (const kind of ['banner', 'text'] as const) for (const b of page.blocks) if (b.kind === kind) {
    const line = oneLine(b.kind === 'banner' ? b.subtitle : b.kind === 'text' ? b.body : '');
    if (line) return line;
  }
  return '';
}

/** Ce que montrent l'onglet du navigateur, les moteurs de recherche et un lien partagé : un titre et une phrase. */
export function siteAbout(site: Site, name: string, page: SitePage = site.pages[0]!): { title: string; description: string } {
  const own = siteName(site, name);
  const home = page === site.pages[0];
  const line = (home ? oneLine(site.about) : '') || firstWords(page) || oneLine(site.about) || firstWords(site.pages[0]!);
  const chars = [...line];
  // Trop long : coupé à la fin d'un mot.
  const short = chars.length > 200 ? `${chars.slice(0, 198).join('').replace(/\s+\S*$/, '')}…` : line;
  return { title: home ? own : `${pageName(site, page)} · ${own}`, description: short };
}

/** Une petite icône d'onglet : la première lettre du site, aux couleurs du thème. */
function icon(site: Site, name: string): string {
  const t = themeOf(site.theme);
  const letter = esc([...siteName(site, name)][0]!.toUpperCase());
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="${t.accent}"/><text x="32" y="45" font-family="system-ui,sans-serif" font-size="38" font-weight="700" text-anchor="middle" fill="${t.on}">${letter}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/**
 * Ce que la page a le droit de faire : montrer ses images et sa mise en page. Aucun programme, aucun
 * formulaire, aucune demande à un autre site.
 */
const policy = (images: string) => `default-src 'none'; img-src ${images}; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'`;

/** L'image d'un lien partagé : son fichier dans le site, sa taille, et ce qu'elle montre. */
export interface ShareImage {
  file: string;
  w: number;
  h: number;
  alt: string;
}

/**
 * Ce que lisent WhatsApp, Messages, Facebook… quand on leur donne le lien. L'image doit y avoir son
 * adresse complète : sans l'adresse du site, il n'y a que le titre et la phrase. L'adresse de la page
 * n'est pas écrite : beaucoup d'hébergeurs la raccourcissent (`galerie.html` devient `galerie`), et
 * Facebook tournerait alors en rond.
 */
function shareTags(site: Site, name: string, page: SitePage, image: ShareImage | undefined): string {
  const { title: heading, description } = siteAbout(site, name, page);
  const address = siteAddress(site.address);
  const tags: [string, string][] = [['og:type', 'website'], ['og:site_name', siteName(site, name)], ['og:title', heading], ['og:description', description]];
  if (address && image) tags.push(['og:image', address + image.file], ['og:image:type', 'image/jpeg'], ['og:image:width', String(image.w)], ['og:image:height', String(image.h)], ['og:image:alt', image.alt]);
  const lines = tags.filter(([, value]) => value).map(([key, value]) => `<meta property="${key}" content="${esc(value)}">\n`);
  return `${lines.join('')}${address && image ? '<meta name="twitter:card" content="summary_large_image">\n' : ''}`;
}

function wholeFile(site: Site, name: string, page: SitePage, extra: { css: string; tags: string; body: string }): string {
  const { title: heading, description } = siteAbout(site, name, page);
  return `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy("'self' data: file:")}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>${esc(heading)}</title>
${description ? `<meta name="description" content="${esc(description)}">\n` : ''}${extra.tags}<link rel="icon" href="${esc(icon(site, name))}">
<style>${siteCss(site, 'page')}${extra.css}</style>
</head>
<body>
${extra.body}
</body>
</html>
`;
}

/** Une page publiée, dans son fichier. `src` dit où est chaque photo ; `image`, celle du lien partagé. */
export function sitePage(site: Site, { name, src, page = site.pages[0]!, image }: { name: string; src: PhotoSource; page?: SitePage | undefined; image?: ShareImage | undefined }): string {
  return wholeFile(site, name, page, { css: '', tags: shareTags(site, name, page, image), body: renderPage(site, page.id, 'page', { name, src, links: fileLinks(site) }) });
}

/** Tout le site dans un seul fichier, à ouvrir ou à envoyer : on passe d'une page à l'autre, sans aucun programme. */
export function siteTogether(site: Site, { name, src }: { name: string; src: PhotoSource }): string {
  const pages = shownPages(site);
  if (pages.length === 1) return sitePage(site, { name, src });
  const links = innerLinks(site);
  const body = pages.map((p) => `<div class="page" id="${links.pageId(p.id)}">\n${renderPage(site, p.id, 'page', { name, src, links })}\n</div>`).join('\n');
  return wholeFile(site, name, site.pages[0]!, { css: TOGETHER, tags: '', body });
}

/** La page vide où Forge dessine le site à modifier : la même mise en page, et elle non plus n'exécute rien. */
export const editorPage = (): string => `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy('blob: data:')}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Ton site</title>
<style id="mise-en-page"></style>
</head>
<body><div id="site"></div></body>
</html>`;
