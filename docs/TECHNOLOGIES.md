# Technologies recommandées

_Statut : **approuvée** · Rien n'est installé tant que la phase concernée n'est pas approuvée_

> **En clair** : pour chaque outil, on indique s'il faut l'**adopter maintenant**, plus tard (et à quelle phase), seulement l'**évaluer**, ou le **reporter**. On garde ce qui fonctionne déjà, et on n'ajoute un outil que lorsqu'on en a besoin.

| Technologie | Rôle | Verdict | Phase | Notes |
|---|---|---|---|---|
| **TypeScript** (strict) | Langage principal | ✅ Déjà adopté | — | Options strictes déjà actives (`noUncheckedIndexedAccess`, `verbatimModuleSyntax`). |
| **React 19** | Interface | ✅ Déjà adopté | — | Utilisé par Forge et Hope. |
| **Vite 6** | Développement et build web | ✅ Déjà adopté | — | Une seule version installée depuis la migration vers pnpm. |
| **Vitest** | Tests unitaires | ✅ Adopté (5.1.2) | 1 | Corrige 3 failles signalées par `npm audit` (outils de développement uniquement). Changement majeur : à faire avec les tests existants comme filet. |
| **Playwright** | Tests de bout en bout | ✅ Adopté (1.63.0) | 1 | Suite versionnée dans `tests/e2e` (`pnpm test:e2e`). |
| **GitHub Actions** | Vérifications automatiques et construction de l'APK Android | ✅ Adopté | 1, 11 | `ci.yml` (tests, construction ordinateur Linux/Windows ; macOS retiré pour le moment, ADR-094 ; une seule fois par envoi, sur la demande de fusion, ADR-154) ; `android.yml` (APK signé, vérifié, déposé en « Artifact »). Actions officielles ou très répandues : `checkout`, `setup-node`, `setup-java`, `pnpm/action-setup`, `dtolnay/rust-toolchain`, `Swatinem/rust-cache`, `upload-artifact`, `taiki-e/install-action` (installe `wasm-bindgen-cli` à la version exacte de `Cargo.lock`, phase 14a). |
| **Zod** | Contrats et validation | ✅ Adopté (4.x) | 1 | Uniquement dans `packages/contracts` : le cœur reste sans dépendance. Export JSON Schema pour le Blueprint. Évaluer `zod/mini` pour la taille. |
| **pnpm workspaces** | Gestion du monorepo | ✅ Adopté (10.28) | 1 | Déjà installé (10.x). Plus strict que npm (pas de dépendances « fantômes »), plus économe en disque. Migration simple, mais elle change les habitudes : à approuver. |
| **Turborepo** | Orchestration des builds | ⏸️ Reporter | — | Utile quand les builds deviennent lents. Aujourd'hui ils prennent quelques secondes : on mesure d'abord. |
| **Rust** | Backend natif (Control, stockage, Runtime) | ✅ Adopter | 5 | Déjà installé (1.97). Les vérifications de sécurité vivent ici sur desktop. |
| **Tauri 2** | Application desktop et mobile | ✅ Adopter (décision P-04) | 5 | Windows, macOS, Linux, Android et iOS via la WebView du système : applications légères. Attention : les capacités de la WebView (dont WebGPU) varient selon le système, d'où les adaptateurs de plateforme. Ses deux briques de base, **wry** (la page) et **tao** (la fenêtre), servent seules au lecteur des jeux publiés pour Windows et Linux : la page d'un jeu n'a besoin d'aucun pouvoir (ADR-138). |
| **SQLite** | Base de données locale | ✅ Adopter | 5 | Desktop : `rusqlite` embarqué (phase 5, ADR-030). Web : SQLite en WebAssembly avec stockage OPFS, à évaluer. Remplace localStorage pour les projets. |
| **Monaco** | Éditeur de code | ✅ Adopté (0.58.0, épinglé) | 7 | Le moteur de VS Code. Lourd (≈ 1,07 Mo gzip, plus ses « workers ») : chargé seulement à l'ouverture de l'onglet Code. Analyse de syntaxe seulement. Sur desktop, un plugin Vite l'adapte au prototype gelé (ADR-040). Absent de l'application de téléphone (ADR-154). |
| **CodeMirror 6** | Éditeur de code tactile | ✅ Adopté (`@codemirror/*`, versions épinglées) | 7 | Léger (≈ 215 Ko gzip) et tactile : choisi automatiquement sur téléphone et sur écran tactile, et en repli si Monaco ne se charge pas ; le seul de l'application de téléphone. Même interface `EditorEngine` que Monaco. |
| **React Flow (XYFlow)** | Éditeur visuel en graphe | ✅ Adopté (`@xyflow/react` 13.1.0, épinglé) | 8 | Le graphe est calculé à partir du Blueprint (aucune position enregistrée). Chargé à l'ouverture de l'onglet Visuel. Utilise `d3-color`, adapté au prototype gelé du desktop (ADR-040). |
| **QuickJS (WebAssembly)** | Exécution isolée du code des projets | ✅ Adopté (`quickjs-emscripten-core` et `@jitl/quickjs-singlefile-mjs-release-sync` 0.32.0, épinglés) | 9 | Moteur JavaScript complet compilé en WebAssembly, dans un worker dédié : aucune API réseau, fichier ou système. Limites de mémoire, de pile et interruption intégrées. ≈ 690 Ko (moteur embarqué, rien à télécharger), chargé à la première exécution seulement. |
| **WebCrypto** (API du navigateur et de la fenêtre desktop) | Chiffrement des paquets de synchronisation | ✅ Adopté (aucune dépendance) | 10 | AES-256-GCM, clé dérivée du mot de passe par PBKDF2-SHA-256 (600 000 itérations). Disponible sur le web (HTTPS ou localhost) et dans la fenêtre Tauri (contexte sécurisé vérifié). Pas de bibliothèque de chiffrement à maintenir. |
| **Android SDK / NDK** | Construire Forge pour Android | ✅ Adopté (SDK 36/37, build-tools 36, NDK r28c) | 11 | Outils officiels de Google, téléchargés depuis dl.google.com. Rust compilé pour arm64 (téléphones) et x86_64 (émulateurs). |
| **tauri-plugin-fs** 2 | Écrire le fichier choisi sur mobile | ✅ Adopté (mobile seulement) | 11 | Déjà dépendance du greffon de dialogue ; ouvre les adresses `content://` d'Android. Aucune commande ouverte à la page. |
| **Tailwind CSS 3.4.17** | Styles de Hope | ✅ Adopté (remplace le CDN) | 11 | Construit localement (PostCSS) : même génération de classes que l'ancien CDN, aucune requête externe. |
| **@fontsource/plus-jakarta-sans**, **Font Awesome Free 6.7.2** | Police et icônes de Hope | ✅ Adoptés | 11 | Fichiers livrés avec l'application (hors ligne, CSP `font-src 'self'`). |
| **DiceBear 9.4.3** (avataaars, bottts) | Avatars de Hope | ✅ Adopté | 11 | Dessinés sur l’appareil (avant : service en ligne), chargés au premier affichage. 9.4.3 corrige une injection SVG (GHSA-gcr2-9v8m-gq45) et ne tire plus `sharp` (failles libvips). |
| **Sucrase** | Retirer les types TypeScript avant exécution | ✅ Adopté (3.35.1, épinglé) | 9 | Transformation seulement (aucune vérification de types), rapide et légère, dans le worker du Runtime. |
| **Ollama** | IA locale (facile) | ✅ Adopter (adaptateur) | 6 | Serveur local (port 11434 par défaut). Forge le **détecte**, il ne l'installe pas sans approbation. **En place** (phase 6), vérifié avec de vrais modèles. Côté desktop, requêtes HTTP par `ureq` 3 (Rust, synchrone, sans dépendance lourde). |
| **llama.cpp** | IA locale (légère, contrôle fin) | ✅ Adopter (adaptateur) | 6 | Via `llama-server`, qui expose une API compatible OpenAI : un seul adaptateur générique couvre les deux, avec des réglages propres à chacun. |
| **Fournisseurs cloud** | IA distante | 🟡 Adaptateurs génériques | 6 | Interface commune + adaptateurs. Aucun fournisseur imposé. Hope utilise aujourd'hui Gemini : il deviendra un adaptateur parmi d'autres. |
| **Git** | Historique et évolution | ✅ Adopter (décision P-08) | 4 | Desktop : Git du système, piloté par ses commandes de plomberie (phase 4, ADR-022). Web : historique dans la base, export Git. |
| **wgpu** 31 | Dessin du moteur graphique | ✅ Adopté (14a, ADR-111) | 14 | Une seule interface pour WebGPU, WebGL2, Vulkan, Metal et DirectX ; nuanceurs en WGSL. Utilisé seul (sans moteur complet). |
| **glam** 0.34 | Mathématiques 3D du moteur | ✅ Adopté (14a, ADR-112) | 14 | Vecteurs, matrices, caméra (profondeur 0..1 de wgpu). Bibliothèque de référence de l'écosystème Rust du jeu. |
| **wasm-bindgen** 0.2 | Pont entre le moteur Rust et la page | ✅ Adopté (14a, ADR-116) | 14 | Avec `js-sys`, `web-sys`, `wasm-bindgen-futures`. Version de l'outil liée à `Cargo.lock`. |
| **naga** 31 | Vérification des nuanceurs | ✅ Adopté (tests seulement) | 14 | Valide le WGSL et vérifie sa traduction en GLSL ES 3.0 (WebGL2). |
| **bevy_ecs** 0.20 | Entités, composants et systèmes du moteur | ✅ Adopté (14b, ADR-112, ADR-117) | 14 | Utilisé seul, derrière la façade `engine-scene` ; sans réflexion ni exécution parallèle (≈ 0,5 Mo de WebAssembly). Demande Rust 1.95. |
| **font8x8** 0.3 | Police du texte du moteur | ✅ Adopté (14c, ADR-119) | 14 | Police bitmap 8 × 8 (licence MIT) : ASCII et Latin-1, accents du français compris ; intégrée, aucun fichier à charger. |
| **png** 0.18 | Images du moteur | ✅ Adopté (tests en 14c, ressources en 14d, ADR-121) | 14 | Lit et écrit les images de référence comparées au pixel ; lit les images PNG importées, par tranches de lignes. |
| **zune-jpeg** 0.5 | Images JPEG du moteur | ✅ Adopté (14d, ADR-121) | 14 | Pur Rust, sans code non sûr exposé ; sait réduire une image trop grande pendant la lecture. Licence MIT/Apache/Zlib. |
| **gltf** 1.4 | Modèles 3D du moteur | ✅ Adopté (14d, ADR-121) | 14 | Lecture de la structure glTF 2.0 seulement (sans ses lecteurs de données ni d'images) : chaque accès aux données est vérifié par notre code. Licence MIT/Apache. |
| **hound** 3.5 | Sons WAV du moteur | ✅ Adopté (14d, ADR-121) | 14 | Petit lecteur WAV pur Rust. Licence Apache. |
| **lewton** 0.10 | Sons Ogg Vorbis du moteur | ✅ Adopté (14d, ADR-121) | 14 | Lecteur Vorbis pur Rust, paquet par paquet. Licence MIT/Apache. |
| **rsa** 0.10 | Créer la clé d'envoi Google Play (RSA 2048) | ✅ Adopté (14l-3, ADR-139) | 14 | Google refuse les clés ECDSA, et `ring` ne sait pas créer une clé RSA. `rsa` ne fait que cela ; `ring` signe et vérifie. Pas avant la 0.10 : les versions 0.9 ont une faille connue (RUSTSEC-2023-0071). Demande Rust 1.88. Pur Rust, licence MIT/Apache. |
| **bundletool** 1.18 | Vérifier le fichier Google Play | ✅ Adopté (CI seulement, 14l-3) | 14 | L'outil officiel de Google, déjà contenu dans le greffon Android de Gradle. Il valide le fichier de Forge et en tire l'application jouée sur l'émulateur. Jamais livré avec Forge. |
| **es-module-lexer** 2.3 | Trouver les `import` d'un jeu web | ✅ Adopté (15-1, ADR-145) | 15 | Petit lecteur (celui de Vite et de Node) qui dit où sont les `import` d'un programme, sans l'exécuter ni le comprendre : c'est ce qui permet de servir un projet depuis la mémoire. Sa version sans WebAssembly (`es-module-lexer/js`), car l'autre demande `eval`, que Forge refuse. Licence MIT. |
| **fake-indexeddb** 6.2.9 | Une base de données en mémoire pour les jeux web | ✅ Adopté (B1, ADR-148) | 15 | Un cadre isolé n'a pas d'`IndexedDB`, où Unity, Godot ou LÖVE rangent la partie. Ses auteurs la comparent à celles des navigateurs avec les essais officiels du web ; Forge en garde une copie. **Version fixée** : la copie passe par ses rouages, surveillés par `test/bases.test.ts`. ≈ 40 Ko dans la page de la boîte. Licence Apache-2.0. |
| **brotli-dec-wasm** 2.3 | Ouvrir les fichiers compressés d'un jeu Unity | ✅ Adopté (B1, ADR-148) | 15 | Les navigateurs ne savent pas lire le Brotli dans un programme. Le décodeur Rust de Dropbox en WebAssembly (≈ 100 Ko compressé), chargé seulement quand un tel fichier arrive, et démarré d’un coup (`src/brotli.ts` dit pourquoi) ; il avance par morceaux, donc un fichier piégé est arrêté à la limite (la version JavaScript, `brotli`, ne le permet pas). Licence MIT/Apache. |
| **Ruffle** 0.8.0 | Jouer un jeu Flash (`.swf`) dans Boreal | ✅ Adopté (B2, ADR-150) | 15 | Lecteur Flash écrit en Rust, en WebAssembly, sans l'ancien greffon ni ses failles. ≈ 5 Mo compressé, chargé seulement pour jouer un tel jeu. Reprend presque tout ActionScript 1 et 2, une partie d'ActionScript 3. Licence MIT/Apache. |
| **love.js** 11.4.1 | Jouer un jeu LÖVE (`.love`) dans Boreal | ✅ Adopté (B2, ADR-150) | 15 | LÖVE 11.4 en WebAssembly, dans sa version « compat » (sans `SharedArrayBuffer`). ≈ 2 Mo compressé. **Non modifié** : ses manques sont comblés par `players/love/conf.lua`. Licence MIT ; LÖVE : zlib ; contient mpg123 (LGPL 2.1), donc livré comme un fichier à part, avec toutes les licences (`licences/love.txt`). |
| **TurboWarp Scaffolding** 0.4.0 | Jouer un projet Scratch (`.sb3`, `.sb2`, `.sb`) dans Boreal | ✅ Adopté (B3, ADR-152) | 15 | Le moteur de Scratch rendu plus rapide par TurboWarp, en un seul fichier. ≈ 2,3 Mo compressé, instruments de musique compris. **Non modifié**. Licence MPL-2.0 ; contient du code de Scratch d'avant son passage à l'AGPL (BSD-3-Clause, vérifié ligne à ligne), des polices (OFL) et de petites bibliothèques (MIT), livrés avec toutes leurs licences (`licences/scratch.txt`). Ses types (`@turbowarp/types`), pris sur GitHub et inutiles ici, ne sont pas installés. À chaque nouvelle version : revoir la licence du code de Scratch qu'elle contient. |
| **esbuild** 0.25 | Fabriquer la page de la boîte | ✅ Adopté (construction seulement, 15-1) | 15 | Déjà présent, dans Vite. Il réunit le programme de la boîte en une seule page. Jamais livré. |

## Outils déjà présents, conservés

- Le cœur maison `@eco/core` (événements, versions, modules, mises à jour, questionnaire) : il fonctionne, il est testé et il ne dépend de rien. Il sera **étendu**, pas remplacé.
- Le rendu Markdown sûr et le CSS sans framework de l'interface Forge.

## Comment on évalue une technologie

1. Besoin réel identifié dans une phase approuvée.
2. Prototype isolé (branche ou dossier dédié).
3. Mesures : taille ajoutée, performance, compatibilité avec les plateformes visées, licence, maintenance du projet.
4. Décision écrite dans [DECISIONS](DECISIONS.md).
