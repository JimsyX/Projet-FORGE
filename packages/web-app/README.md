# @eco/web-app — les projets web, dans leur boîte (depuis la phase 15-1)

> **Un seul nom** (ADR-172, 28/12/2026) : **BoréalFX** est le moteur graphique, et « BoréalFX · Ludothèque » l'application
> où l'on joue. Plus ancien, « Boreal » désigne ici cette ludothèque. Dans le code, `boreal` reste son identifiant.

> **En clair** : un jeu fait avec Google AI Studio, ou exporté « pour le web » par Unity, Godot ou Construct, est un
> petit site. Cette brique le prend dans un `.zip` (ou l'APK qui le contient, ou une seule page `.html`), dit ce qui marchera, et le lance dans une **boîte fermée** : il a son écran, ses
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

## Ses personnages (16-1)

Un jeu peut laisser Forge remplacer ses personnages par ceux de « Mes personnages ». Il a pour cela, à sa racine,
une fiche `personnages.json` :

```json
{ "format": "forge-personnages", "version": 1, "slots": [{ "id": "eva", "name": "Eva" }] }
```

`withCharacter` range le modèle choisi dans `personnages/eva.glb` et ajoute à sa place `file` (son adresse) et
`character` (son nom, l'empreinte de ses réglages). **Le jeu lit la fiche** à son démarrage : une place sans `file`
garde son personnage. Le modèle a le squelette de Forge (68 os, sans rotation au repos), en mètres ; au jeu de le
faire bouger. `keepCharacters` reporte les choix sur une nouvelle version du jeu. Voir ADR-166.

Une place peut aussi avoir une `recipe` : les réglages d'atelier du personnage livré avec le jeu, dans le fichier
`model`. « Modifier » le fait alors entrer dans « Mes personnages ».
`node apps/forge-web/scripts/personnages-d-un-jeu.mjs <dossier>` fabrique tous ces fichiers d'après leurs recettes.

## Sa lumière et ses mises à jour (16-2)

Deux autres fiches, à la racine du jeu elles aussi, et que **le jeu lit** à son démarrage.

`rendu.json` : des réglages de 0 à 100, parmi `LOOK_SETTINGS`. À 50 (100 pour `style`), le jeu est tel qu'il a été
fait. `withLook` les change, `keepLook` les reporte sur une nouvelle version du jeu.

```json
{ "format": "forge-rendu", "version": 1, "settings": { "exposure": 50, "sun": 50, "fog": 50, "style": 100 } }
```

`jeu.json` : où sont ses versions construites (une publication GitHub, et le nom du `.zip`), et son application
Android.

```json
{
  "format": "forge-jeu", "version": 1, "id": "mon-jeu", "build": 12,
  "update": { "github": "Studio/Mon-Jeu", "tag": "derniere", "file": "jeu.zip" },
  "android": "com.studio.jeu"
}
```

« Mettre à jour le jeu » prend ce `.zip` (backend de Forge, `src-tauri/src/game_update.rs`), y remet les choix faits
dans Forge, puis le remet à l'application installée : l'action `app.ecosysteme.forge.action.UPDATE_GAME`, le type
`application/zip`, et une adresse `content://` à lire. À l'application de vérifier que l'envoi vient de
`app.ecosysteme.forge` (`getCallingPackage()`), de demander, de ranger les fichiers à côté des anciens, et de répondre
`RESULT_OK`. Strain Chronicles (`android-app/`) sert d'exemple : une version qui ne démarre pas y laisse la place à la
précédente. Voir ADR-170.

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

Le `.zip` du projet **construit** : le dossier `dist` de « npm run build », ou ce qu'un outil de création exporte
« pour le web ». Le `.zip` qu'AI Studio donne à télécharger contient le code **avant** construction : il est
reconnu, et refusé avec la marche à suivre. Limites : 150 Mo, 5 000 fichiers, 250 Mo une fois déplié.

Depuis B1 (ADR-148), sont aussi compris :

- une **page `.html` seule**, si elle contient tout (Twine, PICO-8…) ;
- un `.zip` dont la page d'accueil **ne s'appelle pas `index.html`** (Godot écrit « Mon Jeu.html ») ; une page
  `index.html` passe toujours devant, puis la plus proche de la racine ;
- un `.zip` **rangé dans un `.zip`** (un seul étage), et une application Android faite avec du web ;
- les fichiers **compressés d'avance par Unity** (`.br`, `.gz`) : un hébergeur les annoncerait au navigateur, ici ils
  sont décompressés à l'entrée.

Tout autre fichier est refusé en disant **ce que c'est** (`src/recognize.ts`, d'après son contenu et pas son nom) :
programme pour ordinateur, application Android ou iPhone, `.7z` ou `.rar`.

## Flash et LÖVE, dans Boreal (B2, ADR-150)

Deux sortes de jeux ne sont pas du web, mais ont un **lecteur** libre qui, lui, en est. Boreal les ouvre directement :

- **Flash** (`.swf`), avec [Ruffle](https://ruffle.rs) ; aussi un programme Flash pour Windows (`.exe`), un jeu Flash
  en plusieurs fichiers dans un `.zip`, ou une ancienne page web qui n'affichait que du Flash ;
- **LÖVE** (`.love`), avec [love.js](https://github.com/Davidobot/love.js) ; aussi un jeu LÖVE pour Windows (`.exe`), ou
  un dossier LÖVE dans un `.zip`.

```ts
await readWebApp(file, 'jeu.swf', { players: true }); // seulement là où les lecteurs sont rangés (Boreal)
webAppBox({ players: true }); // vite.config.ts : les range dans `lecteurs/`, une seule fois, avec leurs licences
```

Le jeu gardé dans la ludothèque ne contient que **son** fichier. Les lecteurs (≈ 5 et 2 Mo compressés) sont pris à
côté de l'application au moment de jouer, et la page qui les réunit (`lecteur.html`) est refaite à chaque ouverture : une
version plus récente de Boreal améliore donc aussi les jeux déjà ajoutés. Sans `players: true` (dans Forge), ces jeux
sont refusés avec une phrase qui envoie vers Boreal. Scratch (plus bas) suit les mêmes règles.

**Ce que la version web de LÖVE ne sait pas faire**, et que `players/love/conf.lua` comble, sans toucher à love.js :

- elle ne rattrape pas ses propres erreurs : lire une partie qui n'existe pas encore arrêtait tout le jeu, en silence ;
- elle a le Lua d'origine, et non LuaJIT : `bit` et quelques facilités sont ajoutés ;
- elle ne fait qu'une chose à la fois : `love.thread` est imité, un pas par image ;
- les couleurs des jeux d'avant LÖVE 11 (de 0 à 255) sont converties.

**Ruffle et les cartes graphiques** : quand l'une d'elles refuse sa façon habituelle de dessiner, il s'arrête net, sur un
écran noir (vu sur l'émulateur Android). La page se recharge alors avec `canvas`, plus simple : quelques effets en moins.
Pas avec `webgl`, l'autre façon de Ruffle : sur ce même émulateur, elle n'affiche que le fond du jeu, sans rien signaler.

**Firefox et Safari attendent un geste du joueur** avant de permettre le son, et Safari avant de donner le clavier. Ruffle
couvrait alors le jeu d'un grand voile (« Click to unmute ») et n'attendait qu'un clic. Le voile est retiré, et la première
touche suffit : elle apporte le son et le clavier, et compte dans le jeu.

**L'alerte de LÖVE** (« An error occurred before the game window… ») est retirée : il l'ouvre avant sa première image même
pour une erreur rattrapée, comme une partie qui n'existe pas encore. Les alertes du jeu lui-même restent.

Quand un jeu LÖVE s'arrête quand même, la page le dit, avec ses derniers mots et « Rejouer ».

**Limites, dites à l'ajout quand on peut les voir** : Flash d'après 2006 (ActionScript 3) n'est repris qu'en partie par
Ruffle ; en LÖVE, `goto`, FFI et les programmes déjà compilés ne marchent pas. Essayé avec de petits jeux écrits par nous (`test/played.ts`, et une trentaine d'essais
LÖVE, une fonction à la fois) : **aucun vrai jeu Flash ou LÖVE du commerce n'a encore été essayé**.

## Scratch, dans Boreal (B3, ADR-152)

Un projet **Scratch** (`.sb3`, `.sb2` et `.sb`, donc Scratch 3, 2 et 1.4), seul ou dans un `.zip`, s'ouvre avec
[TurboWarp](https://github.com/TurboWarp/scaffolding), rangé avec les deux autres (≈ 2,3 Mo compressés, instruments de
musique compris : rien n'est pris sur Internet). Il n'est ni fait ni approuvé par Scratch, et la page de jeu le dit.

- Le jeu **part tout seul**. « ↻ Rejouer », l'équivalent du drapeau vert, vient dans un coin quand plus rien ne bouge.
- Ce que le jeu garde **en ligne** sur Scratch (les variables « ☁ », souvent un record) est gardé sur l'appareil. Un
  projet qui n'en a pas repart du début à chaque fois, comme sur Scratch : la page de jeu le dit.
- La **manette** remplace les touches comme pour Flash : flèches, Espace (A), X, Z, C, Entrée (Start).
- L'**ajout annonce** ce qui manquera, lu dans la fiche du projet sans l'exécuter (`src/scratch.ts`, `.sb3` seulement) :
  voix et traduction (Internet), caméra, appareils à brancher (micro:bit, LEGO…), extensions absentes du fichier, images
  ou sons absents. Une extension absente n'empêche pas le reste du jeu de s'ouvrir.

**Le cadre caché de TurboWarp** : il y pose chaque dessin pour le mesurer, et la boîte ferme les cadres. 14 des 28
projets essayés en souffraient. `src/box/page.ts` lui donne un coin caché de la page à la place ; les jeux Scratch déjà
changés en page web par TurboWarp en profitent aussi, dans Forge comme dans Boreal.

**Dans WebKit (Safari, iPhone)**, deux choses manquent à TurboWarp, et la page du lecteur les fait :

- Il n'attend pas ses dessins : le jeu partait sans eux. Il les attend maintenant, dix secondes au plus. Un essai
  retarde les dessins exprès, dans Chrome.
- Son dernier dessin n'était pas montré : l'écran gardait celui d'avant. Quand plus rien ne bouge, la dernière image est
  dessinée une fois de plus. Seul l'essai de la CI dans WebKit 26.6 montre ce défaut : ne pas l'enlever sans lui.

**Essayé** avec 28 projets qui ne sont pas de nous, des trois époques (de vrais projets d'auteurs et de petits fichiers
d'essai, pris dans `scratch-parser`, `@turbowarp/sbdl` et `sb-util`, pas copiés ici) : tous s'ouvrent dans Chrome, et
quatre dans Firefox et WebKit. Regardés quelques secondes, **pas joués jusqu'au bout**. Le petit projet de
`test/played.ts`, écrit par nous, est joué par la CI dans les trois navigateurs et sur l'émulateur Android.

## Les touches à l'écran, dans Boreal (B4, ADR-153)

Au téléphone, un jeu fait pour le clavier ne se jouait pas. Boreal lui pose maintenant une **croix** à gauche et des
**touches** à droite, par-dessus l'image. Le jeu les reçoit comme d'un clavier : appuyées, tenues, répétées, relâchées.

```ts
await guessKeys(app); // { use: 'needed' | 'maybe' | 'none', keys: { move: 'arrows', buttons: ['Space'] } }
const player = openWebApp(element, app, { pad, onPadWish }); // pad : les touches, montrées ou non
player.setPad(pad); // les changer pendant la partie
```

- **Quelles touches** (`src/guess.ts`) : elles se lisent dans les fichiers du jeu, sans les exécuter et sans IA. Scratch
  dit exactement les siennes ; LÖVE et une page web les nomment dans leur code ; Flash nomme les flèches, Espace et Entrée,
  mais pas ses lettres. Quand rien n'est dit : flèches, Espace et Entrée.
- **Quand** : seulement sur un appareil tactile. Un jeu qui ne se joue pas sans clavier (`needed`) les montre tout de
  suite ; un doute (`maybe`) ne montre qu'une petite languette au bord ; un jeu sans clavier (`none`) n'a rien. Le joueur
  les montre, les cache et les choisit (dix au plus, une croix de flèches, ZQSD ou WASD), et c'est gardé avec le jeu.
- **Dans la boîte, pas à côté** (`src/box/pad.ts`) : avec un doigt posé hors du cadre, Chrome ne donne plus au jeu les
  `touchstart` du second doigt (mesuré). Dessinées dans la page du jeu, à l'abri de son style, les touches gardent leurs
  doigts pour elles : le jeu ne les voit pas, ne les compte pas, et un autre doigt joue dedans en même temps.
- **Le son** : Safari ne le donne qu'à un vrai geste, et la touche que le jeu reçoit n'en est pas un. Le premier appui
  réveille donc lui-même les sons que le jeu a préparés.

**Limites** : un jeu web qui ne connaît que la souris ne reçoit pas de clic d'un **second** doigt pendant qu'une touche
est tenue (c'est la règle des navigateurs) ; ni la taille ni le côté des touches ne se règlent ; les jeux publiés par
Forge ne les ont pas encore. Essayé au doigt simulé dans Chrome, Firefox et WebKit, et sur l'émulateur Android ;
**jamais sur un vrai téléphone**.

## Ce qui marche

Vérifié par un projet d'essai fait comme ceux d'AI Studio (`test/app` : React 19, TypeScript, Vite ; 39 essais)
dans Chrome, Firefox et WebKit (le moteur de Safari), dans Chrome 113 (celui de l'émulateur Android), et par un
vrai jeu d'AI Studio, Bastion Zéro, dans Chrome. Pour B1, des exports de vrais moteurs ont été ouverts dans Boreal
(Chrome) : Unity 2022 (compressé en Brotli : il démarre et son code répond ; son décor d'essai est vide), Construct 3
(affiché), et deux petits essais écrits par nous avec LÖVE 11.4 et Twine (joués, fermés, repris où ils en étaient). **Aucun vrai jeu Godot, GDevelop, RPG Maker,
GameMaker ou PICO-8 n'a encore été essayé** : leurs formes de fichiers sont comprises, pas prouvées.

| Famille | Détail |
|---|---|
| Programmes | modules, `import()` à la demande, `import.meta.url`, `eval`, WebAssembly, workers (ordinaires et modules) |
| Écran | DOM, SVG, Canvas 2D, WebGL et WebGL2, CSS et ses images, polices rangées dans le projet, plein écran |
| Son | `<audio>`, Web Audio, AudioWorklet |
| Jouer | clavier, souris (viseur compris), doigts, manette ; dans Boreal, touches à l'écran (B4) |
| Fichiers du projet | `fetch`, `XMLHttpRequest`, images, `srcset`, textures, modèles 3D |
| Garder | `localStorage` (5 Mo de texte) et bases de données `IndexedDB` (50 Mo, 50 bases), rangés par l'application, projet par projet ; à la fermeture, on attend que le jeu ait fini de lire et d’écrire (0,8 s au plus) |
| Pages | plusieurs pages, formulaires, historique, rechargement |

## Ce qui ne marche pas, et que le bilan annonce

Un projet un peu ancien d'AI Studio charge souvent **Tailwind en ligne** : il se joue, mais sans ses couleurs ni sa
mise en page. Le bilan donne la phrase à demander à AI Studio pour l'installer dans le projet.

Internet (donc Gemini, Firebase, Supabase, le jeu en ligne à plusieurs, les programmes pris sur un « CDN »),
la caméra, le micro, la position, `SharedArrayBuffer` (un jeu Godot exporté avec « Thread Support » en a besoin : le
bilan dit de l'exporter sans). Un programme d'arrière-plan (worker) n'a pas de base de données. `location.href`
vers une autre page du projet ramène à l'accueil (un lien, lui, marche).

## Comment

| Fichier | Rôle |
|---|---|
| `src/archive.ts` | Lit le `.zip` avec des bornes ; refuse un fichier abîmé, chiffré ou trop gros |
| `src/brotli.ts` | Le décodeur des fichiers compressés de Unity, chargé à la première demande |
| `src/recognize.ts` | Dit ce qu'est un fichier, et pourquoi il ne s'ouvre pas |
| `src/web-app.ts` | Trouve l'accueil, le nom, l'image ; retire une clé d'accès oubliée dans le code |
| `src/flash.ts`, `src/love.ts` | Reconnaître un jeu Flash ou LÖVE, même dans un programme, et dire ce qui manquera |
| `src/players.ts` | Les réunir avec leur lecteur, au moment de jouer |
| `players/love/conf.lua` | Ce qui manque à la version web de LÖVE |
| `src/compatibility.ts` | Le bilan : technologies reconnues, ce qui manquera |
| `src/address.ts`, `src/modules.ts` | Les adresses du projet, et ses programmes préparés pour la mémoire |
| `src/play.ts` | Le cadre fermé, la progression, les échecs dits en clair |
| `src/screen.ts` | Une page qui ne montre qu'un projet, sur toute sa surface |
| `src/window.ts` | … dans la fenêtre à part de Forge installé |
| `src/alone.ts` | … seul dans son application publiée |
| `src/pack.ts` | Tout le projet dans un seul fichier, pour l'y ranger |
| `src/box/` | Ce qui tourne **dans** la boîte : fichiers servis depuis la mémoire, `localStorage`, bases de données (`bases.ts`), workers |
| `src/shelf.ts` | L'armoire (IndexedDB) : une base par application, un tiroir par projet |
| `src/vite.ts` | Les pages (la boîte, la fenêtre du jeu, le jeu publié) et leurs règles de sécurité |

Sécurité : [SECURITY §15](../../docs/SECURITY.md). Décisions : ADR-145, ADR-146, ADR-147, ADR-148, ADR-150.
