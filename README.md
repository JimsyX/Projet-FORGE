# Écosystème Forge · Hope · BoréalFX

L'ensemble s'appelle **Prisme** (carte courte : [PRISME_ECOSYSTEM.md](PRISME_ECOSYSTEM.md)). Trois applications, **un seul cerveau** :

| Application | Rôle | État |
|---|---|---|
| **Forge** (`apps/forge-web`, `apps/forge-desktop`) | Outils de création : musique, vidéo, 3D, jeux, moteurs graphiques, applications, sites, publication | En construction : socle complet, 17 modules, Control, Blueprint, Evolution ; web et ordinateur (Tauri 2) |
| **Hope** (`brands/hope`) | Bien-être et maison (inventaire, recettes, ménage gamifié) | Application existante, à brancher sur le cerveau ; sur Android : calendrier, tâches et épicerie |
| **BoréalFX** (`engine`, `brands/boreal`) | Le moteur graphique, et la ludothèque où l'on joue | En place : le moteur, dans Forge ; la **ludothèque** (web et Android) des jeux de Forge, et des jeux web, Flash, LÖVE et Scratch ; hors ligne, partie gardée |

Le cerveau, `@eco/core` (`core/`), contient tout ce qui sert aux trois : modules versionnés, mises à jour avec retour arrière, événements, stockage, questionnaires, règles et IA de dernier recours.

## Démarrer

Prérequis : Node.js 22.12 ou plus et pnpm 10 (`corepack enable` l'active automatiquement).

```bash
pnpm install
pnpm dev:forge     # Forge sur http://localhost:3001
pnpm test          # tous les tests : chaque paquet, l'intégration entre phases, les marques
pnpm test:e2e      # parcours complet de Forge dans un navigateur (Playwright)
pnpm typecheck
pnpm build:forge   # version de production (apps/forge-web/dist)
pnpm dev:desktop   # Forge pour ordinateur (Tauri 2 ; prérequis : apps/forge-desktop/README.md)
pnpm test:desktop  # tests du backend Rust
```

IA locale (facultative, hors ligne) : installe [Ollama](https://ollama.com/download) et ouvre-le. La page Forge AI le
détecte et propose un modèle, avec sa taille et sa licence ; rien n'est téléchargé sans accord. L'IA distante est
éteinte au départ. Sur Android, l'IA est dans l'application : seul son modèle se télécharge (2,5 Go). Sans moteur, tout fonctionne quand même : règles et connaissances d'abord, l'IA n'est qu'un
dernier recours.

Hope : `pnpm dev:hope`. La clé `GEMINI_API_KEY` se place dans `brands/hope/apps/hope-home/.env.local` ; elle reste côté serveur (relais) et n'est jamais envoyée au navigateur.

## Organisation

```
core/                        @eco/core  — le cerveau commun (aucune dépendance)
packages/
  forge-domain/              @eco/forge — modules et logique de Forge (sans interface)
  contracts/                 @eco/contracts — contrats validés (Zod) : manifestes, permissions, Blueprint
  control/                   @eco/control — Forge Control : permissions, approbations, journal
  blueprint/                 @eco/blueprint — validation des Blueprints (structure, cohérence, code)
  evolution/                 @eco/evolution — préparer, vérifier, intégrer, revenir en arrière
  lab/                       @eco/lab — Forge Lab : éprouver une amélioration de Forge, .patch vérifiable (Core)
studio/
  code/                      @eco/code-studio — Code Studio : brouillon, recherche, propositions vers Evolution
  visual/                    @eco/visual-studio — Visual Studio : le Blueprint en graphe, modifiable, vérifié contre le code
runtime/
  host/                      @eco/runtime — Runtime : exécution isolée (QuickJS/WebAssembly dans un worker), limites, journal
sync/                        @eco/sync — Sync : paquets chiffrés entre appareils, conflits tranchés par l'humain, annulation
intelligence/
  hub/                       @eco/ai-hub — Intelligence Hub : confidentialité, politique, routage (local d'abord)
  providers/                 @eco/ai-providers — moteurs : Ollama, llama.cpp, compatibles OpenAI
  chat/                      @eco/ai-chat — la conversation de Forge AI, gardée sur l'appareil
  agents/                    @eco/ai-agents — agents Analyste et Architecte (les 4 autres sont déclarés)
apps/
  forge-web/                 interface web de Forge (React + Vite)
  forge-desktop/             Forge pour ordinateur et Android (Tauri 2 + Rust : SQLite, coffre-fort, Control)
  prisme-android/            Prisme, Shield et Hope pour Android (Java, sans bibliothèque)
  prisme-ubuntu/             Prisme, Shield et Hope pour Ubuntu (un petit programme Rust, trois paquets)
brands/
  hope/apps/hope-home/       application Hope (maison et bien-être), données dans l'espace HOPE
  boreal/apps/boreal-home/   BoréalFX · Ludothèque (jeux de Forge, web, Flash, LÖVE, Scratch)
tests/e2e/                   tests de bout en bout (Playwright : Forge, Hope, ludothèque BoréalFX)
tests/brands/                tests d'isolation des marques
tests/integration/           tests entre phases (un « appareil » Forge complet, branché comme l'application)
tests/zones/                 zones appliquées au dépôt (le coffre ne dépend d'aucune pièce ouverte), garde lancée pour de vrai
.github/workflows/           vérifications automatiques (ci.yml), APK Android (android.yml), garde du noyau (core-guard.yml)
forge.zones.json             zones de Forge : Builder, Core ouvert et coffre (voir docs/DOGFOODING.md)
modules/                     futurs modules créés avec Forge Builder
docs/                        audit, architecture, feuille de route, décisions…
```

Les noms des paquets (`@eco/*`) n'ont pas changé : seuls les dossiers ont été déplacés.
La structure cible complète est décrite dans [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) ;
les dossiers des systèmes à venir (`sync/`…)
seront créés à leur phase de la [feuille de route](docs/ROADMAP.md).
