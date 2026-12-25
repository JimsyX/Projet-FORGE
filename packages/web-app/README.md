# @eco/web-app — les projets web, dans leur boîte (depuis la phase 15-1)

> **En clair** : un jeu fait avec Google AI Studio (ou un autre outil du web) est un petit site. Cette brique
> le prend dans un `.zip`, dit ce qui marchera, et le lance dans une **boîte fermée** : il a son écran, ses
> sons, le clavier, la souris, les doigts et la manette, mais ni Internet, ni les données de Forge ou de
> Boreal, ni les autres jeux. Forge et Boreal se servent de la même brique : un jeu qui marche dans l'un
> marche dans l'autre. Aucune IA, aucun serveur.

```ts
import { openWebApp, readWebApp, WebAppShelf } from '@eco/web-app';

const app = await readWebApp(zip, 'mon-jeu.zip'); // vérifié, ou refusé avec une phrase (WebAppError)
const player = openWebApp(element, app, { keep, onState }); // keep : où ranger sa progression
await player.stop(); // terminé quand la progression est rangée
```

L'application qui s'en sert ajoute `webAppBox()` (`@eco/web-app/vite`) à sa configuration Vite : il fabrique
la page de la boîte (`boite.html`) et pose le verrou `frame-src 'self'`.

Une application **installée** (Tauri), dont le pont atteint tous les cadres, ouvre plutôt le jeu dans une fenêtre
qui n'a droit à rien : `webAppBox({ window: … })` fabrique alors aussi `jeu.html`, une page qui ne contient que
`playInWindow(armoire)` et prend le numéro du projet dans son adresse (`?projet=…`). Voir ADR-146 et
`apps/forge-desktop/src-tauri/src/web_game.rs`.

## Publier (15-2)

Dans Forge, « 🚀 Publier » fait du projet une application **Android** (APK, ou fichier pour Google Play),
**Windows** ou **Linux**. Rien n'est reconstruit : ses fichiers partent tels quels dans les lecteurs que Forge a
déjà ([`apps/player-android`](../../apps/player-android/README.md),
[`apps/player-desktop`](../../apps/player-desktop/README.md)).

```ts
const file = await packWebApp(app, 'Mon jeu'); // un seul fichier, `jeu.forgeweb` : 64 Mo au plus
const same = await unpackWebApp(new Blob([file])); // ce que fait l'application publiée
await screenOf(app); // 'landscape' | 'portrait' | 'any' : ce que le jeu dit de l'écran
```

`webAppBox({ alone: … })` fabrique `jeu-web.html`, la page de l'application publiée : elle prend `./jeu.forgeweb`
à côté d'elle, ouvre la boîte `./boite.html`, et garde la partie dans l'application (`eco-jeu-web`). Avant de
fermer, l'application appelle `window.ecoFermer()` et attend `data-ferme="oui"` sur la page. Au joueur, elle ne dit
que ce qui le touche ; les remarques sur le code sont pour l'auteur, dans Forge. Voir ADR-147.

## Ce qu'il faut donner

Le `.zip` du projet **construit** (le dossier `dist` de « npm run build »). Le `.zip` qu'AI Studio donne à
télécharger contient le code **avant** construction : il est reconnu, et refusé avec la marche à suivre.
Limites : 150 Mo, 5 000 fichiers, 250 Mo une fois déplié.

## Ce qui marche

Vérifié par un projet d'essai fait comme ceux d'AI Studio (`test/app` : React 19, TypeScript, Vite ; 38 essais)
dans Chrome, Firefox et WebKit (le moteur de Safari), dans Chrome 113 (celui de l'émulateur Android), et par un
vrai jeu d'AI Studio, Bastion Zéro, dans Chrome.

| Famille | Détail |
|---|---|
| Programmes | modules, `import()` à la demande, `import.meta.url`, `eval`, WebAssembly, workers (ordinaires et modules) |
| Écran | DOM, SVG, Canvas 2D, WebGL et WebGL2, CSS et ses images, polices rangées dans le projet, plein écran |
| Son | `<audio>`, Web Audio, AudioWorklet |
| Jouer | clavier, souris (viseur compris), doigts, manette |
| Fichiers du projet | `fetch`, `XMLHttpRequest`, images, `srcset`, textures, modèles 3D |
| Garder | `localStorage` (5 Mo de texte), rangé par l'application, projet par projet |
| Pages | plusieurs pages, formulaires, historique, rechargement |

## Ce qui ne marche pas, et que le bilan annonce

Un projet un peu ancien d'AI Studio charge souvent **Tailwind en ligne** : il se joue, mais sans ses couleurs ni sa
mise en page. Le bilan donne la phrase à demander à AI Studio pour l'installer dans le projet.

Internet (donc Gemini, Firebase, Supabase, le jeu en ligne à plusieurs, les programmes pris sur un « CDN »),
la caméra, le micro, la position, `SharedArrayBuffer`. `IndexedDB` n'est pas encore gardé. `location.href`
vers une autre page du projet ramène à l'accueil (un lien, lui, marche).

## Comment

| Fichier | Rôle |
|---|---|
| `src/archive.ts` | Lit le `.zip` avec des bornes ; refuse un fichier abîmé, chiffré ou trop gros |
| `src/web-app.ts` | Trouve l'accueil, le nom, l'image ; retire une clé d'accès oubliée dans le code |
| `src/compatibility.ts` | Le bilan : technologies reconnues, ce qui manquera |
| `src/address.ts`, `src/modules.ts` | Les adresses du projet, et ses programmes préparés pour la mémoire |
| `src/play.ts` | Le cadre fermé, la progression, les échecs dits en clair |
| `src/screen.ts` | Une page qui ne montre qu'un projet, sur toute sa surface |
| `src/window.ts` | … dans la fenêtre à part de Forge installé |
| `src/alone.ts` | … seul dans son application publiée |
| `src/pack.ts` | Tout le projet dans un seul fichier, pour l'y ranger |
| `src/box/` | Ce qui tourne **dans** la boîte : fichiers servis depuis la mémoire, `localStorage`, workers |
| `src/shelf.ts` | L'armoire (IndexedDB) : une base par application, un tiroir par projet |
| `src/vite.ts` | Les pages (la boîte, la fenêtre du jeu, le jeu publié) et leurs règles de sécurité |

Sécurité : [SECURITY §15](../../docs/SECURITY.md). Décisions : ADR-145, ADR-146, ADR-147.
