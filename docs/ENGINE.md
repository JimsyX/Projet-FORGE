# Le moteur graphique de Forge

_Statut : **phases 14a à 14j terminées** (fondations, ECS et boucle de jeu, rendu 3D/2D, ressources, éditeur de scène, Conception 3D, lecteur universel, publication en APK, logique de jeu, physique et sons), **14k terminée** (styles graphiques dans Conception 3D et le Laboratoire, puis dans les jeux ; matières vivantes, prêtes à l'emploi ou faites soi-même), **14m terminée** (moteur plus sobre), **14n terminée** (jeux à plusieurs niveaux, progression et records, manette et pause) · Zone : **Builder** (sauf les fichiers de construction, la publication et le lecteur Android, en Core) · Décisions : ADR-111 à ADR-136_

> **En clair** : un moteur graphique est le programme qui dessine une scène (des objets, une caméra, de la lumière) plusieurs dizaines de fois par seconde. Forge construit le sien, en **Rust**, pour qu'il soit rapide, sûr et identique sur le web, l'ordinateur et Android. Le jeu ou l'application que tu crées avec Forge, et que Boreal lira, tournera sur ce moteur.

## 1. Ce qui existe après 14n-3

- Cinq **scènes d'essai** :
  - **Cubes** : de 1 à 10 000 cubes colorés qui tournent, éclairés, sur un fond sombre. Chaque cube est un **objet du jeu** (une entité de l'ECS) mis à jour 60 fois par seconde, et tous sont dessinés en un seul appel à la carte graphique.
  - **Objets 3D** : un sol, une sphère rouge brillante, un cylindre bleu mat, un cube doré qui tourne, le cube d'essai, deux lampes colorées (orange et bleue) et un soleil discret. **Caméra en orbite** : glisser (souris ou doigt) pour tourner autour, molette ou pincement à deux doigts pour zoomer.
  - **Plan 2D** : un paysage en sprites (rectangles, ellipses, un toit tourné, des nuages transparents, des calques) et du texte accentué (« Forge 2D : été ! »).
  - **Ressources** : un sol et une lampe, prêts à recevoir un **modèle 3D** (glTF) ou une **image** importés. « Exemple : maison » charge une petite maison en briques fournie avec le moteur (murs texturés, toit, porte, fenêtre).
  - **Éditeur** : un sol en damier de 20 × 20 m où l'on **construit sa scène** : ajouter des formes (cube, sphère, cylindre, dalle) ou un modèle importé, choisir, déplacer, monter, tourner, agrandir, recolorer, dupliquer, supprimer, annuler, à la souris **comme au doigt** (§4 quater).
- La page **« Laboratoire moteur »** de Forge (dans le menu, ou Ctrl K puis « webgpu » ; adresse `#/moteur`) :
  - démarrer, mettre en pause, reprendre, arrêter le moteur ;
  - « Scène » : Cubes, Objets 3D, Plan 2D, Ressources ou Éditeur, même pendant que le moteur tourne ;
  - « Éditeur » : les outils (Déplacer, Hauteur, Tourner, Taille), Annuler et Rétablir, Dupliquer, Supprimer, l'**aimantation** (10 cm et 15°), « Ajouter » (formes, modèle importé, maison d'exemple), la liste des objets, les **propriétés** en centimètres et en degrés (une feuille qui glisse du bas sur téléphone), et les fichiers (Enregistrer, Ouvrir, Nouvelle scène) ;
  - « Ressources » : **Importer un fichier** (modèle `.glb`/`.gltf` avec ses `.bin` et images, image `.png`/`.jpg`, son `.wav`/`.ogg`), « Exemple : maison », la liste des ressources (taille, état, raison d'un refus en français), « Afficher » et « Oublier » ;
  - « Objets dans la scène » (scène Cubes) : 1, 100, 1 000 ou 10 000 cubes ;
  - « Effet d'image » : aucun, **animé**, **crayonné**, **comics**, **réaliste** ou noir et blanc, avec une phrase d'explication et une barre d'**intensité** (0 à 100 %) (§4 bis 2) ;
  - **📷 Photo** : le moteur redessine la scène à part et la montre ;
  - « Forcer WebGL2 » : essayer le mode de secours ;
  - « Vérifier WebGPU » : un dessin à part, dans l'effet choisi, analysé pixel par pixel ;
  - ce que le moteur a choisi : technologie (WebGPU ou WebGL2), carte graphique, qualité, lissage des bords (MSAA), taille, images par seconde ;
  - le nombre d'objets et le **temps de mise à jour de la scène** par image (un badge prévient s'il dépasse 4 ms) ;
  - les **images vraiment dessinées**, si le moteur est **au repos**, et la **finesse** du moment si elle a baissé (§4 bis 0) ;
  - les **appels de dessin**, et pour les ressources : mémoire utilisée, fichiers en attente et temps de chargement par image.
- La page **« Conception 3D »** (menu principal, onglet « Concevoir » sur téléphone ; adresse `#/conception`) : une phrase (« une chaise en bois ») ou une photo devient un objet 3D **à sa vraie taille**, montré par le moteur en orbite, sans réseau ; collection, bibliothèque de formes modifiable, « Placer dans ma scène » et « Exporter .glb » (§4 quinquies).
- **Chaque projet a sa scène** (`#/moteur/editeur/<projet>`, bouton « Ouvrir la scène du projet » de la page du projet) : elle est gardée sur l'appareil avec **ses modèles importés**, qui reviennent après un rechargement (§4 sexies).
- **🎮 Exporter le jeu** (éditeur) : la scène, ses modèles et une image de couverture deviennent **un seul fichier `.forgejeu`** ; « Ouvrir » le relit.
- **🎮 Règles du jeu** (sous l'éditeur, §6 bis) : un **héros** que le joueur dirige, des **compteurs** (score, vies…), des **groupes** d'objets (champ « Groupe » des propriétés) et des règles **« Quand … alors … »** choisies dans des listes, chacune relue comme une phrase. Aucune ligne de code.
- **Physique et sons** (§6 ter) : une **gravité** pour le jeu (Terre, Lune ou aucune) ; chaque objet est **fixe**, **mobile** (il tombe, rebondit, roule, se fait pousser) ou **fantôme** (on le traverse), avec son **rebond** ; « faire sauter » ; des **sons** WAV ou Ogg importés dans « Sons du jeu », joués par les règles **depuis leur place** dans la scène (à gauche, à droite, plus doux au loin) ou partout pareil, et une **musique de fond**. 🔇 coupe le son pendant la partie.
- **▶ Jouer** (page du projet et éditeur ; adresse `#/jouer/<projet>`) : le **lecteur universel** lance la scène en plein écran, cadrée d'office. Sans règle, on **visite** la scène (tourner autour, s'approcher) ; avec des règles, c'est **une partie** : flèches ou ZQSD (ou la **croix** à l'écran), espace (ou le **bouton A**), toucher un objet ; compteurs affichés, messages, « Gagné ! » et ↻ Rejouer.
- **🎨 Style du jeu** (éditeur, 14k-2) : le style graphique et son intensité sont gardés avec la scène et suivent le jeu dans ▶ Jouer, dans Boreal et dans l'application Android (§4 bis 2).
- **Matière d'un objet** (éditeur, 14k-3a) : eau, lave, hologramme ou métal, réglés par trois barres (§4 bis 3) ; scène d'essai « Matières » dans le Laboratoire.
- **🧪 Mes matières** (éditeur, mode Expert, 14k-3b) : fabriquer une matière en reliant des boîtes, et la donner à plusieurs objets (§4 bis 4).
- **Plusieurs niveaux** (scène d'un projet, 14n-1) : ajouter, copier, renommer, ranger, supprimer (et annuler) ; choisir **comment on avance** (gagner, à la suite, ou au choix du joueur) et les compteurs qui continuent (§6 quater).
- **Progression et records** (14n-2) : un jeu fermé se reprend où l'on en était (« Continuer » ou « Recommencer ») ; le record du jeu, choisi dans Forge parmi ses compteurs, se montre à la fin et dans la ludothèque de Boreal ; tout reste sur l'appareil et s'efface (§6 quinquies).
- **Manette et pause** (14n-3) : chaque jeu se joue à la manette, sans rien régler dans Forge, et se met en pause au clavier, au doigt, à la manette, ou tout seul quand la page passe derrière (§6 sexies).
- **Boreal** lit les `.forgejeu` : ajoutés à la ludothèque avec leur couverture, ils se lancent avec **le même lecteur** et donnent **la même image** que dans Forge.
- **📦 Publier en APK** (scène d'un projet, dans l'application Forge pour ordinateur ou Android) : le jeu devient **une application Android à part entière**, signée par **ta clé de publication**, qui s'installe sur un téléphone et lance le jeu tout de suite, en plein écran (§6). **Boreal pour Android** (`boreal-android.apk`) est construit à côté de Forge.
- Les mêmes fichiers servent au web, à l'ordinateur (Windows, Linux) et à Android : le moteur est compilé une fois en **WebAssembly** et chargé par la fenêtre de l'application.

## 2. Architecture (option B validée)

```
engine/                              Espace de travail Rust (Cargo) — Builder
├─ Cargo.toml, Cargo.lock            Versions des bibliothèques — Core
└─ crates/
   ├─ engine-core/                   Sans carte graphique : mathématiques (glam), horloge,
   │                                 boucle à pas fixe, capacités de l'appareil et profils de
│                                 qualité, caméra de la scène d'essai
   ├─ engine-render/                 Dessin avec wgpu : maillages, nuanceur WGSL, instances
   │                                 (tous les cubes en un appel), rendu hors écran, MSAA ;
   │                                 testé sur une vraie carte (logicielle)
   ├─ engine-scene/                  Scène : entités, composants, systèmes. Façade de bevy_ecs
   │                                 (rien de Bevy n'en sort) ; scène d'essai en grille ;
   │                                 mode jeu : règles, physique (façade de Rapier), sons
   ├─ engine-assets/                 Sans carte graphique : lecture vérifiée des images (PNG,
   │                                 JPEG), modèles (glTF, GLB) et sons (WAV, Ogg Vorbis) ;
   │                                 limites, cache, budget mémoire, chargement par tranches
   └─ engine-web/                    Pont vers la page (wasm-bindgen) : démarrage sur un
                                     <canvas>, boucle d'images, photo, vérification WebGPU
packages/engine/                     @eco/engine — Builder
├─ scripts/build.mjs                 Construction du WebAssembly — Core
├─ src/index.ts                      Façade TypeScript : startEngine, followPage, erreurs en français
├─ src/audio.ts                      Sons du jeu, joués avec Web Audio (14j)
├─ src/gamepad.ts, controls.ts       Lire une manette ; en faire des gestes de jeu (14n-3)
├─ src/screen-kit.ts                 Boutons et panneaux communs des écrans posés sur le jeu
└─ pkg/                              Résultat de la construction (non versionné)
apps/forge-web/src/engine.ts         Chargement à la demande du moteur
apps/forge-web/src/views/EngineLab.tsx   Page « Laboratoire moteur »
```

- **Une seule direction** : la page parle à `@eco/engine`, qui parle au WebAssembly. Le moteur ne connaît ni React, ni Forge Core, ni le stockage.
- **Chargé à la demande** : le WebAssembly (≈ 5,3 Mo, ≈ 2 Mo compressé) n'est téléchargé qu'à l'ouverture du Laboratoire.
- **Un seul nuanceur** écrit en WGSL ; wgpu le traduit pour WebGPU, WebGL2, Vulkan, Metal ou DirectX. Un test vérifie qu'il se traduit bien en GLSL ES 3.0 (WebGL2), et sans tableau constant global : avec le moteur graphique de l'émulateur Android, un tel tableau remettait à zéro les réglages de tout le nuanceur.
- **La couleur est encodée par le moteur** : sa passe d'effets écrit une image déjà en sRGB dans un écran **sans sRGB**, en WebGPU comme en WebGL2 ; la page n'a plus qu'à la copier. En WebGL2, un écran sRGB faisait ajouter à wgpu une passe de copie de plus, et sur l'émulateur Android (WebView 113) rien n'apparaissait à l'écran (corrigé en 14h-3).
- **La scène ne connaît pas la carte graphique** : `engine-scene` produit une liste d'objets à dessiner (matrice et teinte) ; `engine-web` la passe à `engine-render`.
- **Plus tard** (après 14g) : le même code Rust pourra être compilé **nativement** (sans WebAssembly) pour les exports Windows/Linux (14l).

## 3. Les six décisions approuvées

1. **Rust + wgpu**, compilé en WebAssembly ; l'éditeur reste en React (ADR-111).
2. **ECS** : `bevy_ecs` utilisé seul, derrière notre propre façade, à partir de 14b (ADR-112).
3. **WebGPU d'abord, WebGL2 en secours** ; les fonctions avancées (calcul, ombres complexes) seront réservées à WebGPU (ADR-113).
4. **Zones** : `engine/` est Builder ; la frontière de sécurité reste Core (ADR-114).
5. **Aucun code d'utilisateur dans le moteur** avant la phase de logique (14i) ; ensuite seulement dans la bulle isolée du Runtime (ADR-114).
6. **Une seule sous-phase à la fois**, en commençant par 14a.

## 4. Scène et boucle de jeu (14b)

> **En clair** : une **entité** est un objet du jeu, vide au départ. On lui ajoute des **composants** (une position, une couleur, une vitesse de rotation). Des **systèmes** font ensuite évoluer d'un coup tous les objets qui ont les mêmes composants. C'est l'architecture « ECS », celle des moteurs modernes : elle reste rapide avec des milliers d'objets.

- **Façade** : `Scene` (créer, retirer, lire et déplacer un objet, avancer d'un pas, liste à dessiner), `EntityId`, et nos composants `Transform` (position, rotation, taille), `Spin` (rotation continue), `Tint` (teinte), `Shape` (forme dessinée : le cube pour l'instant). Les types de `bevy_ecs` ne sortent jamais du crate : on pourra changer d'ECS sans toucher aux projets.
- **Pas fixe** (`engine-core::step`) : le jeu avance toujours par pas de 1/60 s, quel que soit l'écran (30, 60 ou 120 images par seconde). Au plus **5 pas par image** : si l'appareil prend du retard, le temps en trop est abandonné (et compté) plutôt que de bloquer le jeu. Deux exécutions donnent exactement la même scène (testé).
- **Un seul fil d'exécution** : identique sur le web, l'ordinateur et Android. Le parallélisme viendra quand il sera mesuré utile.
- **Garde-fou** : au plus 50 000 objets dans une scène (mémoire des téléphones).
- **Mesuré** : 10 000 objets mis à jour en **0,25 ms par image** (WebAssembly optimisé, ordinateur de la CI), pour un budget d'image de 16,7 ms. Sur téléphone, le Laboratoire affiche cette mesure : c'est le critère de sortie à vérifier sur ton appareil.

## 4 bis 0. Dessiner seulement quand il faut (14m)

> **En clair** : une image qui n'a pas changé n'a pas besoin d'être redessinée. Le moteur la laisse à l'écran et se repose ; il repart dès que tu touches quelque chose. Et si ton téléphone peine pendant un mouvement, l'image devient un peu moins fine pour rester fluide, puis redevient nette. Moins de batterie, moins de chaleur, même jeu.

- **Même image, pas de dessin** : `Scene::frame` compare chaque objet, lumière, texte et caméra à l'image précédente ; `Renderer::needs_drawing` ajoute ce qui a changé dans le rendu (taille, style, matières, modèles) et les **matières qui bougent toutes seules** (une matière au mouvement réglé à 0, ou une recette sans nœud qui suit le temps, est immobile). Rien de changé : aucun ordre à la carte graphique.
- **Le jeu, lui, ne ralentit jamais** : pendant une partie, les règles, les minuteries et la physique avancent toujours de 60 pas par seconde, même quand rien n'est dessiné.
- **Au repos** : hors partie, après une demi-seconde sans rien à dessiner et sans fichier en attente, la boucle passe de 60 à **4 coups d'œil par seconde**. Dans la façade TypeScript, **tout ordre donné au moteur la réveille aussitôt** (liste fermée des lectures qui ne réveillent pas : un ordre ajouté plus tard réveille d'office). Au retour d'une page cachée, l'image est redessinée.
- **Finesse adaptée** (`engine-core/src/sharpness.rs`) : sous **45 images par seconde**, la taille de dessin passe à 85, 70, 60 puis 50 % (jamais sous 240 points de petit côté). Le gain doit être **à la hauteur de la finesse perdue** (au moins un tiers de ce que valent les points retirés : un quart du temps pour une image à 50 %) ; sinon la lenteur vient d'ailleurs, et la finesse est rendue. À l'aise pendant 10 secondes, le moteur réessaie plus fin (deux fois plus tard à chaque échec). Hors partie, l'image **fixe est toujours montrée en pleine finesse**. Les 📷 photos ne changent pas ; elles ont jusqu'à **30 secondes** pour être rendues (5 avant), car un appareil lent met des secondes à préparer leurs programmes de dessin.
- **Autour du moteur** : le décor animé de Forge et l'aurore de Boreal s'arrêtent derrière une vue 3D (règle de style, sans effet sur les vieux navigateurs) ; sinon la page entière était recomposée 60 fois par seconde.
- **Mesuré** (Boreal, machine **sans carte graphique**, 5 secondes, avant → après) :

| Jeu | Ordres de dessin | Calcul du processeur |
|---|---|---|
| Scène immobile | 716 → **0** | 7,2 s → **0,05 s** |
| Partie qui attend le joueur (trois pièces) | 884 → **0** | 6,9 s → **0,23 s** |

| Jeu qui bouge (deux essais) | Images par seconde |
|---|---|
| Lave et eau en mouvement | 38 à 40 → **59** (finesse 70 à 85 %) |
| Les mêmes, style réaliste | 14 à 15 → **33 à 46** (finesse 50 à 60 %) |

  Avec une vraie carte graphique, le gain au repos est le même en ordres de dessin ; le gain en batterie reste **à mesurer sur ton téléphone**.
- **Limite** : pendant une partie sur un appareil lent, une image devenue fixe garde la finesse du mouvement (changer de taille à chaque reprise ferait un à-coup).

## 4 bis. Rendu 3D et 2D (14c)

> **En clair** : la scène décrit **quoi** dessiner (des formes, leurs matières, des lampes, une caméra, des images 2D et du texte) dans une simple liste de données ; le rendu la dessine en trois temps : la 3D, puis la couche 2D par-dessus, puis une passe d'effets qui recopie l'image vers l'écran.

- **Vocabulaire commun** (`engine-core::frame`, `FrameData`) : la scène (ECS) le remplit, le rendu (wgpu) le dessine. Aucun des deux ne connaît l'autre.
- **Caméras** (`engine-core::camera`) : perspective ou orthographique ; caméra fixe ou **en orbite** (tourner, zoomer, inclinaison bornée pour ne jamais passer sous le sol ou par-dessus la tête, distance bornée).
- **Formes de base**, d'une unité de côté (mises à la bonne taille par l'échelle de l'objet, différente sur chaque axe si besoin) : cube, sphère, cylindre, plan, et le cube d'essai coloré. Calculées au démarrage : rien à télécharger.
- **Matériaux** : couleur, reflets (force et finesse), lumière propre (écran, lampe), ou couleur sans éclairage.
- **Lumières** : ambiante, soleil (direction et couleur) et jusqu'à **4 lampes** (portée, atténuation douce). Modèle d'éclairage de Blinn-Phong, couleurs calculées en linéaire.
- **2D** : rectangles, ellipses aux bords adoucis, rotation, transparence, **calques** (du plus bas au plus haut) ; texte avec une police bitmap intégrée de 8 × 8 points (`font8x8`, 192 caractères : ASCII et Latin-1, donc les accents du français ; un caractère inconnu s'affiche « ? »). La caméra 2D montre toujours toute une zone (16 × 10 unités par défaut) : sur un téléphone en hauteur, elle recule au lieu de couper.
- **Passe d'effets** : la scène est d'abord dessinée dans une image intermédiaire, puis recopiée vers l'écran avec un **effet** et son **intensité** (effet d'essai : noir et blanc). Les styles animé, crayonné, comics et réaliste ont leurs propres passes (ci-dessous).
- **Appels de dessin** : un par forme présente (instances), plus un pour toute la couche 2D et un pour les effets. 10 000 cubes restent un seul appel.

## 4 bis 2. Styles graphiques (14k-1 et 14k-2)

> **En clair** : un style change **la façon de dessiner**, jamais l'objet. On le choisit dans une liste et on le dose avec une barre d'intensité, de l'image normale (0 %) au style complet (100 %). Tout est calculé par la carte graphique de l'appareil : pas d'IA, pas de réseau.

| Style | Ce qu'on voit |
|---|---|
| **Animé** | Lumière en aplats, ombre nette du soleil, couleurs franches, trait fin |
| **Crayonné** | Papier, crayon de couleur, hachures dans l'ombre (croisées quand elle est profonde), contour repassé deux fois |
| **Comics** | Couleurs vives, trame de points dans l'ombre, trait épais |
| **Réaliste** | Ombres douces du soleil, reflets selon la matière (GGX), lumière du ciel et du sol, creux assombris |

- **Quatre passes au lieu de deux**, seulement quand un style est choisi (`engine-render/src/style.rs` et `src/style/*.wgsl`) : 1. **ombres** (la scène vue du soleil) ; 2. **formes** (pour chaque point : vers où regarde la surface, et à quelle distance) ; 3. **surface** (la scène éclairée à la façon du style) ; 4. **image** (traits, hachures, trame ou creux, puis mélange avec l'intensité).
- **Sans style, rien ne change** : ni programme, ni image de travail en plus ; l'image est la même **au point près** qu'avant 14k (vérifié). À 0 %, un style redonne exactement l'image normale.
- **Où passe un trait** : là où la distance saute, ou là où la surface tourne d'un coup. Un sol plat vu de biais n'en a jamais, ni le bord de l'image. L'épaisseur suit la taille de l'image : une photo plus grande garde le même dessin.
- **Ombres** : du soleil seulement ; les objets sans éclairage (lampes) n'en font pas. Image d'ombre de 2 048 points en qualité Standard, 1 024 en Légère.
- **Couche 2D** : pas d'ombre ni de contour ; dans le crayonné, les textes blancs sont repassés à la mine grise pour rester lisibles sur le papier.

### Le style d'un jeu (14k-2)

Dans l'éditeur de scène, **🎨 Style du jeu** choisit le style et son intensité (5 à 100 %). La vue le montre tout de suite, et il est **gardé avec la scène** : sur l'appareil, dans le fichier de scène et dans le `.forgejeu`. **▶ Jouer**, **Boreal** et l'**application Android** dessinent alors la même image. La couverture du jeu et les photos 📷 ont le même style.

- **Un seul réglage dans l'éditeur** : celui du jeu. L'« Effet d'image » du Laboratoire ne vaut que pour les scènes d'essai (Cubes, Objets 3D…) et revient quand on quitte l'éditeur.
- **« Annuler » ne touche pas au style** : comme les règles, il n'est pas dans l'historique des objets. On remet « Aucun » dans la liste.
- **Formats** : fichier de scène **v4** et jeu `.forgejeu` **v5**, avec `look: { style, intensity }` (un style connu, un entier de 1 à 100, rien d'autre). Une scène ou un jeu **sans style s'écrit exactement comme avant** ; les versions 1 à 3 (scènes) et 2 à 4 (jeux) sont toujours lues, avec leur image de toujours. Un style dans une version plus ancienne, ou un style inconnu, est refusé dans un jeu ; dans l'éditeur, la scène s'ouvre quand même, avec l'image normale.
- **À savoir** : un Boreal plus ancien que 14k-2 refuse un jeu avec un style, en disant que le format est trop récent. Il faut le mettre à jour ; un jeu sans style s'y lance toujours.
- **Une image par scène, pas par objet** : le style vaut pour toute la scène. La matière de chaque objet se choisit à part (§4 bis 3).

**Repli WebGL2 de chaque effet.** Tous les effets donnent la même image en WebGPU et en WebGL2 : aucun n'a besoin d'une fonction absente de WebGL2.

| Effet | Ce qu'il faudrait en WebGPU seulement | Ce qui est fait partout |
|---|---|---|
| Noir et blanc | Rien | Une passe d'effets |
| Contours (animé, crayonné, comics) | Écrire plusieurs images à la fois, avec des mélanges différents | Une passe « formes » à part, dans une image ordinaire de 8 bits par composante (normale sur 2, distance sur 2) |
| Ombres (les quatre styles) | Rien | Une image de profondeur comparée par la carte, 9 lectures |
| Creux (réaliste) | Un calcul sur la carte (« compute ») | 10 paires de lectures dans la passe finale |
| Papier, hachures, trame | Rien | Motifs calculés à partir de la place du point, sans image à télécharger |

**Limites connues** : un relief plus fin qu'un point de l'image (l'épaisseur d'une fenêtre vue de loin) a un trait en pointillés ; des milliers d'objets minuscules sont assombris par leurs contours ; un contour de la 3D peut passer sur un texte 2D placé juste devant (aucune scène actuelle ne le fait). Un style demande plus de travail à la carte : mesuré dans le navigateur avec la carte **logicielle** (scène Objets 3D, 540 × 336, WebGL2), 32 à 47 ms par image au lieu de 30 environ (le crayonné est le plus lourd). La vitesse sur un vrai téléphone n'est **pas encore mesurée**.

## 4 bis 3. Matières vivantes (14k-3)

> **En clair** : au lieu d'une couleur unie, un objet peut être fait **d'eau, de lave, de lumière (hologramme) ou de métal**. On choisit la matière dans une liste et on la règle avec trois barres. Elle bouge toute seule. Tout est calculé par la carte graphique : ni image à télécharger, ni IA, ni réseau.

| Matière | Ce qu'on voit | Ses trois réglages (0 à 100 %) |
|---|---|---|
| 💧 **Eau** | On voit au travers ; vagues, reflets du ciel, écume sur les crêtes | Vagues · Transparence · Mouvement |
| 🌋 **Lave** | Plaques de croûte sombre sur un cœur brûlant qui brille dans le noir | Chaleur · Plaques · Mouvement |
| 🛸 **Hologramme** | Une image de lumière striée de lignes, aux bords lumineux | Lignes · Transparence · Mouvement |
| ⚙️ **Métal** | Reflète le ciel et le sol ; la couleur de l'objet donne de l'or, du cuivre… | Poli · Brossage · Rouille |

- **Dans l'éditeur** : « Matière », dans les propriétés de l'objet. La choisir donne aussi sa couleur habituelle, en une seule étape (« Annuler » rend l'ancienne) ; la couleur se change ensuite librement. Une barre est gardée quand on la relâche. Un modèle 3D importé peut aussi avoir une matière : le métal garde ses couleurs, les autres les remplacent.
- **Une donnée, pas du code** : un nom pris dans une **liste fermée** et trois entiers de 0 à 100. Vérifiée par la page (`packages/engine/src/matter.ts`), puis **revérifiée par le moteur** (`engine-core/src/matter.rs`) avant d'être dessinée. Un nom inconnu, un réglage de trop ou un champ en plus est refusé.
- **Formats** : fichier de scène **v5** et jeu `.forgejeu` **v6**, avec `matter: { kind, settings }` sur l'objet. Une scène ou un jeu **sans matière s'écrit exactement comme avant**, et toutes les versions plus anciennes sont toujours lues. Un Boreal d'avant 14k-3 refuse un jeu avec une matière, en disant que le format est trop récent.
- **Sans matière, rien ne change** : les programmes des matières ne sont créés qu'à la première utilisation ; les autres objets gardent leur image au point près (vérifié sur toutes les scènes de référence).
- **Avec un style** (§4 bis 2) : la matière suit le style (aplats en animé, hachures en crayonné, trame en comics, reflets en réaliste).
- **Transparence** : l'eau et l'hologramme sont dessinés après les objets pleins, du plus loin au plus proche. Deux objets transparents **qui se traversent** peuvent se cacher l'un l'autre : c'est la limite de cette méthode. Ils ne font pas d'ombre.
- **Mouvement** : il suit le temps de la scène. À 0 %, l'image est figée, et la même partout. La matière ne change que l'image, jamais la physique : pour entrer dans l'eau, on donne à l'objet le corps « Fantôme ».
- **Repli WebGL2** : aucun. Les quatre matières n'utilisent rien d'absent de WebGL2 et donnent la même image qu'en WebGPU.
- **Code** : `engine-render/src/living/*.wgsl`. Une seule fonction, `matter()`, décrit la surface d'un point ; l'éclairage est commun. Le graphe de nœuds du mode Expert se branche au même endroit (§4 bis 4).

## 4 bis 4. Fabriquer une matière : le graphe de nœuds (14k-3b)

> **En clair** : en mode Expert, on crée sa propre matière en **reliant des boîtes**. Chaque boîte fait une petite chose (« Nuage » : des taches douces ; « Mélanger » : passer d'une couleur à une autre). Tout finit dans la boîte **🔮 Matière**. La scène, juste au-dessus, suit chaque geste. On n'écrit **jamais de code** et on ne part jamais d'une page blanche : quatre modèles sont prêts à être changés.

| Famille | Boîtes |
|---|---|
| Couleurs | Couleur de l'objet · Couleur · Mélanger · Ajouter · Teinter |
| Motifs | Nuage · Bandes · Filet de lumière · Damier · Battement |
| Forme de l'objet | Bord (fort au contour) · Dessus (neige, mousse) |
| Barres de l'objet | Réglage A · Réglage B : chaque objet garde les siens |
| Calculs | Inverser · Seuil |
| Résultat | **Matière** : couleur, lumière propre, reflet et son flou, relief et sa force, opacité |

- **Où** : dans les propriétés d'un objet, « 🧪 Créer une matière… », d'après **Pierre enneigée**, **Cristal**, **Veines d'énergie** ou **Marbre**. En mode Débutant, les matières déjà faites se choisissent dans la même liste (« Mes matières ») ; les fabriquer demande le mode Expert.
- **Relier** : glisser d'un point à l'autre, ou toucher l'un puis l'autre (téléphone). Tout se fait aussi **sans glisser** : la boîte choisie montre ses entrées, et une liste dit d'où vient chaque valeur. Les liens impossibles (une boucle) n'y sont pas proposés. Une entrée non reliée a sa barre ou sa couleur. Un nombre relié à une couleur devient un gris, et l'inverse.
- **Une recette est une donnée** : des boîtes d'une **liste fermée** (17), des liens et des entiers bornés. Vérifiée par la page (`packages/engine/src/recipe.ts`), puis **revérifiée par le moteur** (`engine-core/src/recipe.rs`) avant d'être dessinée : numéros, bornes, liens qui mènent quelque part, aucune boucle, une seule sortie.
- **Le moteur écrit lui-même le dessin** : il enchaîne des morceaux écrits et testés d'avance (`living/nodes.wgsl`), un par boîte utile. Aucun texte de la recette n'entre dans le programme. Les valeurs voyagent à part : **bouger une barre ne refait pas le programme**, l'image suit donc le doigt.
- **Bornes** : 8 matières par scène, 24 boîtes par matière, 6 motifs coûteux (Nuage, Bandes, Filet) au plus, pour qu'un téléphone suive. Une boîte reliée à rien ne coûte rien.
- **Partagée** : la recette est rangée dans la **scène**, les objets la désignent par son numéro. La changer change tous ses objets. La supprimer (après confirmation) les rend simples.
- **« Annuler »** : l'atelier a le sien (50 étapes) ; comme les règles et le style, une recette n'est pas dans l'historique des objets.
- **Formats** : fichier de scène **v6** (`matters: [...]`, et `matter: { kind: 'custom', recipe, settings }` sur l'objet) et jeu `.forgejeu` **v7**, écrits seulement si la scène a une recette. Un fichier qui désigne une recette absente est refusé.
- **Avec un style, au travers, sans repli** : comme les matières prêtes à l'emploi (§4 bis 3). Une matière dont l'opacité peut descendre sous 100 % est dessinée après les objets pleins et ne fait pas d'ombre.

## 4 ter. Ressources (14d)

> **En clair** : une **ressource** est un fichier que le jeu utilise : une image, un modèle 3D, un son. Forge les lit **lui-même**, en Rust, en vérifiant tout : un fichier trop gros, abîmé ou piégé est refusé avec une phrase en français, sans jamais faire planter le moteur. Le chargement se fait **par petites tranches** à chaque image, pour que l'animation ne se fige pas pendant qu'un gros fichier arrive.

- **Crate `engine-assets`** (sans carte graphique, testé seul) :
  - **Images** : PNG (lu par tranches de 32 lignes) et JPEG (réduit à ½, ¼ ou ⅛ s'il dépasse la taille permise, plutôt que refusé).
  - **Modèles** : glTF 2.0 (`.gltf` avec ses `.bin` et images, ou `.glb` en un fichier) : maillages, nœuds et leurs positions, matières (couleur, image de base, métal, rugosité, lumière propre, deux faces, transparence). Les normales manquantes sont calculées.
  - **Sons** : WAV et Ogg Vorbis, décodés en échantillons. Ils sont **chargés et vérifiés** ici ; depuis 14j, les jeux les **font entendre** (§6 ter).
  - Le **format est reconnu par le contenu** du fichier (ses premiers octets), pas par son nom.
- **Limites** (par profil de qualité) :

| | Standard | Légère (téléphone) |
|---|---|---|
| Taille d'un fichier | 64 Mio | 32 Mio |
| Côté d'une image | 4 096 points | 2 048 points |
| Points d'un modèle | 2 millions | 500 000 |
| Durée d'un son | 180 s | 90 s |
| Mémoire pour toutes les ressources | 512 Mio | 192 Mio |

- **Vérifications** : chaque accès aux données d'un modèle est contrôlé (bornes, tailles, alignement, index de sommets) **avant** d'être lu ; profondeur des nœuds, nombre d'objets et de visites bornés ; un modèle ne peut désigner que les fichiers importés avec lui (pas de `..`, de chemin absolu ni d'adresse Internet ; les données intégrées `data:` sont acceptées). Les erreurs ont un code (`file-too-large`, `image-too-large`, `model-too-large`, `sound-too-long`, `budget-exceeded`, `unknown-format`, `corrupt`, `unsupported`, `missing-file`, `forbidden-path`).
- **Cache** : un même fichier importé deux fois n'est gardé qu'une fois (empreinte). Quand la mémoire prévue est pleine, les ressources que plus personne n'utilise partent les premières (les plus anciennes d'abord) ; sinon, la nouvelle est refusée (« budget-exceeded »).
- **Sans blocage** : au plus **3 ms de chargement par image** ; le reste attend l'image suivante. Le Laboratoire affiche ce temps.
- **Rendu** : les maillages et images chargés sont envoyés une fois à la carte graphique, avec leurs niveaux réduits (« mipmaps ») ; les formes reçoivent des coordonnées de texture ; les objets sont regroupés par maillage, image et « deux faces » pour limiter les appels de dessin. Une image importée s'affiche sur un panneau debout ; un modèle est posé sur le sol, à une taille lisible.
- **Essais** : des fichiers abîmés au hasard (80 000 variantes) ne provoquent jamais de plantage (`cargo test -p engine-assets --test fuzz -- --ignored`). C'est ainsi qu'un plantage dans la bibliothèque glTF a été trouvé, puis évité par nos propres contrôles.

## 4 quater. Éditeur de scène (14e)

> **En clair** : l'éditeur est l'endroit où l'on **pose et arrange des objets** dans une scène 3D. Chaque geste (glisser, toucher, pincer) devient un **ordre simple** (« déplace cet objet jusque-là ») que le moteur applique en Rust, en **millimètres**. C'est pourquoi une scène faite au doigt sur un téléphone est **exactement** la même que celle faite à la souris sur un grand écran.

- **Le document de scène** (`engine-scene/src/editor/`) ne contient que des **données entières** : position en millimètres (le milieu du dessous de l'objet, à moins de 500 m du centre), angle en degrés entiers (0 à 359), dimensions en millimètres (de 1 cm à 100 m), couleur sRGB, nom (1 à 60 caractères), et pour un modèle importé la **clé de son contenu** (son empreinte, pas son nom de fichier). Au plus 2 000 objets. Tout est vérifié à chaque ordre ; une erreur a un code (`invalid-size`, `too-many-objects`…) et une phrase en français.
- **Les ordres** : ajouter (au sol, sous le milieu de la vue, **à côté** des objets déjà là ; une dalle sert de sol), changer un objet (panneau des propriétés), supprimer, dupliquer (50 cm à côté), annuler, rétablir, ouvrir une scène.
- **Les gestes** : un glissement sur un objet le modifie avec l'outil choisi :
  - **Déplacer** : sur le sol, à la hauteur de l'objet ;
  - **Hauteur** : sur un plan debout face à la caméra (jamais sous le sol) ;
  - **Tourner** : autour de son centre, comme une aiguille ;
  - **Taille** : en s'éloignant ou en se rapprochant de son centre ; les proportions sont gardées.
  Un **toucher** sans glisser choisit l'objet (ou plus rien, sur le vide) ; glisser **sur le vide** tourne la caméra ; **pincer** un objet change sa taille, pincer le vide zoome. À la souris : molette pour zoomer, Maj + molette pour la taille, clic droit pour tourner la vue. Clavier : Ctrl+Z, Ctrl+Y (ou Ctrl+Maj+Z), Ctrl+D, Suppr, Échap.
- **Une seule étape par geste** : pendant le glissement, l'objet suit le doigt **sans** rien noter ; au lever du doigt, le geste devient **une** étape de l'historique (500 étapes au plus). Un geste interrompu (appel, notification) est annulé.
- **Aimantation** (activée par défaut, à décocher) : positions sur une grille de 10 cm, angles par 15°, tailles par 10 %. Sans aimantation, la précision est le millimètre.
- **Choisir un objet** se fait sur le processeur (pas de lecture de la carte graphique) : un rayon part de l'œil à travers le point touché, et l'objet le plus proche touché est choisi (calcul exact pour la sphère et le cylindre, boîte pour les autres).
- **Contour de sélection** : l'objet choisi est entouré d'un trait orange de 3 points (`outline.wgsl`, méthode de la « coque inversée »), caché par les objets qui sont devant lui.
- **Modèles importés** : posés à 1,60 m pour leur plus grande mesure, teintés par leur couleur. Une scène ouverte dont le modèle n'est pas sur l'appareil le montre en **boîte grise** et prévient : il suffit de réimporter le fichier d'origine.
- **Garder sa scène** : elle est gardée **sur l'appareil** à chaque étape (`forge.engine.scene.v1`), et retrouvée au retour. « Enregistrer » en fait un fichier `scene.forge-scene.json` (format `forge-scene`, version 1, objets rangés par numéro : la même scène donne le même fichier) ; « Ouvrir » le relit en vérifiant tout (2 Mio au plus). Rien n'est envoyé sur Internet ni synchronisé automatiquement. Ce format deviendra le format de projet v2 en 14g.

## 4 quinquies. Conception 3D : ton IA architecte (14f)

> **En clair** : tu écris « une chaise en bois » ; Forge **comprend** la phrase avec des règles (sans Internet ni carte graphique), en fait un **plan** (la famille d'objet, ses mesures en centimètres, la matière de chaque partie), puis **construit** l'objet pièce par pièce avec sa **bibliothèque de formes**. Le moteur le montre en 3D. Tout est calculé sur l'appareil, Android compris, et rien n'est envoyé.

- **Le paquet `@eco/architect`** (TypeScript pur, Builder) :
  - `understand` lit la phrase : l'objet (le premier nommé, une variante comme « table basse », une faute permise), les tailles (« 80 cm de haut », « 120 x 80 x 75 cm », « 1m20 »), les nombres et options (« 5 tablettes », « sans accoudoirs »), les matières et couleurs, rattachées à la partie nommée (« un dossier rouge ») ou aux parties principales, et les adjectifs (« petite », « très haute ») ;
  - `makePlan` en fait un **plan** `forge-plan` v1 : valeurs par défaut, réglages appris, variante, adjectifs, tailles dites, puis chaque cote ramenée dans ses limites **en le disant** (« Hauteur : 400 cm dépasse le maximum (140 cm) ; j'ai mis 140 cm ») ;
  - `build` construit l'objet avec la **bibliothèque** `forge-shape-library` v1 : pour chaque famille, des cotes, des valeurs calculées, des parties (avec leur matière) et des **pièces** (boîte, cylindre, sphère, cône, prisme) placées par de petites formules (`hauteurAssise - epaisseur / 2`, `si(ronde, …)`), avec symétries, copies et conditions. Les formules sont lues par un **calculateur borné** écrit à la main : jamais de code exécuté (200 caractères, 120 éléments, profondeur 24 ; 400 pièces au plus) ;
  - `toGlb` écrit un `.glb` (1 unité = 1 m) qui contient aussi le plan (`asset.extras.forgePlan`) : le même plan donne **le même fichier, octet pour octet**.
- **12 familles de départ** : chaise (fauteuil, chaise haute, chaise d'enfant), tabouret, table, bureau, banc, étagère, lit, armoire, lampe, maison, arbre, sapin.
- **La page** : la vue 3D (scène « ressources » du moteur, en orbite) avec les mesures, les **réglages** en cm (curseur et champ), la **matière et la couleur** de chaque partie, le **style** avec intensité (§4 bis 2 ; il change l'image, pas l'objet ni l'export) ; la **collection** gardée sur l'appareil (plans seulement, 200 au plus ; appui long → corbeille, avec annulation ; aussi Suppr ou clic droit) ; **« Placer dans ma scène »** ouvre l'éditeur (§4 quater) et y pose l'objet **à sa vraie taille** (option `realSize` : 1 m du modèle = 1 m dans la scène), reconstruit d'après son plan quand la scène est rouverte ; **« Exporter .glb »**.
- **Ce que Forge apprend** (sur l'appareil) : un mot inconnu (« pouf ») avec la famille choisie devient un **synonyme** (300 au plus) ; **« Garder ces réglages par défaut »** fait commencer les prochaines créations d'une famille avec tes mesures et tes matières (la phrase garde le dernier mot) ; tout s'oublie dans « Ce que Forge a appris ».
- **La bibliothèque de formes** (`#/conception/formes`) : les familles de départ se regardent et se **dupliquent** (elles ne changent jamais) ; le nom de la copie sert de mot pour la demander (« une chaise de comptoir ») ; l'éditeur montre l'**aperçu 3D en direct** et des tableaux (cotes, valeurs calculées, parties, pièces) ; ce qui ne va pas est dit, et la famille n'est gardée qu'une fois acceptée ; import et export **JSON**, vérifiés en entier.
- **Photo simple** : tu choisis la famille et tu cadres l'objet (cadre proposé) ; la hauteur est celle de la famille (ou celle que tu donnes), la largeur suit le cadre, la profondeur garde sa valeur, et chaque partie prend la couleur de sa zone de la photo, sans le fond. La photo n'est ni gardée ni envoyée.
- **Rien ne se perd en silence** : une famille à toi refusée (fichier abîmé, règles plus strictes) reste gardée avec ses raisons ; les créations et les mots d'une famille absente sont gardés sans servir. Seule la suppression **confirmée** d'une famille les efface (le nombre de créations concernées est annoncé).
- **Chemin C** : le point de branchement d'un affinage par un modèle libre (`Refiner`) est prévu mais **inactif** ; un affinage hors de l'appareil ne pourra se faire qu'avec ton autorisation.
- **Limites connues** : la photo donne les proportions et les couleurs, pas la forme exacte ; depuis 14g, modifier une famille ne change plus les objets déjà posés : leur fichier d'origine est gardé sur l'appareil (§4 sexies) ; seuls ceux posés avant 14g, ou qui n'ont pas pu être gardés (stockage plein), restent « manquants » jusqu'à ce qu'on les repose.
- **Clés de stockage** : `forge.conception.collection.v1`, `forge.conception.memory.v1`, `forge.conception.library.v1`, `forge.conception.place.v1`, `forge.conception.scene-models.v1`.

## 4 sexies. Jeux `.forgejeu` et lecteur universel (14g)

> **En clair** : ta scène devient un **jeu** dans un seul fichier, `.forgejeu`. Ce fichier contient tout ce qu'il faut (la scène, les modèles 3D, une image) et **aucun code**. Forge le lance avec son bouton **▶ Jouer** ; Boreal le lance avec **le même lecteur**, donc tu vois la même chose des deux côtés, au pixel près.

- **Les scènes d'un projet** : un carnet et une scène par niveau, dans la base `forge-engine-scenes` (14n-1, §6 quater) ; la scène libre du Laboratoire garde `forge.engine.scene.v1`. Les **modèles importés** sont gardés à part, sur l'appareil (base `forge-engine-models`, index `forge.engine.models.v1`), rangés par **empreinte de leur contenu** : le même fichier importé deux fois n'est gardé qu'une fois. Un modèle (ou un jeu de Boreal) n'est dit « gardé » qu'une fois l'écriture **enregistrée** par le navigateur : avant, fermer ou recharger la page pourrait l'annuler. Quand la scène est rouverte, ses modèles reviennent d'eux-mêmes (d'abord ceux gardés, puis ceux de la Conception 3D, reconstruits d'après leur plan).
- **« Retirer ceux qui ne servent plus »** (pied de la liste des modèles gardés) : après confirmation, retire les modèles qu'**aucune** scène gardée n'utilise. Si une scène gardée est illisible, **rien n'est retiré** (on ne range jamais sur une information incomplète).
- **Le format v2** (`forge-game`, version 2) : une boîte ZIP **sans compression**, écrite par Forge lui-même (`zip.ts`, sans bibliothèque) :
  - `game.json` : la fiche (nom, version du jeu, « fait avec », scène de départ, liste de chaque fichier avec sa taille et son **empreinte SHA-256**) ;
  - `scenes/<id>.forge-scene.json` : la scène, au format de l'éditeur (§4 quater) ;
  - `assets/<empreinte>/<fichier>` : les modèles (avec leurs `.bin` et images), images et sons ;
  - `plans/<empreinte>.json` : le plan d'un objet de la Conception 3D, pour pouvoir le retoucher plus tard ;
  - `cover.png` : l'image du jeu (la vue actuelle de la scène, 480 × 270), facultative.
- **Limites** : 64 Mo, 600 fichiers, 16 scènes, 256 ressources (33 fichiers chacune), noms de 80 caractères, chemins de 180 caractères, fiche de 256 Ko, plan de 64 Ko, image de 1 Mo.
- **Lecture stricte** : tout est vérifié (fiche, champs inconnus refusés, chemins sûrs, tailles, empreintes, scènes, ressources utilisées présentes, aucun fichier en trop ni désigné deux fois), ou **rien** n'est pris ; la raison est dite en français. L'écriture est **déterministe** : le même jeu donne le même fichier, octet pour octet.
- **Le lecteur universel** (`startPlayer`, dans `@eco/engine`) : il démarre le moteur, charge les modèles, pose la scène, puis la **cadre** : la caméra recule (ou avance) par petits pas jusqu'à ce que tous les objets tiennent dans 90 % de l'image. Le cadrage est calculé sur une vue fixe de 320 × 180 (16:9), **quelle que soit la taille de l'écran** : un ordinateur et un téléphone partent donc de la même vue. Ensuite : glisser pour tourner autour, molette ou pincement pour s'approcher ; on ne peut **rien modifier**. Il dit combien de modèles sont prêts et lesquels ont échoué.
- **▶ Jouer dans Forge** (`#/jouer/<projet>`) : le jeu est fabriqué **comme pour l'export** (écrit puis relu), pour que Forge montre exactement ce que Boreal recevra. Boutons : 📷 Photo (960 × 540), ⛶ Plein écran, ✏️ Modifier la scène, et « Réessayer en WebGL2 » en cas de souci. Une scène vide ou un modèle manquant est expliqué au lieu de lancer un jeu incomplet.
- **Boreal** : « Ajouter un jeu ou une archive » accepte le `.forgejeu`. Le jeu est vérifié en entier, puis gardé sur l'appareil (base `eco-boreal-games`, séparée des données de Forge) ; sa couverture s'affiche sur sa carte ; une version plus ancienne que celle gardée est refusée. **▶ Jouer** relit et revérifie le jeu avant de le lancer. Retirer un jeu se peut annuler.
- **Ce qui a changé côté sécurité** : la page de Boreal autorise maintenant le **WebAssembly** (`'wasm-unsafe-eval'` dans sa CSP), seulement pour le moteur, comme Forge le faisait déjà. Aucun autre code n'est permis ; un `.forgejeu` ne contient que des données.
- **Limites connues** : les règles de jeu sont arrivées en 14i (§6 bis), la physique et les sons en 14j (§6 ter), les jeux à plusieurs niveaux en 14n-1 (§6 quater) ; la publication en APK est arrivée en 14h (§6) ; l'essai « même image » est fait sur un téléphone Android **simulé**, à confirmer sur ton téléphone.

## 5. Principe « Android à égalité »

Tu veux créer et publier autant que possible depuis **toutes** les versions, Android compris (ADR-115). Cinq règles :

1. **Aucune fonction réservée à l'ordinateur sans raison mesurée.** Si une fonction manque sur Android, la raison est écrite.
2. **Le profil « Légère » existe dès le départ** (`rt-low`) : il est choisi automatiquement sur téléphone, carte logicielle ou appareil sans calcul GPU.
3. **Le tactile est un mode de commande à part entière** : l'éditeur de scène (14e) se pilote au doigt comme à la souris.
4. **Rien n'exige un serveur** : construire, signer et publier fonctionne sur l'appareil ; GitHub n'est qu'une option.
5. **Les tests couvrent le mode de secours** (WebGL2, carte logicielle), pas seulement le meilleur cas.

## 6. Publier un APK depuis toutes les versions (14h)

> **En clair** : un APK est le fichier d'une application Android. Forge en fabrique un pour ton jeu, **sans Android Studio ni Internet**, sur l'ordinateur comme sur le téléphone. Il le signe avec ta **clé de publication** : c'est ta signature d'auteur, qui permet à Android de savoir que chaque nouvelle version vient bien de toi.

- **Le lecteur modèle** (`apps/player-android`, Core) : une petite application Android (≈ 1,5 Mo) qui ne contient que Boreal en mode « un seul jeu » (le lecteur universel et le moteur), **sans aucune permission** (ni Internet) ni code natif. Sa page ne lit que les fichiers rangés dans l'APK (adresse interne `appassets.androidplatform.net`, tout le reste refusé). Plein écran à l'horizontale, écran gardé allumé ; « retour » ferme le jeu ; 📷 Photo range l'image dans « Images/<nom du jeu> ». Il est construit par la CI (Gradle) et **rangé dans Forge** (`lecteur/lecteur-modele.apk`), avec des textes provisoires : identifiant `app.forge.jeu.p0000000000000000`, nom `FORGE_NOM_DU_JEU…`, version `0000000000.0000000000.0000000000`.
- **Publier** (`forge-apk`, Rust, Core) : Forge relit le lecteur modèle (strictement), remplace l'identifiant, le nom et la version dans le manifeste et la table des ressources (formats binaires d'Android, réécrits par Forge lui-même), ajoute le jeu (`assets/web/jeu.forgejeu`), aligne (4 octets ; 16 Ko pour le code natif) et **signe** (schéma de signature v2, ECDSA P-256). Forge revérifie toujours la signature de ce qu'il vient de faire.
  - **Identifiant** : `app.forge.jeu.p` + 16 chiffres tirés de l'empreinte de ta clé et du projet : chaque projet est une application distincte, et une autre clé donne une autre application (jamais de conflit avec celle de quelqu'un d'autre).
  - **Version** : `x.y.z` → numéro Android `x·1 000 000 + y·1 000 + z` (y et z de 0 à 999) ; Android refuse de remplacer une application par une version plus petite, Forge le dit.
- **La clé de publication** (ADR-125) : créée **seulement quand tu cliques** « 🔑 Créer ma clé de publication », au nom que tu donnes (certificat valable 30 ans), jamais remplacée ensuite. Elle est rangée dans le **coffre-fort de l'appareil** (trousseau du système sur ordinateur ; **Keystore Android** sur téléphone, voir §11) et n'est **jamais montrée** : la page ne voit que l'auteur, la date et l'empreinte (publique).
  - **Copie de secours** (`.forgecle`) : chiffrée par ton mot de passe (10 caractères au moins ; PBKDF2-SHA256, 600 000 tours ; AES-256-GCM). Sans elle, si tu perds l'appareil, tu ne peux plus mettre à jour tes jeux déjà installés. « J'ai déjà une clé » la reprend sur un autre appareil ; une clé différente de celle déjà présente est refusée.
- **Permission « Publier un jeu en application Android (APK) »** (`app.publish`) : demandée **à chaque fois**, à **toi seulement** (une IA, un module ou le système sont refusés). Créer la clé, en faire une copie, la reprendre et publier ouvrent chacune une fenêtre du système, et chaque opération est **journalisée** (jamais la clé ni le mot de passe).
- **Dans un navigateur** : le bouton explique pourquoi il faut l'application (une page web ne peut pas protéger une clé) ; « 🎮 Exporter le jeu » reste disponible.
- **Installer** : sur Android, ouvre le fichier `.apk` enregistré depuis l'application Fichiers (Android demande d'autoriser l'installation) ; depuis l'ordinateur, copie-le sur le téléphone.
- **Boreal pour Android** : le même lecteur, sans jeu rangé dedans : la ludothèque (ajouter un `.forgejeu`, jouer) ; « retour » ferme d'abord le jeu en cours.
- **Pas encore** : construction dans le nuage (option GitHub Actions), format **AAB** pour Google Play (14l), iOS.

## 6 bis. Logique de jeu : des règles en phrases (14i)

> **En clair** : un jeu, ce sont des **règles** : « quand le héros touche une pièce, la pièce disparaît et le score monte ». Dans Forge, tu les écris **en choisissant dans des listes**, jamais en tapant du code. Le moteur les applique 60 fois par seconde, **en nombres entiers** : la même partie donne exactement le même score et la même fin dans Forge, dans Boreal et dans l'application Android.

- **Où** : sous l'éditeur de scène, le panneau **🎮 Règles du jeu**. Les règles sont **gardées avec la scène** (sur l'appareil, dans le fichier de scène, dans le jeu `.forgejeu`).
- **Le héros** : un objet de la scène que le joueur dirige (vitesse de 0,1 à 20 m/s). Les directions suivent **l'écran** : « droite » va vers la droite de la vue de départ. La caméra suit le héros (on peut encore zoomer). Sans héros, on tourne autour de la scène comme en 14g.
- **Les compteurs** (16 au plus) : un nom, une valeur de départ, affiché ou non pendant la partie.
- **Les groupes** : un nom donné aux objets qui se ressemblent (« Pièce », « Mur ») : une seule règle vise tout le groupe. « Dupliquer » garde le groupe.
- **Quand** (déclencheurs) : la partie commence ; un objet en **touche** un autre (le héros, un objet, un groupe) ; on **touche un objet** du doigt (ou on le clique) ; on appuie sur le **bouton A** (espace) ; un compteur **atteint** une valeur (au moins, exactement, au plus) ; **toutes les** … secondes ; **au bout de** … secondes.
- **Alors** (actions, 8 au plus par règle) : cacher, montrer, compter (ajouter ou mettre à), afficher un texte (pendant un temps, ou jusqu'au suivant), finir la partie (gagné ou perdu, avec un texte), faire avancer (direction et vitesse), faire tourner, remettre à sa place, changer la couleur, recommencer la partie. **« Celui-ci »** désigne l'objet touché (après « … touche … » ou « on touche … »).
- **Chaque règle se relit comme une phrase**, au-dessus de ses listes : « Quand le héros touche un objet du groupe « Pièce » → cacher celui-ci, ajouter 1 à Score ». Les règles s'appliquent **dans l'ordre** (↑ ↓ pour en changer).
- **Rien ne se perd** : supprimer un objet visé par une règle ne supprime pas la règle. Forge dit **sous la règle** ce qu'il faut reprendre (« Cet objet n'est plus dans la scène. »), « Annuler » rend l'objet (et la règle remarche), et la scène gardée revient telle quelle après un rechargement (règles « en brouillon », ADR-126). ▶ Jouer et l'export refusent un jeu dont une règle est à reprendre, en disant laquelle.
- **Comment le moteur joue** (`engine-scene/src/play/`, Rust) : au pas fixe (60 pas par seconde), en **entiers** (1/60 de millimètre, 1/60 de degré, temps en tiers de milliseconde) ; à chaque pas : déplacements du héros et des objets, contacts qui **commencent**, puis toutes les règles déclenchées, puis leurs actions **dans l'ordre**, puis les compteurs (qui déclenchent leurs règles au pas suivant). Contacts : boîtes tournées (cube, dalle, modèle) ou disques (sphère, cylindre), et hauteur. Bornes : 200 règles, 20 000 effets et 4 096 déclenchements par pas (au-delà, la partie le signale au lieu de figer l'appareil), objets gardés à ±500 m.
- **Formats** : fichier de scène **v2** (groupes et règles ; une scène sans eux s'écrit toujours en v1) ; jeu `.forgejeu` **v3** (Boreal et ▶ Jouer lisent toujours v2). Les règles sont vérifiées **trois fois** : à l'écriture, à la lecture (TypeScript, tout ou rien) et par le moteur au lancement (Rust) ; un champ inconnu (un « script », du « code ») est refusé.
- **Dans Boreal et l'APK** : le même lecteur, la même partie ; l'aide (« Flèches ou ZQSD… ») dit seulement ce que le jeu utilise ; sur Android, le journal du téléphone écrit « partie : Score=3 · fin : gagné (Gagné !) ».
- **L'émulateur de la CI est un Android 14 nu**, sans les ajouts de Google : ses services redémarraient et emportaient notre jeu, ou l'écran d'accueil Pixel couvrait la partie (cinq vérifications rouges, sans défaut du jeu). La WebView est la même (Chromium 113.0.5672.136).
- **Ce que l'émulateur a trouvé** : un défaut du lecteur Android, présent depuis 14h et invisible dans les navigateurs. Si Android recrée l'écran juste après le lancement (avant que la page ait commencé à s'ouvrir), le lecteur cherchait à « reprendre » une page qui n'existait pas encore : l'écran restait vide, sans erreur. Il rouvre maintenant la page et le note au journal (« activité recréée : page rouverte ») ; brancher un clavier ou une manette ne recrée plus l'écran, la partie continue. La vérification suivante l'a montré : écran recréé au lancement, page rouverte, jeu prêt, partie gagnée (Score 0 → 1 → 2 → 3 → « Gagné ! »).
- **Pas encore** : scripts (dans la bulle isolée, seulement si les règles ne suffisent pas), plusieurs scènes reliées. La physique et les sons sont arrivés en 14j (§6 ter).

## 6 ter. Physique et sons (14j)

> **En clair** : avec la **physique**, les objets ont un poids : ils tombent, rebondissent, roulent et se poussent. Avec les **sons**, une règle fait « bip » ou lance une musique, et tu entends **d'où** vient le son : de gauche, de droite, de près ou de loin. Comme les règles, tout se choisit dans des listes, sans code, et la partie reste **la même partout**, au millimètre près.

- **La gravité** (🎮 Règles du jeu, « Gravité (physique) ») : sans physique (rien ne tombe, comme en 14i), **Terre** (9,81 m/s²), **Lune** (1,62 m/s²) ou **aucune** (on flotte). Un jeu de 14i, sans gravité choisie, se joue exactement comme avant.
- **Chaque objet** (propriétés, « Physique ») :
  - **fixe** (par défaut) : un sol, un mur ; une règle peut encore le faire avancer ou tourner, c'est alors une **plateforme** qui pousse ce qu'elle rencontre ;
  - **mobile** : il tombe, rebondit, roule et se fait pousser ; il pèse le poids de l'eau qu'il contiendrait (une caisse de 50 cm pèse 125 kg) ;
  - **fantôme** : on le traverse, mais il sent qu'on le touche (une pièce à ramasser) ;
  - un **rebond** de 0 à 100 % (0 : il s'arrête net ; 100 : il rebondit presque aussi haut).
- **Le héros** marche sans s'accrocher aux murs, monte seul les marches de 20 cm, suit une pente qui descend, tombe et pousse les objets mobiles. **« Faire sauter »** (de 1 cm à 10 m de haut) : le héros ne saute que s'il est posé ; un objet mobile, lui, est lancé vers le haut.
- **Comment le moteur calcule** : avec **Rapier** (bibliothèque libre de physique, écrite en Rust), derrière notre façade (`engine-scene/src/play/physics.rs` : rien de Rapier n'en sort). Rapier compte avec des nombres à virgule, mais en mode **déterministe** (les mêmes opérations dans le même ordre, sur chaque appareil), et nos sinus et cosinus n'utilisent que `+ − × ÷` (exacts partout). À chaque pas, les positions sont ramenées en 1/60 de millimètre, comme sans physique, et les contacts trouvés par Rapier déclenchent les règles « … touche … ».
- **Les sons du jeu** (sous les règles, « Sons du jeu (bruitages, musique) ») : **+ Son** importe des fichiers **WAV** ou **Ogg** ; le moteur les lit et les vérifie lui-même (§4 ter : 180 s au plus, 90 s en Légère) ; un fichier qui n'est pas un son est refusé, en disant lequel. **▶ Écouter** le fait entendre. Les sons sont **gardés sur l'appareil**, avec les modèles (rangés par empreinte), et le `.forgejeu` n'emporte que ceux que les règles jouent.
- **Deux actions** :
  - **« jouer un son »**, **partout pareil** (une voix, une musique d'ambiance) ou **depuis un objet** (« depuis celui-ci » après « … touche … ») ;
  - **« musique de fond »** : en boucle, une seule à la fois ; « arrêter la musique ».
- **Comment on entend** : à chaque pas, le moteur note les sons demandés par les règles et **la place** de l'objet (32 au plus par pas). La page les joue avec **Web Audio**, le son du navigateur : un son placé est mis à gauche ou à droite d'après la caméra, et s'adoucit au loin (pleine force jusqu'à 10 m, puis de moins en moins). Au plus 16 sons à la fois (le plus ancien s'arrête). Un son en retard de plus d'un quart de seconde (après une pause de l'appareil) est laissé de côté plutôt que joué à contretemps.
- **Le joueur décide** : 🔇 coupe tout le son, et l'appareil retient ce choix ; le bouton n'apparaît que si le jeu a des sons. Comme le veulent les navigateurs, le son ne commence **qu'après un premier geste** (« Jouer », un toucher, une touche). Il s'arrête quand l'application passe en arrière-plan (Android compris) et reprend au retour.
- **Formats** : fichier de scène **v3** (gravité, corps, rebond, saut, sons ; une scène sans eux s'écrit toujours en v2 ou v1) ; jeu `.forgejeu` **v4** (v2 et v3 toujours lus). Un jeu dont un son des règles manque est refusé (« un son des règles est introuvable ») ; dans Forge, l'export dit de le réimporter dans « Sons du jeu ».
- **Vérifié** (critère de sortie) :
  - **au millimètre** : la scène de référence (une chute, une pile de trois cubes, une balle qui rebondit, un héros qui saute et pousse une caisse, un plateau qui avance) se joue seule pendant 10 s et finit avec **la même empreinte** (`2f5fa2b347966eaf`) dans le moteur natif, dans le navigateur (ordinateur et téléphone simulé) et dans l'**APK sur émulateur Android** ; une balle lâchée se pose au millimètre près et ne bouge plus ; la pile tient 10 s ;
  - **au bon moment, du bon côté** : dans « Le concert », un haut-parleur à gauche et un à droite font « bip » à 1 s d'écart ; on mesure ce qui sort **oreille par oreille** : le bip de gauche est plus fort à gauche (×1,39), celui de droite à droite (×1,67), le gong « partout pareil » est égal des deux côtés, et chaque son part dans la même image que le texte de sa règle (à 3 ms près, même avec le processeur ralenti 8 fois ou la page bloquée 9 dixièmes du temps) ; sur l'émulateur Android, l'APK joue le concert jusqu'au bout ;
  - **dans Forge, sans code** : une balle qui rebondit, un saut qui fait « bip » et une musique, réglés à la souris, puis joués et exportés.
- **Pas encore** : sons placés en hauteur et devant/derrière (aujourd'hui gauche/droite et distance), effets (écho, réverbération), **studio audio** (séquenceur, instruments, mixage), objets articulés (portes, cordes), à confirmer sur ton téléphone.

## 6 quater. Plusieurs niveaux (14n-1)

> **En clair** : un jeu peut avoir jusqu'à 16 niveaux. Tous les jeux n'avancent pas de la même façon, donc **c'est toi qui choisis** : dans une aventure, il faut gagner pour ouvrir la suite ; dans des mini-jeux ou une histoire, on continue quoi qu'il arrive ; dans une visite, on va où l'on veut. Ce choix est un réglage du jeu, pas une règle du moteur.

| Comment on avance | Pour | Ce qui ouvre le niveau suivant |
|---|---|---|
| **Gagner ouvre le suivant** (`win`, le choix de départ) | Aventure, plateforme, énigmes | Une fin gagnée ; perdu, on recommence le niveau |
| **À la suite, gagné ou perdu** (`chain`) | Mini-jeux, quiz, histoire | N'importe quelle fin |
| **Au choix du joueur** (`free`) | Visite, exposition, entraînement | Rien : tout est ouvert dès le départ |

- **Un niveau sans fin ne bloque jamais** : une introduction, une salle à visiter, ou des règles qui n'ont pas de fin (gagnée, pour une aventure) laissent « Suivant » affiché à tout moment. Forge le signale sous la barre des niveaux.
- **Compteur par compteur** : « repart du départ à chaque niveau » ou « continue au niveau suivant », reconnu par son **nom** (« Score » dans chaque niveau est le même score). « Rejouer » les remet comme à l'entrée du niveau ; « Recommencer le jeu » remet tout à zéro.
- **Dans Forge**, la barre des niveaux est au-dessus de la scène d'un projet. Avec un seul niveau, elle ne montre que « ＋ Niveau » et « ⧉ Copier ce niveau » : un jeu simple reste simple. « ▶ Jouer tout le jeu » et « ▶ Jouer ce niveau » ; dans le second cas, les autres niveaux qui ne sont pas prêts sont laissés de côté, et la page le dit. Un niveau vide ou des règles à reprendre sont **nommés** avant l'export.
- **Dans le lecteur** (Forge, Boreal, APK) : « Suivant ▶ » sur l'écran de fin, « ☰ 2/5 » ouvre la liste (le jeu attend ; un niveau fermé porte un cadenas). Au clavier, le bouton proposé est déjà choisi : Entrée suffit, une demi-seconde après la fin pour ne pas partir par accident.
- **Un seul moteur** : passer d'un niveau à l'autre ne le relance pas (`GameRun` dans `flow.ts` décide, `startPlayer` applique). Les modèles et les sons communs restent chargés ; ceux dont le nouveau niveau ne se sert pas **rendent leur mémoire**, y compris sur la carte graphique.
- **Rangement** (`views/engine/levels.ts`) : IndexedDB, base `forge-engine-scenes` : un **carnet** par projet (`<projet>` : niveaux, déroulement, niveau ouvert) et une scène par niveau (`<projet>/<niveau>`). localStorage (5 Mo pour tout Forge) n'aurait pas suffi. Chaque écriture y est d'abord **notée** (`forge.engine.levels.v1:…`), puis la note est retirée une fois l'écriture confirmée : fermer la page en plein geste ne perd rien. La scène d'un projet d'avant devient son premier niveau ; l'ancienne copie n'est retirée qu'après relecture. Supprimer un projet retire ses niveaux.
- **Ouvrir un `.forgejeu`** à plusieurs niveaux dans un projet : ils s'ajoutent à la suite (ou deviennent le projet, s'il est encore vide). Le Laboratoire, qui n'a qu'une scène, ouvre le premier et le dit.
- **Format** : jeu `.forgejeu` **v8**, écrit seulement à partir de deux niveaux, avec `flow.json` (`{ order, carry }`) ; les scènes sont dans l'ordre du jeu. Un jeu d'un seul niveau garde **les mêmes octets qu'avant**. Une version plus ancienne de Forge ou de Boreal refuse un jeu v8 avec un message ; depuis 14n-1, le message invite à mettre l'application à jour.
- **Limites connues** : pas encore de porte vers un niveau précis (« aller au niveau 3 »).

## 6 quinquies. Progression et records (14n-2)

> **En clair** : tu fermes un jeu au troisième niveau, tu le rouvres demain : il te propose de **continuer** au troisième niveau, avec le score que tu avais en y entrant. Et si le créateur l'a choisi, ton **meilleur résultat** est gardé. Rien ne part sur internet, et tu peux tout effacer.

- **À l'ouverture** d'un jeu déjà commencé : « ▶ Continuer », « ⏮ Recommencer du début », « 🗑 Tout effacer » (deux touchers). La scène où l'on en était se voit derrière ; la partie n'avance pas avant la réponse. Un jeu déjà fini propose d'abord de recommencer. Un jeu neuf, ou d'un seul niveau, s'ouvre directement.
- **Ce qui est gardé** : le niveau atteint, les niveaux ouverts, et les compteurs qui continuent, **à leur valeur en y entrant** (`RunProgress`, dans `flow.ts`). Pas l'instant précis d'une partie : un niveau se reprend à son début. Gagner garde le niveau suivant **dès l'écran de fin**, sans attendre « Suivant ». « Recommencer » n'efface pas l'ancienne partie : elle n'est remplacée que lorsque la nouvelle avance.
- **Toutes les façons d'avancer** : aventure, le niveau ouvert le plus récent ; mini-jeux, pareil même en perdant ; visite, la salle où l'on était.
- **Une nouvelle version du jeu** reprend la partie : les niveaux sont reconnus par leur numéro et les compteurs par leur nom. Un niveau ajouté avant est ouvert ; si le niveau atteint n'existe plus, on reprend au plus avancé de ceux qui restent.

**Le record** se règle dans Forge, sous la barre des niveaux, dès qu'un niveau a un compteur : lequel, et si le meilleur est **le plus grand** (score) ou **le plus petit** (temps, essais). Le reste se déduit du jeu :

| Le compteur choisi | Combien de records | Quand il se garde |
|---|---|---|
| Le jeu n'a qu'un niveau, ou le compteur **continue** | Un pour tout le jeu | Le plus grand : à chaque fin de partie. Le plus petit : à la fin gagnée du dernier niveau |
| Il **repart** à chaque niveau (mini-jeux) | Un par niveau, montré aussi dans la liste ☰ | Le plus grand : à chaque fin. Le plus petit : si le niveau est gagné (perdre vite n'est pas un record) |

- **Où l'on le voit** : sur l'écran de fin (« 🏆 Nouveau record ! »), à l'ouverture, et sur la carte du jeu dans Boreal, avec « ↺ Remettre à zéro » (qui s'annule). Retirer un jeu de la ludothèque retire aussi sa partie ; « Annuler » rend tout.
- **Rangement** : la sauvegarde commune du cœur, `SaveShelf` (`core/src/saves.ts`), qui garde « où l'on en est » et « les meilleurs résultats » **sans savoir qu'il s'agit d'un jeu** : une application pourra s'en servir en 14l. Le lecteur ne connaît qu'une petite interface, `PlayerSave` ; la page lui donne la sauvegarde. Dans Boreal et dans l'application d'un jeu, base IndexedDB `eco-boreal-saves` ; elle n'est créée que si un jeu a quelque chose à garder. Une sauvegarde abîmée n'empêche jamais de jouer.
- **Dans Forge**, « ▶ Jouer » est un essai : le record s'y montre comme dans le jeu, mais rien n'est gardé, et la page le dit.
- **Format** : jeu `.forgejeu` **v9**, écrit seulement si le jeu a un record (`record: { counter, best }` dans la fiche). Sans record, un jeu garde **les mêmes octets qu'avant** et sa version d'avant ; ses niveaux se reprennent quand même.
- **Limites connues** : une seule partie par jeu et par appareil ; pas de temps mesuré tout seul (un compteur et une règle « toutes les secondes » le font) ; deux fenêtres du même jeu ouvertes en même temps ne se voient pas, la dernière qui écrit gagne.

## 6 sexies. Manette et pause (14n-3)

> **En clair** : tu branches une manette, tu presses un bouton, et le jeu y répond. Le créateur n'a rien à régler : le lecteur regarde ce dont le jeu se sert, et donne à la manette ce qu'il faut. Et l'on peut enfin **poser le jeu** : il attend, avec sa musique, là où on l'a laissé.

| La manette | Jeu avec un héros | Jeu sans héros | Visite |
|---|---|---|---|
| **Croix ou stick gauche** | Mène le héros (huit directions, comme le clavier) | Tourne la vue | Tourne la vue |
| **A** | L'action, si une règle s'en sert | Pareil ; sinon, touche au viseur | Salle suivante |
| **Stick droit et X** | Si des objets se touchent : déplace un **viseur**, et touche | Pareil | Le stick tourne la vue |
| **Gâchettes** | S'approcher, s'éloigner | Pareil | Pareil |
| **Start** | Pause | Pause | Pause |

- **Dans tous les écrans** (ouverture, fin, liste des niveaux, pause) : la croix ou le stick choisissent, **A** valide, **B** ferme. Au clavier, les flèches, Entrée et Échap font pareil. Une direction gardée depuis le jeu ne choisit rien tant qu'on ne l'a pas relâchée, et l'écran de fin attend une demi-seconde : on ne le passe pas sans le voir.
- **La pause** s'ouvre avec **Échap**, **P**, le bouton **⏸**, ou **Start** ; et **toute seule** quand la page passe derrière pendant une partie, ou quand la manette se débranche (l'écran dit pourquoi). Elle propose de reprendre, recommencer, voir les niveaux, couper le son, quitter, et rappelle comment jouer, avec les touches ou les boutons selon ce que tu tiens.
- **En pause, tout attend ensemble** : le temps du jeu, l'image et le son. Rien n'est dessiné ni calculé. Si l'écran tourne, le même instant est redessiné une fois, sans avancer : l'empreinte d'une partie ne change pas. La liste des niveaux attend de la même façon.
- **Échap a changé de sens** dans Boreal : elle ouvre la pause, qui propose « ← Ludothèque ». Avant que le jeu commence, à la fin ou après une panne, elle revient toujours directement.
- **Sobre** : sans manette, rien ne tourne pour elle. Le navigateur prévient quand elle arrive ; elle est alors lue à chaque image, par la page seule. Rien n'est envoyé ni gardé.
- **Architecture** : `gamepad.ts` lit la manette et ne connaît pas les jeux ; `controls.ts` en fait des gestes, à partir de ce que l'écran de jeu annonce (un héros ? un bouton ? des objets à toucher ?) ; un écran qui attend un choix se marque comme **panneau** (`screen-kit.ts`), et reçoit aussitôt le clavier et la manette. Le moteur Rust n'a pas changé : il recevait déjà une direction et un bouton.
- **Application Android d'un jeu** : la page est choisie dès l'ouverture (la manette sert sans toucher l'écran), et un bouton que la page ne prend pas ne devient pas « retour ».
- **Limites connues** : un seul joueur (plusieurs manettes mènent le même héros) ; les boutons ne se règlent pas ; pas de vibration ; la ludothèque de Boreal elle-même se parcourt encore au clavier, à la souris ou au doigt. Un navigateur ne montre une manette qu'après un premier appui : c'est sa règle, pour la vie privée. Chrome sur Android, qui partage le code de la WebView, peut demander un deuxième appui (la WebView découvre la manette au premier, et ne compte pas un bouton déjà enfoncé) ; l'application Android n'a pas ce défaut, elle fait chercher les manettes à la WebView dès l'ouverture. Essayé avec une manette simulée (Chromium) et une manette virtuelle (WebView d'Android) ; pas encore avec une vraie manette, ni dans les fenêtres de bureau de Forge (WebView2, WebKitGTK).

## 7. Feuille de route du moteur

| Sous-phase | Contenu | Critère de sortie |
|---|---|---|
| **14a · Fondations** ✅ | Espace Rust, wgpu, WebAssembly, scène d'essai, Laboratoire moteur, profils de qualité, CI | Le cube s'affiche sur le web, l'ordinateur et Android ; rendu vérifié au pixel (carte logicielle) |
| **14b · ECS et boucle de jeu** ✅ | `bevy_ecs` derrière une façade, entités/composants, pas de temps fixe, dessin par instances | 10 000 entités mises à jour dans le budget d'une image (0,25 ms mesurées en CI ; téléphone à vérifier) |
| **14c · Rendu 3D/2D** ✅ | Caméras (orbite), formes de base, matériaux, lumières, sprites, texte, passe d'effets | Scène 3D et scène 2D de référence comparées au pixel (Vulkan et OpenGL logiciels, 0 point hors tolérance) |
| **14d · Ressources en Rust** ✅ | Images, modèles glTF, sons ; cache ; budgets | Chargement sans blocage (au plus 3 ms par image), limites de taille respectées (testé, y compris sur des fichiers abîmés) |
| **14e · Éditeur de scène** ✅ | Placer, déplacer, sélectionner (souris **et** tactile), annuler | Une scène créée au doigt sur Android est identique à celle de l'ordinateur (vérifié au millimètre : téléphone Android émulé contre ordinateur) |
| **14f · Conception 3D : ton IA architecte** ✅ | Ta propre IA, sans carte graphique ni Internet : la phrase (ou une photo, par le type d'objet et ses proportions) devient un **plan vérifié** (parties, dimensions réelles en cm, matières) ; l'objet est construit pièce par pièce avec ta **bibliothèque de formes**, que tu enrichis dans Forge ; tes corrections l'améliorent. Collection d'objets ; page de l'objet avec grande vue 3D orbitale. Place prévue pour un affinage par un modèle libre plus tard (chemin C) | « une chaise en bois » donne une chaise aux dimensions réelles, hors ligne, sur Android comme sur ordinateur (vérifié : sans réseau, ordinateur et téléphone Android émulé donnent le même `.glb` octet pour octet, 44 × 44 × 85 cm, assise à 45 cm) |
| **14g · Lecteur universel et format v2** ✅ | Une scène par projet, modèles gardés, format `.forgejeu` (v2), lecteur universel (▶ Jouer dans Forge), Boreal lit et lance les jeux | Un jeu créé dans Forge se lance dans Boreal (vérifié : la même image, au pixel près, dans Forge et dans Boreal, sur ordinateur et sur téléphone Android simulé) |
| **14h · Publication APK** ✅ | Lecteur modèle, injection du jeu, signature en Rust, clé de publication au coffre-fort (copie de secours), permission « Publier », Boreal pour Android | Un APK publié depuis Android s'installe et se lance (vérifié sur émulateur Android : le code de publication de Forge tourne sur l'appareil, l'APK s'installe, se lance, montre le jeu à l'écran et en 📷 photo, se met à jour avec la même clé) |
| **14i · Logique de jeu** ✅ | Règles en phrases « Quand … alors … » (héros, compteurs, groupes), sans code, jouées au pas fixe en nombres entiers ; éditeur de règles dans Forge ; croix, bouton A et clavier dans le lecteur. Les **scripts** (bulle isolée) viendront seulement si les règles ne suffisent pas (ton choix du 20/12/2026) | Un jeu fait sans code (3 pièces à ramasser → « Gagné ! ») donne le même score et la même fin dans le navigateur et dans l'APK (vérifié : fait dans Forge à la souris, gagné dans Forge et dans Boreal ; au doigt sur un téléphone simulé ; et sur émulateur Android, l'APK publié en mise à jour) |
| **14j · Physique et audio** ✅ | Rapier (budget 6 Mio, ton accord du 20/12/2026) : gravité, objets fixes, mobiles ou fantômes, rebond, saut, héros qui marche, monte et pousse ; sons WAV et Ogg dans les règles, placés dans la scène (gauche, droite, distance) ou partout pareil, musique de fond, 🔇 ; éditeur dans Forge | Scènes de référence stables au millimètre, sons au bon moment et du bon côté (vérifié : même empreinte en natif, dans le navigateur et dans l'APK sur émulateur Android ; chaque oreille mesurée, chaque son dans l'image de sa règle) |
| **14k-1 · Styles graphiques** ✅ | Animé, crayonné, comics, réaliste, avec une barre d'intensité, dans Conception 3D et le Laboratoire (§4 bis 2) | Repli WebGL2 documenté pour chaque effet ; images de référence au point (vérifié : Vulkan, OpenGL, WebGPU et WebGL2) |
| **14k-2 · Styles dans les jeux** ✅ | « 🎨 Style du jeu » dans l'éditeur ; style et intensité gardés dans la scène (v4) et dans le `.forgejeu` (v5) ; ▶ Jouer, Boreal et APK (§4 bis 2) | Même image dans Forge et Boreal ; un ancien jeu s'ouvre et garde son apparence (vérifié : au pixel près dans Forge et Boreal, un jeu sans style inchangé ; dans l'APK, l'émulateur Android de la CI regarde le jeu en crayonné à l'écran et en photo) |
| **14k-3a · Matières vivantes** ✅ | Eau, lave, hologramme, métal, avec trois réglages chacun ; gardés dans la scène (v5) et le `.forgejeu` (v6) (§4 bis 3) | Chaque matière vérifiée avant d'être dessinée ; repli WebGL2 (vérifié : aucun repli nécessaire, même image dans Forge et Boreal) |
| **14k-3b · Graphe de nœuds** ✅ | Créer sa propre matière en reliant des nœuds, en mode Expert (liste fermée de 17 nœuds, jamais de code écrit à la main), quatre modèles de départ ; gardée dans la scène (v6) et le `.forgejeu` (v7) (§4 bis 4) | Chaque graphe vérifié avant d'être dessiné (vérifié : 60 recettes tirées au hasard donnent toutes un programme valide) ; repli WebGL2 (vérifié : aucun repli nécessaire, même image dans Forge et Boreal) |
| **14m · Moteur plus sobre** ✅ | Une image inchangée n'est plus redessinée ; boucle au repos, réveillée par tout ordre ; finesse qui s'adapte aux appareils lents ; décor de la page arrêté derrière une vue 3D (§4 bis 0) | Un jeu immobile n'envoie plus aucun ordre à la carte graphique, garde son image et répond au premier geste (vérifié dans le navigateur) ; mêmes empreintes de partie qu'avant |
| **14n-1 · Plusieurs niveaux** ✅ | Niveaux d'un projet dans Forge ; trois façons d'avancer ; compteurs qui continuent ou non ; jeu v8 (§6 quater) | Trois sortes de jeu (aventure, mini-jeux, visite) jouées jusqu'au bout sans relancer le moteur ; mémoire graphique rendue ; un jeu simple inchangé à l'octet près |
| **14n-2 · Progression et records** ✅ | « Continuer » à l'ouverture, record choisi dans Forge et montré dans Boreal, tout sur l'appareil, tout s'efface ; jeu v9 (§6 quinquies) | Sur l'émulateur, le jeu arrêté de force juste après une victoire retrouve son niveau et son score |
| **14n-3 · Manette et pause** ✅ | Manette pour tous les types de jeu, menus compris ; pause au clavier, au doigt, à la manette et toute seule (§6 sexies) | Une aventure de trois niveaux jouée en entier à la manette, dans le navigateur (simulée) et sur l'émulateur Android (branchée au niveau du système) |
| 14l · Exports Windows/Linux et AAB | Moteur natif, AAB pour Google Play | Exécutables et AAB construits par la CI |

## 7 bis. Conception 3D (demande du 19/12/2026, ADR-118 et ADR-120)

Dans **Conception 3D**, on écrit un objet (« une chaise en bois ») et Forge le génère en 3D, le plus fidèlement possible et à sa **taille réelle**. Chaque objet créé rejoint une collection ; en le touchant, sa page s'ouvre avec l'objet en grand, en 3D, en haut ; à côté, un menu de **styles graphiques** (animé, crayonné, comics, réaliste…) avec une **barre d'intensité**.

| Partie | Comment | Quand |
|---|---|---|
| Vue 3D de la page | Caméra orbitale (doigt et souris), matériaux, lumières, format glTF | 14c, 14d, 14e |
| Écrire → objet : **ton IA architecte** (chemin A, choisi le 19/12/2026) | Ta propre IA : elle comprend la phrase (ou, pour une photo, le type d'objet et ses proportions) et en fait un **plan** : famille d'objet, parties, dimensions réelles en cm, matières et couleurs. Le plan est une **donnée validée**, jamais du code. Le moteur construit l'objet pièce par pièce avec **ta bibliothèque de formes** (chaises, tables, maisons, arbres, véhicules…), que tu enrichis toi-même dans Forge ; tes corrections l'améliorent. Gratuite, hors ligne, Android compris, aucune donnée envoyée | 14f |
| Styles et intensité ✅ | Aplats et contours, hachures sur papier, trame et contours épais, matériaux physiques, mélangés au rendu normal selon l'intensité ; compatibles WebGL2 (§4 bis 2) | 14k-1 |
| Affinage réaliste (**chemin C**, plus tard) | Un modèle libre (par exemple TRELLIS.2, licence MIT) affine la forme et les textures du plan de ton IA architecte, sur une carte graphique ou un serveur que tu acceptes ; jamais sans ton autorisation. Le point de branchement est prévu dès 14f | Quand une carte graphique ou un serveur sera disponible, et sur ta décision |

Fait en 14c : la caméra orbitale (doigt et souris) et la passe d'effets avec intensité, où se brancheront les styles. Fait en 14d : la lecture des modèles glTF et des images, et leur affichage texturé. Fait en 14e : le document de scène en millimètres et l'éditeur au doigt. **Fait en 14f** : l'IA architecte, la page, la collection, l'apprentissage, la bibliothèque modifiable et la photo simple (§4 quinquies).

## 8. Plateformes

| Version | Technologie choisie par défaut | Remarque |
|---|---|---|
| Web (Chrome, Edge) | WebGPU | WebGL2 si WebGPU manque |
| Web (Firefox, Safari) | WebGPU selon la version, sinon WebGL2 | — |
| Windows (WebView2) | WebGPU | — |
| Linux (WebKitGTK) | **WebGL2** | WebKitGTK n'a pas WebGPU par défaut |
| Android 12+ (WebView récente) | WebGPU sur Qualcomm/ARM, sinon WebGL2 | Profil « Légère » automatique |
| Android plus ancien | WebGL2 | Profil « Légère » ; vérifié sur émulateur Android 14 (WebView 113, rendu logiciel) en 14h |

La CSP de l'application n'a pas changé : elle autorisait déjà le WebAssembly (`'wasm-unsafe-eval'`).

## 9. Comment c'est testé

- **Ressources** (`engine-assets`) : chaque format, chaque limite, fichiers manquants ou interdits, cache (même fichier, oubli, budget, éviction), chargement par tranches, maison d'exemple ; et l'essai sur fichiers abîmés.
- **Éditeur** (`engine-scene`, sans carte) : ajouter, annuler, rétablir ; un glissement = une étape ; aimantation et précision au millimètre ; hauteur, rotation, taille ; geste sans effet ou interrompu ; limites du document et de l'historique ; place libre pour un nouvel objet ; **suites d'ordres au hasard** (60 graines) : annuler puis rétablir redonne toujours le même document ; le même geste sur deux tailles d'écran donne le même document ; choix d'un objet par la caméra ; la vue suit le document et la sélection. Contour (`engine-render/tests/outline.rs`) : bord orange tout autour de l'objet et seulement à l'extérieur, caché par un objet devant ; scène de référence « éditeur ».
- **Rust sans carte** (`engine-core`, `engine-scene`) : capacités, qualité, horloge, pas fixe (60, 120 et 30 images par seconde, longue pause, valeurs invalides), caméras (orbite bornée, valeurs invalides, zone 2D toujours visible), caméra d'essai (le cube et toute la grille restent visibles) ; scène : créer, retirer, identifiants périmés, rotation exacte, mêmes pas = même scène, limite de 50 000 objets, 10 000 objets qui tournent tous, matériaux, limite de lampes, sprites et texte (calques, accents, échelle, rotation), scènes d'essai complètes et visibles ; maillages (triangles vers l'extérieur, une unité de côté, normales unitaires) ; police (accents dessinés, caractère inconnu → « ? »).
- **Rust avec une vraie carte** (`engine-render/tests/offscreen.rs`) : la scène est dessinée à 96 × 64, puis relue pixel par pixel : cube sur fond, sRGB manuel identique à une cible sRGB, MSAA, cube qui bouge, scène vide, grille de 100 cubes (des cubes dans les quatre quarts), 10 000 cubes, couleur du matériau, carré texturé (quatre couleurs), image sur une forme de base, deux faces, regroupement des appels de dessin, envois refusés (maillage invalide, index hors limites), ressources libérées et partagées avec la photo, chaque forme, lampe (éclaire à portée, plus au-delà), reflets, sans éclairage et lumière propre, rectangle à la bonne taille, calques et transparence (mélange exact), ellipse ronde, lettres et accent, 2D par-dessus la 3D, effet et intensité.
- **Scènes de référence** (`engine-render/tests/reference.rs`) : « objets », « plan », « ressources » (la maison texturée) et « éditeur » (une dalle, un cube, une sphère choisie avec son contour, un cylindre tourné) dessinées à 320 × 200 et comparées aux images de `tests/reference/` (au plus 8/255 d'écart par point, au plus 1 % de points différents ; mesuré : 0 point hors tolérance en Vulkan comme en OpenGL). Un test vérifie que la comparaison refuse bien la scène privée de sa sphère, ou la maison privée de sa texture. Après un changement voulu : `ENGINE_UPDATE_REFERENCE=1 cargo test`. Dans la CI, la carte est **lavapipe** (Vulkan logiciel) et le test échoue si aucune carte n'est trouvée (`ENGINE_REQUIRE_GPU=1`).
- **Styles graphiques** (`engine-render/tests/styles.rs`) : sans style ou à 0 %, image identique au point près, aussi après être passé par un style ; intensité progressive ; trait sur les arêtes, aucun sur un sol nu ni au bord ; ombre sous un objet, aucune pour une lampe ou sans soleil ; papier, couleurs sombres lisibles, trame dans l'ombre seulement, creux assombris ; couche 2D lisible ; changement de taille, caméra orthographique, 10 000 objets. Quatre images de référence (`style-*.png`), et deux styles ne se confondent jamais. Navigateur (`tests/e2e/styles.engine.spec.ts`) : chaque style à l'écran et en photo en WebGL2, hors écran en WebGPU, et dans Conception 3D.
- **Nuanceurs** (3D, couche 2D, effets, styles) : validés par naga et traduits en GLSL ES 3.0 ; un test refuse aussi `a && b || c` sans parenthèses, que naga accepte mais que Chrome rejette (défaut trouvé par le test WebGPU des styles, et corrigé).
- **Façade TypeScript** (Vitest) : boucle, pause, arrêt, plantage, photo, WebGL2 forcé, messages d'erreur, choix de scène, orbite, zoom (molette et pincement), effet et intensité bornée ; ordres de l'éditeur et refus traduits ; fichier de scène (écrit, relu, refusé s'il est abîmé, trop lourd ou en double) ; **traducteur de gestes** (toucher, glisser sur un objet ou sur le vide, petit tremblement ignoré, pincement sur un objet ou sur le vide, doigt restant, geste interrompu, molette et Maj + molette).
- **Navigateur** (Playwright, projet `engine`, carte logicielle SwiftShader) : démarrer, pause, reprendre, arrêter ; WebGL2 forcé (capture d'écran et photo analysées) ; 10 000 objets (mise à jour sous 4 ms, cubes dans les quatre quarts de l'image, retour à un cube sans redémarrer) ; Objets 3D (sphère rouge visible, orbite à la souris, zoom à la molette) ; Plan 2D (sol, soleil et texte aux bonnes places, noir et blanc à 100 % puis couleurs revenues à 0 %) ; repli WebGL2 quand `navigator.gpu` manque ; vérification WebGPU ; accès par la palette ; **Éditeur** (la même scène faite à la souris sur l'ordinateur et au doigt sur un téléphone Android émulé, par de vrais événements tactiles : les deux fichiers gardés sont identiques ; pincement d'un objet ; scène retrouvée après rechargement ; contour visible ; raccourcis ; propriétés et refus expliqué ; enregistrer puis rouvrir un fichier, fichier étranger refusé) ; Ressources (la maison d'exemple s'affiche avec ses briques, puis « Oublier » rend la mémoire ; une grande image importée est réduite et affichée ; un fichier inconnu, abîmé ou trop gros est refusé avec sa raison, sans arrêter le moteur).
- **Conception 3D** (Vitest) : plus de 100 phrases de tous les jours comprises ; plan ramené dans ses limites ; chaque famille construite avec n'importe quels réglages permis ; calculateur de formules (refus de tout ce qui n'est pas une formule) ; `.glb` relu par le moteur à sa vraie taille (`engine-assets/tests/models.rs`) ; collection, mémoire, bibliothèque et lien avec la scène relus sans danger quand ils sont abîmés ou trafiqués ; photo dessinée d'une chaise (proportions, couleur de chaque partie). Navigateur (Playwright) : la chaise à ses vraies dimensions, corrigée, stylée, exportée, gardée ; un mot appris, des réglages par défaut ; la bibliothèque (dupliquer, modifier avec l'aperçu, demander, exporter, supprimer, réimporter) ; la photo ; la collection au doigt et au clavier ; « Placer dans ma scène » ; et le critère de sortie : **ordinateur = téléphone**, sans réseau.
- **Jeux et lecteur (14g)** (Vitest) : ZIP (écrit, relu, refusé s'il est abîmé, trop gros, ou s'il cache un chemin dangereux) ; SHA-256 (valeurs officielles) ; `.forgejeu` écrit deux fois = mêmes octets, relu à l'identique, refusé pour chaque défaut (empreinte, taille, champ inconnu, fichier en trop, modèle manquant, version future…) ; modèles gardés (même fichier gardé une fois, rien de retiré si une scène est illisible) ; scène par projet ; cadrage du lecteur (tout tient dans l'image, même résultat quelle que soit la taille de l'écran) ; ludothèque de Boreal (ajout, mise à jour, même version, refus d'une version plus ancienne, retrait puis annulation) ; armoire de l'appareil (une écriture n'est terminée qu'une fois enregistrée ; une écriture annulée est signalée). Navigateur (Playwright) : un modèle placé revient après un rechargement et la scène devient un `.forgejeu` ; ▶ Jouer (la même image après un rechargement, l'orbite change l'image, téléphone en 16:9, scène vide expliquée) ; et le critère de sortie : **le même jeu, la même image dans Forge et dans Boreal**, sur ordinateur et sur téléphone. Les tests arrêtent chaque moteur dont ils n'ont plus besoin, et les **mesures de temps** (étiquette `@budget`, comme les 10 000 objets) tournent **seules, après les autres** : avec la carte logicielle, un autre test qui dessine en même temps fausserait la mesure.
- **Publication en APK (14h)** : Rust (`forge-apk`) : relecture et réécriture des formats binaires d'Android (liste de textes, manifeste, table des ressources ; un fichier abîmé est refusé), version et identifiant, un faux lecteur complet publié puis vérifié, clé gardée relue, copie de secours (mauvais mot de passe et fichier trafiqué refusés de la même façon) ; backend (`publication.rs`) : clé créée seulement à la demande et jamais remplacée, refus d'une IA, refus de l'humain (rien n'est créé), copie puis reprise sur un autre appareil, publication sans clé ou sans lecteur expliquée ; permission `app.publish` (Vitest et Rust). CI (`android.yml`) : le vrai lecteur modèle (Gradle) n'a ni permission ni code natif ; un jeu publié par Forge est vérifié par les outils officiels d'Android (`apksigner`, `zipalign`, `aapt2` : identifiant, nom, version) ; Forge emporte le lecteur et son coffre-fort ; et sur un **émulateur Android** (`tests/android/emulator.sh`) : le code de publication de Forge, compilé pour Android, publie le jeu **sur l'appareil**, l'APK s'installe, se lance (le journal dit « prêt » ; la capture d'écran montre le cube rouge et la boule bleue, dans les mêmes proportions que dans un navigateur ; 📷 range la photo dans « Images/<jeu> », relue elle aussi), « retour » le ferme, la version suivante signée par la même clé s'installe par-dessus, et Boreal pour Android ouvre sa ludothèque (captures dans l'artefact `emulateur-android`). En cas d'échec, le journal décrit l'écran : petite carte des couleurs, image réduite (`tests/android/rebuild-screen.ts` la refait), fenêtre au premier plan, textes affichés, messages de la WebView. Navigateur (Playwright) : le jeu rangé dans l'application se lance seul, en plein écran ; Boreal pour Android garde sa ludothèque ; le bouton « 📦 Publier en APK » explique, dans un navigateur, pourquoi il faut l'application.
- **Logique de jeu (14i)** : Rust (`engine-scene/src/play/tests.rs`) : le jeu des pièces gagné en **exactement 77 pas**, deux parties identiques ont la même empreinte, directions selon la caméra (0°, 90°, diagonale), minuteries, compteurs (une seule fois par passage), contacts qui commencent, formes (boîte tournée, disque), recommencer, bornes, chaque refus de vérification, surcharge (1 500 objets touchés à la fois : la partie le signale), toucher du doigt, vue (déplacer sans redessiner). Vitest : vérification des règles comme le moteur (chaque code d'erreur, champ inconnu refusé), brouillon et problèmes règle par règle, aide du lecteur, croix et touches, fichiers v2/v3 (v1 et v2 toujours lus), phrases, choix proposés et règles neuves jouables tout de suite (chaque déclencheur avec chaque action). Navigateur (Playwright) : le jeu des trois pièces **construit dans Forge à la souris et au clavier**, identique au jeu de référence, gagné dans ▶ Jouer puis dans Boreal ; héros supprimé : problèmes dits, « Annuler » répare, ▶ Jouer refuse en disant pourquoi, rien de perdu au rechargement ; sur téléphone : le panneau tient dans l'écran, une règle changée au doigt, bouton A ; Boreal au clavier (gagner, ↻ Rejouer) et à la **croix tactile** (vrais événements tactiles) ; émulateur Android : l'APK du jeu, publié en mise à jour 1.3.0, gagné par un doigt posé sur la croix (`adb`), le journal le dit.
- **Physique et sons (14j)** : Rust (`play/physics_tests.rs`) : chute et rebond (hauteur √ et quart de hauteur), balle sans rebond, pile de trois cubes pendant 10 s, saut d'un mètre (jamais en l'air), héros qui marche et pousse une caisse, plateau qui pousse, pièces fantômes avec la physique, fantôme caché qui ne touche plus, sans gravité on flotte, objet mobile lancé, recommencer reconstruit la physique, chaque refus, et la **scène de référence** (même empreinte à chaque fois, et la valeur attendue) ; sons (`play/tests.rs`) : notés au bon pas avec la place de l'objet, gardés pour la page mais pas sans fin (32 au plus), chaque refus. Vitest : Web Audio simulé (rien avant le premier geste, depuis un objet ou partout pareil, 16 voix, son en retard laissé, musique en boucle, changée, arrêtée, 🔇 retenu, page cachée, ▶ Écouter, sans Web Audio rien ne casse), formats v3/v4 (v1 à v3 toujours lus), sons manquants refusés, sons gardés sur l'appareil et mis dans le jeu, phrases et choix des règles. Navigateur (Playwright) : la scène de référence finit avec l'empreinte du moteur natif (ordinateur, téléphone simulé, ↻ Rejouer) ; « Le concert » écouté **oreille par oreille** (analyseur Web Audio branché avant les haut-parleurs ; textes notés à l'instant où ils changent, niveaux relus à l'horloge du son, par tranches de 10 ms, même quand la page est occupée) ; 🔇 ; premier toucher sur téléphone ; le jeu fait dans Forge (import, refus d'un faux son, ▶ Écouter, règles, export, ▶ Jouer). Émulateur Android : l'APK de la scène de référence publié en 1.4.0 (le journal donne l'empreinte attendue), puis le concert en 1.5.0, joué jusqu'à la fin. Si Android arrête le jeu **parce que les services Google se sont arrêtés d'eux-mêmes** (la WebView leur emprunte ses polices), le test le dit et relance le jeu **une seule fois** ; tout autre arrêt est un échec.
- **Style d'un jeu (14k-2)** : Vitest : scène v4 et jeu v5 écrits et relus à l'identique, sans style mêmes octets qu'avant, chaque style faux refusé, style dans une version plus ancienne refusé, style gardé sur l'appareil. Navigateur (`tests/e2e/styles.engine.spec.ts`) : le style choisi dans l'éditeur revient après un rechargement, passe dans le jeu et sa couverture, et donne **la même image au pixel près** dans ▶ Jouer et dans Boreal ; un jeu sans style n'en prend pas ; style retiré, l'image d'avant revient exactement ; l'effet du Laboratoire et le style du jeu ne se mélangent pas. Émulateur Android (`tests/android/emulator.sh`, étape 8) : le jeu publié en crayonné est dessiné sur du papier, à l'écran et en photo.
- **Matières vivantes (14k-3)** : Rust (`engine-render/tests/matters.rs`) : chaque réglage change l'image, une matière bouge avec le temps du jeu sauf à 0 %, on voit au travers de l'eau et de l'hologramme (le même résultat quel que soit l'ordre de création), les objets voisins ne changent pas, seules la lave et le métal font de l'ombre, le contour d'un hologramme reste net ; deux images de référence (`matieres`, `matieres-comics`) comparées au point en Vulkan et en OpenGL ; les programmes sont valides et se traduisent pour WebGL2. Éditeur et jeu (`engine-scene`) : une matière fausse est refusée, un modèle importé peut en avoir une. Vitest : scène v5 et jeu v6 relus à l'identique, chaque matière fausse refusée. Navigateur (`tests/e2e/matters.engine.spec.ts`) : la scène « Matières » bouge, avec et sans style ; dans l'éditeur, choisir, régler, annuler, recharger, exporter, et **la même image au pixel près** dans ▶ Jouer et dans Boreal ; en WebGPU, chaque matière est acceptée et dessinée, avec et sans style. Émulateur Android (`tests/android/emulator.sh`, étape 9) : le jeu publié avec un cube de lave et une boule d'eau les montre, à l'écran et en photo.
- **Matières faites soi-même (14k-3b)** : Rust (`engine-core/src/recipe.rs`, `engine-render/src/recipe.rs`, `engine-render/tests/recipes.rs`) : chaque refus (numéro, borne, lien, boucle, poids), 60 recettes tirées au hasard donnent des programmes valides et traduits pour WebGL2, une valeur changée ne refait pas le programme, une recette refusée ne change rien ; deux images de référence (`recettes`, `recettes-crayonne`) en Vulkan et en OpenGL. Vitest (`packages/engine/test/recipe.test.ts`) : les mêmes refus, modifier une recette sans toucher à l'originale, liens proposés, modèles de départ, scène v6 et jeu v7 relus à l'identique, objet dont la recette n'existe plus. Navigateur (`tests/e2e/matters.engine.spec.ts`) : une matière créée d'après un modèle, une boîte ajoutée et reliée en touchant deux points, annulée, retirée au clavier sans toucher aux objets, renommée, reprise par un autre objet, retrouvée après un rechargement, exportée, et **la même image au pixel près** dans ▶ Jouer et dans Boreal ; en WebGPU, les quatre modèles sont acceptés et dessinés, avec et sans style. Émulateur Android (`tests/android/emulator.sh`, étape 10) : le jeu publié avec un cube en damier, une matière faite soi-même, le montre, à l'écran et en photo.
- **Moteur plus sobre (14m)** : Rust : une scène immobile dit que rien n'a changé (objet ajouté, retiré, caméra : elle le dit), chaque changement du rendu est redessiné une fois, chaque matière immobile ou mobile est reconnue, et une recette dite immobile donne bien la même image une seconde plus tard ; finesse (baisse, gain vérifié, retour, à-coups ignorés) ; une pause n'est pas une image lente. Vitest : repos, réveil par chacun des ordres, lectures sans réveil, page cachée. Navigateur (`tests/e2e/sober.engine.spec.ts`) : les ordres de dessin sont **comptés par la page**, pas par le moteur ; finesse baissée puis rendue sur un écran lent simulé. Une carte graphique lente (8 secondes de retard imitées) rend quand même la photo.
- **Photo d'une matière faite soi-même** (défaut de 14k-3b, corrigé en 14m) : la 📷 photo et la couverture d'un jeu montraient l'objet en **couleur unie**. Un test Rust compare maintenant la photo à l'image de l'écran, et le test navigateur aussi ; l'ancien test comparait deux photos entre elles, fausses de la même façon.
- **Plusieurs niveaux (14n-1)** : Vitest : les trois façons d'avancer, compteurs, retour en arrière, niveau sans fin ; jeu v8 relu à l'identique, jeu simple aux mêmes octets ; rangement (page fermée en pleine écriture, appareil plein, carnet abîmé, ancien projet, projet supprimé). Navigateur : une aventure, des mini-jeux et une visite joués dans Boreal ; un jeu de trois niveaux fait dans Forge, rechargé, joué, exporté ; après six allers-retours entre deux niveaux aux modèles différents, la carte graphique garde **exactement** autant de tampons et d'images. Émulateur Android de la CI : l'aventure (mise à jour 1.9.0) gagnée au doigt jusqu'au dernier niveau, moteur démarré une seule fois.
- **Progression et records (14n-2)** : Vitest : la sauvegarde commune (essayée avec un cours de langue, pas un jeu : abîmée, refusée par l'appareil, effacée, annulée), la reprise pour les trois façons d'avancer et après une nouvelle version du jeu, les règles du record, le jeu v9 relu à l'identique. Navigateur : une aventure fermée sur l'écran de fin et reprise, un record par mini-jeu, un musée quitté dans l'instant d'un changement de salle (12 fois de suite), l'application d'un jeu seul, les écrans sur un téléphone tenu droit. Émulateur Android de la CI (mise à jour 2.0.0) : la partie de la version d'avant est retrouvée ; le jeu est arrêté de force dès sa victoire, rouvert, continué, et le record est battu.
- **Manette et pause (14n-3)** : Vitest : lire une manette (stick usé, diagonales, gâchettes à demi, manette absente, étrange ou refusée), avancer dans un menu, ne rien lire sans manette ; le son en pause, et l'image redessinée une fois sans avancer. Navigateur : une aventure entière à la manette seule, un jeu sans héros au viseur, une visite ; la pause au clavier, au doigt, quand la page passe derrière et quand la manette se débranche ; l'image de la pause identique au pixel après deux changements de taille ; les écrans sur un téléphone, droit et couché. Émulateur Android de la CI (mise à jour 2.1.0) : une manette branchée au niveau du système joue l'aventure jusqu'au bout, et B ne ferme pas le jeu.
- **Photo refusée par la carte graphique** (vu sur l'émulateur Android, corrigé en 14n-1) : WebGL2 ne prévient pas quand il refuse la zone de dessin d'une photo ; elle était **noire**, et pourtant annoncée comme enregistrée. La façade demande maintenant à la carte graphique si elle a refusé : la photo est refaite **une fois** avec une zone neuve, puis l'échec est dit et rien n'est enregistré. Vérifié en faisant refuser la carte graphique exprès, dans le navigateur.
- **Programmes sur un vrai pilote de téléphone** : certaines cartes OpenGL ES 3.0 (dont celle de l'émulateur Android) perdent les réglages d'un programme qui a un **tableau constant global**, et **rabotent les entiers plus grands que 2 147 483 647**. Un test Rust (`the_shaders_translate_to_webgl2`) refuse les deux dans tous nos programmes.
- **Limite connue** : dans Chromium **sans écran**, configurer un canvas WebGPU détruit la carte virtuelle. Le test WebGPU dessine donc **hors écran** (« Vérifier WebGPU »). Sur un vrai appareil, le canvas WebGPU fonctionne normalement ; c'est à vérifier sur ton téléphone et ton ordinateur.

## 10. Budgets et construction

- WebAssembly : **6 Mio au maximum** (vérifié par `build.mjs` ; 4 Mio jusqu'à 14i, relevé avec ton accord du 20/12/2026 pour la physique) ; actuellement ≈ 5,50 Mo (≈ 2,0 Mo compressé, ce qui est réellement téléchargé), dont ≈ 0,5 Mo pour l'ECS, ≈ 70 Ko pour le rendu 14c (police comprise), ≈ 0,8 Mo pour les ressources 14d (lecteurs PNG, JPEG, glTF, WAV, Ogg et la maison d'exemple), ≈ 80 Ko pour l'éditeur 14e, ≈ 80 Ko pour la logique de jeu 14i, ≈ 1,5 Mo pour la physique et les sons 14j (Rapier et sa géométrie, presque tout), ≈ 40 Ko pour les styles 14k-1, ≈ 50 Ko pour les matières 14k-3a et ≈ 50 Ko pour le graphe de nœuds 14k-3b. Il reste ≈ 0,52 Mo.
- `pnpm engine:build` construit le moteur ; `pnpm test:engine` lance les tests Rust.
- Le dossier `packages/engine/pkg/` n'est **pas versionné** : la CI le construit avec l'action `.github/actions/engine` (même version de `wasm-bindgen` que `Cargo.lock`, vérifiée).
- Outils nécessaires en local : Rust (cible `wasm32-unknown-unknown`) et `wasm-bindgen-cli` à la version de `Cargo.lock`. Sans eux, Forge fonctionne ; seul le Laboratoire affiche « Le moteur n'est pas construit ».

## 11. Sécurité

- **Publication (14h)** : la clé de publication ne sort jamais du backend Rust ; sur Android, elle est chiffrée par une clé **AES-256-GCM du Keystore** (créée dans le Keystore, jamais exportable), dans le dossier de Forge que la sauvegarde Google n'emporte pas ; le greffon Kotlin du coffre (`VaultPlugin`) n'est joignable que par le backend (aucune capacité ne l'ouvre à la page). Un APK publié ne contient que le lecteur modèle et le jeu (des données) : ni permission, ni code ajouté.
- Le moteur **n'exécute aucun code d'utilisateur** (14a–14j) ; une scène de l'éditeur, comme un jeu `.forgejeu`, n'est que des **nombres, des textes et des fichiers vérifiés** (jamais de code). Les **règles de jeu** (14i) sont elles aussi des données : une liste fermée de déclencheurs et d'actions, lue par le moteur, avec des bornes par pas (une règle ne peut ni boucler sans fin ni figer l'appareil), gardée sur l'appareil, jamais envoyée ni synchronisée automatiquement ; il ne lit ni réseau, ni secrets, et seulement les fichiers que tu lui donnes toi-même (importés dans la page), toujours vérifiés et bornés (§4 ter). L'ECS ne reçoit que des données (positions, couleurs, vitesses), jamais de code.
- **Physique et sons (14j)** : la gravité, les corps, le rebond, le saut et les sons sont des **données** de la même liste fermée, vérifiées trois fois comme les règles (un son est désigné par la clé de son fichier, jamais par un chemin ou une adresse). Rapier ne reçoit que des formes et des nombres bornés ; les positions sont gardées à ±500 m. Les sons viennent seulement des fichiers que tu importes (vérifiés et bornés par le moteur, §4 ter) ou du `.forgejeu` (vérifiés par empreinte) : **aucun réseau**, aucun micro, rien d'enregistré. Le son ne part qu'après un geste du joueur et se coupe d'un toucher (🔇).
- Les fichiers qui décident **quoi** est construit (`Cargo.toml`, `Cargo.lock`, `build.mjs`, l'action de CI) sont en **Core** : Forge ne peut pas les modifier lui-même.
- Une erreur de la carte graphique est comptée et affichée ; une carte perdue arrête proprement le moteur, sans planter l'application.
