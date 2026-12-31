# Audit de l'environnement existant

_Date : 2026-12-15 · Branche : `claude/wonderful-wozniak-u9badb` · Aucune modification de code n'a été faite pendant cet audit._

> **En clair** : on fait l'inventaire de la maison avant de commencer les travaux. Qu'est-ce qui existe ? Qu'est-ce qui est solide et réutilisable ? Qu'est-ce qui est dangereux ou manquant ?

## 1. Inventaire

### 1.1 Structure

```
/                         monorepo npm workspaces (package.json racine)
├─ packages/core          @eco/core   — noyau partagé, 2 157 lignes, 0 dépendance
├─ packages/forge         @eco/forge  — logique Forge, 2 934 lignes, dépend de @eco/core
├─ apps/forge             interface Forge (React 19 + Vite 6), 1 294 lignes
├─ apps/hope              application Hope (AI Studio d'origine), 2 282 lignes
├─ apps/boreal            vide (README)
└─ docs/                  ARCHITECTURE.md (état actuel)
```

### 1.2 Technologies présentes

| Technologie | Version | Où | Remarque |
|---|---|---|---|
| Node.js | 22.23 | outillage | ≥ 20 exigé |
| npm workspaces | 10.9 | racine | gestionnaire actuel |
| TypeScript | 5.8.3 | partout | mode strict + `noUncheckedIndexedAccess` |
| React | 19.3.1 | apps | une seule copie (dédupliquée) |
| Vite | 6.4.6 | apps | **deux copies** (racine + `apps/hope/node_modules`) |
| Vitest | 3.2.7 | tests | **vulnérable** (voir §4) |
| @google/genai | 1.52.0 | Hope | appelé directement depuis le navigateur |
| Playwright | préinstallé | vérifications manuelles | pas encore de suite e2e versionnée |

### 1.3 Outils disponibles dans l'environnement de développement (conteneur cloud)

| Outil | État | Conséquence |
|---|---|---|
| Rust / cargo 1.97 | ✅ présent | le code Rust (Tauri, runtime) peut être compilé et testé ici |
| pnpm 10.28 | ✅ présent | migration possible sans installation |
| Docker 29 | ✅ présent | utile pour tester l'isolation (runtime) |
| WebKitGTK / GTK 3 | ❌ absent | **une fenêtre Tauri ne peut pas être lancée ici** ; il faudra les installer ou tester sur votre machine |
| Xcode | ❌ (Linux) | **iOS ne peut être construit que sur un Mac** |
| SDK Android | ❌ (Java seul) | à installer pour Android |
| Ollama / llama.cpp | ❌ absent | à installer pour tester l'IA locale (plutôt sur votre machine, avec GPU) |
| Ressources | 4 cœurs, 15 Go RAM, pas de GPU | suffisant pour développer ; l'IA locale y serait lente |

### 1.4 Tests et qualité

- 34 tests unitaires (Vitest) : 23 pour le noyau, 11 pour Forge — tous verts.
- Vérification de types stricte : verte pour `packages/*` et `apps/forge`.
- `apps/hope` : **aucun test** ; une erreur de types dans `vite.config.ts` (deux copies de Vite).
- Parcours navigateur de Forge vérifié manuellement avec Playwright (aucune erreur console).

## 2. Composants réutilisables

Le socle existant couvre déjà une partie de la vision. Il est **gardé et étendu**, pas remplacé.

| Composant existant | Fichier | Réutilisé pour | Écart à combler |
|---|---|---|---|
| Registre de modules (dépendances semver, chargement à la demande, remplacement à chaud, détection de cycles) | `core/src/registry.ts` | Forge Modules | permissions, configuration, contrat, compatibilité, installation / désinstallation |
| Gestionnaire de mises à jour (canaux, épinglage, historique, instantanés, retour arrière) | `core/src/updates.ts` | Forge Evolution | préparation dans un espace séparé, tests de compatibilité, approbation, Git |
| Versionnement sémantique | `core/src/semver.ts` | Evolution, Blueprint | — |
| Bus d'événements typé | `core/src/events.ts` | Forge Core | — |
| Stockage versionné avec migrations | `core/src/storage.ts` | Core, Sync | adaptateurs IndexedDB et SQLite ; isolation par marque |
| Questionnaires et règles (données JSON) | `core/src/questionnaire.ts`, `rules.ts`, `conditions.ts` | création de Blueprint, routage IA (règles de confidentialité) | — |
| Chaîne de résolution (règles → connaissances → IA) | `core/src/resolver.ts`, `ai.ts` | Intelligence Hub (niveau déterministe) | routage local/cloud, confidentialité, coûts, agents |
| Catalogue indexé | `core/src/catalog.ts` | registre des modèles d'IA, technologies | — |
| File de tâches (priorités, annulation) | `core/src/queue.ts` | Runtime (planification) | isolation, limites de ressources |
| Détection de secrets | `forge/src/modules/security.ts` | journaux, Sync, routage IA | — |
| Modèle de projet + plan technique | `forge/src/types.ts`, `blueprint.ts` | point de départ du Blueprint | format universel, validation, version du format |
| Agents déterministes (Vision, Analyse, Architecture, Tests, Versions…) | `forge/src/modules/ai/` | base des agents Architect, Analyst, Tester, Maintainer | — |
| Interface Forge | `apps/forge` | base de Forge Web | système de design partagé, thèmes par marque |

## 3. Écarts entre l'existant et les nouvelles instructions

| Exigence | État | Gravité |
|---|---|---|
| §2 Isolation des marques (données, permissions, configuration, identité) | Partielle : espaces de stockage `eco:forge`, `eco:hope`… mais pas de permissions ni de configuration par marque ; Hope utilise ses propres clés `frigosmart_*` | Haute |
| §3 Desktop (Tauri 2 + Rust) | Absent ; l'application est uniquement web | Haute (plateforme principale) |
| §4 Code Studio / Visual Studio | Absents | Moyenne (après les fondations) |
| §5 IA hybride locale/cloud, routage, agents | Seulement une interface de fournisseur et une chaîne règles → IA | Haute |
| §7 Manifeste de module complet | Manque : permissions, configuration, contrat, documentation, tests, compatibilité ; pas d'installation ni de désinstallation | Haute |
| §8 Mises à jour préparées à part, testées, avec sauvegarde | Les mises à jour s'appliquent **immédiatement**, sans test ni approbation | Haute |
| §9 Contrôle humain, approbations, journal d'audit | **Absent** | **Critique** (condition préalable à toute IA qui modifie) |
| §10 Runtime isolé | Absent | Haute (avant d'exécuter du code généré) |
| §11 Synchronisation | Absente | Basse (plus tard) |
| §12 Blueprint universel, validé et versionné | Partiel : sortie du questionnaire, sans version de format ni validation | Haute |
| §14 pnpm, Zod, SQLite… | Non adoptés | À décider (voir TECHNOLOGIES.md) |

**Changement de positionnement à noter** : Forge était jusqu'ici conçu comme un outil **sans code**. Les nouvelles instructions ajoutent un **Code Studio** : Forge devient hybride (code + visuel), avec le no-code comme une porte d'entrée parmi d'autres. De même, Hope passe de « maison » à « bien-être + outils d'IA ». Ces changements sont repris dans `DECISIONS.md`.

## 4. Risques de sécurité

| # | Risque | Gravité | Détail | Action proposée |
|---|---|---|---|---|
| S1 | **Clé API Gemini exposée** | **Critique** | `apps/hope/vite.config.ts` injecte `GEMINI_API_KEY` dans le code envoyé au navigateur (`define: process.env.API_KEY`). Toute personne qui ouvre l'application peut la lire. | Ne jamais déployer Hope tel quel ; passer par un relais serveur ou le coffre sécurisé du desktop ; révoquer la clé si elle a déjà été publiée. |
| S2 | Vitest 3.2 vulnérable | Critique (développement uniquement) | Pollution de prototype menant à l'exécution de code (tinypool), lecture de fichiers arbitraires (@vitest/mocker). Ne touche pas les applications livrées. | Passer à Vitest 5 (changement majeur, à tester). |
| S3 | Mises à jour sans signature | Haute (futur) | Les versions de modules sont aujourd'hui embarquées ; dès qu'elles seront téléchargées, une version piégée pourrait s'installer. | Signer les paquets de modules et vérifier la signature avant l'installation. |
| S4 | Pas de contrôle des permissions ni de journal | Haute | Une future IA « Developer » pourrait modifier des fichiers sans approbation. | Forge Control **avant** toute IA qui agit. |
| S5 | Ressources externes dans Hope | Moyenne | Tailwind CDN (non prévu pour la production), esm.sh, Font Awesome, Google Fonts, DiceBear, transparenttextures.com : dépendance réseau, suivi possible, aucune vérification d'intégrité. | Intégrer ces ressources localement. |
| S6 | Données dans localStorage | Moyenne | Non chiffrées, limitées à environ 5 Mo, lisibles par tout script de la page ; les instantanés de projets peuvent saturer ce quota. | IndexedDB sur le web, SQLite sur desktop/mobile ; chiffrement des données sensibles. |
| S7 | Modèles « preview » | Basse | `gemini-3-flash-preview` peut disparaître ou changer. | Passer par le routeur et le registre de modèles. |

## 5. Besoins multiplateformes

| Capacité | Web | Desktop (Tauri) | Android | iOS |
|---|---|---|---|---|
| Système de fichiers du projet | limité (File System Access, OPFS selon le navigateur) | complet (Rust) | limité (bac à sable) | limité (bac à sable) |
| Lancer des processus (compilateurs, Git, tests) | ❌ | ✅ | ❌ (en pratique) | ❌ |
| IA locale (Ollama, llama.cpp) | via `localhost` si l'utilisateur l'a installée | ✅ | modèles très petits seulement | modèles très petits seulement |
| Coffre à secrets | ❌ (pas de stockage sûr dans le navigateur) | trousseau du système (Rust) | Keystore (via plugin) | Keychain (via plugin) |
| SQLite | WASM + OPFS | natif | natif | natif |
| WebGPU | selon le navigateur | **selon la WebView** (WebView2, WKWebView, WebKitGTK n'ont pas les mêmes capacités) | selon la WebView | selon la WebView |
| Éditeur de code (CodeMirror 6) | ✅ | ✅ | ✅ | ✅ |

**Conséquence** : chaque capacité est une **interface** (fichiers, processus, secrets, IA, base de données) avec un **adaptateur par plateforme**. Le noyau interroge les capacités disponibles au lieu de supposer celles du desktop.

## 6. Besoins en ressources (ordres de grandeur, à mesurer)

| Élément | Estimation | Note |
|---|---|---|
| Forge Web actuel | ~84 Ko gzip au démarrage (surtout React) + modules de 1 à 5 Ko gzip chargés à la demande | mesuré au build |
| Application Tauri | quelques Mo installée | utilise la WebView du système |
| Éditeur de code | ~1 Mo (non compressé) | chargé uniquement à l'ouverture du Code Studio |
| IA locale — petit modèle (~3 milliards de paramètres, quantifié) | ~2 à 3 Go de mémoire | acceptable sur la plupart des ordinateurs récents |
| IA locale — modèle moyen (~7–8 milliards, quantifié 4 bits) | ~5 à 6 Go de mémoire | confortable avec GPU |
| Synchronisation | négligeable au repos | aucun processus permanent : à la demande ou par événement |

Ces chiffres seront **mesurés** avant toute optimisation (règle §13).

## 7. Conclusion

- Le socle TypeScript existant est **sain, testé et réutilisable** : registre de modules, mises à jour, événements, stockage, règles.
- Trois manques bloquent la suite et doivent passer **avant** les fonctionnalités visibles : **Forge Control** (permissions et approbations), **contrats de modules complets**, **Blueprint v1**.
- Une faille critique existe dans Hope (S1). Elle doit être corrigée avant toute publication de Hope.
- L'architecture proposée est décrite dans `ARCHITECTURE.md` ; les décisions qui demandent votre accord sont listées dans `DECISIONS.md`.

## 8. Suivi après la phase 1

| Constat de l'audit | Suite donnée |
|---|---|
| S1 · clé Gemini dans le code client | ✅ Corrigée : relais serveur. Vérifié en compilant le code avec une fausse clé, qui apparaît avant la correction et plus après. Historique Git, branches distantes, publications et déploiements analysés : aucune clé n'a jamais été versionnée. |
| S2 · failles de Vitest | ✅ Vitest 5.1.2, 0 faille |
| Deux copies de Vite, erreur de typage dans Hope | ✅ Disparue avec pnpm (une seule version) |
| Dépendance non déclarée (`@types/node` à la racine) | ✅ Déclarée (détectée par pnpm) |
| `index.html` de Hope ne charge pas `index.tsx` | ⏸️ Inchangé (dépend d'AI Studio) : à traiter lors de la migration de Hope |
| S3 à S7 | ⏸️ Planifiés dans [SECURITY](SECURITY.md) §11 |
