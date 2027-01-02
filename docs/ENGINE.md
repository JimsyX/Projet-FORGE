# BoréalFX, le moteur graphique

> **Un seul nom** (ADR-172, 28/12/2026) : **BoréalFX** est le moteur graphique, et « BoréalFX · Ludothèque » l'application
> où l'on joue. Plus ancien, « Boreal » désigne ici cette ludothèque. Dans le code, `boreal` reste son identifiant.

_Statut : **phases 14a à 14j terminées** (fondations, ECS et boucle de jeu, rendu 3D/2D, ressources, éditeur de scène, Conception 3D, lecteur universel, publication en APK, logique de jeu, physique et sons), **14k terminée** (styles graphiques dans Conception 3D et le Laboratoire, puis dans les jeux ; matières vivantes, prêtes à l'emploi ou faites soi-même), **14m terminée** (moteur plus sobre), **14n terminée** (jeux à plusieurs niveaux, progression et records, manette et pause), **14l terminée** (page web, Windows, Linux, Google Play et fiche), **14o et 14p terminées** (écran rempli, jeux prêts à modifier, personnages animés), **14q commencée** (squelette et visage faits ; création de personnages à approuver) · Zone : **Builder** (sauf les fichiers de construction, la publication et les lecteurs Android, Windows et Linux, en Core) · Décisions : ADR-111 à ADR-160_

> **En clair** : un moteur graphique est le programme qui dessine une scène (des objets, une caméra, de la lumière) plusieurs dizaines de fois par seconde. Forge construit le sien, en **Rust**, pour qu'il soit rapide, sûr et identique sur le web, l'ordinateur et Android. Le jeu ou l'application que tu crées avec Forge, et que Boreal lira, tournera sur ce moteur.

## 1. Ce qui existe après 14q-3

- Cinq **scènes d'essai** :
  - **Cubes** : de 1 à 10 000 cubes colorés qui tournent, éclairés, sur un fond sombre. Chaque cube est un **objet du jeu** (une entité de l'ECS) mis à jour 60 fois par seconde, et tous sont dessinés en un seul appel à la carte graphique.
  - **Objets 3D** : un sol, une sphère rouge brillante, un cylindre bleu mat, un cube doré qui tourne, le cube d'essai, deux lampes colorées (orange et bleue) et un soleil discret. **Caméra en orbite** : glisser (souris ou doigt) pour tourner autour, molette ou pincement à deux doigts pour zoomer.
  - **Plan 2D** : un paysage en sprites (rectangles, ellipses, un toit tourné, des nuages transparents, des calques) et du texte accentué (« Forge 2D : été ! »).
  - **Ressources** : un sol et une lampe, prêts à recevoir un **modèle 3D** (glTF) ou une **image** importés. « Exemple : maison » charge une petite maison en briques fournie avec le moteur (murs texturés, toit, porte, fenêtre).
  - **Éditeur** : un sol en damier de 20 × 20 m où l'on **construit sa scène** : ajouter des formes (cube, sphère, cylindre, dalle) ou un modèle importé, choisir, déplacer, monter, tourner, agrandir, recolorer, dupliquer, supprimer, annuler, à la souris **comme au doigt** (§4 quater).
- La page **« BoréalFX »** de Forge (dans le menu, ou Ctrl K puis « webgpu » ; adresse `#/moteur`) :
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
- **Des ennemis** (14p-1) : dans les règles, un objet **poursuit**, **fuit**, **va et vient**, et se tourne vers où il va ; toujours en choisissant dans des listes, sans IA (§6 duodecies).
- **Un jeu prêt à modifier** (page « Créer », 14p-1) : **« Créer ce jeu »** ouvre « La chasse au trésor », un jeu complet en trois niveaux, avec cinq idées pour en faire le tien (§6 duodecies).
- **Des apparitions et du hasard** (14p-2) : dans les règles, **faire apparaître** des copies d'un objet, **« seulement si… »**, un rythme irrégulier, une caméra qui reste fixe ; et un deuxième jeu prêt à modifier, **« La pluie de fruits »** (§6 terdecies).
- **Des vues de côté et de dessus** (14p-3) : un choix par niveau, dans le jeu et dans l'éditeur ; un héros qui reste sur son chemin, un saut qui pardonne, des planches qui l'emmènent, **« quand le héros tombe sur… »** et **« reprendre d'ici »** ; et un jeu de plateforme prêt à modifier, **« Cap sur le drapeau »** (§6 quaterdecies).
- **Des personnages qui bougent** (14p-4) : ils marchent, courent, sautent, retombent ; les ailes battent, les roues tournent ; une règle leur fait **faire un geste** ; dans la Conception 3D, **« ▶ Voir bouger »** (§6 quindecies).
- **De vrais corps** (14q-1) : un personnage à **squelette**, avec une peau qui se plie aux genoux, aux coudes, aux poignets, au dos et au cou ; **Léa**, une femme réaliste prête à placer ; les personnages animés faits dans Blender, avec leurs propres mouvements (§6 sexdecies).
- **Des visages qui vivent** (14q-2) : un personnage **sourit, rit, se fâche ou s'étonne** quand une règle le demande, **dit une phrase** dans sa bulle avec la bouche qui suit, cligne des yeux, respire et regarde le héros tout proche ; **Léa** a maintenant un visage, et **Malik** arrive (§6 septdecies).
- **« Mes personnages »** (14q-3b) : on **crée un personnage réaliste au doigt**, au téléphone comme sur ordinateur, puis on le met dans le jeu de son choix, où il garde sa version (§6 octodecies). Sa **peau se règle de près** (14q-3c-1) : rides, veines, taches, poils, ongles, barbes ; barbes fournies, cheveux crépus et bouclés ont leurs **mèches en volume** (14q-3c-2). Un seul toucher l'habille en **soldat américain de 1944** (14q-3c-3).
- **Marcher juste** (14q-4a) : on prend son élan et on s'arrête en douceur, **les pieds ne glissent plus**, on monte et on descend **escaliers et pentes**. Deux formes de plus dans « Ajouter » : **« 📐 Pente »** et **« 🪜 Escalier »** (§6 novodecies).
- **Plusieurs niveaux** (scène d'un projet, 14n-1) : ajouter, copier, renommer, ranger, supprimer (et annuler) ; choisir **comment on avance** (gagner, à la suite, ou au choix du joueur) et les compteurs qui continuent (§6 quater).
- **Progression et records** (14n-2) : un jeu fermé se reprend où l'on en était (« Continuer » ou « Recommencer ») ; le record du jeu, choisi dans Forge parmi ses compteurs, se montre à la fin et dans la ludothèque de Boreal ; tout reste sur l'appareil et s'efface (§6 quinquies).
- **Manette et pause** (14n-3) : chaque jeu se joue à la manette, sans rien régler dans Forge, et se met en pause au clavier, au doigt, à la manette, ou tout seul quand la page passe derrière (§6 sexies).
- **Boreal** lit les `.forgejeu` : ajoutés à la ludothèque avec leur couverture, ils se lancent avec **le même lecteur** et donnent **la même image** que dans Forge.
- **🌐 Publier en page web** (scène d'un projet, « 🚀 Publier », partout) : le jeu, son moteur et son lecteur dans **un seul fichier** `.html`, qui s'ouvre d'un double clic, sans installation et sans Internet ; ou un **ZIP** pour itch.io ou ton propre site (§6 septies).
- **🖥️ Publier pour Windows et Linux** (même bouton, partout, même au téléphone) : le jeu devient **une application**, avec son nom, son icône et sa fenêtre : un seul `.exe` pour Windows, une archive pour Linux (§6 octies).
- **📦 Publier en APK** (même bouton, dans l'application Forge pour ordinateur ou Android) : le jeu devient **une application Android à part entière**, signée par **ta clé de publication**, qui s'installe sur un téléphone et lance le jeu tout de suite, en plein écran (§6). **Boreal pour Android** (`boreal-android.apk`) est construit à côté de Forge.
- **▶️ Google Play** (même bouton, dans l'application Forge) : le jeu devient le **fichier que Google demande** pour son magasin, avec son icône. Forge le prépare ; c'est toi qui l'envoies (§6 nonies).
- **📁 Fiche** (même bouton) : un **dossier** avec tout ce qu'un magasin demande pour présenter le jeu : images, textes, page de confidentialité, réponses aux formulaires. Le même pour itch.io et Google Play (§6 decies).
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
apps/forge-web/src/views/EngineLab.tsx   Page « BoréalFX »
```

- **Une seule direction** : la page parle à `@eco/engine`, qui parle au WebAssembly. Le moteur ne connaît ni React, ni Forge Core, ni le stockage.
- **Chargé à la demande** : le WebAssembly (≈ 5,3 Mo, ≈ 2 Mo compressé) n'est téléchargé qu'à l'ouverture du Laboratoire.
- **Un seul nuanceur** écrit en WGSL ; wgpu le traduit pour WebGPU, WebGL2, Vulkan, Metal ou DirectX. Un test vérifie qu'il se traduit bien en GLSL ES 3.0 (WebGL2), et sans tableau constant global : avec le moteur graphique de l'émulateur Android, un tel tableau remettait à zéro les réglages de tout le nuanceur.
- **La couleur est encodée par le moteur** : sa passe d'effets écrit une image déjà en sRGB dans un écran **sans sRGB**, en WebGPU comme en WebGL2 ; la page n'a plus qu'à la copier. En WebGL2, un écran sRGB faisait ajouter à wgpu une passe de copie de plus, et sur l'émulateur Android (WebView 113) rien n'apparaissait à l'écran (corrigé en 14h-3).
- **La scène ne connaît pas la carte graphique** : `engine-scene` produit une liste d'objets à dessiner (matrice et teinte) ; `engine-web` la passe à `engine-render`.
- **Écarté pour l'instant** : compiler le même code Rust **nativement** (sans WebAssembly) pour Windows et Linux. Les jeux publiés gardent le lecteur web (décision du 23/12/2026, ADR-137) : un seul lecteur à faire marcher, la même image partout.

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

## 4 bis 01. Dessiner seulement ce qui se voit (ADR-192)

> **En clair** : le moteur laisse de côté ce qui est derrière toi et simplifie ce qui est trop loin pour qu'on en voie les détails. L'image est la même, le travail bien moindre.

- **Hors du champ** (`detail.rs`, `Field`) : la boîte de chaque objet est comparée aux six côtés de la vue, avec un peu de marge. Les ombres ont leur propre tri, fait depuis le soleil : un objet derrière toi peut encore faire de l'ombre devant.
- **Versions allégées** (`Levels`) : à l'envoi d'une forme de plus de 1 500 triangles, les sommets tombés dans la même case d'une grille de 96, 48 ou 24 cases se rejoignent. Une version ne sert que si une case tient dans un point de l'écran. Elle garde les mêmes sommets : squelette et expressions fonctionnent pareil.
- **Ce qui reste entier** : les formes simples, les images découpées (cheveux, cils), et toute forme qui perdrait plus de 5 % de sa surface.
- **Rangé serré** (`vertex.wgsl`) : 24 octets par sommet au lieu de 44 (normale sur un octaèdre, à moins de deux centièmes de degré), 84 par objet au lieu de 100, triangles sur deux octets quand c'est possible.
- **Vérifié** (`tests/lean.rs`) : trois rendus dessinés en entier puis allégés, 6 % des triangles, moins de 0,2 % de points différents ; l'ombre d'un objet hors du champ est là. Les images de référence n'ont pas changé.
- **Mesurer** : `cargo test --release -p engine-render --test mesure -- --ignored --nocapture`.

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
- **Ombres** : du soleil seulement ; les objets sans éclairage (lampes) n'en font pas. Image d'ombre de 2 048 points en qualité Standard, 1 024 en Légère, 512 sans carte graphique (ADR-177).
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
| Ombres (les quatre styles) | Rien | Une image de profondeur comparée par la carte, 9 lectures (12 pour un bord doux, ADR-177) |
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
- **27 familles de départ** : chaise (fauteuil, chaise haute, chaise d'enfant), tabouret, table, bureau, banc, étagère, lit, armoire, lampe, maison, arbre, sapin ; et quinze **pour les jeux** : héros, fantôme, coffre au trésor, pièce d'or, champignon, rocher (14p-1), fruit, panier, bombe (14p-2), drapeau, petit monstre, nuage (14p-3), oiseau, voiture, chien (14p-4).
- **Ce qui bouge dans une forme** (14p-4) : chaque pièce peut dire comment elle bouge (« Bouge comme » : jambe, bras, aile, queue, roue, voile, ombre, rien), et **« ▶ Voir bouger »** le montre tout de suite (§6 quindecies).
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
- **Le lecteur universel** (`startPlayer`, dans `@eco/engine`) : il démarre le moteur, charge les modèles, pose la scène, puis la **cadre** : la caméra recule (ou avance) par petits pas jusqu'à ce que tous les objets tiennent dans 90 % de l'image. Le cadrage est calculé sur une vue fixe de 320 × 180 (16:9), **quelle que soit la taille de l'écran** : un ordinateur et un téléphone partent donc de la même vue. Sur un écran plus étroit, l'image s'ouvre en haut et en bas (§6 undecies). Ensuite : glisser pour tourner autour, molette ou pincement pour s'approcher ; on ne peut **rien modifier**. Il dit combien de modèles sont prêts et lesquels ont échoué.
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

- **Le lecteur modèle** (`apps/player-android`, Core) : une petite application Android (≈ 1,5 Mo) qui ne contient que Boreal en mode « un seul jeu » (le lecteur universel et le moteur), **sans aucune permission** (ni Internet) ni code natif. Sa page ne lit que les fichiers rangés dans l'APK (adresse interne `appassets.androidplatform.net`, tout le reste refusé). Plein écran, écran gardé allumé, couché sur un téléphone et libre sur un grand écran (§6 undecies) ; « retour » ferme le jeu ; 📷 Photo range l'image dans « Images/<nom du jeu> ». Il est construit par la CI (Gradle) et **rangé dans Forge** (`lecteur/lecteur-modele.apk`), avec des textes provisoires : identifiant `app.forge.jeu.p0000000000000000`, nom `FORGE_NOM_DU_JEU…`, version `0000000000.0000000000.0000000000`.
- **Publier** (`forge-apk`, Rust, Core) : Forge relit le lecteur modèle (strictement), remplace l'identifiant, le nom et la version dans le manifeste et la table des ressources (formats binaires d'Android, réécrits par Forge lui-même), ajoute le jeu (`assets/web/jeu.forgejeu`), remplace l'icône par celle du jeu (depuis 14l-3 : le milieu de sa photo ; sans photo, l'étoile du lecteur reste), aligne (4 octets ; 16 Ko pour le code natif) et **signe** (schéma de signature v2, ECDSA P-256). Forge revérifie toujours la signature de ce qu'il vient de faire.
  - **Identifiant** : `app.forge.jeu.p` + 16 chiffres tirés de l'empreinte de ta clé et du projet : chaque projet est une application distincte, et une autre clé donne une autre application (jamais de conflit avec celle de quelqu'un d'autre).
  - **Version** : `x.y.z` → numéro Android `x·1 000 000 + y·1 000 + z` (y et z de 0 à 999) ; Android refuse de remplacer une application par une version plus petite, Forge le dit.
- **La clé de publication** (ADR-125) : créée **seulement quand tu cliques** « 🔑 Créer ma clé de publication », au nom que tu donnes (certificat valable 30 ans), jamais remplacée ensuite. Elle est rangée dans le **coffre-fort de l'appareil** (trousseau du système sur ordinateur ; **Keystore Android** sur téléphone, voir §11) et n'est **jamais montrée** : la page ne voit que l'auteur, la date et l'empreinte (publique).
  - **Copie de secours** (`.forgecle`) : chiffrée par ton mot de passe (10 caractères au moins ; PBKDF2-SHA256, 600 000 tours ; AES-256-GCM). Sans elle, si tu perds l'appareil, tu ne peux plus mettre à jour tes jeux déjà installés. « J'ai déjà une clé » la reprend sur un autre appareil ; une clé différente de celle déjà présente est refusée.
- **Permission « Publier un jeu en application Android (APK) »** (`app.publish`) : demandée **à chaque fois**, à **toi seulement** (une IA, un module ou le système sont refusés). Créer la clé, en faire une copie, la reprendre et publier ouvrent chacune une fenêtre du système, et chaque opération est **journalisée** (jamais la clé ni le mot de passe).
- **Dans un navigateur** : le bouton explique pourquoi il faut l'application (une page web ne peut pas protéger une clé) ; la page web (§6 septies) et « 🎮 Exporter le jeu » restent disponibles.
- **La nouvelle règle d'Android** (« 📢 Android change ses règles en 2027 », dans le panneau) : Google veut connaître l'auteur des applications installées **hors de son magasin**. En vigueur depuis le 30/09/2026 au Brésil, en Indonésie, à Singapour et en Thaïlande, prévue dans le reste du monde à partir de 2027. Trois chemins : **sans compte** (chaque joueur fait une fois un réglage spécial d'Android, avec un jour d'attente) ; **compte gratuit** (50 appareils au plus, sans but commercial) ; **compte complet** (25 $ une seule fois, avec une pièce d'identité ; un compte Google Play convient aussi). Pour les deux comptes, Google demande l'identifiant de l'application et la preuve de la clé : Forge montre l'un et l'empreinte de l'autre après la publication. Règles lues le 23/12/2026 : [developer.android.com/developer-verification](https://developer.android.com/developer-verification/guides).
- **Installer** : sur Android, ouvre le fichier `.apk` enregistré depuis l'application Fichiers (Android demande d'autoriser l'installation) ; depuis l'ordinateur, copie-le sur le téléphone.
- **Boreal pour Android** : le même lecteur, sans jeu rangé dedans : la ludothèque (ajouter un `.forgejeu`, jouer) ; « retour » ferme d'abord le jeu en cours.
- **Pas encore** : construction dans le nuage (option GitHub Actions), iOS. Le format de Google Play : §6 nonies.

## 6 decies. La fiche du jeu : un dossier pour les magasins (14l-3b)

> **En clair** : pour présenter ton jeu, un magasin demande une icône, des photos, des textes et une page de confidentialité. Forge prépare tout, **à partir de ton jeu**, dans un seul dossier (ZIP). Tu relis, tu copies, tu envoies. **Sans IA, et rien ne part de ton appareil.**

- **Où** : dans la scène d'un projet, **« 🚀 Publier » → « 📁 Fiche »**, sur ordinateur comme sur téléphone. Le même dossier sert à **itch.io** (gratuit) et à **Google Play**.
- **Les photos** : dans « ▶ Jouer », le bouton **« 📸 Garder pour la fiche »** garde l'instant, huit au plus. La photo choisie ★ passe en premier et fait aussi les deux images de présentation. Elles sont dessinées par le moteur : ni score, ni boutons dessus.
- **Un seul toucher, cinq formes d'écran (14o-3)** (`LISTING_SHAPES`) : le jeu s'arrête le temps de la photo, image et son (`Player.photos`), puis reprend : **toutes les formes montrent le même instant**. « 5 formes », sous une photo, les montre toutes.

  | Forme | Taille | Pour quoi |
  |---|---|---|
  | 16:9 | 1920 × 1080 | Téléphone, ordinateur (Chromebook), itch.io |
  | 1:1 | 1600 × 1600 | Pliable ouvert, écran carré |
  | 4:3 | 1920 × 1440 | Pliable ouvert, écran large |
  | 16:10 | 1920 × 1200 | Écran extérieur d'un pliable, et tablettes de 7 et 10 pouces |
  | 10:16 | 1200 × 1920 | Écran extérieur d'un pliable, debout |

  - **Pourquoi couché et debout** : pour l'écran extérieur, [l'annonce de Google](https://developer.android.com/blog/posts/elevating-game-quality-foldables-large-screens-google-play) accepte 16:10 **ou** 10:16 ; [son guide des captures](https://developer.android.com/google/play/requirements/screenshots-android-cli) veut **au moins une** 10:16. Avec les deux, le dossier convient quelle que soit la page suivie.
  - **Dans le dossier**, une case de la Play Console = un sous-dossier : `images/telephone`, `images/pliable`, `images/tablette`. Google en accepte huit par case : les deux premiers moments remplissent celle des pliables. **Un seul moment suffit** à couvrir les trois photos d'écran pliable qu'il demandera.
  - **Poids** : 2 Mo au plus par photo (Google en accepte 8), pour que le dossier tienne dans les 64 Mo que l'application sait enregistrer. Une image trop lourde perd un peu de finesse, jamais sa taille.
  - **Une photo gardée avant 14o-3** reste dans la fiche, en 16:9 seulement (« Téléphone seulement »). Tant qu'aucun moment n'a toutes les formes, la fiche conseille d'en garder un nouveau ; rien n'est bloqué.
- **Les images** (`listing-images.ts`) : icône 512 × 512 (PNG, 1 Mo au plus), bannière Google Play 1024 × 500 et image itch.io 630 × 500, avec le nom du jeu, qui se fait plus petit plutôt que de déborder. L'icône vient de la vue de la scène, comme celle de l'application Android.
- **Les textes** (`listing.ts`) : un brouillon tiré du jeu (niveaux, commandes, record, style), avec **une phrase entre crochets que toi seul peux écrire**. Les limites de Google sont comptées à l'écran (30, 80 et 4 000 caractères). Ce qui manque est dit ; ce que Google refuse souvent (emojis, « n° 1 », prix) est un conseil, jamais un blocage.
- **La page de confidentialité** : en français et en anglais, à mettre en ligne toi-même. Elle ne dit que ce qui est vrai de tout jeu publié par Forge. **Le jeu le dit aussi**, dans son écran de pause (`GAME_PRIVACY`), parce que Google le demande dans l'application : page web, APK, Google Play, Windows et Linux. Une visite (une scène sans règle) a pour cela son propre bouton ⏸. Dans Boreal, l'écran de pause ne change pas.
- **Les réponses aux formulaires** : prêtes pour ce qui est vrai de tous les jeux de Forge (ni publicité, ni compte, ni donnée collectée) ; laissées à l'auteur pour ce qui dépend du jeu (violence, genre, prix). **« 13 ans et plus » est conseillé** : pour les enfants, Google applique ses règles « Familles ».
- **Gardé sur l'appareil** : la fiche et ses photos (IndexedDB, `forge-listings`), à chaque frappe, sans synchronisation.
- **Vérifié** : la taille, le poids et le format de chaque image ; les limites des textes ; le parcours complet sur ordinateur et sur téléphone, sans aucune demande au réseau ; la page de confidentialité ouverte hors ligne ; les images faites sous la politique de sécurité de l'application ; la phrase lue dans la pause de l'application Google Play, sur un téléphone Android émulé.
- **Sources** (extraits de l'aide officielle, le 23/12/2026) : [images](https://support.google.com/googleplay/android-developer/answer/9866151), [textes](https://support.google.com/googleplay/android-developer/answer/9859152), [confidentialité](https://support.google.com/googleplay/android-developer/answer/10144311), [public visé](https://support.google.com/googleplay/android-developer/answer/9867159), [itch.io](https://itch.io/docs/creators/getting-started).
- **Limites connues** : les écrans exacts de la Play Console sont à confirmer avec un vrai compte. **Écrans pliables** : [Google annonce](https://developer.android.com/blog/posts/elevating-game-quality-foldables-large-screens-google-play) des photos en plus à partir d'avril 2027, puis, à partir d'août 2027, des jeux qui **remplissent** ces écrans. Les deux sont prêts (14o-3 et §6 undecies). La page d'aide de la Play Console sur les images n'a pas pu être relue depuis l'atelier : les tailles viennent des deux pages de Google pour les développeurs, lues le 24/12/2026.

## 6 undecies. Le jeu remplit l'écran (14o)

> **En clair** : avant, ton jeu était une image de télévision (16:9) posée au milieu de l'écran, avec du noir autour. Maintenant, il **prend toute la place**, sur un téléphone, une tablette, un pliable ou un grand écran. Et **rien de ce qu'on voyait au départ n'est coupé**.

- **La règle du cadrage** : au début de chaque niveau, le lecteur mesure la largeur dont la scène a besoin (`neededWidth`), sur la même vue fixe que le cadrage : au moins un carré, au plus tout le 16:9. Elle ne dépend que de la scène, jamais de l'appareil. Une partie avec un héros se mesure **depuis le héros**, parce que la caméra le suit dès le départ (corrigé en 14o-3 : avant, un objet pouvait être coupé sur un écran étroit quand le héros partait d'un côté de la scène).
  - **Écran plus large que cette largeur** : rien ne change. Au centre, l'image est celle d'avant ; on voit davantage à gauche et à droite.
  - **Écran plus étroit** : la caméra reste où elle est et **s'ouvre en haut et en bas** (`keepWidth`, puis `opened_fov_y` dans `engine-core`), 170° au plus. Un toucher vise toujours l'objet que l'on voit : le dessin et le toucher utilisent la même caméra.
- **L'écran change en pleine partie** (on tourne, on déplie, on partage) : la partie continue, au même score. Seule l'image se refait.
- **Les commandes suivent** : la croix, A, ⏸ et 📷 restent dans leurs coins, à l'écart de ce que l'appareil cache quand la page le sait (`--game-top`, `--game-left`…). Sur un écran étroit, le texte passe sous les compteurs, et « Suivant » au-dessus de la croix. Les panneaux se serrent dans un écran très bas et reprennent leur place ensuite.
- **Dans l'application Android (14o-2)** : l'APK et le fichier Google Play suivent l'appareil.
  - **Plier, tourner, partager l'écran** : la partie continue. Android prévient l'application au lieu de la relancer, même quand la finesse de l'écran change, ce qui arrive quand on déplie. L'application Forge a le même réglage.
  - **Le sens** : un téléphone joue couché. Une tablette, un pliable ouvert (petit côté de 600 dp ou plus) ou un écran partagé se tiennent comme on veut, et le réglage « rotation automatique » du téléphone est respecté.
  - **À côté de la caméra** : plus de bande noire. L'image passe dessous ; les boutons et les compteurs s'en écartent, et changent de côté quand l'appareil se tourne. Le lecteur donne ces bords à la page (`edges` dans `MainActivity.java`, `--edge-left`… dans `android.ts`), car une WebView ancienne ne les dit pas toujours.
  - **Écran partagé** : quand une autre application passe devant, le jeu attend en pause ; « Reprendre » se touche dans sa moitié d'écran.
- **Dans « ▶ Jouer »** : six formes à essayer sans avoir l'appareil (Ordinateur, Téléphone, Téléphone debout, Tablette, Tablette debout, Pliable ouvert), sans relancer le jeu. **« ⛶ Plein écran »** marche aussi dans l'application Android de Forge, où le jeu prend toute la page (`fill.ts`).
- **Dans Boreal** : sur Android, un jeu de la ludothèque prend toute la page dès son lancement ; ⛶ la rend.
- **Formats** : aucun changement. Un jeu déjà fait s'ouvre dans Boreal et remplit l'écran. **Un jeu déjà publié garde l'ancien lecteur** : il faut le publier de nouveau.
- **Limites connues** : le fond d'un jeu est un bleu nuit uni ; un écran très haut en montre donc beaucoup (un vrai ciel serait une étape à part). Un petit écran d'essai dans la page peut serrer la croix contre les compteurs ; ⛶ montre la vraie taille. Aucun vrai pliable n'a servi aux essais : l'émulateur en prend la taille et la finesse, pas la charnière. Dans Boreal pour Android, la page reste entre les barres du téléphone, à côté de la caméra : seul un jeu publié passe dessous.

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

## 6 duodecies. Des ennemis et un jeu prêt à modifier (14p-1)

> **En clair** : un ennemi peut maintenant **poursuivre** le héros, un trésor peut **fuir**, un garde peut **faire sa ronde**. Tu le choisis dans une liste, comme les autres règles. Et pour ne pas partir d'une page blanche, Forge crée en un geste un jeu **déjà jouable**, que tu changes ensuite.

**Les actions** (« Alors » des règles) :

| Action | Ce qu'on règle | Ce qui se passe |
|---|---|---|
| **Faire poursuivre** | qui, après qui, à moins de quelle distance (0 : toujours), la vitesse | Il va **tout droit** vers sa cible, et s'arrête si elle est cachée ou trop loin |
| **Faire fuir** | la même chose | Il s'éloigne tout droit |
| **Faire aller et venir** | qui, la direction, jusqu'où, la vitesse | Il va d'un bout à l'autre, et revient ; vers le haut, c'est un ascenseur |
| **« Se tourne vers où il va »** | une case, sur ces actions et sur le héros | Son avant (Z +) suit sa route, en un quart de seconde pour un demi-tour |

- **Il ne réfléchit pas** : aucun chemin n'est cherché, rien n'est tiré au hasard, aucune IA. **Un mur l'arrête**, il ne sait pas le contourner ; Forge l'écrit sous les règles. Une dernière action remplace celle d'avant ; « arrêter » (faire avancer), « cacher » et « remettre à sa place » marchent comme avant (un garde remis à sa place recommence sa ronde).
- **Avec la physique**, un objet **fixe** qu'une règle fait poursuivre ou fuir se met à **marcher** comme le héros : les murs l'arrêtent, il monte une marche de 20 cm, il tombe d'un bord. Il **touche** le héros sans le pousser, et ceux d'une même bande s'écartent. Un **fantôme** traverse tout et monte ; un **mobile** (une balle) roule vers sa cible. Un objet qui va et vient glisse sur son rail : c'est une plateforme, qui emporte ce qu'elle porte. **Sans physique**, tout passe au travers des murs, et Forge le dit.
- **Limites** : vitesse de 0,1 à 20 m/s, distance de 10 cm à 1 km, trajet de 500 m au plus, 60 marcheurs à la fois avec la physique (on ne poursuit qu'**une** chose à la fois, pas un groupe).
- **Comment le moteur calcule** (`engine-scene/src/play/steer.rs`) : au pas fixe, avec seulement `+ − × ÷` et la racine carrée, exacts partout, puis en 1/60 de millimètre : la même partie donne les mêmes poursuites sur chaque appareil.
- **Formats** : fichier de scène **v7** et jeu `.forgejeu` **v10**, écrits **seulement** si une règle s'en sert (ou si le héros se tourne). Tous les autres jeux gardent **les mêmes octets qu'avant** ; les versions plus anciennes sont toujours lues.

**« La chasse au trésor »** (page « Créer », section « Partir d'un jeu déjà jouable ») :

- **Le jeu** : ramasser les pièces sans se faire attraper, trois vies, trois niveaux (« La clairière » et ses deux gardes, « La forêt » et un fantôme rouge qui poursuit, « Les ruines » et un coffre qui s'enfuit), un record de vitesse, des sons.
- **« Créer ce jeu »** en fait un projet comme les autres : sa scène, ses niveaux, ses règles en phrases, ses modèles et ses sons, tous modifiables, publiables comme les autres jeux. Rien ne vient d'Internet : les formes sont celles de la **Conception 3D**, les sons sont calculés, et tout est fabriqué **sur l'appareil** (`apps/forge-web/src/views/ready/`, chargé seulement quand on le demande : 8 Ko). Le même jeu, octet pour octet, à chaque fois (≈ 200 Ko).
- **« Fais-en ton jeu »** : au-dessus de la scène, « ▶ Jouer d'abord », puis cinq idées avec le nom des boutons (rendre les fantômes plus rapides, ajouter une pièce, changer le décor, ouvrir un passage, inventer un quatrième niveau). « Cacher ces idées » les range pour de bon.
- **Rien n'est écrasé** : si l'appareil n'a plus de place, le projet n'est pas créé, et Forge le dit.
- **Réglé en jouant** : un joueur simulé, prudent, avec le vrai moteur, gagne le niveau 1 et le niveau 2 à chaque essai (8 sur 8), le niveau 3 environ trois fois sur quatre ; celui qui fonce sans regarder perd toujours.
- **Au passage** : le sol d'un jeu, posé à la hauteur zéro, **clignotait** avec le damier de l'éditeur. Le damier est maintenant 8 mm plus bas (2 mm avant, trop peu pour une carte graphique vue de loin).
- **Vérifié** (critère de sortie) :
  - **au bit près** : une scène de référence (un loup, un lapin, un garde, un ascenseur chargé, une chauve-souris au travers d'un mur) se joue seule 10 s et finit avec **la même empreinte** (`fd1be826385a20ae`) dans le moteur natif et dans le navigateur ; l'émulateur Android de la CI la rejoue à son tour (étape 7 ter) ;
  - **le jeu entier** : créé d'un geste dans Forge, niveau 1 **gagné au clavier**, niveau 2 ouvert avec le temps qui continue ; une pièce ajoutée, une règle changée, exporté, puis joué dans Boreal ;
  - **sans code** : un loup qui poursuit et un garde qui fait sa ronde, réglés dans Forge à la souris, joués et exportés.
- **Pas encore** : contourner un mur, voir ou non le héros derrière un obstacle, vues de côté et de dessus (étape 3), personnages animés (étape 4).

## 6 terdecies. Des apparitions, du hasard, et « La pluie de fruits » (14p-2)

> **En clair** : une règle peut maintenant **faire apparaître** des objets pendant la partie : des fruits qui tombent, des ennemis qui sortent d'un nid, une étincelle là où une balle a touché. Où et quand, c'est **tiré au sort** : la partie n'est jamais deux fois la même. Tout se choisit dans des listes, sans IA.

**Ce qui s'ajoute aux règles** :

| Choix | Ce qu'on règle | Ce qui se passe |
|---|---|---|
| **Faire apparaître** (« Alors ») | quoi (un objet, ou un groupe : un de ses objets au hasard) ; quelque part **sur** une zone, ou exactement **à la place** d'un objet ; vers où il part et à quelle vitesse ; combien à la fois, au plus | Une **copie** de l'objet arrive. Elle suit les mêmes règles que lui |
| **« Seulement si… »** (trois au plus par règle) | un compteur a la bonne valeur, ou **une fois sur 5** au hasard | Le reste de la règle ne se fait que si tout est vrai |
| **Un temps au hasard** (« toutes les… secondes ») | au moins, au plus | À chaque fois, le jeu tire une durée entre les deux |
| **Même tirage à chaque partie** | une case, et un numéro | Tout le monde a exactement la même partie : un défi. Sinon, le tirage change à chaque partie |
| **Caméra** | elle suit le héros (comme avant), ou elle **reste fixe** et montre toute la scène | Pour un jeu qui tient dans un seul écran |

- **L'objet choisi devient un modèle** : on ne le voit pas pendant la partie, il ne gêne personne et rien ne le touche ; on ne voit que ses copies. Forge l'écrit sous les règles. Une copie **cachée** (un fruit attrapé) ou tombée 10 m sous la scène retourne dans une **réserve**, et resservira.
- **Pas de réglage « accélérer »** : le jeu va plus vite avec des règles, « seulement si Points vaut au moins 15 ». On voit pourquoi, et on peut faire autre chose que d'accélérer.
- **Limites** : 50 copies d'une règle à la fois, 300 dans une scène. Les copies comptent dans les limites de la physique (300 mobiles, 60 marcheurs). Un héros ne se copie pas. Une règle qui dépasse est refusée en disant pourquoi.
- **Comment le moteur calcule** (`engine-scene/src/play/appear.rs`) : toute la réserve est prête avant le départ, donc rien ne se crée en pleine partie. Le hasard est une suite de nombres entiers (SplitMix64) qui part d'un numéro : **le même numéro donne la même partie, au bit près, sur chaque appareil**. Le lecteur demande ce numéro à l'appareil au début de la partie ; « Rejouer » prend le suivant.
- **Formats** : fichier de scène **v8** et jeu `.forgejeu` **v11**, écrits **seulement** si l'on s'en sert. Tous les autres jeux gardent **les mêmes octets qu'avant** ; les versions plus anciennes sont toujours lues. Un tel jeu demande le lecteur d'aujourd'hui : un Boreal plus ancien le refuse en le disant.

**« La pluie de fruits »** (page « Créer », deuxième jeu déjà jouable) :

- **Le jeu** : un panier, dans un jardin étroit vu de face. Des pommes, des poires et des oranges tombent : un point chacune ; un fruit d'or, plus rare, en vaut cinq ; une bombe coûte une des trois vies. Les bombes n'arrivent qu'après trois points, et tout s'accélère à 15, 40 et 80 points. La partie dure tant qu'il reste une vie ; le record est le plus grand nombre de points.
- **Trois formes de plus** dans la Conception 3D : **fruit** (rond ou en poire), **panier** et **bombe** (mèche allumée ou non).
- **Comme « La chasse au trésor »** : un projet ordinaire, fabriqué sur l'appareil, sans Internet (≈ 170 Ko, le même octet pour octet à chaque fois), avec cinq idées pour en faire le sien (changer la vitesse de la pluie, ajouter un fruit, rendre le jeu plus difficile, plus de fruits d'or, organiser un défi).
- **Réglé en jouant** : quatre joueurs simulés, avec le vrai moteur et des tirages différents. Un débutant tient environ 40 s, un habitué une minute, un expert deux ; toutes les parties finissent, avec au plus 9 objets en l'air à la fois.
- **Vérifié** (critère de sortie) :
  - **au bit près** : une scène de référence (des fruits qui tombent de plus en plus, des loups qui sortent d'un nid une fois sur deux, des balles qui rebondissent) se joue seule 20 s et finit avec **la même empreinte** (`34e8e0fc6a5212b3`) dans le moteur natif et dans le navigateur ; l'émulateur Android de la CI la rejoue à son tour (étape 7 quater) ;
  - **le jeu entier** : créé d'un geste dans Forge, joué au clavier jusqu'à la dernière vie, son record gardé ;
  - **sans code** : une pluie de pommes réglée dans Forge à la souris, jouée deux fois avec le même tirage (la même fin), puis exportée.
- **Pas encore** : des copies qui changent de taille ou de forme, personnages animés (étape 4).

## 6 quaterdecies. Vu de côté, vu de dessus, et « Cap sur le drapeau » (14p-3)

> **En clair** : un jeu se regarde maintenant **de biais** (comme avant), **de côté**, comme un jeu de plateforme, ou **de dessus**. C'est toujours la même scène en 3D, et un simple choix dans une liste, niveau par niveau. L'éditeur prend la même vue : tu glisses les objets directement dans l'image. Sans IA.

**Ce qui se choisit** (« Règles du jeu ») :

| Choix | Ce qu'on règle | Ce qui se passe |
|---|---|---|
| **On regarde le jeu** | de biais, de côté, de dessus | De côté, la caméra est en face, à peine plus haut (5°) : le fond défile un peu moins vite que le chemin. De dessus, elle est penchée (55°) : on voit le plan, et encore le devant des personnages |
| **Ce qu'on voit autour du héros** | de près à très loin | La même largeur de jeu sur chaque écran |
| **Quand le héros tombe sur…** | un objet ou un groupe | Retomber sur un ennemi n'est **pas** le toucher : une règle pour le vaincre, une autre pour se faire mal |
| **Reprendre d'ici** (« Alors ») | qui, et où (souvent le drapeau qu'il vient de toucher) | « Remettre à sa place » le ramène là, jusqu'à la fin de la partie |
| **Gravité « Sauts vifs »** | dans la liste des gravités | Presque deux fois la Terre : le héros retombe vite, on le dirige mieux |

- **De côté, le héros reste sur son chemin** : il va à droite et à gauche, jamais vers le fond. La flèche du haut saute aussi. Un obstacle tourné l'arrête sans le faire dévier, et ce qui tombe reste dans le même plan.
- **Le saut pardonne** : il compte encore un dixième de seconde après le bord, et un dixième de seconde avant de se poser. **Une planche qui bouge emmène le héros**, et il garde son élan en sautant.
- **La caméra attend** : elle ne monte pas à chaque saut, seulement quand il se pose plus haut ou qu'il tombe.
- **Dans l'éditeur** : trois boutons au-dessus de la scène, « De biais », « De côté », « De dessus ». De côté et de dessus, glisser un objet le déplace dans l'image, glisser le vide fait glisser la vue, et un nouvel objet se pose sur le chemin du héros. Le sol quadrillé de l'atelier s'efface vu de côté : il cacherait les trous.
- **Trouvé en jouant** : courir contre un mur coupait le saut (1 m devenait 19 cm), parce qu'un écart de quelques centièmes de millimètre passait pour un plafond. Corrigé dans les deux nouvelles vues.
- **Les jeux déjà faits ne changent pas** : vus de biais, ils gardent exactement leurs calculs d'avant, saut contre un mur et planches qui glissent sous les pieds compris.
- **Formats** : fichier de scène **v9** et jeu `.forgejeu` **v12**, écrits **seulement** si l'on s'en sert. Tous les autres jeux gardent **les mêmes octets**. Un Boreal plus ancien refuse un jeu v12 en le disant.
- **Comment le moteur calcule** : `engine-scene/src/sight.rs` (les vues, communes au jeu et à l'éditeur), `play/physics.rs` (chemin, plateformes) et `play/mod.rs` (saut, « tomber sur », reprise).

**« Cap sur le drapeau »** (page « Créer », troisième jeu déjà jouable, et la carte « Plateforme 2D ») :

- **Le jeu** : trois niveaux, une idée de plus à chaque fois. **La prairie** : courir, sauter par-dessus l'eau, retomber sur un monstre. **Les îles** : des planches mobiles et des champignons qui font sauter très haut. **La montagne** : grimper, et ne pas sauter sur les monstres à piquants. Trois vies par niveau, des drapeaux où reprendre, un record de points.
- **La carte « Plateforme 2D »** ouvre directement ce jeu, au lieu d'un projet vide. Pour partir de zéro : écrire son idée, ou « Toutes les questions ».
- **Trois formes de plus** dans la Conception 3D : **drapeau** (levé ou baissé), **petit monstre** (avec ou sans piquants) et **nuage**.
- **Comme les deux autres** : un projet ordinaire, fabriqué sur l'appareil, sans Internet (≈ 320 Ko, trois fois moins une fois compressé), avec six idées pour en faire le sien.
- **Réglé en jouant** : trois joueurs simulés, 24 parties chacun par niveau, avec le vrai moteur et trois vies. Un débutant gagne toujours les niveaux 1 et 2, et 14 fois sur 24 le niveau 3 ; un habitué et un expert gagnent toujours.
- **Vérifié** (critère de sortie) :
  - **au bit près** : une scène de référence (une planche porte le héros, il tombe, reprend au drapeau, rebondit sur des ennemis) finit avec **la même empreinte** (`2b4a3af01b56846d`) dans le moteur natif et dans le navigateur ; l'émulateur Android de la CI la rejoue à son tour (étape 7 quinquies) ;
  - **sans code** : un petit jeu vu de côté fait dans Forge, à la souris et dans les listes, joué jusqu'au bout, puis exporté ;
  - **la carte** : « Plateforme 2D » → le jeu ouvert vu de côté, joué jusqu'à la dernière vie.
- **Pas encore** : 2D dessinée à la main, échelles, pentes glissantes, double saut.

## 6 quindecies. Des personnages qui bougent (14p-4)

> **En clair** : le héros ne glisse plus comme un pion. Il marche, court, saute, et s'aplatit un peu quand il se pose. Le monstre se dandine, le fantôme ondule, l'oiseau bat des ailes, les roues tournent. Et une règle peut demander **un geste**. Rien à dessiner, rien à animer à la main, et aucune IA.

| Ce qu'on choisit | Où | Ce qui se passe |
|---|---|---|
| **Les personnages bougent** | « Règles du jeu », un interrupteur par niveau | Allumé dans un jeu neuf, éteint dans un jeu déjà fait : un toucher suffit pour l'allumer. Un niveau de plus fait comme les autres niveaux du projet |
| **Faire un geste** (« Alors ») | qui, et lequel : saluer, sauter de joie, frapper, tomber | Le personnage fait le geste, même en marchant. L'écran de fin attend qu'il ait fini, deux secondes au plus |
| **Bouge comme** | bibliothèque de formes, sur chaque pièce d'une forme à soi | Jambe, bras, aile, queue, roue, voile, ombre, ou rien. Forge trouve l'articulation d'après les formes |
| **▶ Voir bouger** | Conception 3D et bibliothèque, si la forme a des morceaux qui bougent | Il marche sur place, saute, salue, saute de joie, puis reprend exactement sa place (une voiture roule sur place) |

- **La foulée suit le chemin** : elle se déduit de la distance vraiment parcourue. À une allure normale, les pieds ne glissent pas sur le sol, et une petite créature fait plus de pas qu'une grande. Au-delà de trois foulées et demie par seconde, les jambes n'accélèrent plus : elles ne moulinent pas. Une roue tourne toujours juste.
- **À l'arrêt, plus rien ne bouge** : l'image n'est pas redessinée, et la batterie est épargnée (§4 bis 0).
- **Ce n'est que du dessin** : la pose ne change jamais la partie. Avec ou sans mouvement, le même jeu donne les mêmes comptes et la même empreinte. « Frapper » est un geste : ce sont les règles qui décident de l'effet.
- **Les personnages déjà faits** (héros, fantôme, monstre) bougent sans être refaits : le moteur reconnaît le nom de leurs pièces, seulement si le modèle a un œil, sinon les pieds d'une table se mettraient à marcher.
- **Trois formes de plus** : **oiseau** (ses ailes s'ouvrent en vol), **voiture** (et voiture de course), **chien** (quatre pattes, une queue qui remue).
- **« La chasse au trésor »** et **« Cap sur le drapeau »** s'animent dans les **nouveaux** projets : le héros saute de joie quand il gagne et tombe quand il perd. « La pluie de fruits » n'a personne à animer : elle ne change pas.
- **Formats** : fichier de scène **v10** et jeu `.forgejeu` **v13**, écrits **seulement** si l'on s'en sert. Tous les autres jeux gardent **les mêmes octets**. Un Boreal plus ancien refuse un jeu v13 en le disant.
- **Comment le moteur calcule** : `engine-assets/src/limbs.rs` (quels morceaux bougent, où est l'articulation), `engine-scene/src/pose.rs` (la foulée et les gestes, en nombres entiers, puis la place de chaque morceau).
- **Vérifié** (critère de sortie) :
  - **au bit près** : une parade de référence (chien, voiture, oiseau, monstres, saluts et chutes) finit avec **la même empreinte** (`56b86a527714e7dc`) dans le moteur natif et dans le navigateur ; l'émulateur Android de la CI la rejoue à son tour (étape 7 sexies) ;
  - **les quatre parties de référence précédentes** gardent leur empreinte, même avec les personnages animés et des gestes à chaque instant ;
  - **sans code** : un chien écrit dans la Conception 3D, vu bouger, posé dans une scène neuve, qui saute de joie avant l'écran de fin ; un tabouret à soi dont les pieds se mettent à marcher.
- **La suite** : genoux, coudes et modèles animés faits ailleurs sont arrivés en 14q-1 (§6 sexdecies).

## 6 sexdecies. De vrais corps, avec un squelette (14q-1)

> **En clair** : jusqu'ici, un personnage était fait de morceaux posés les uns sur les autres. Un vrai personnage a **une seule peau** et des **os** dessous : quand le genou se plie, la peau suit. Forge sait maintenant ouvrir ces personnages, les faire marcher tout seul, ou jouer les mouvements que leur auteur a préparés. Aucune IA, aucun réglage obligatoire.

| Ce qu'on choisit | Où | Ce qui se passe |
|---|---|---|
| **🧍 Léa** | Éditeur de scène (« Ajouter ») et Laboratoire (scène « Ressources ») | Une femme réaliste en jean, déjà rangée dans Forge, se place à sa vraie taille (1,60 m) |
| **Un fichier `.glb`** | Éditeur (« Ajouter ») et Laboratoire | Un personnage à squelette est reconnu tout seul. S'il a une taille de personne (de 50 cm à 3 m), il la garde ; sinon il fait 1,75 m |
| **Mouvements** | Propriétés d'un objet à squelette | **Automatique** (d'office) : ses propres mouvements s'il sait marcher, sinon la marche de Forge · **Ceux de Forge** · **un mouvement du fichier**, qui se répète · **Immobile** (la pose du fichier, souvent les bras écartés) |
| **▶ Voir bouger** | Laboratoire | Il marche, court, saute, salue, puis reprend exactement sa place ; ou il joue le mouvement choisi |

- **La marche de Forge va à tous les humains** : le moteur reconnaît un corps humain au nom et à la place de ses os (MakeHuman, Mixamo, Blender, Unreal, VRoid), baisse ses bras s'ils sont écartés dans le fichier, le tourne vers nous, puis plie chaque articulation. Le bassin se place tout seul pour qu'un pied touche toujours le sol, et les pieds ne glissent pas, de la flânerie à la course.
- **Ses propres mouvements** : si le fichier a une marche, une course, un repos, un saut, un salut, une chute…, reconnus à leur nom, le moteur les joue au bon moment, au rythme du chemin parcouru. Ce qui manque, Forge le fait.
- **Un animal ou un monstre à squelette** joue les mouvements de son fichier ; Forge ne sait faire marcher tout seul que les corps humains, et le dit.
- **Venir de Blender** : « Fichier → Exporter → glTF 2.0 », format `.glb`, avec « Animations » coché. Un personnage de **Mixamo** (`.fbx`) passe d'abord par Blender : l'ouvrir, puis l'exporter de la même façon. On peut mettre un personnage Mixamo dans son jeu, mais pas redistribuer son fichier tel quel.
- **Le héros en formes simples** de la Conception 3D a, lui aussi, des genoux et des coudes, dans les personnages **neufs** seulement.
- **Un squelette abîmé n'empêche rien** : le modèle s'ouvre comme une statue, et Forge dit pourquoi en une phrase.
- **Ce n'est que du dessin** : une partie donne les mêmes comptes et la même empreinte, que les corps bougent ou non. À l'arrêt, l'image n'est pas redessinée.
- **Les jeux déjà faits ne changent pas** : un modèle déjà placé reste immobile tant qu'on ne choisit rien.
- **Formats** : fichier de scène **v11** et jeu `.forgejeu` **v14**, écrits **seulement** si un objet a un mouvement choisi. Tous les autres jeux gardent **les mêmes octets**. Un Boreal plus ancien refuse un jeu v14 en le disant.
- **Comment le moteur calcule** : `engine-assets/src/skeleton.rs` lit les os, la peau et les mouvements, avec les mêmes contrôles que le reste du fichier (256 os qui bougent la peau, 4 096 articulations, 256 mouvements au plus) ; `engine-core/src/human.rs` reconnaît un corps ; `engine-scene/src/walk.rs` plie les articulations ; la carte graphique plie la peau, ombres et contour compris, dans tous les styles. Un objet sans squelette passe par les mêmes programmes qu'avant.
- **Léa** (sa première version, sans visage ; la nouvelle est au §6 septdecies) : 15 308 triangles, 68 os, 0,95 Mo. Son fichier n'est chargé que si l'on s'en sert, et un jeu ne le contient que si elle y est. Son corps, ses cheveux et ses vêtements viennent de MakeHuman, **libres de droits** (CC0), même dans un jeu vendu : origine et changements dans `boreal/characters/core/ready/README.md`.
- **Vérifié** (critère de sortie) :
  - **au bit près** : « La balade » (deux Léa, quatre mannequins, une balle, des sauts, des saluts et une chute) finit avec **la même empreinte** (`47478d40f97e7b9b`) dans le moteur natif et dans le navigateur ; l'émulateur Android de la CI la rejoue à son tour (étape 7 septies) ;
  - **les cinq parties de référence précédentes** gardent leur empreinte ;
  - **sans code** : Léa placée, choisie comme héroïne, avec un mannequin qui danse, puis le jeu exporté, rouvert et joué ;
  - **« Voir bouger »** : après la démonstration, ou après n'importe quel mouvement du fichier, l'image est exactement celle d'avant. Cet essai a trouvé un défaut, corrigé : le personnage restait figé dans la dernière pose du fichier.
- **Pas encore** : ouvrir un `.fbx` sans passer par Blender. Le visage, les cheveux et les cils découpés sont arrivés en 14q-2 (§6 septdecies), et l'écran pour créer son propre personnage en 14q-3b (§6 octodecies).

## 6 septdecies. Le visage (14q-2)

> **En clair** : le fichier d'un personnage contient de petits déplacements de la peau : « coin de la bouche tiré », « sourcil levé »… Forge les reconnaît, puis les dose pour faire une émotion ou la forme d'une lettre. Tu écris « Léa dit : Bonjour ! », et sa bouche le dit. Aucune IA, aucune connexion.

| Ce qu'on choisit | Où | Ce qui se passe |
|---|---|---|
| **exprimer une émotion** | Règles, « alors… » | Joie, rire, tristesse, colère, surprise, peur ou clin d'œil, pendant un temps choisi ou jusqu'à la prochaine ; « rester calme » l'efface |
| **afficher un texte, ou faire parler** | Règles, « alors… » | Avec « Qui le dit », le texte vient dans une **bulle** au-dessus de sa tête, et sa bouche suit **les lettres** ; avec « Sa voix » (un enregistrement ajouté dans « Sons du jeu »), elle suit **le volume de la voix** |
| **Son expression au départ** | Propriétés d'un personnage | Un garde toujours en colère, par exemple ; il y revient après chaque émotion |
| **Son visage vit** | Propriétés d'un personnage | Il cligne des yeux, respire, et regarde le héros quand il passe tout près. Coché pour un personnage **neuf** seulement |
| **Émotions et « 💬 Faire parler »** | Laboratoire (scène « Ressources ») | La caméra s'approche de son visage ; « ▶ Voir bouger » le remontre en entier |

- **Les visages venus d'ailleurs** : les noms qu'écrivent MakeHuman, Blender et Ready Player Me (les 52 mouvements d'ARKit), Oculus, VRoid et les fichiers plus simples sont reconnus. Un visage sans nom connu reste immobile, et Forge le dit ; le personnage marche quand même.
- **Le regard** : en dessous d'environ trois mètres (1,75 fois sa taille) et à moins de 75° de côté, il tourne un peu la tête, et les yeux font le reste. Au-delà, il renonce, comme une vraie personne.
- **Des cils et des cheveux découpés** : une image à trous (cils, sourcils, mèches) laisse voir derrière elle, ombre comprise, dans tous les styles.
- **Ce n'est que du dessin** : une partie donne les mêmes comptes et la même empreinte, que les visages vivent ou non. Les clignements ont leur propre hasard, qui ne touche pas à celui du jeu. Un visage au repos, sans « Son visage vit », ne fait rien redessiner.
- **Les jeux déjà faits ne changent pas** : un personnage déjà placé garde son visage tel quel, et un projet garde la Léa qu'il a reçue.
- **Formats** : fichier de scène **v12** et jeu `.forgejeu` **v15**, écrits **seulement** si l'on s'en sert. Tous les autres jeux gardent **les mêmes octets**. Un Boreal plus ancien refuse un jeu v15 en le disant.
- **Comment le moteur calcule** : `engine-assets/src/face.rs` lit les déplacements, avec les mêmes contrôles que le reste du fichier (1 024 au plus) ; `engine-core/src/face.rs` reconnaît leurs noms et dose chaque émotion ; `engine-scene/src/visage.rs` tient les minuteries, en nombres entiers ; `engine-scene/src/speech.rs` passe d'une phrase aux formes de la bouche ; `engine-render/src/face.rs` ne recalcule que la partie de la peau qui bouge, et seulement quand le visage change.
- **Léa et Malik** : 19 587 et 15 321 triangles, 68 os, 25 mouvements du visage, 1,44 et 1,21 Mo. Leur fichier n'est chargé que si l'on s'en sert. Tout vient de MakeHuman, **libre de droits** (CC0), même dans un jeu vendu : `boreal/characters/core/ready/README.md`.
- **Vérifié** (critère de sortie) :
  - **au bit près** : « La rencontre » (Malik dit bonjour à Léa, une gardienne en colère éclate de rire avec sa voix, deux témoins s'étonnent) finit avec **la même empreinte** (`71d3722385497cff`) dans le moteur natif et dans le navigateur ; l'émulateur Android de la CI la rejoue à son tour (étape 7 octies) ;
  - **les six parties de référence précédentes** gardent leur empreinte ;
  - **sans code** : Malik placé, en colère au départ, qui sourit et parle avec une voix ajoutée, puis le jeu exporté et joué ; une scène d'avant rouverte et modifiée sans que son visage se réveille.
- **Un défaut trouvé en regardant les images** : dans nos parties de référence « La parade » et « La balade », les personnages étaient des **boîtes grises** : leurs modèles n'étaient pas rangés sous la bonne clé. Les empreintes étaient justes, puisque le dessin ne compte pas. Les jeux faits dans Forge n'étaient pas touchés. Corrigé, et un test refuse maintenant un tel jeu (`tests/integration/reference-games.test.ts`).
- **Pas encore** : les larmes, les rides fines, la langue ; des cheveux qui bougent. Un héros en formes simples garde le visage qu'il a. Régler soi-même un visage ou un corps est arrivé en 14q-3b (§6 octodecies).

## 6 octodecies. « Mes personnages » (14q-3b)

> **En clair** : tu pars d'un des sept personnages (ou « Au hasard »), tu tires sur son visage avec le doigt, tu glisses quelques curseurs, tu l'habilles. Tu le vois changer tout de suite. Il se garde tout seul, et tu le mets dans autant de jeux que tu veux. Aucune IA, aucune connexion.

| Onglet | Ce qu'on y fait |
|---|---|
| **Visage** | Tirer sur le nez, les joues, le menton… ; à côté du visage, le doigt tourne autour ; deux doigts zooment. Un ou deux curseurs par partie, les autres sous « Réglages fins » |
| **Corps** | Silhouette, taille, corpulence, muscles, âge adulte ; il porte alors un **maillot de bain**, pour bien voir ce que l'on règle ; « En tenue de sport » et « Habillé » sont à côté. Sa vraie tenue ne change pas |
| **Peau** (14q-3c-1) | La vue s'approche du visage, de la main ou du pied, et ne montre que les réglages qui s'y voient : teint, rides et relief, taches de rousseur, rougeurs, veines, poils, ongles naturels ou vernis |
| **Cheveux**, **Tenue** | Onze coiffures, dont les cheveux crépus et bouclés ; sept barbes, dont la pleine et la longue ; treize tenues, dont celle du soldat de 1944, plus la tenue de sport, le **bikini**, et, pour une silhouette masculine, le short seul et le **slip de bain** ; sept paires de chaussures, un chapeau, un casque, toutes les couleurs |
| **Jeu** | Son nom, « Le placer » dans le projet choisi, les jeux où il est déjà, « Exporter en fichier .glb » |

- **Annuler, refaire, au hasard** : un glissement entier s'annule d'un coup. « Sourire » et « ▶ Marcher » le montrent vivant.
- **Chaque jeu garde sa version** : le modifier ici ne change aucun jeu. « Mettre à jour dans ce jeu » remplace sa version dans tous les niveaux du projet, à la même place, agrandie ou rapetissée comme lui. L'ancienne version rend sa place quand plus aucune scène ne s'en sert.
- **Dans l'éditeur de scène** : « 🧍 Mes personnages… » le pose ; « ✏️ Modifier ce personnage » y revient. Ajouter quelque chose relance l'image si elle était en pause : avant, un modèle ajouté pendant la pause n'arrivait jamais.
- **Ce qui est gardé** : sa **recette**, quelques centaines d'octets sur l'appareil (200 personnages au plus), et une petite photo. La liste est rangée deux fois : Android n'écrit localStorage sur le disque que quelques secondes plus tard, et Forge fermé d'un coup perdait les derniers gestes ; la base de l'appareil les enregistre aussitôt, et l'exemplaire le plus récent l'emporte. Le fichier 3D est refait à partir d'elle, à l'identique : 15 000 à 25 000 triangles, 69 os, 25 mouvements du visage, 1,1 à 1,4 Mo. Tout ce que font Léa et Malik (marcher, saluer, exprimer, parler), il le fait.
- **La limite** : des **adultes seulement, toujours habillés**. La plus petite tenue est un maillot de bain de coupe sobre, qui couvre toute la poitrine et tout le derrière. Un torse nu est réservé aux silhouettes masculines : les autres portent le même vêtement avec un haut. Une recette abîmée ou écrite à la main donne la tenue de sport, jamais « rien ». Un jeu peut être pour adultes par son histoire ; le créateur, lui, ne montre ni nudité ni contenu sexuel.
- **Comment c'est rapide** : un curseur ne recharge rien. `@eco/characters` refait le corps en quelques millisecondes, et le moteur donne au modèle montré ses nouvelles mesures sans relire une image (`reshape_model`, `reshapeAsset`) ; il ne le recharge que si un morceau s'ajoute ou s'en va (un chapeau). Quand l'image ne change plus, plus rien n'est dessiné.
- **La bibliothèque** : un peu plus de 9 Mo rangés dans l'application, la même sur toutes les versions, lue seulement quand on ouvre cet écran. Tout vient de MakeHuman, **libre de droits** (CC0) : origine, changements et façon de la refaire dans `boreal/characters/core/data/README.md`.
- **Vérifié** (critère de sortie) :
  - **au téléphone** : dans Forge installé, l'émulateur Android de la CI crée un personnage, modèle son visage d'un vrai doigt, le fait grandir sans rechargement, rouvre Forge et le retrouve (étape 5 ter bis) ;
  - **dans le navigateur**, au format téléphone : le même parcours avec annuler, refaire, tenue, nom et export ; puis Tom placé dans un projet, joué dans Forge et dans Boreal, grandi, mis à jour dans ce jeu, supprimé et remis ;
  - **toujours habillé** : tous les choix, 60 personnages au hasard et des recettes forcées ; la peau que couvre la tenue portée n'est jamais dessinée, et la peau s'arrête toujours sous le tissu, sur six corps très différents.
- **Pas encore** : des cheveux et des vêtements qui bougent.

### La peau de près (14q-3c-1)

> **En clair** : de loin, un corps bien formé suffit. De près, c'est la peau qui fait vrai. Forge la peint sur ton appareil, couche par couche, d'après tes curseurs. Rides, veines, taches et poils sont calculés, sans photo ni IA.

- **Deux images, pas plus de triangles** : une image donne la **couleur** (teint, taches, rougeurs, veines, poils, ombre de la barbe), une autre le **relief** (pores, rides, tendons, veines qui ressortent). Le relief dit de quel côté penche chaque point, et la lumière fait le reste. Seuls les **ongles** sont de vrais morceaux (280 triangles pour les vingt), pour rester nets et prendre un vernis.
- **Le moteur** (`engine-render/src/relief.wgsl`) lit le relief de **tout modèle glTF** (`normalTexture`), même fait ailleurs, dans les cinq styles. Une surface sans relief donne exactement la même image qu'avant. De loin, le relief s'efface au lieu de scintiller. Un relief abîmé est ignoré : le modèle s'ouvre quand même.
- **La lumière dans la peau** : le bord entre l'ombre et la lumière y est un peu plus doux et plus chaud, comme quand le soleil traverse une oreille. Le moteur reconnaît la peau à son nom dans le fichier (« peau » ou « skin »).
- **Pendant qu'un curseur glisse**, la peau est **ébauchée** à moitié de finesse, puis finie quand on le lâche. Mesuré avec un processeur ralenti quatre fois : environ 0,2 s entre deux images, puis 1 s pour l'image finale. Un réglage qui ne touche pas la peau ne la repeint pas.
- **Les vues proches** : le moteur trouve la main et le pied d'après le squelette (`closeAsset('face' | 'hand' | 'foot')`), quelle que soit la taille du personnage.
- **Les plis de l'épaule** : la carte graphique n'accepte que quatre os par point de peau, et l'épaule en demande jusqu'à huit. Forge garde les quatre qui suivent **le mieux** le mouvement (`tools/bones.py`), et non plus les quatre plus forts : l'écart passe de 1,5 cm à 4 mm, pour le corps comme pour les vêtements.
- **Au bord des vêtements** : par un col, une manche ou une ceinture, on voit un peu de peau en plus. Une tenue qui s'arrête trop court laisse voir la tenue ajustée dessous, jamais la peau qu'elle cache.
- **Sous le maillot de bain**, et un centimètre autour, la couleur et le relief sont unis dans toutes les images. Il est taillé dans la peau elle-même, avec des triangles plus fins le long de ses bords : une bande étroite n'y perd pas de morceaux. Juste dessous, la peau est rentrée de six millimètres.
- **Vérifié** : relief éclairé du bon côté dans les cinq styles, surface plate identique au pixel (`tests/relief.rs`) ; chaque réglage change la peau et rien d'autre (`skin.test.ts`) ; au format téléphone, les quatre vues, le vernis posé puis retiré (retour à la même image), une barbe, l'export et la réouverture ; sur l'émulateur Android, veines et ongles réglés dans Forge installé puis retrouvés.

### Barbes et cheveux en volume (14q-3c-2)

> **En clair** : une barbe peinte sur la peau suffit pour trois jours sans se raser. Une vraie barbe et des cheveux crépus ont de l'épaisseur : ils cachent la joue, débordent du contour et prennent la lumière mèche par mèche.

- **Comment c'est fait** : comme dans les grands jeux, avec des **centaines de petites touffes découpées**, pas avec des cheveux un par un. Une barbe a environ 3 200 triangles, une coiffure 4 300 à 4 800. Sous les touffes, une couche plus sombre bouche les trous. Une **lisière** de petites touffes inégales finit le bord : sans elle, on dirait un bonnet.
- **Calculées, pas copiées** : les données libres n'ont ni barbe ni cheveux bouclés convaincants. `boreal/characters/core/tools/strands.py` les fabrique : il pose les touffes sur la peau et dessine leurs mèches et leurs boucles. Aucune photo, aucune IA.
- **Elles suivent la tête** : chaque point tient à trois points de la peau. Les mêmes mèches vont à tous les visages, à tout âge et de toute corpulence. La barbe descend avec la mâchoire quand le personnage parle ou sourit. Sous un chapeau, les cheveux qui le traverseraient sont retirés.
- **La lumière** : chaque point garde la direction de lumière d'une forme pleine. Sans cela, la moitié des touffes, vues de dos, seraient noires.
- **Des cheveux noirs qui restent noirs** : le moteur ajoutait à tout un petit reflet blanc, et le noir devenait gris. Il lit maintenant un réglage standard de glTF, `KHR_materials_specular`, qui dit **combien une surface brille** ; ce qui reste du reflet suit les mèches (`sheen`, dans `relief.wgsl`). Cela vaut pour tout modèle importé. Un modèle qui n'en parle pas donne exactement la même image qu'avant.
- **Vérifié** : cinq têtes très différentes, sans mèche qui s'éloigne de la peau, ni devant les yeux ou la bouche ; la barbe qui s'ouvre avec la mâchoire (`characters.test.ts`) ; la force des reflets lue dans un fichier (`tests/models.rs`) et toutes les images de référence du moteur identiques ; le parcours au format téléphone.
- **Pas encore** : les mèches ne bougent pas au vent ni quand on court ; cela vient avec les animations (14q-4).

### Soldat américain de 1944 (14q-3c-3)

> **En clair** : tu touches « Soldat américain, 1944 », et le personnage est équipé de la tête aux pieds : casque, veste de campagne, pantalon rentré dans les guêtres, ceinturon à dix poches, bretelles, trousse de secours, gourde, brodequins. « Jack », le septième départ, le porte déjà.

- **Une tenue complète d'un seul toucher** (`SETS`, `dressed` dans `recipe.ts`) : la choisir met aussi le casque, les brodequins et les couleurs d'époque. Chaque morceau se change ensuite, et « Annuler » reprend tout d'un coup. Quitter la tenue retire son casque, mais garde un chapeau choisi entre-temps. D'autres tenues complètes n'auront qu'une ligne à ajouter.
- **Comment c'est fait** (`boreal/characters/core/tools/soldier.py`) : la veste et le pantalon viennent de MakeHuman (CC0). L'outil ferme la veste, l'allonge, la serre à la taille et resserre le bas du pantalon. Le casque, le ceinturon et le reste sont construits par calcul, et leurs images dessinées. Aucune photo, aucune IA, **aucun insigne d'une vraie unité**.
- **Le tissu prend ta couleur, pas l'équipement** : cuir, métal et toile gardent la leur, dans une image à part. La tenue entière fait environ 5 000 triangles, le casque 830.
- **Posé sur le corps que tu fais** (`settle.ts`) : une poche, un dos musclé ou un ventre rond gonflent la veste, qui avalait les bretelles. Forge pose maintenant l'équipement sur la veste **du corps réel**, à chaque changement : les bretelles suivent la forme point par point, le ceinturon s'écarte tout autour, et ce qui est dur (poches, boucle, gourde) se déplace d'un bloc, sans se déformer.
- **Les cheveux aussi** : sous le casque, ils sont repliés à l'intérieur en suivant son bord. Les cheveux longs et la barbe longue tombent **sur** le vêtement ; ils rentraient dans les vestes épaisses, un défaut plus ancien, corrigé pour toutes les tenues.
- **Mesuré** sur la machine d'essai : refaire Jack avec tout son équipement prend 18 ms, les autres départs 6 à 8 ms.
- **Vérifié** : sur des corps très différents (musclé, rond, mince, grand, petit), aucune bretelle ni poche avalée par la veste, aucune mèche dans le tissu (`characters.test.ts`) ; au format téléphone, la tenue mise d'un toucher, retirée, remise par « Annuler », puis exportée ; en marchant, rien ne traverse.
- **Pas encore** : les armes et le sac à dos, d'autres grades ou d'autres armées ; le ceinturon et la gourde ne ballottent pas (14q-4).

### La lumière d'un studio, et qui dessine (ADR-177)

> **En clair** : un personnage se règle mieux sous une bonne lumière. Le créateur l'éclaire comme un studio photo, avec une ombre au bord doux. La carte graphique dessine ; s'il n'y en a pas, le processeur la remplace avec des réglages plus légers, et l'écran le dit.

- **Quatre ingrédients**, ceux du style « Réaliste » : la lumière **hémisphérique** (ciel bleuté au-dessus, sol plus chaud dessous), un **soleil** avec son ombre, la **courbe de film** (`toneMapping` : le clair ne brûle pas, la peau garde sa teinte) et les **creux** assombris. Le moteur les avait déjà ; le créateur ne les allumait pas.
- **Ombre au bord doux** (`Environment.soft`, en mètres) : 12 lectures en spirale, tournées à chaque point. L'image d'ombre se resserre sur le personnage au lieu de couvrir tout le sol : elle est plus fine à taille égale. À 0, l'ancienne ombre, au point près : les scènes et les jeux déjà faits gardent la leur.
- **Tourner autour ne recalcule pas l'ombre** : elle n'est refaite que si le personnage, la lumière ou ses images changent.
- **Three.js, seulement en option** (révisé, pipeline personnages BoréalFX) : pour les appareils sans carte graphique, un second moteur de rendu, `@boreal/characters-three`, vit dans `boreal/characters/backend-three`. Il n'est chargé que par `import()` à la demande (`renderer: 'auto'` le choisit sans GPU ; le moteur Rust/wgpu reste l'autre choix). Forge Core et les jeux n'en importent rien : `tests/zones/boreal-isolation.test.ts` l'impose.

| Ce qui dessine | Points par point d'écran | Bords lissés | Image d'ombre | Ombre |
|---|---|---|---|---|
| Carte graphique | 2 au plus (1,5 en Légère) | ×4 | 2 048 (1 024 en Légère) | douce |
| Carte rangée dans le processeur (PC sans carte dédiée) | 1,5 au plus | ×4 | 1 024 au plus | douce |
| Processeur seul | 1 en mouvement, jusqu'à **2 au repos** (les bords deviennent lisses), sans dépasser 1,6 million de points | non | 512 | bord plus net ; creux au repos seulement |

- **L'image finie se sait** : `data-resting` vaut `true` sur le canvas quand plus rien ne bouge et que l'image a toute sa finesse. Une photo en cours passe avant l'affinage : sinon, une carte très lente figerait la page.
- **La bonne carte** : le moteur demande la plus puissante, en WebGPU comme en WebGL2. C'est une demande : sur un portable qui en a deux, Windows peut décider autrement.
- **« ⚡ Carte graphique » ou « 🖥️ Processeur seul »** en bas du personnage : on touche pour lire le nom de la carte, ou comment activer l'accélération matérielle.
- **Forge installé sur Ubuntu** : son navigateur intégré répond « Apple GPU » quoi qu'il arrive (constaté sur un Ubuntu 22.04 sans carte). L'étiquette dit alors « 🎨 Qui dessine ? » au lieu d'annoncer une carte ; sans carte, les réglages plus légers ne s'appliquent pas là, mais la finesse baisse toute seule.
- **Mesuré** sans carte graphique (WebGL2 logiciel, 598 × 628, en tournant autour d'Inès) : la même lumière passait de 44 ms par image à moitié de finesse, à **30 ms à 70 % de finesse**, soit deux fois plus de points en un tiers de temps en moins. L'ancienne image, sans lumière, prenait 34 ms en pleine finesse.
- **Pas mesuré** : la vitesse sur une vraie carte graphique et sur un téléphone. Il n'y en a pas ici.
- **Limite** : dans un jeu, le personnage prend la lumière et le style du jeu, pas celle du studio.

## 6 novodecies. Marcher juste (14q-4a)

> **En clair** : avant, un personnage partait et s'arrêtait d'un coup, ses pieds glissaient sur le sol, et il restait coincé dans plus d'un escalier sur deux ; dans les autres, ses jambes passaient à travers les marches. Maintenant, il prend son élan, pose chaque pied et le laisse où il est, plie le genou sur une marche et se penche dans une montée.

- **Deux nouvelles formes** : « 📐 Pente » et « 🪜 Escalier », dans « Ajouter » de l'éditeur. On les étire comme un cube : l'escalier ajoute des marches de 18 cm. Un personnage monte une marche de **20 cm au plus** et une pente de **50° au plus** ; au-delà, c'est un mur. Un escalier fait de cubes marche aussi. Mesuré sur 72 montées de tailles et de vitesses différentes : l'ancienne marche restait coincée dans 42, la nouvelle dans aucune.
- **Un seul choix**, « La marche », dans les règles du jeu :
  - **naturelle** (`gait: 'smooth'`), celle d'un jeu neuf : le héros part et s'arrête en un quart de seconde au plus, ralentit un peu dans une montée ; un aller-retour ralentit avant de faire demi-tour ;
  - **immédiate** (`'quick'`) : il répond au doigt près, pour un jeu de plateforme ; ses pieds se posent quand même.
- **Un jeu déjà fait ne change pas** : il montre « comme avant », et le reste tant qu'on ne choisit rien. Si on y pose un escalier, Forge explique quoi choisir. Un niveau ajouté à un projet marche comme les autres niveaux.
- **Les pieds** (`footing.rs`), pour tout corps humain que Forge fait marcher :
  - un pied qui porte **reste où il s'est posé** ; en tournant, il pivote sur sa pointe, puis se replace d'un petit pas ;
  - l'autre choisit où se poser parmi 24 endroits devant lui : à plat sur une marche, jamais dans son nez ; il se lève assez tôt pour passer l'arête ;
  - le bassin suit le pied qui porte, sans à-coup ; le corps se penche pour partir, monter et tourner ;
  - à l'arrêt, les deux pieds se rassemblent, puis **plus rien ne bouge** : l'image n'est plus redessinée.
- **Par calcul, sans IA** et sans mouvement enregistré. Ce n'est que du dessin : la partie donne les mêmes comptes et la même empreinte, avec ou sans pieds.
- **La caméra** suit la hauteur adoucie du héros : elle ne saute plus à chaque marche.
- **Mesuré** sur 14 parcours : à l'arrêt, un pied posé glissait de 13 à 37 cm. En marchant (0,7 et 1,4 m/s), il glisse maintenant de **moins de 1,5 cm** presque partout, et de 5 cm au pire, au départ d'une descente ou très lentement dans un escalier raide. En courant (3,8 m/s) : moins de 3 cm tout droit, 6 cm dans un virage serré. Les pieds de **60 personnes** qui marchent ensemble coûtent 0,3 ms par pas sur la machine d'essai.
- **Formats** : fichier de scène **v13** et jeu `.forgejeu` **v16**, écrits **seulement** si une marche est choisie ou si la scène a une pente ou un escalier. Tous les autres jeux gardent **les mêmes octets**. « La chasse au trésor » a la marche naturelle, « Cap sur le drapeau » l'immédiate.
- **Limites** : un personnage qui joue **les mouvements de son propre fichier** garde ses pieds à lui ; seule sa hauteur est adoucie. En courant à 3,8 m/s dans un escalier raide, les pieds sont moins justes : un pied peut glisser de 24 cm, passer au-dessus d'une marche ou entrer de 9 cm dedans.
- **La suite** (à présenter) : une démarche propre à chacun selon l'âge, le poids et l'humeur (14q-4b) ; ce qui ballotte, cheveux longs, gourde, bas de veste (14q-4c).

## 6 vicies. Les cartes fermées (ADR-194)

Dans l'éditeur, **« 🗺️ Une carte »** ouvre un plan vu de dessus. On y dessine au doigt des pièces, des blocs, des portes, des fenêtres et des passages ; la 3D suit pendant le geste, et ▶ Jouer s'y promène aussitôt. Quatre cartes prêtes : une pièce, un logement, une arène, des couloirs.

- **Un plan, pas des murs** (`engine/crates/engine-map`). La carte est une grille de 64 × 64 cases de 1 m, centrée sur la scène : rien, une pièce (62 au plus) ou un bloc plein. Là où deux cases voisines diffèrent, il y a un mur. Les murs, leurs coins et leurs ouvertures sont **calculés**, jamais gardés : déplacer un mur, c'est repeindre des cases.
- **Mesures** : murs de 20 cm d'épaisseur, 2,5 m de haut (de 0,5 à 6 m), portes de 2,1 m, appuis de fenêtre à 0,9 m. Au plus 1000 boîtes ; au-delà, le tracé est refusé, avec la raison.
- **Dans la partie**, ces boîtes sont des corps fixes : elles arrêtent le héros et ce qui tombe, si le jeu a une gravité. Sans gravité, on les traverse ; le panneau le dit et propose de l'allumer. Elles ne sont pas des objets : on ne les touche pas, et aucune règle ne les vise.
- **La caméra** voit toujours le héros : les murs qui le cacheraient sont coupés bas. Il n'y a **pas de plafond**.
- **Un geste, une étape** à annuler. Un geste interrompu ne laisse rien.
- **Le fichier** : version, hauteur, pièces et couleurs, plan rangé au bit près en suites de cases semblables, ouvertures, puis une somme de contrôle. Les cartes prêtes font **moins de 200 octets**, toute carte essayée moins de 1500. Une carte abîmée est refusée, même dans un brouillon. Fichier de scène **v14** et jeu `.forgejeu` **v17**, écrits **seulement** s'il y a une carte ou des objets groupés : tous les autres gardent les mêmes octets.
- **Mesuré** (machine d'essai) : un pas de jeu coûte 4 µs sans carte, 38 µs dans le logement (45 boîtes), 120 µs dans la plus chargée (999 boîtes) ; la partie démarre en moins de 2,4 ms.
- **Grouper** : « Plusieurs » (ou Maj + clic) choisit plusieurs objets ; « 🔗 Grouper » les lie pour de bon. Ils bougent, tournent, se copient et se suppriment ensemble.
- **Différences avec le plan** : pas de LZ4, qui n'apporterait rien à si petit ; il viendra avec les morceaux des cartes ouvertes. Les meubles et décors restent des objets de la scène, et citent déjà leur modèle sans le copier.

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
- **Rangement** : la sauvegarde commune du cœur, `SaveShelf` (`core/src/saves.ts`), qui garde « où l'on en est » et « les meilleurs résultats » **sans savoir qu'il s'agit d'un jeu** : une application pourra s'en servir en phase 15. Le lecteur ne connaît qu'une petite interface, `PlayerSave` ; la page lui donne la sauvegarde. Dans Boreal et dans l'application d'un jeu, base IndexedDB `eco-boreal-saves` ; elle n'est créée que si un jeu a quelque chose à garder. Une sauvegarde abîmée n'empêche jamais de jouer.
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

## 6 septies. Publier en page web (14l-1)

> **En clair** : ton jeu devient **un seul fichier**. Tu l'envoies à quelqu'un, il l'ouvre d'un double clic, et il joue : rien à installer, pas de compte, pas d'Internet. Ou tu le mets sur un site, et ton jeu se joue avec un simple lien.

- **« 🚀 Publier »** (scène d'un projet) rassemble toutes les façons de donner son jeu : **🌐 Page web**, partout (navigateur, ordinateur, téléphone), **🖥️ Windows et Linux**, partout aussi (§6 octies), **📦 Application Android** (§6) et **▶️ Google Play** (§6 nonies), dans l'application Forge.
- **Deux formes, la même page** : « 🌐 Enregistrer la page » donne `<nom du jeu>.html` ; « 🗜 Enregistrer pour un site » la met dans un ZIP, sous le nom `index.html` que demandent itch.io et les hébergeurs.
- **Le même lecteur** que Boreal et l'application Android (`SingleGame.tsx`) : même image, même partie, niveaux, records, manette, pause. En plus, un bouton ⛶ pour le plein écran.
- **Comment c'est fait** : la construction de Forge prépare une **page modèle** (`build:web-page` dans Boreal, ≈ 390 ko : le lecteur et son style) et la range dans son interface (`lecteur/lecteur-web.txt`). À la publication, `makeWebPage` (`packages/engine/src/web-page.ts`) y ajoute le nom, l'icône (tirée de la couverture), le moteur et le jeu, compressés puis écrits en lettres. Tout se fait **sur l'appareil**, en quelques secondes. Une page fait ≈ 3 Mo, plus les modèles et les sons du jeu ; 64 Mo au plus.
- **La partie du joueur** reste dans son navigateur, dans une armoire **propre à chaque jeu** : son nom vient du projet, donc une nouvelle version de la page retrouve la partie, et deux jeux ouverts depuis le même dossier ne se mélangent pas. Si le navigateur ne garde rien (page dans un cadre fermé, navigation privée), le jeu se joue quand même, sans retenir la partie.
- **Sécurité** : la page porte sa propre règle (CSP) : seul le programme du lecteur s'exécute, reconnu à son empreinte, et **le réseau est fermé** (`connect-src 'none'`). Un jeu publié n'envoie rien, à personne. Le jeu et le moteur y sont des données, revérifiées à l'ouverture comme dans Boreal.
- **Limites connues** : sur un **téléphone**, une page enregistrée ne s'ouvre pas toujours bien depuis les fichiers ; passer par un site, ou publier l'application Android. Le navigateur doit savoir décompresser (`DecompressionStream` : Chrome 80, Safari 16.4, Firefox 113 ou plus récent) ; sinon la page le dit. Comme pour tout jeu web, une personne qui a le fichier peut le copier. Vérifié dans WebKit, le moteur de Safari, mais pas dans Safari lui-même (il faut un Mac).

## 6 octies. Publier pour Windows et Linux (14l-2)

> **En clair** : ton jeu devient un vrai programme. Le joueur le télécharge, l'ouvre, et le jeu démarre dans sa propre fenêtre, avec son nom et son image. Tu peux le fabriquer depuis ton téléphone, sans ordinateur.

- **« 🚀 Publier » → « 🖥️ Windows et Linux »**, partout (navigateur, ordinateur, téléphone), sans clé, sans compte et sans Internet :
  - **« 🪟 Enregistrer pour Windows »** donne `<nom du jeu>.exe` : un seul fichier, rien à installer. Windows 10 et 11, 64 bits.
  - **« 🐧 Enregistrer pour Linux »** donne `<nom du jeu> - Linux.tar.gz` : l'archive contient le jeu et un court mode d'emploi. Ordinateurs 64 bits (Intel ou AMD). Une archive, parce qu'un fichier téléchargé seul perd le droit de se lancer.
- **Le même jeu que la page web** (§6 septies) : c'est elle, telle quelle, dans une fenêtre. Même lecteur, même image, mêmes niveaux, records, manette, pause et 📷. En plus : F11 pour le plein écran.
- **Comment c'est fait** : GitHub construit un petit programme sans jeu, une fois pour Windows et une fois pour Linux (`apps/player-desktop`, en Rust, moins de 1 Mo chacun), et Forge l'emporte dans son interface. À la publication, `@eco/desktop-app` y range la page, le nom, la version et l'icône (tirée de la couverture). Ce n'est que de l'écriture d'octets : aucun compilateur, aucun outil. Un jeu simple fait ≈ 3,9 Mo pour Windows et ≈ 2,6 Mo pour Linux ; 64 Mo au plus.
- **Le navigateur du système dessine la page** : WebView2 (Edge) sous Windows, WebKitGTK sous Linux. S'il manque, sous Windows, le jeu le dit et propose la page de Microsoft ; sous Linux, le mode d'emploi donne la commande à taper.
- **La partie du joueur** est rangée dans un dossier **propre à chaque jeu**, sur son ordinateur. Une nouvelle version du jeu la retrouve. Elle est séparée de celle de la page web du même jeu.
- **Windows se méfie des programmes sans signature payante** (dit dans Forge, avant que tu ne partages le jeu) :
  - « Windows a protégé votre ordinateur » : « Informations complémentaires », puis « Exécuter quand même » ;
  - sur certains Windows 11, le « contrôle intelligent des applications » **bloque** le jeu, sans exception possible pour un seul programme ([Microsoft](https://support.microsoft.com/windows/security/threat-malware-protection/smart-app-control-frequently-asked-questions)). La page web reste alors la bonne solution ;
  - une signature coûte ≈ 10 $ par mois (États-Unis et Canada pour une personne seule), et l'avertissement ne disparaît qu'avec le temps ([Microsoft](https://learn.microsoft.com/windows/apps/package-and-deploy/code-signing-options)). Forge ne signe donc pas encore pour Windows.
- **Limites connues** : pas de macOS (il faut un Mac et un compte Apple payant), pas de Linux sur processeur ARM. Sous Linux, l'icône de la fenêtre dépend du bureau utilisé. Comme pour tout jeu web, une personne qui a le fichier peut en copier le contenu.

## 6 nonies. Publier sur Google Play (14l-3)

> **En clair** : Google Play est le magasin d'applications des téléphones Android. Il ne prend pas l'APK : il demande un autre fichier (un « AAB »), signé avec une clé d'une autre sorte. Forge fait ce fichier **sur l'appareil**, même au téléphone. **Il n'envoie jamais rien à Google** : c'est toi qui le déposes, avec ton compte.

- **« 🚀 Publier » → « ▶️ Google Play »**, dans l'application Forge (ordinateur ou Android). Trois temps : ta clé de publication (la même que pour les APK), ta **clé Google Play**, puis « ▶️ Préparer « … » pour Google Play », qui enregistre `<nom du jeu> <version>.aab`. Dans un navigateur, le panneau explique pourquoi il faut l'application.
- **Ce que Google demande**, dit dans le panneau : **25 $ une seule fois** pour le compte (ni par mois, ni par année, ni par jeu), une vérification d'identité et, pour un compte personnel récent, 12 testeurs inscrits pendant 14 jours de suite. D'après l'aide officielle de Google, le 23/12/2026 : [compte](https://support.google.com/googleplay/android-developer/answer/6112435), [testeurs](https://support.google.com/googleplay/android-developer/answer/14151465). **Sans rien payer** : la page web (§6 septies), Windows et Linux (§6 octies), l'APK (§6).
- **La clé Google Play** (RSA 2048, le minimum de Google) : créée seulement quand tu cliques, au même nom d'auteur, rangée dans le même coffre-fort, jamais montrée ni remplacée. Google signe ensuite lui-même ce que les joueurs installent : cette clé ne fait que prouver que l'envoi vient de toi. Perdue, elle se remplace, sur demande à Google.
- **La copie de secours** (`.forgecle`) contient les deux clés dès que la deuxième existe : Forge te dit de la refaire. Une ancienne copie se lit toujours ; elle n'enlève rien.
- **Deux applications différentes** : l'identifiant Google Play (`app.forge.jeu.g` + 16 chiffres) n'est pas celui de l'APK (`app.forge.jeu.p…`), parce que Google signe avec sa propre clé et qu'Android refuse de remplacer une application par une autre signature. Un joueur peut avoir les deux, chacune avec sa partie. L'identifiant est **définitif** une fois le jeu en ligne ; il vient de ta clé de publication et du projet, donc il ne change pas si la clé Google Play est remplacée.
- **L'icône du jeu** : le milieu de sa photo, en 288 × 288 points. Le téléphone la découpe à sa façon (rond, carré arrondi) et montre l'image entière.
- **Comment c'est fait** (`forge-apk`, Rust, Core) : l'AAB contient presque les mêmes fichiers que l'APK, rangés autrement. Forge n'emporte donc le lecteur qu'une fois, plus un **complément de 4 ko** (`lecteur/lecteur-google.bin`, fabriqué par GitHub en comparant les deux). À la publication, il remet l'AAB ensemble, remplace les textes provisoires (deux fichiers « protobuf », `proto.rs`), ajoute le jeu et l'icône, signe (`jar.rs`), puis revérifie tout.
- **Vérifié** : l'outil officiel de Google (`bundletool`) accepte le fichier et en tire l'application, comme Google le fera ; celui de Java (`jarsigner`) confirme la signature. L'application est installée à côté de l'APK et jouée sur un téléphone Android émulé, où la clé et le fichier se font aussi.
- **Limites connues** : l'envoi à Google Play lui-même ne peut être vérifié qu'avec ton compte. La fiche du magasin : §6 decies.

## 7. Feuille de route du moteur

| Sous-phase | Contenu | Critère de sortie |
|---|---|---|
| **14a · Fondations** ✅ | Espace Rust, wgpu, WebAssembly, scène d'essai, BoréalFX, profils de qualité, CI | Le cube s'affiche sur le web, l'ordinateur et Android ; rendu vérifié au pixel (carte logicielle) |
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
| **14l-1 · Page web** ✅ | « 🚀 Publier » : un seul fichier `.html`, ou un ZIP pour un site ; la règle d'Android expliquée (§6 septies) | Le même jeu s'ouvre hors ligne dans trois navigateurs et garde la progression (vérifié : Chromium, Firefox et WebKit ; même image que dans Boreal) |
| **14l-2 · Windows et Linux** ✅ | Une vraie application (fenêtre, nom, icône) avec le lecteur actuel, faite aussi depuis le téléphone ; pas de moteur natif (ADR-137, §6 octies) | Le jeu publié démarre sous Windows et sous Linux sur GitHub (vérifié à chaque envoi : publié avec les vrais boutons de Forge, lancé, gagné au clavier, photographié, fermé et repris sur les deux) |
| **14l-3 · Google Play et fiche** ✅ | Format AAB et deuxième clé (RSA) dans le coffre-fort ; dossier de la fiche du magasin (§6 nonies et §6 decies) | L'outil officiel de Google accepte le fichier, et le jeu s'installe sur l'émulateur (vérifié) |
| **14o-1 · Remplir l'écran** ✅ | Le jeu prend toute la place sur chaque forme d'écran, sans rien couper du départ ; formes à essayer dans ▶ Jouer (§6 undecies) | Cinq formes d'écran vérifiées au pixel ; un appareil déplié en pleine partie garde la partie |
| **14o-2 · Android plié, tourné, partagé** ✅ | Ne plus recréer l'écran quand on plie ; rotation libre sur tablette et pliable ouvert ; image jusque sous la caméra (§6 undecies) | L'émulateur se déplie, se tourne, partage son écran et se replie en pleine partie : c'est la même partie, et elle se gagne au doigt |
| **14o-3 · Photos pour ces écrans** ✅ | 📸 prépare d'un seul toucher les cinq formes que Google demande, rangées par appareil (§6 decies) | Les tailles et les poids demandés, vérifiés dans le dossier de la fiche ; une photo prise en pleine course montre le même instant dans les cinq formes |
| **14p-1 · Ennemis et premier jeu prêt** ✅ | Poursuivre, fuir, aller et venir, se tourner vers où l'on va ; « La chasse au trésor », créée d'un geste et modifiable ; scène v7, jeu v10 (§6 duodecies) | La même partie au bit près dans le moteur natif et le navigateur, rejouée par l'émulateur Android ; le jeu créé, gagné, modifié et rouvert dans Boreal |
| **14p-2 · Apparitions, hasard et deuxième jeu prêt** ✅ | Faire apparaître des copies, « seulement si… », un temps au hasard, même tirage ou non, caméra fixe ; « La pluie de fruits », créée d'un geste et modifiable ; scène v8, jeu v11 (§6 terdecies) | La même partie au bit près dans le moteur natif et le navigateur, rejouée par l'émulateur Android ; une pluie réglée sans code, jouée deux fois avec le même tirage ; le jeu prêt créé, joué, record gardé |
| **14p-3 · Vues de côté et de dessus, jeu de plateforme prêt** ✅ | Un choix de vue par niveau, « ce qu'on voit autour du héros », « tomber sur… », « reprendre d'ici », planches qui portent, saut qui pardonne ; l'éditeur dans la même vue ; « Cap sur le drapeau », aussi depuis « Plateforme 2D » ; scène v9, jeu v12 (§6 quaterdecies) | La même partie au bit près dans le moteur natif et le navigateur, rejouée par l'émulateur Android ; un jeu vu de côté fait sans code, joué et exporté ; les trois niveaux gagnés par des joueurs simulés ; les anciens jeux inchangés |
| **14p-4 · Personnages animés** ✅ | Marcher, courir, sauter, battre des ailes, rouler, d'après le chemin parcouru ; « faire un geste » ; « Bouge comme » et « ▶ Voir bouger » ; oiseau, voiture, chien ; scène v10, jeu v13 (§6 quindecies) | La même partie au bit près dans le moteur natif et le navigateur, rejouée par l'émulateur Android ; bouger ne change aucune des quatre parties de référence ; les anciens jeux inchangés |
| **14q-1 · Le squelette** ✅ | Une peau qui se plie, la marche de Forge pour tout corps humain, les mouvements d'un fichier Blender ; « 🧍 Léa » ; genoux et coudes du héros neuf en formes simples ; scène v11, jeu v14 (§6 sexdecies) | La même partie au bit près dans le moteur natif et le navigateur, rejouée par l'émulateur Android ; les pieds ne glissent pas ; retour exact au repos ; les anciens jeux inchangés |
| **14q-2 · Le visage** ✅ | Sept émotions, une bouche qui suit les lettres ou la voix, bulles, clignements, souffle, regard, expression de départ ; Léa avec son visage, Malik ; cils et cheveux découpés ; scène v12, jeu v15 (§6 septdecies) | La même partie au bit près dans le moteur natif et le navigateur, rejouée par l'émulateur Android ; retour exact au repos ; les anciens jeux inchangés |
| **14q-3 · Créer son personnage** ✅ | Moteur allégé (§10), puis « Mes personnages » : un personnage réaliste fait au doigt, rangé seul, mis dans le jeu voulu, qui garde sa version (§6 octodecies) | Créé au doigt et retrouvé sur l'émulateur Android ; placé, joué, modifié et mis à jour dans un projet ; joué dans Boreal ; toujours habillé, quelle que soit la recette |
| **14q-4a · Marcher juste** ✅ | L'élan, les pieds qui restent où ils se posent, escaliers et pentes ; formes « Pente » et « Escalier » ; un choix, « La marche » ; scène v13, jeu v16 (§6 novodecies) | Un pied posé glisse de moins de 1,5 cm presque partout en marchant, 5 cm au pire ; la même partie au bit près dans le moteur natif et le navigateur, rejouée par l'émulateur Android ; les anciens jeux inchangés |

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

La CSP de l'application autorisait déjà le WebAssembly (`'wasm-unsafe-eval'`), mais **pas la lecture du fichier du moteur** : jusqu'à 14l-1, le moteur ne démarrait pas dans l'application installée (constaté dans la vraie application sous Linux ; les essais se faisaient dans un navigateur, sans cette règle). Corrigé en 14l-1 : `connect-src 'self'`, c'est-à-dire les fichiers de l'application elle-même, et toujours rien d'Internet. Le test de démarrage de la vraie application charge maintenant le moteur.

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
- **Page web (14l-1)** : Vitest (`packages/engine/test/web-page.test.ts`) : octets rendus à l'identique, page modèle incomplète ou en double refusée, nom de jeu piégé sans effet, jeu trop lourd refusé, ZIP d'un seul fichier. Navigateur (`tests/e2e/web-page.engine.spec.ts`) : une aventure publiée dans Forge, ouverte hors ligne, **la même image au pixel près** que dans Boreal, gagnée, fermée et reprise, sans mélange avec un deuxième jeu ; le ZIP dans un cadre fermé, comme sur certains sites ; Forge sous la vraie CSP de l'application. **Trois navigateurs** (`tests/e2e/web-page.browsers.spec.ts`, `pnpm test:e2e:browsers`, dans la CI) : la même page dans Chromium, Firefox et WebKit, gagnée puis reprise, réseau coupé (dans WebKit, où l'outil d'essai ne sait pas le couper pour un fichier, la moindre demande au réseau fait échouer l'essai ; vérifié aussi à la main dans Firefox et WebKitGTK, réseau vraiment coupé, avec un nom de fichier plein d'accents).
- **Windows et Linux (14l-2)** : Rust (`apps/player-desktop`) : un paquet relu, refusé s'il est coupé à n'importe quel octet, en double, ou s'il vise un autre dossier ; seuls les fichiers faits par la page sont enregistrés. Vitest (`packages/desktop-app/test`) : les ressources retrouvées comme le fait Windows, l'icône point par point, le programme d'origine inchangé, un lecteur signé ou illisible refusé, l'archive Linux et ses droits. Navigateur (`tests/e2e/desktop-app.engine.spec.ts`) : les deux applications faites avec les vrais boutons de Forge, sans une seule demande à Internet. **Sur un vrai Windows et un vrai Linux, dans la CI** (`tests/desktop/play.ts`) : le nom, la version et l'icône lus par Windows ; la fenêtre à son nom, qui a le clavier dès l'ouverture ; une adresse d'Internet refusée ; la partie gagnée avec de vraies touches ; F11 ; la photo dans « Téléchargements » ; le jeu fermé puis repris ; sous Windows, le message quand WebView2 manque.
- **Le jeu remplit l'écran (14o-1)** : Rust : l'angle ouvert garde la largeur choisie, et ne change rien sur un écran plus large ; valeurs impossibles refusées. Vitest : la largeur mesurée d'un objet seul, d'une rangée, d'un mur tourné, d'un objet derrière la caméra. Navigateur (`tests/e2e/screens.engine.spec.ts`) : sur cinq formes d'écran, le jeu va d'un bord à l'autre, les objets du départ sont entiers et les commandes ne se couvrent pas ; plus large que 16:9, l'image du centre est la même (moins de 0,2 % de points différents, au bord des formes) ; un appareil déplié puis tourné en pleine partie garde les vies, et la partie se gagne au doigt ; un toucher vise juste sur un écran étroit ; les six formes de « ▶ Jouer » sans relancer ; Boreal dans l'application Android simulée.
- **L'appareil qui se plie (14o-2)** : navigateur : l'image va d'un bord à l'autre, et la croix, le score, ⏸ et 📷 s'écartent de la caméra, à gauche, puis à droite après un demi-tour, puis en haut ; des bords illisibles ne cassent rien. Émulateur (`tests/android/emulator.sh`, étape 15) : en une seule partie, l'appareil passe de 2340 × 1080 à un grand écran debout (1768 × 2208, autre finesse), tourne, partage son écran avec les réglages d'Android, puis redevient un téléphone ; le jeu remplit chaque écran, le score continue, et ni la page ni le moteur ne redémarrent.
- **Photos pour ces écrans (14o-3)** : Vitest : les rapports exacts et les limites de Google, huit photos au plus par case, une photo d'avant relue telle quelle, un appareil plein qui ne garde pas un moment à moitié. Navigateur (`tests/e2e/listing.engine.spec.ts`) : un héros photographié **en pleine course** est à la même place, à 0,4 % près, dans les cinq formes, et rien n'est coupé (sans l'arrêt du jeu, il avance de 12 % de la piste entre la première et la dernière) ; chaque photo du dossier a sa taille et son poids, sur ordinateur et sur téléphone ; une fiche d'avant donne son conseil. `tests/e2e/screens.engine.spec.ts` : un héros qui part d'un côté, sur un écran étroit.
- **Ennemis et jeu prêt (14p-1)** : Rust (`play/steer_tests.rs`) : attraper, fuir, faire sa ronde, être arrêté par un mur, tomber, monter une marche, 60 marcheurs, ordres refusés, et l'empreinte de référence. Vitest : formats, mêmes octets sans ces actions, phrases et réglages de l'éditeur ; pour le jeu prêt : règles justes, poids, toutes les pièces atteignables à pied et jardin fermé, projet créé ou refusé sans rien laisser. Navigateur : `tests/e2e/steering.engine.spec.ts` et `tests/e2e/ready.engine.spec.ts` (les parties sont vraiment jouées). Émulateur : étape 7 ter.
- **Apparitions, hasard et pluie de fruits (14p-2)** : Rust (`play/appear_tests.rs`) : un tirage juste et borné, même numéro = même partie, un modèle jamais vu ni touché, jamais plus de copies que demandé, réserve qui ressert, zones rondes ou tournées, conditions, rythme entre ses deux temps, copies perdues, physique, limites, ordres refusés, et l'empreinte de référence. Vitest : formats, mêmes octets sans ces choix, phrases et réglages de l'éditeur, cadrage d'une scène entière ; pour le jeu prêt : règles justes, poids, toujours le même fichier, idées qui nomment ce qui existe. Navigateur : `tests/e2e/appear.engine.spec.ts`
- **Vues de côté et de dessus (14p-3)** : Rust (`play/side_tests.rs`, `editor/tests.rs`, `demo.rs`) : le héros reste dans son plan, même contre un obstacle tourné ; saut juste après le bord, juste avant de se poser, jamais deux fois ; saut complet contre un mur (trois formes de héros, vingt départs) ; tomber sur n'est pas toucher ; planche qui porte, arrêtée par un mur ou un plafond ; reprise au drapeau ; caméra qui attend ; glisser dans l'image ; sol de l'atelier caché vu de côté ; et l'empreinte de référence. Vitest : formats, mêmes octets sans ces choix, phrases, réglages ; pour le jeu prêt : chaque île, planche et pièce à portée d'un saut avec de la marge, la place de passer sous les planches, monstres et drapeaux posés sur le sol, poids, idées qui nomment ce qui existe. Navigateur : `tests/e2e/side.engine.spec.ts`
- **Personnages animés (14p-4)** : Rust (`play/lively_tests.rs`, `engine-assets/src/limbs.rs`) : les pieds ne glissent pas, une roue tourne d'autant qu'elle avance, à l'arrêt rien ne change, chaque geste finit, on tombe pour de bon quand la partie est finie, et bouger ne change pas la partie (les quatre parties de référence rejouées). Vitest : formats, mêmes octets sans ces choix, phrases, interrupteur, pièces qui bougent. Navigateur : `tests/e2e/lively.engine.spec.ts` (après « Voir bouger », l'image est exactement celle d'avant)
- **Vrais corps (14q-1)** : Rust (`engine-assets/tests/skeletons.rs`, `engine-scene/src/walk_tests.rs`, `play/human_tests.rs`) : os et poids abîmés refusés sans perdre le modèle, un corps reconnu sous plusieurs noms d'os, les pieds qui ne glissent pas, le retour exact au repos après chaque mouvement, la même partie avec ou sans vie ; rendu comparé au pixel dans les styles, ombres comprises. Un mannequin d'essai est fabriqué par le code (`engine-assets/src/mannequin.rs`), sans rien télécharger. Vitest : formats, mêmes octets sans mouvement, choix proposés. Navigateur : `tests/e2e/human.engine.spec.ts`
- **Visages (14q-2)** : Rust (`engine-assets/tests/faces.rs`, `engine-scene/src/visage_tests.rs`, `play/face_tests.rs`, `engine-render/tests/faces.rs`) : un visage abîmé refusé sans perdre le personnage, chaque émotion qui vient puis s'en va, la bouche qui dit la phrase, le regard qui suit puis renonce, la même partie avec ou sans vie ; au pixel : la même image qu'une peau déplacée à la main, les trous d'une image et de son ombre. Vitest : formats, mêmes octets sans visage choisi, phrases et réglages ; les modèles des parties de référence. Navigateur : `tests/e2e/face.engine.spec.ts`. Émulateur : étape 7 octies.
- **Marcher juste (14q-4a)** : Rust (`footing_tests.rs`, `play/gait_tests.rs`) : 96 escaliers de cubes montés en entier, un mur de 25 cm et une pente de 60° qui arrêtent, une caisse qui se pousse, l'élan ; les pieds mesurés image par image, sur le plat, en virage, dans un escalier, sur une pente, sur une plateforme mobile et en sautant ; à l'arrêt, une image qui ne change plus. **Au bit près** : « La montée » (deux personnes montent un escalier et redescendent une pente, dans les deux sens) finit avec **la même empreinte** (`3ebf71dc8180ac26`) dans le moteur natif, dans le navigateur (`gait.engine.spec.ts`) et sur l'émulateur Android.
- **Photo refusée par la carte graphique** (vu sur l'émulateur Android, corrigé en 14n-1) : WebGL2 ne prévient pas quand il refuse la zone de dessin d'une photo ; elle était **noire**, et pourtant annoncée comme enregistrée. La façade demande maintenant à la carte graphique si elle a refusé : la photo est refaite **une fois** avec une zone neuve, puis l'échec est dit et rien n'est enregistré. Vérifié en faisant refuser la carte graphique exprès, dans le navigateur.
- **Programmes sur un vrai pilote de téléphone** : certaines cartes OpenGL ES 3.0 (dont celle de l'émulateur Android) perdent les réglages d'un programme qui a un **tableau constant global**, et **rabotent les entiers plus grands que 2 147 483 647**. Un test Rust (`the_shaders_translate_to_webgl2`) refuse les deux dans tous nos programmes.
- **Limite connue** : dans Chromium **sans écran**, configurer un canvas WebGPU détruit la carte virtuelle. Le test WebGPU dessine donc **hors écran** (« Vérifier WebGPU »). Sur un vrai appareil, le canvas WebGPU fonctionne normalement ; c'est à vérifier sur ton téléphone et ton ordinateur.
- **Lumière de studio et carte graphique (ADR-177)** : rendu réel hors écran : le bord doux est plus large que le bord net ; tourner autour garde la même ombre et donne **au point près** l'image d'un moteur neuf ; le modèle bouge, l'ombre le suit ; sans creux, l'image reste proche, et la complète revient à l'identique. Réglages de chaque sorte de carte et noms de cartes : essais unitaires. Dans le navigateur : l'écran dit « Processeur seul » et explique comment activer une carte.
- **Arrêt net du moteur (ADR-176)** : Vitest : un moteur qui s'arrête au milieu d'un calcul, puis refuse tout, prévient quand même, une seule fois et avec la première cause. Essai d'Ubuntu (`tests/linux`) : le réglage qui évite la panne de WebKitGTK arrive jusqu'à la page avant la version 2.52, et il est absent après (`apps/player-desktop/src/webkit.rs`).

## 10. Budgets et construction

- WebAssembly : **6 Mio au maximum** (vérifié par `build.mjs` ; 4 Mio jusqu'à 14i, relevé avec ton accord du 20/12/2026 pour la physique) ; actuellement ≈ 5,36 Mo (≈ 2,1 Mo compressé, ce qui est réellement téléchargé), après l'allègement 14q-3a ci-dessous. Avant lui, chaque partie pesait ≈ 0,5 Mo pour l'ECS, ≈ 70 Ko pour le rendu 14c (police comprise), ≈ 0,8 Mo pour les ressources 14d (lecteurs PNG, JPEG, glTF, WAV, Ogg et la maison d'exemple), ≈ 80 Ko pour l'éditeur 14e, ≈ 80 Ko pour la logique de jeu 14i, ≈ 1,5 Mo pour la physique et les sons 14j (Rapier et sa géométrie, presque tout), ≈ 40 Ko pour les styles 14k-1, ≈ 50 Ko pour les matières 14k-3a et ≈ 50 Ko pour le graphe de nœuds 14k-3b. Les personnages animés (14p-4) et le squelette (14q-1) y ajoutent ≈ 0,2 Mo, le visage (14q-2) ≈ 0,14 Mo. Il reste ≈ 0,75 Mo.
- **Allègement (14q-3a, ADR-161)** : 5,88 → 5,25 Mo, sans rien retirer. Deux moyens : les bibliothèques qui ne travaillent pas à chaque instant sont compilées au plus serré (`engine/Cargo.toml`, liste mesurée), puis **wasm-opt** retire le code écrit en double (`build.mjs`, ≈ 15 s). Le moteur calcule la même chose **au bit près** (mêmes empreintes de partie), et sa vitesse mesurée reste la même. À savoir : une fois compressé pour le téléchargement, le fichier pèse presque autant qu'avant (≈ 2,1 Mo), car la compression retirait déjà une grande partie de ces répétitions ; le gain est dans la place pour la suite et dans ce que l'appareil doit ouvrir. Mesuré : physique de 150 objets, lecture de Léa, démarrage et calcul par image avec le visage qui parle. Tout compiler au plus serré aurait donné un fichier encore un peu plus petit, mais une physique 70 % plus lente : refusé.
- `pnpm engine:build` construit le moteur ; `pnpm test:engine` lance les tests Rust.
- Le dossier `packages/engine/pkg/` n'est **pas versionné** : la CI le construit avec l'action `.github/actions/engine` (même version de `wasm-bindgen` que `Cargo.lock`, vérifiée). Si rien de ce qui le compose n'a changé, elle reprend le moteur déjà construit et vérifie son empreinte (`build.mjs --check`).
- Outils nécessaires en local : Rust (cible `wasm32-unknown-unknown`) et `wasm-bindgen-cli` à la version de `Cargo.lock`. Sans eux, Forge fonctionne ; seul le Laboratoire affiche « Le moteur n'est pas construit ».

## 11. Sécurité

- **Application Windows et Linux (14l-2)** : le lecteur n'ouvre qu'une page, la sienne, sans aucun pont vers l'ordinateur ; toute autre adresse est refusée, et la page garde sa règle, qui lui ferme le réseau. Aucune clé n'est utilisée. Le lecteur et le code qui y range un jeu sont en **Core**.
- **Publication (14h)** : la clé de publication ne sort jamais du backend Rust ; sur Android, elle est chiffrée par une clé **AES-256-GCM du Keystore** (créée dans le Keystore, jamais exportable), dans le dossier de Forge que la sauvegarde Google n'emporte pas ; le greffon Kotlin du coffre (`VaultPlugin`) n'est joignable que par le backend (aucune capacité ne l'ouvre à la page). Un APK publié ne contient que le lecteur modèle et le jeu (des données) : ni permission, ni code ajouté.
- Le moteur **n'exécute aucun code d'utilisateur** (14a–14j) ; une scène de l'éditeur, comme un jeu `.forgejeu`, n'est que des **nombres, des textes et des fichiers vérifiés** (jamais de code). Les **règles de jeu** (14i) sont elles aussi des données : une liste fermée de déclencheurs et d'actions, lue par le moteur, avec des bornes par pas (une règle ne peut ni boucler sans fin ni figer l'appareil), gardée sur l'appareil, jamais envoyée ni synchronisée automatiquement ; il ne lit ni réseau, ni secrets, et seulement les fichiers que tu lui donnes toi-même (importés dans la page), toujours vérifiés et bornés (§4 ter). L'ECS ne reçoit que des données (positions, couleurs, vitesses), jamais de code.
- **Physique et sons (14j)** : la gravité, les corps, le rebond, le saut et les sons sont des **données** de la même liste fermée, vérifiées trois fois comme les règles (un son est désigné par la clé de son fichier, jamais par un chemin ou une adresse). Rapier ne reçoit que des formes et des nombres bornés ; les positions sont gardées à ±500 m. Les sons viennent seulement des fichiers que tu importes (vérifiés et bornés par le moteur, §4 ter) ou du `.forgejeu` (vérifiés par empreinte) : **aucun réseau**, aucun micro, rien d'enregistré. Le son ne part qu'après un geste du joueur et se coupe d'un toucher (🔇).
- Les fichiers qui décident **quoi** est construit (`Cargo.toml`, `Cargo.lock`, `build.mjs`, l'action de CI) sont en **Core** : Forge ne peut pas les modifier lui-même.
- Une erreur de la carte graphique est comptée et affichée ; une carte perdue arrête proprement le moteur, sans planter l'application.
