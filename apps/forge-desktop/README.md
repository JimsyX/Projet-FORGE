# Forge pour ordinateur et Android (Tauri 2)

La même interface que Forge web (`apps/forge-web`), dans une application pour Windows, macOS, Linux et
**Android**, avec un **backend Rust** qui garde ce qui doit être protégé.

> **En clair** : sur ordinateur, vos données sont dans une base locale, vos clés API dans le coffre-fort
> du système, et chaque action sensible vous est demandée dans une **fenêtre du système** : ni la page,
> ni une IA qui la piloterait ne peuvent répondre à votre place.

## Ce que fait le backend Rust

| Domaine | Fichier | Garanties |
|---|---|---|
| Stockage | `src-tauri/src/storage.rs` | SQLite local (`forge.sqlite` dans le dossier de données de l'application). Les données de l'ancienne version navigateur sont reprises une fois, sans rien écraser. Le journal et les règles sont dans des tables que l'interface ne peut pas écrire. |
| Forge Control | `src-tauri/src/control.rs` | Même politique que le web. Action inconnue refusée. Demandes affichées dans une fenêtre du système. Autorisations à usage unique, liées à une action et une cible, qui expirent (2 min). Journal chaîné SHA-256, secrets masqués. Changer une règle se confirme aussi dans une fenêtre du système. |
| Coffre-fort | `src-tauri/src/secrets.rs` | Trousseau du système (macOS, Windows, Secret Service sous Linux) ; sur **Android**, Keystore du téléphone (greffon Kotlin `gen/android/…/VaultPlugin.kt` : clé AES-256-GCM non exportable, fichiers chiffrés hors sauvegarde ; appelé seulement par le backend). Une valeur n'est jamais renvoyée à l'interface. Les secrets de Hope et de Boreal sont refusés. Pas de repli « en clair » si le coffre est indisponible. Remplacer ou supprimer un secret est demandé. |
| Publication en APK (14h) | `src-tauri/src/publication.rs`, crate `src-tauri/forge-apk` | Clé de publication créée seulement à ta demande, gardée au coffre-fort, jamais renvoyée à la page (auteur, date, empreinte) ; copie de secours `.forgecle` chiffrée par ton mot de passe ; publier = lecteur modèle (rangé dans Forge) + jeu, signé v2 et revérifié. Permission `app.publish` (toi seulement, à chaque fois), tout est journalisé. |
| IA | `src-tauri/src/ai.rs` | Moteurs locaux (Ollama `127.0.0.1:11434`, llama.cpp `127.0.0.1:8080`, réglables par `FORGE_OLLAMA_URL` / `FORGE_LLAMACPP_URL`, adresses locales uniquement) : seulement la liste des modèles et la conversation. IA distantes : HTTPS obligatoire, clé lue dans le trousseau et ajoutée par le backend, seuls les champs utiles transmis. Le contenu est reclassé en Rust : secret → refusé ; données personnelles → accord nécessaire (jeton à usage unique de Control, sinon fenêtre du système). Journal sans contenu. |
| IA du téléphone | `src-tauri/src/phone.rs`, `gen/android/…/BrainPlugin.kt`, `Brain.kt` | Android 64 bits : moteur LiteRT-LM, modèle téléchargé avec accord et vérifié, mesure de vitesse, essai de la puce graphique (ADR-171) |
| Jeux web (15-1e) | `src-tauri/src/web_game.rs`, `gen/android/…/GameActivity.kt` | Le code d'un jeu venu d'ailleurs s'ouvre dans une fenêtre à part (un écran à part sur Android), qui n'a droit à aucune commande et n'ouvre que deux pages. ADR-146, [SECURITY §15](../../docs/SECURITY.md). |
| Mise à jour d'un jeu web (16-2) | `src-tauri/src/game_update.rs`, `gen/android/…/GamePlugin.kt` | Regarde la publication nommée par le jeu (accord « net.download » pour ce dépôt), télécharge le fichier annoncé et vérifie son empreinte ; sur Android, le remet au jeu installé. Clé de lecture facultative au coffre-fort. ADR-170, [SECURITY §15](../../docs/SECURITY.md). |
| Fichiers | `export_file` (`src-tauri/src/lib.rs`) | Écriture uniquement à l'endroit choisi dans « Enregistrer sous » ; nom de fichier contrôlé ; journalisé. |

Sécurité de la fenêtre :
- CSP stricte : la page ne lit que les fichiers de l'application et le pont vers le backend (`connect-src 'self' ipc:`, 14l-1 : le moteur graphique est un de ces fichiers), aucune ressource externe, aucun script en ligne, `eval()` refusé. Seule exception : `'wasm-unsafe-eval'`, qui permet de compiler le moteur WebAssembly du Runtime (phase 9, ADR-050).
- `Object.prototype` est gelé, sauf dans la fenêtre d'un jeu web (`src-tauri/src/web_game.rs` ; c'est le réglage `freezePrototype` de Tauri, qui valait pour toutes les fenêtres).
- Seules les 34 commandes de Forge sont permises (`capabilities/main.json`, liste fermée dans `build.rs`). Aucun accès direct au système, aux fichiers ou aux fenêtres de dialogue depuis la page.

Côté interface, `apps/forge-web/src/platform.ts` détecte le desktop. Il charge alors `desktop.ts`, un fichier séparé jamais chargé dans un navigateur, qui branche quatre choses sur le backend : le stockage, la porte d'autorisation, l'export et l'IA (moteurs locaux et distants).

## Commandes

```bash
pnpm dev:desktop          # développement (interface rechargée à chaud)
pnpm build:desktop        # installateurs (.deb, .msi/.exe, .dmg selon le système)
pnpm test:desktop         # tests Rust : stockage, Control, coffre-fort, IA (cargo test)
FORGE_OLLAMA_TEST=1 pnpm test:desktop   # en plus : une vraie réponse d'Ollama, s'il est lancé
pnpm --filter @eco/forge-desktop build:check   # construction rapide, sans installateur
xvfb-run -a pnpm --filter @eco/forge-desktop smoke   # test de fumée (Linux sans écran) : démarrage, modules, moteur graphique et jeu web dans sa fenêtre
```

**Vérifier le Code Studio dans la vraie fenêtre** (Linux) : installer `webkit2gtk-driver` et `cargo install tauri-driver --locked`, lancer `tauri-driver`, puis piloter `src-tauri/target/debug/forge-desktop` en WebDriver (capacité `tauri:options.application`). L'éditeur d'alors (Monaco, retiré depuis : ADR-178), sa coloration, son analyse de syntaxe et les contrôles y ont été vérifiés (phase 7), ainsi que le graphe du Visual Studio et le glisser-déposer entre couches (phase 8), puis le Runtime (phase 9) : approbation dans la fenêtre native, moteur WebAssembly fonctionnel, aucune API réseau dans le moteur, boucle infinie arrêtée à 5 s, fenêtre toujours réactive. Phase 10 : un paquet chiffré créé dans le navigateur a été reçu dans la fenêtre (mot de passe, plan, approbation native, projet ajouté) ; un paquet chiffré a été créé et enregistré par la fenêtre « Enregistrer » du système, puis relu avec son mot de passe.

## Ubuntu

> **En clair** : télécharger un fichier, l'installer, et Forge est dans le menu des applications.

```bash
cd ~/Téléchargements
sudo apt install ./forge-ubuntu.deb   # une version plus récente s'installe de la même façon, par-dessus
sudo apt remove forge                 # enlève le programme ; les créations restent
```

Le fichier : `https://github.com/JimsyX/Projet-FORGE/releases/download/ubuntu-latest/forge-ubuntu.deb`
(publié depuis `main` par `.github/workflows/android.yml`, avec les mêmes lecteurs que Forge pour Android).
Ubuntu 22.04, 24.04 ou 26.04, 64 bits, Intel ou AMD.

- **Mise à jour sans passer par GitHub** : à côté du fichier, chaque publication joint `forge-update.json` (version,
  commit, empreinte SHA-256, taille). Elle n'est publiée qu'une fois `main` au vert (le test `CI` du même commit a
  réussi). Dans Forge, **Mises à jour → Forge** compare ce commit à celui installé, télécharge le fichier après
  l'accord de Forge Control (`net.download`), vérifie son empreinte, puis explique comment l'installer : c'est
  le système qui l'applique (`sudo apt install ./forge-ubuntu.deb`, ou ouvrir l'APK sur Android).
- **Fenêtre blanche** : clic droit sur l'icône, « Ouvrir en affichage simple ».
- **Manette** : elle marche sur 22.04 et 24.04. Le navigateur interne d'Ubuntu 26.04 est construit sans.
- **IA** : Forge AI utilise Ollama, à installer à part (`ollama.com`), ou un autre moteur local (llama.cpp, LM Studio,
  Jan, KoboldCpp, LocalAI, GPT4All : la liste et les liens sont dans Forge, sur la page de l'assistant). Sans moteur, Forge répond sans IA.
- **Réglages du paquet** : `src-tauri/tauri.linux.conf.json` et `src-tauri/linux/forge.desktop`. Le construire sur
  l'Ubuntu le plus ancien pris en charge : construit sur 24.04, il refuse de s'ouvrir sur 22.04.
- **L'essayer sur un Ubuntu neuf**, dans Docker :
  `node --experimental-transform-types tests/linux/essai.ts forge.deb captures 24.04`

## Android

Le même projet produit l'application Android (`src-tauri/gen/android`, versionné). Différences avec
l'ordinateur, voulues et expliquées dans l'interface :

- **pas de coffre-fort** pour l'instant (Keystore Android non relié) : enregistrer une clé est refusé,
  les IA distantes se configurent sur l'ordinateur ;
- pas de moteur d'IA local ;
- éditeur de code CodeMirror (écran tactile) ;
- « Enregistrer » ouvre le sélecteur de documents d'Android (le fichier est écrit par le backend).
- l'application ne passe jamais sous la barre d'état (heure, batterie, réseau), la barre de navigation,
  l'encoche ni le clavier : `MainActivity.kt` réduit sa zone d'autant, et les bandes prennent le fond de Forge.

```bash
export ANDROID_HOME=/chemin/vers/android-sdk NDK_HOME=$ANDROID_HOME/ndk/28.2.13676358
rustup target add aarch64-linux-android x86_64-linux-android
pnpm --filter @eco/forge-desktop tauri android build --debug --apk --target aarch64   # APK de test (téléphone)
pnpm --filter @eco/forge-desktop tauri android dev                                    # appareil branché en USB
```

L'APK de test est signé avec la clé de débogage : on peut l'installer sur son téléphone (« sources
inconnues » autorisées). Une version publiée sur le Play Store demandera une **clé de signature**, à
garder hors du dépôt (`keystore.properties` est ignoré par Git).

### APK construit par GitHub (sans rien installer)

Le workflow `.github/workflows/android.yml` construit l'APK à chaque envoi sur `main` ou sur une
branche `claude/…` (sauf si seule la documentation change), et à la main depuis l'onglet **Actions**
une fois le fichier présent sur `main`. Il produit un APK pour téléphones ARM 64 et 32 bits
(Android 7 ou plus), le signe (`scripts/sign-android.sh`), vérifie son contenu (identifiant,
processeurs, permissions) et le dépose dans **Actions → la construction → Artifacts → forge-android**
(gardé 30 jours, avec son empreinte SHA-256).

Sur `main`, une fois la clé permanente configurée, l'APK est aussi publié en **lien direct**, à
ouvrir depuis le téléphone (sans compte GitHub, sans fichier .zip) :
<https://github.com/JimsyX/Projet-FORGE/releases/download/android-latest/forge-android.apk>.
Le même fichier y est aussi sous un nom qui porte sa version (`forge-android-0.0.N.apk`), et la page de la publication commence
par ce lien. Si la clé permanente disparaît des secrets, la construction de `main` échoue et l'explique (ADR-184).
Le numéro de version Android augmente à chaque construction (numéro de la construction + 1000) :
le téléphone installe chaque nouvelle version par-dessus la précédente, sans perdre les données.
Sur une demande de fusion, la même tâche vérifie ce qui sera publié (« Lien de téléchargement prêt »), sans rien
publier : le lien ne change qu'après la fusion.

**Signature.** Sans réglage, une clé **temporaire** est créée à chaque construction : l'APK
s'installe, mais il faut désinstaller l'ancienne version avant d'installer la suivante. Pour que
chaque version remplace la précédente, crée une fois ta clé permanente sur ton ordinateur :

```bash
keytool -genkeypair -keystore forge-release.jks -storetype PKCS12 -alias forge \
  -keyalg RSA -keysize 3072 -validity 10000 -dname "CN=Forge"
base64 -w0 forge-release.jks > forge-release.jks.base64      # sous macOS : base64 -i forge-release.jks
```

puis, dans GitHub : **Settings → Secrets and variables → Actions → New repository secret** :

| Secret | Valeur |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | le contenu de `forge-release.jks.base64` |
| `ANDROID_KEYSTORE_PASSWORD` | le mot de passe choisi pour le fichier |
| `ANDROID_KEY_ALIAS` | (facultatif) le nom de la clé, seulement s'il n'est pas `forge` |
| `ANDROID_KEY_PASSWORD` | (facultatif) seulement s'il diffère du précédent |

Garde `forge-release.jks` et son mot de passe en lieu sûr, **hors du dépôt** : sans eux, aucune mise
à jour de l'application ne pourra plus remplacer celle installée (ni sur le Play Store). Les secrets
ne sont jamais affichés dans les journaux de GitHub, et ne sont pas transmis aux constructions
lancées depuis une copie (« fork ») du dépôt.

Si la construction s'arrête à l'étape « Signature », son message dit quel secret corriger (mot de
passe refusé, nom de clé inconnu, valeur base64 illisible). Les espaces et retours à la ligne
ajoutés par un copier-coller autour d'un secret sont ignorés.

**Lecteur modèle (14h, 14l-3)** : « 📦 Application Android » a besoin du lecteur modèle rangé dans Forge
(`lecteur/lecteur-modele.apk`), et « ▶️ Google Play » de son complément (`lecteur/lecteur-google.bin`, 4 ko). La CI le construit (`apps/player-android`, Gradle) et le copie dans
`apps/forge-web/public/lecteur/` avant de construire Forge. Pour une construction locale, fais de même :

```bash
pnpm --filter @eco/boreal build
(cd apps/player-android && ./gradlew assembleRelease bundleRelease)
mkdir -p apps/forge-web/public/lecteur
cp apps/player-android/app/build/outputs/apk/release/app-release-unsigned.apk apps/forge-web/public/lecteur/lecteur-modele.apk
cargo run --manifest-path apps/forge-desktop/src-tauri/Cargo.toml -p forge-apk --example complement -- \
  apps/forge-web/public/lecteur/lecteur-modele.apk \
  apps/player-android/app/build/outputs/bundle/release/app-release.aab \
  apps/forge-web/public/lecteur/lecteur-google.bin
```

Le complément est lié à son APK (empreinte) : refais les deux ensemble. Sans eux, Forge fonctionne, et
« Publier » explique que le lecteur n'est pas dans cette version.

**iOS** : `tauri ios init` puis `tauri ios build` sur un **Mac avec Xcode** (impossible sous Linux).

**Prérequis** : Rust stable (1.88 ou plus récent), et sous Linux `libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev librsvg2-dev libsoup-3.0-dev libdbus-1-dev`.

## Limites connues (prochaines phases)

- **Actions exécutées dans la page.** Les projets et les modules sont encore modifiés par le code de la page : le backend décide et journalise, mais il ne peut pas encore empêcher une page compromise de modifier ses propres données. Les actions exécutées par Rust (secrets, fichiers, puis exécution et IA locale) sont, elles, entièrement contrôlées. Ces opérations passeront côté Rust avec Forge Runtime.
- **Identité de l'acteur.** L'acteur (« vous » ou un agent IA) est déclaré par la page. Une page compromise ne peut pas valider une demande, mais elle pourrait se présenter comme « vous » pour une action autorisée d'office (modifier un projet). Les agents IA tourneront côté Rust (phase 6), qui les identifiera lui-même.
- **Plateformes.** Construction et test de fumée vérifiés sous Linux. Windows est construit par la CI (`.github/workflows/ci.yml`) ; macOS en est retiré pour le moment (ADR-094) et y reviendra quand Forge sera plus stable, Android par `.github/workflows/android.yml`. Les installateurs ne sont pas signés ; l'APK l'est (clé permanente si configurée, sinon temporaire).
