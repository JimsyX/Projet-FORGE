# @eco/site — un site d'une page, sans coder (depuis la phase 15-3a)

> **En clair** : un site est une pile de blocs (bannière, texte, photos, services, horaires, contact) et un thème.
> Cette brique garde ces blocs, dit ce qui manque avant de publier, et écrit la vraie page. Elle ne dépend de
> rien, n'exécute rien et n'utilise aucune IA : les mêmes blocs donnent toujours la même page.

```ts
import { addBlock, checkSite, newSite, setText, sitePage } from '@eco/site';

let site = newSite('Salon de Léa', 'showcase'); // ou portfolio, blog, shop, docs
site = setText(site, 'b2.body', 'Je coiffe depuis dix ans.'); // un nouveau site : l'ancien reste, pour « Annuler »
checkSite(site, (photoId) => true); // ce qui empêche de publier, ce qui manque, bon à savoir
sitePage(site, { name: 'Salon de Léa', src: (photo) => `photos/${photo.id}.webp` }); // la page entière
```

| Fichier | Rôle |
|---|---|
| `src/site.ts` | Les blocs et leurs textes, chaque geste (ajouter, copier, déplacer, retirer…), leurs limites, et `readSite` : la relecture prudente d'un site venu d'ailleurs |
| `src/themes.ts` | Les six thèmes. Un test mesure le contraste de chaque texte sur son fond |
| `src/contact.ts` | « Appeler », « Écrire », « Itinéraire » : un numéro, un e-mail ou une adresse mal écrits ne donnent pas de bouton |
| `src/check.ts` | Ce que Forge dit avant de publier |
| `src/render.ts` | La page : le **même** dessin sert à l'éditeur et à la page publiée |

L'éditeur est dans Forge (`apps/forge-web/src/views/SiteStudio.tsx`), avec les photos et la publication
(`views/site/`).

## Ce que la page publiée garantit

- **Aucun programme, aucun cookie, aucune demande à un autre site** : sa règle (`Content-Security-Policy`) l'interdit
  au navigateur lui-même. Les lettres sont celles de l'appareil.
- **Un texte reste un texte** : ce qui est écrit est échappé ; `<script>` s'affiche, il ne s'exécute pas.
- **Rien de vide n'est publié** : un bloc sans contenu, un service sans nom, un bouton qui ne mène nulle part.
- Un seul grand titre, des titres dans l'ordre, une description pour chaque photo, la taille des photos connue
  d'avance (la page ne saute pas en se chargeant).

## Pas encore

Une seule page, en français pour les mots que Forge écrit (« Appeler », « Écrire »…). Plusieurs pages, un menu et l'image
montrée quand on partage le lien viennent avec 15-3b. Un formulaire, une vente en ligne ou un espace membre
demandent un serveur : pas dans cette étape. Voir ADR-149.
