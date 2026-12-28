# Lecteur Android (depuis la phase 14h)

> **Un seul nom** (ADR-172, 28/12/2026) : **BoréalFX** est le moteur graphique, et « BoréalFX · Ludothèque » l'application
> où l'on joue. Plus ancien, « Boreal » désigne ici cette ludothèque. Dans le code, `boreal` reste son identifiant.

Une petite application Android qui ne fait qu'une chose : afficher la page de **Boreal** (et son
lecteur universel) dans une WebView. Elle sert deux fois :

- **Le lecteur modèle** : construit par la CI avec des textes provisoires (identifiant
  `app.forge.jeu.p0000000000000000`, nom `FORGE_NOM_DU_JEU…`, version
  `0000000000.0000000000.0000000000`), puis **rangé dans Forge**. Quand tu publies un jeu en APK,
  Forge (crate `forge-apk`, en Rust) remplace ces textes, ajoute le jeu (`assets/web/jeu.forgejeu`)
  remplace l'icône par celle du jeu, et signe le tout avec ta clé de publication. La page lance alors ce jeu tout de suite, en plein
  écran (voir « L'écran change »).
- **Un jeu web** apporté à Forge (15-2) : Forge range `assets/web/jeu.forgeweb` à la place, et le sens de l'écran
  dans `assets/web/ecran.txt`. Le lecteur n'ouvre alors pas Boreal, mais `jeu-web.html`, qui met le jeu dans sa
  boîte fermée (`WebGame.java`, [`packages/web-app`](../../packages/web-app/README.md)).
- **Le fichier Google Play (AAB)** du même lecteur (14l-3) : Forge n'en garde que ce que l'APK n'a pas, un
  **complément** de 4 ko (`lecteur-google.bin`), et remet le reste ensemble à la publication
  ([ENGINE §6 nonies](../../docs/ENGINE.md)).
- **Boreal pour Android** (`app.ecosysteme.boreal`) : le même lecteur, sans jeu rangé dedans : la
  ludothèque. Lui seul contient les lecteurs Flash, LÖVE et Scratch (`assets/web/lecteurs/`, B2 et B3) : la CI
  refuse un lecteur modèle qui les aurait, car chaque jeu publié pèserait 9 Mo de plus.

## Sécurité

- **Aucune permission** (pas même Internet) et **aucun code natif**.
- La WebView ne lit que les fichiers rangés dans l'APK (`https://appassets.androidplatform.net/`) :
  toute autre adresse est refusée.
- Le pont `ForgeAndroid` ne propose que trois choses : savoir si un jeu est rangé dans l'APK, ranger
  une photo PNG (8 Mo au plus) dans « Images/<nom de l'application> », et lire ce que la caméra ou une barre
  cache sur les bords du jeu (quatre distances).
- Android donne ce pont à **tous** les cadres de la page, donc aussi à celui où tourne un jeu web de Boreal
  (15-1). Ranger une photo demande donc un mot de passe, neuf à chaque ouverture, que le lecteur ne donne
  qu'à la page elle-même. Les deux autres demandes ne disent rien de personnel.
- Un jeu web **publié** n'a aucun pont, et ne reçoit que trois fichiers : sa page, sa boîte et lui-même. Le reste
  de l'APK lui est refusé.
- Seules les lignes de la page qui commencent par `forge-lecteur:` vont dans le journal du téléphone
  (et les erreurs). Le lecteur y ajoute deux lignes à lui : « écran : … dp, couché » (ou « debout », « libre ») quand
  l'écran change, et « activité recréée : page reprise » (ou « rouverte ») si Android le recrée.
- Pas de sauvegarde Google (`allowBackup=false`).

## Manette

La WebView donne à la page les manettes branchées à l'appareil (USB ou Bluetooth), et la page fait le
reste (phase 14n-3, [ENGINE §6 sexies](../../docs/ENGINE.md)). Le lecteur ne fait que quatre choses :

- la page reçoit les touches dès l'ouverture, sans toucher l'écran ;
- la WebView cherche les manettes dès l'ouverture : d'elle-même, elle attend le premier appui, et cet
  appui se perd (vu sur l'émulateur, avec la WebView 113) ;
- un bouton de manette que la page n'a pas pris s'arrête là (sinon Android change B en « retour », ce qui
  fermerait le jeu) ;
- la page peut ouvrir le son après un appui sur la manette, qu'Android ne compte pas comme un geste.

## L'écran change

Plier ou déplier l'appareil, le tourner, partager l'écran, brancher un clavier ou une manette, changer de
thème : rien de tout cela ne recrée l'écran, et la partie continue (`configChanges`, phase 14o-2,
[ENGINE §6 undecies](../../docs/ENGINE.md)).

- **Le sens** (`chooseOrientation`) : couché sur un téléphone (un jeu web : comme son auteur l'a choisi) ; libre à partir de 600 dp de petit côté
  (tablette, pliable ouvert) et en écran partagé.
- **Les bords** (`tellEdges`) : un jeu se dessine jusque sous la caméra ; la page lit ce qui est caché et en
  écarte ses boutons. Boreal, la ludothèque, reste entre les barres du téléphone. Un jeu web, qui ne sait
  pas éviter la caméra, est placé à côté (`placeBeside`).

Si Android recrée l'écran quand même, la page reprend où elle en était ;
si elle n'avait pas encore commencé à s'ouvrir, elle est rouverte (avant 14i, l'écran restait alors
vide : vu une fois sur l'émulateur, juste après le lancement).

## Icône

`res/mipmap-anydpi-v26/ic_jeu.xml` pose l'image `res/mipmap-xxxhdpi/ic_jeu_image.png` (288 × 288, une étoile)
sur le fond du lecteur ; `forge-apk` remplace cette image par celle du jeu. C'est le **seul PNG** du
lecteur : n'en ajoute pas d'autre, sinon `forge-apk` refuse le modèle au lieu de choisir au hasard.

## Construire

```bash
pnpm --filter @eco/boreal build              # la page (brands/boreal/apps/boreal-home/dist)
cd apps/player-android
./gradlew assembleRelease bundleRelease       # le lecteur modèle (non signé), en APK et en AAB
./gradlew assembleRelease -Plecteur.id=app.ecosysteme.boreal -Plecteur.nom=BoréalFX \
  -Plecteur.versionCode=1 -Plecteur.versionName=0.1.0   # Boreal pour Android
```

La CI (`.github/workflows/android.yml`) construit les deux, vérifie le lecteur modèle (`aapt2` :
textes provisoires, aucune permission, aucun code natif), publie un jeu d'essai avec le code de
Forge, et vérifie le tout sur un **émulateur Android** (`tests/android/emulator.sh`).
Chaque commande envoyée au téléphone simulé a une limite de temps (`tests/android/bin/adb`) : si Android ne
répond plus, la commande est coupée et nommée dans le journal, au lieu de bloquer le contrôle jusqu'à son arrêt.

Depuis 14l-3, la CI vérifie aussi le fichier Google Play fait par Forge, avec les outils officiels de Java
(`jarsigner`) et de Google (`bundletool`, déjà dans le greffon Android) :
`./gradlew -q :app:bundletool --args="validate --bundle=/chemin/jeu.aab"`. L'application que `bundletool`
en tire est installée à côté de l'APK sur l'émulateur, et jouée.

Depuis 14i, l'émulateur joue aussi une vraie partie : le jeu des trois pièces est publié en mise à jour
(1.3.0), le doigt reste appuyé sur la croix, et le journal du téléphone doit montrer
`forge-lecteur: partie : Score=3 · fin : gagné (Gagné !)` : le même score et la même fin que dans le
navigateur (`tests/e2e/rules.engine.spec.ts`).

Depuis 14j, l'émulateur publie aussi la scène de référence de la physique (1.4.0) : le journal doit
donner `fin : gagné (Fin) · empreinte 2f5fa2b347966eaf`, la même empreinte que le moteur natif et le
navigateur (`tests/e2e/physics.engine.spec.ts`) ; puis « Le concert » (1.5.0), joué jusqu'à la fin avec
ses sons. Le lecteur coupe le son quand l'application passe en arrière-plan (`onPause` de la WebView)
et le rend au retour (`onResume`).

Depuis 15-2, l'émulateur publie aussi un jeu web (étape 5 quater) : il réussit ses essais, reçoit le clavier, garde
sa partie quand « retour » le ferme, et la retrouve après une mise à jour installée par-dessus.

Depuis B2 et B3, l'émulateur ajoute aussi à Boreal un petit jeu Flash, un petit jeu LÖVE et un petit projet
Scratch (`played-games.ts`), y joue au doigt et au clavier, les ferme, et vérifie sur la capture d'écran que la
partie est reprise. Depuis B4, il y appuie aussi sur la touche « Espace » dessinée à l'écran.

Depuis 14o-2, l'émulateur change aussi de forme en pleine partie (étape 15) : déplié, tourné, partagé avec
une autre application, replié. Le journal ne doit montrer qu'un seul « forge-lecteur: prêt », et aucune
« activité recréée ».
