# BoréalFX · Ludothèque

L'application où l'on joue (appelée « Boreal » avant l'ADR-172) : une **ludothèque** qui accueille les jeux créés avec Forge, et les jeux web.

> **En clair** : dans Forge, vous construisez la scène d'un jeu puis « 🎮 Exporter le jeu » donne un
> fichier `.forgejeu`. Dans la ludothèque, « ＋ Ajouter un jeu » le range dans votre ludothèque,
> avec son image, et **▶ Jouer** le lance avec le même lecteur que Forge (la même image, au pixel près).
> La ludothèque ne lit jamais les données de Forge ni de Hope : un jeu n'y entre que si vous lui donnez le fichier.

> Son code est la brique commune [`@eco/ludotheque`](../../../../apps/ludotheque) : l'onglet « Ludothèque » de Forge
> est le même programme, avec ses propres rangements (ADR-195). Ce dossier en garde l'habillage, et les jeux publiés seuls.

## Lancer

```bash
pnpm install       # à la racine du dépôt
pnpm dev:boreal    # http://localhost:3100
```

## Ce qui existe

- Ajouter un jeu depuis une archive `.forge.json` de Forge ; tout autre type de projet est refusé avec
  une explication. Même jeu, version plus récente : mise à jour, l'ancienne version est notée ; version
  plus ancienne : refusée.
- **Ajouter un jeu jouable** `.forgejeu` (phase 14g) : le fichier est vérifié en entier (empreintes,
  scènes, modèles ; aucun code) ou refusé avec sa raison ; il est gardé sur l'appareil (base
  `eco-boreal-games`), avec sa couverture sur la carte du jeu. Même version : rien ne change ; plus
  récente : mise à jour ; plus ancienne : refusée.
- **Ajouter un jeu web** `.zip` (phase 15-1), par exemple fait avec Google AI Studio et construit par « npm
  run build » : la ludothèque dit ce qui marchera, retire une clé d'accès oubliée dans le code, et le joue dans une
  **boîte fermée**, sans Internet et sans rien voir de la ludothèque ([@eco/web-app](../../../../packages/web-app/README.md)).
  Sa progression est gardée à part (base `eco-boreal-web-saves`), d'une version à l'autre ; ses fichiers sont
  dans `eco-boreal-web`. Pas de Gemini, de comptes ni de jeu en ligne : ils demandent Internet.
- **Plus de sortes de jeux** (B1) : une page `.html` seule (Twine, PICO-8…), un `.zip` exporté pour le web par Unity,
  Godot, Construct ou LÖVE, même rangé dans un autre `.zip`, avec leurs parties. On peut choisir **n'importe quel
  fichier** : s'il ne s'ouvre pas (`.exe`, `.apk`, jeu d'iPhone, `.rar`…), la ludothèque dit ce que c'est et quoi demander.
- **▶ Jouer** : le jeu est relu, revérifié, puis lancé par le **lecteur universel** du moteur de Forge
  (`@eco/engine`, chargé seulement au premier lancement) : tourner autour, s'approcher, 📷 Photo,
  plein écran, « Réessayer en WebGL2 », « ← Ludothèque » pour revenir. Un jeu sans règles se **visite** ; un jeu
  avec ses règles (phase 14i) se **joue** : héros aux flèches, ZQSD ou à la croix, bouton A, objets à
  toucher, compteurs affichés et écran de fin (« Gagné ! » ou « Perdu »). La même partie que dans Forge
  et dans l'APK : le moteur avance au pas fixe, en nombres entiers.
- **Physique et sons** (phase 14j) : les objets d'un jeu tombent, rebondissent et se poussent (la même
  partie, au millimètre, que dans Forge et l'APK) ; ses sons s'entendent du côté de leur objet, avec une
  musique de fond ; 🔇 coupe le son (choix retenu), qui ne commence qu'après un premier geste.
- **Progression et records** (phase 14n-2) : un jeu à plusieurs niveaux se reprend où l'on en était
  (« Continuer » ou « Recommencer ») ; son record, s'il en a un, est sur sa carte et sur l'écran de fin.
  Gardés sur l'appareil seulement (base `eco-boreal-saves`) ; « ↺ Remettre à zéro » et « Tout effacer »
  les retirent.
- **Manette et pause** (phase 14n-3) : tout jeu se joue à la manette, menus compris (croix ou stick, A,
  B, Start) ; Échap, P, ⏸ ou Start mettent en pause, et le jeu s'y met seul quand la page passe derrière
  ou que la manette se débranche. « ← Ludothèque » est dans la pause.
- Favoris, retrait avec « Annuler » (le jeu jouable revient avec ses fichiers et sa partie).
- Données dans l'espace `eco:boreal:library:*` (format versionné du cerveau commun).
- Identité visuelle propre (nuit polaire et aurores), aucune ressource externe, CSP stricte : seul le
  WebAssembly du moteur est permis (`'wasm-unsafe-eval'`).
- **La ludothèque pour Android** (phase 14h, `boreal-android.apk`) : cette page dans le lecteur Android
  (`apps/player-android`), sans aucune permission ; « retour » ferme d'abord le jeu en cours, 📷 Photo
  range l'image dans « Images/BoréalFX ». Le **même lecteur**, avec un jeu rangé dedans, devient l'APK d'un
  jeu publié par Forge : la page lance alors ce jeu tout de suite, en plein écran, sans ludothèque
  (`apps/ludotheque/src/android.ts`).
- **Jeu publié en page web** (phase 14l-1) : le même lecteur encore, dans un seul fichier `.html` avec le
  moteur et le jeu dedans, sans réseau. `pnpm --filter @eco/boreal build:web-page` prépare la page modèle
  que Forge remplit (`web-page.html`, `scripts/web-page.mjs`, `src/web-page.ts`).

## Ce qui n'existe pas encore

- Sons placés en hauteur et devant/derrière, effets (écho).
- Comptes, partage, catalogue en ligne.

## Fichiers

| Fichier | Rôle |
|---|---|
| `src/library.ts` | `BorealLibrary` : lecture des archives et des `.forgejeu` de Forge, des jeux web, ludothèque, favoris, retrait/annulation |
| `src/engine.ts` | Chargement à la demande du moteur (WebAssembly) |
| `src/GamePlayer.tsx` | Le lecteur : lance un jeu avec `startPlayer` |
| `src/WebGamePlayer.tsx` | Le lecteur d'un jeu web : ouvre sa boîte avec `openWebApp` |
| `src/SingleGame.tsx` | Un seul jeu, sans ludothèque : application Android et page web |
| `src/web-page.ts`, `src/web-page-main.tsx` | Le jeu rangé dans sa page web |
| `src/App.tsx`, `src/styles.css` | Interface |
| `test/library.test.ts` | Tests de la ludothèque |
