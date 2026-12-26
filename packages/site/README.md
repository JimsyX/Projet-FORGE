# @eco/site — un site fait sans coder, d'une à douze pages (phases 15-3a et 15-3b)

> **En clair** : un site a des pages, une page est une pile de blocs (bannière, texte, photos, services, horaires,
> contact), et un thème habille le tout. Cette brique garde ces pages, dit ce qui manque avant de publier, et écrit les
> vraies pages, avec leur menu, leur galerie et ce que montre un lien partagé. Elle ne dépend de
> rien, n'exécute rien et n'utilise aucune IA : les mêmes blocs donnent toujours les mêmes pages.

```ts
import { addPage, checkSite, newSite, pageFile, setText, shownPages, sitePage, siteTogether } from '@eco/site';

let site = newSite('Salon de Léa', 'showcase'); // ou portfolio, blog, shop, docs
site = setText(site, 'b2.body', 'Je coiffe depuis dix ans.'); // un nouveau site : l'ancien reste, pour « Annuler »
site = addPage(site, 'gallery')!.site; // une page « Galerie », dans le menu (`undefined` : le site est plein)
checkSite(site, (photoId) => true); // ce qui empêche de publier, ce qui manque, bon à savoir

const about = { name: 'Salon de Léa', src: (photo) => `photos/${photo.id}.webp` };
for (const page of shownPages(site)) save(pageFile(site, page.id), sitePage(site, { ...about, page })); // une page, un fichier
siteTogether(site, about); // toutes les pages dans un seul fichier
```

| Fichier | Rôle |
|---|---|
| `src/site.ts` | Les pages, leurs blocs et leurs textes, chaque geste (ajouter, copier, déplacer, envoyer sur une autre page, retirer…), leurs limites, et `readSite` : la relecture prudente d'un site venu d'ailleurs. Un site fait avant les pages (format 1) devient l'accueil ; un format plus récent se reconnaît (`isNewerSite`) et n'est pas touché |
| `src/links.ts` | Le nom et l'adresse de chaque page (`a-propos.html`), les liens entre elles, et l'adresse du site en ligne |
| `src/themes.ts` | Les six thèmes. Un test mesure le contraste de chaque texte sur son fond |
| `src/contact.ts` | « Appeler », « Écrire », « Itinéraire » : un numéro, un e-mail ou une adresse mal écrits ne donnent pas de bouton |
| `src/check.ts` | Ce que Forge dit avant de publier, et ce qui en découle : les pages publiées, le menu, l'image du lien |
| `src/render.ts` | Les pages : le **même** dessin sert à l'éditeur et au site publié |

L'éditeur est dans Forge (`apps/forge-web/src/views/SiteStudio.tsx`), avec les photos et la publication
(`views/site/`).

## Ce que le site publié garantit

- **Aucun programme, aucun cookie, aucune demande à un autre site** : la règle de chaque page
  (`Content-Security-Policy`) l'interdit au navigateur lui-même. Le menu qui se déplie est un `<details>`, la photo qui
  s'agrandit un `popover`, et les pages d'un seul fichier se montrent avec `:target` : tout est dans le navigateur. Les lettres sont celles de l'appareil.
- **Un texte reste un texte** : ce qui est écrit est échappé ; `<script>` s'affiche, il ne s'exécute pas.
- **Rien de vide n'est publié** : un bloc sans contenu, un service sans nom, un bouton qui ne mène nulle part, une page
  qui n'a que sa bannière (ni elle, ni son lien dans le menu).
- Sur chaque page, un seul grand titre, des titres dans l'ordre, une description pour chaque photo, la taille des photos connue
  d'avance (la page ne saute pas en se chargeant).

- Un navigateur trop ancien pour agrandir une photo (avant 2024) la montre simplement dans la page.

## Ce que montre un lien partagé

Chaque page dit son titre et sa phrase (`og:title`, `og:description`). L'image (`og:image`) demande une adresse
complète : elle n'est écrite que si l'on a donné celle du site (`site.address`). Forge la prépare
(`apps/forge-web/src/views/site/share.ts`) en 1200 × 630 points, et son nom change avec elle : les messageries gardent
longtemps en mémoire l'image d'une adresse déjà vue.

## Pas encore

Les mots que Forge écrit (« Appeler », « Écrire », « Agrandir la photo »…) sont en français. Un formulaire, une vente en
ligne ou un espace membre demandent un serveur : pas dans cette étape. Voir ADR-149 et ADR-151.
