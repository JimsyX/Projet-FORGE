/**
 * La page d'un site (15-3a), écrite en HTML.
 *
 * En clair : une seule fonction dessine la page que l'on modifie dans Forge et celle que l'on publie.
 * Ce que tu vois est donc ce que tes visiteurs verront. La page publiée ne contient **aucun
 * programme** : ni JavaScript, ni cookie, ni police ou image prise ailleurs. Sa politique de sécurité
 * l'interdit d'ailleurs au navigateur.
 *
 * Tout texte passe par `esc` : il s'affiche, il n'est jamais lu comme du code.
 */
import { isEmptyBlock } from './check.ts';
import { mailLink, phoneLink, routeLink } from './contact.ts';
import { type ContactBlock, type Site, type SiteBlock, type SitePhoto } from './site.ts';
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
  /** Il y a un bloc Contact à montrer : le bouton de la bannière y mène. */
  contact: string | undefined;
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

const title = (pen: Pen, b: SiteBlock, hint: string) => text(pen, 'h2', `${b.id}.title`, b.title, hint);

function inside(pen: Pen, b: SiteBlock): string {
  const at = (key: string) => `${b.id}.${key}`;
  switch (b.kind) {
    case 'banner': {
      const label = b.button.trim();
      const button = pen.edit ? `<p><span class="btn">${text(pen, 'span', at('button'), b.button, 'Texte du bouton (vide : pas de bouton)')}</span></p>` : label && pen.contact ? `<p><a class="btn" href="#contact">${esc(label)}</a></p>` : '';
      return `${b.photo ? image(pen, b.photo, true) : ''}<div class="in">${text(pen, 'h1', at('title'), b.title, 'Ton nom, ou celui de ton activité')}${text(pen, 'p', at('subtitle'), b.subtitle, 'Une phrase : ce que tu fais, et où', ' class="lead"')}${button}</div>`;
    }
    case 'text': {
      const words = `<div>${title(pen, b, 'Titre')}${text(pen, 'p', at('body'), b.body, 'Écris ici. La touche Entrée va à la ligne.', ' class="body"')}</div>`;
      return `<div class="in${b.photo ? ' duo' : ''}">${words}${b.photo ? image(pen, b.photo) : ''}</div>`;
    }
    case 'photos': {
      const shots = b.photos.map((p) => image(pen, p)).filter(Boolean);
      return `<div class="in">${title(pen, b, 'Titre')}<div class="shots${shots.length === 1 ? ' one' : ''}">${shots.join('')}</div>${act(pen, `photos:${b.id}`, '＋ Ajouter des photos')}</div>`;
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

/** Le contenu de la page : ses blocs, dans l'ordre. Les blocs vides ne sont montrés qu'à qui la modifie. */
export function renderBlocks(site: Site, mode: RenderMode, src: PhotoSource): string {
  const edit = mode === 'edit';
  const shown = edit ? site.blocks : site.blocks.filter((b) => !isEmptyBlock(b));
  const contact = shown.find((b) => b.kind === 'contact')?.id;
  const pen: Pen = { edit, src, contact };
  let band = false;
  return shown
    .map((b) => {
      const banner = b.kind === 'banner';
      if (!banner) band = !band;
      const cls = ['b', b.kind, ...(banner ? (b.photo && src(b.photo) ? ['over'] : []) : band ? [] : ['alt'])].join(' ');
      const tag = banner ? 'header' : 'section';
      return `<${tag} class="${cls}"${b.id === contact ? ' id="contact"' : ''}${edit ? ` data-b="${b.id}"` : ''}>${inside(pen, b)}</${tag}>`;
    })
    .join('\n');
}

const variables = (t: Theme) =>
  `:root{color-scheme:${t.dark ? 'dark' : 'light'};--bg:${t.bg};--bg2:${t.bg2};--ink:${t.ink};--soft:${t.soft};--accent:${t.accent};--on:${t.on};--hero:linear-gradient(135deg,${t.hero[0]},${t.hero[1]});--hero-ink:${t.heroInk};--hero-btn:${t.heroButton?.[0] ?? t.accent};--hero-on:${t.heroButton?.[1] ?? t.on};--font:${t.font};--head:${t.head};--r:${t.round};--line:color-mix(in srgb,var(--ink) 16%,transparent)}`;

/** La mise en page, la même pour tous les thèmes : du téléphone au grand écran. */
const LAYOUT = `
*{box-sizing:border-box}
html{scroll-behavior:smooth;-webkit-text-size-adjust:100%;text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--ink);font:1.0625rem/1.65 var(--font);overflow-wrap:break-word}
h1,h2,h3,p,ul,table{margin:0;padding:0}
h1,h2,h3{font-family:var(--head);font-weight:700;line-height:1.15;text-wrap:balance}
h1{font-size:clamp(2.2rem,1.3rem + 4.2vw,4.4rem);letter-spacing:-.02em}
h2{font-size:clamp(1.6rem,1.25rem + 1.6vw,2.5rem);letter-spacing:-.01em;margin-bottom:1.5rem}
h3{font-size:1.2rem}
img{display:block;max-width:100%;height:auto;border-radius:var(--r)}
ul{list-style:none}
.b{padding:clamp(3rem,2rem + 5vw,6.5rem) clamp(1.25rem,5vw,4rem)}
.alt{background:var(--bg2)}
.in{max-width:68rem;margin:0 auto}
.body{white-space:pre-line;max-width:42rem}
.btn{display:inline-block;padding:.8em 1.5em;border-radius:var(--r);background:var(--accent);color:var(--on);font-weight:650;line-height:1.2;text-decoration:none}
a.btn:hover{filter:brightness(1.08)}
a:focus-visible{outline:3px solid var(--accent);outline-offset:3px}
.banner{position:relative;display:grid;align-items:center;min-height:min(76vh,44rem);background:var(--hero);color:var(--hero-ink)}
.banner .in{position:relative;width:100%}
.banner .btn{background:var(--hero-btn);color:var(--hero-on)}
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
.shots img{width:100%;height:100%;aspect-ratio:4/3;object-fit:cover}
.shots.one{display:block}
.shots.one img{width:auto;height:auto;max-height:40rem;aspect-ratio:auto}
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
@media print{.banner{min-height:0}.btn{border:1px solid}}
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
.f-gone{display:grid;place-items:center;min-height:9rem;padding:1rem;text-align:center;border:1.5px dashed var(--soft);border-radius:var(--r);color:var(--soft)}
.banner>.f-gone{position:absolute;inset:auto 1rem 1rem auto;min-height:0;color:inherit;border-color:currentColor}
.banner>.in{z-index:2}
`;

/** La mise en page et les couleurs d'un site. */
export const siteCss = (site: Site, mode: RenderMode): string => variables(themeOf(site.theme)) + LAYOUT + (mode === 'edit' ? EDIT : '');

/** Le nom de la page dans l'onglet du navigateur, et la phrase que montrent les moteurs de recherche. */
export function siteAbout(site: Site, name: string): { title: string; description: string } {
  const one = (t: string) => t.replace(/\s+/g, ' ').trim();
  let heading = '';
  let line = '';
  for (const b of site.blocks) {
    if (b.kind === 'banner') {
      heading ||= one(b.title);
      line ||= one(b.subtitle);
    } else if (b.kind === 'text') line ||= one(b.body);
  }
  const chars = [...line];
  // Trop long : coupé à la fin d'un mot.
  const short = chars.length > 160 ? `${chars.slice(0, 158).join('').replace(/\s+\S*$/, '')}…` : line;
  return { title: heading || one(name) || 'Mon site', description: short };
}

/** Une petite icône d'onglet : la première lettre du site, aux couleurs du thème. */
function icon(site: Site, name: string): string {
  const t = themeOf(site.theme);
  const letter = esc([...siteAbout(site, name).title][0]!.toUpperCase());
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="${t.accent}"/><text x="32" y="45" font-family="system-ui,sans-serif" font-size="38" font-weight="700" text-anchor="middle" fill="${t.on}">${letter}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/**
 * Ce que la page a le droit de faire : montrer ses images et sa mise en page. Aucun programme, aucun
 * formulaire, aucune demande à un autre site.
 */
const policy = (images: string) => `default-src 'none'; img-src ${images}; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'`;

/** La page publiée, entière. `src` dit où est chaque photo : écrite dans la page, ou un fichier à côté. */
export function sitePage(site: Site, { name, src }: { name: string; src: PhotoSource }): string {
  const { title: heading, description } = siteAbout(site, name);
  return `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy("'self' data: file:")}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>${esc(heading)}</title>
${description ? `<meta name="description" content="${esc(description)}">\n` : ''}<link rel="icon" href="${esc(icon(site, name))}">
<style>${siteCss(site, 'page')}</style>
</head>
<body>
<main>
${renderBlocks(site, 'page', src)}
</main>
</body>
</html>
`;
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
<body><main id="site"></main></body>
</html>`;
