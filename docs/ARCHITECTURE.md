# Architecture de Forge

> **Un seul nom** (ADR-172, 28/12/2026) : **BoréalFX** est le moteur graphique, et « BoréalFX · Ludothèque » l'application
> où l'on joue. Plus ancien, « Boreal » désigne ici cette ludothèque. Dans le code, `boreal` reste son identifiant.

_Statut : **approuvée** (décisions dans [DECISIONS](DECISIONS.md)) · Version du document : 0.3 · Voir aussi : [AUDIT](AUDIT.md), [DECISIONS](DECISIONS.md), [ROADMAP](ROADMAP.md)_

> **En clair** : Forge est construit comme une ville. Le **noyau** est le réseau électrique et routier : il ne sait rien des bâtiments, mais tout le monde s'y branche. Les **modules** sont les bâtiments : on peut en ajouter, en rénover ou en démolir sans refaire les routes. **Forge Control** est la mairie : aucun gros chantier ne commence sans permis.

## 1. Principes

1. **Un noyau indépendant.** `core` ne connaît ni l'interface graphique, ni React, ni un fournisseur d'IA, ni une plateforme.
2. **Tout passe par des contrats.** Chaque système expose une interface TypeScript (et, côté Rust, un trait). On peut changer l'implémentation sans toucher aux utilisateurs du contrat.
3. **Capacités plutôt que suppositions.** Le code demande « ai-je le droit et la possibilité de lancer un processus ? » au lieu de supposer qu'il est sur desktop.
4. **L'humain décide.** L'IA propose dans un espace temporaire ; rien n'atteint une version stable sans approbation (voir [SECURITY](SECURITY.md)).
5. **Les permissions sont vérifiées au plus bas niveau** : dans le backend (Rust sur desktop, serveur sur le web), jamais seulement dans l'interface.
6. **Déterministe d'abord.** Règles et calculs avant l'IA, local avant cloud quand la confidentialité l'exige.
7. **Mesurer avant d'optimiser**, et ne rien charger qui ne sert pas encore.
8. **Forge ne modifie jamais son propre coffre.** Forge Builder et le Core ouvert peuvent être améliorés par Forge, éprouvés par Forge Lab et approuvés par l'humain ; le coffre (permissions, clés, mises à jour, confidentialité, isolation, dépendances, et le moteur du Lab) n'évolue que par la voie de développement habituelle. Carte : `forge.zones.json` ; détail : [DOGFOODING](DOGFOODING.md).

## 2. Vue d'ensemble

```mermaid
flowchart TB
  subgraph Apps["Applications (coquilles)"]
    FW[Forge Web]
    FD[Forge Desktop · Tauri 2]
    FM[Forge Mobile · Tauri 2]
    HOPE[Produits HOPE]
    BOREAL[Produits BOREAL]
  end

  subgraph Studio["Studios (interfaces de création)"]
    CS[Code Studio]
    VS[Visual Studio]
  end

  subgraph Services["Systèmes Forge"]
    CTRL[Forge Control<br/>permissions · approbations · journal]
    EVO[Forge Evolution<br/>versions · migrations · retours arrière]
    AI[Intelligence Hub<br/>routage · fournisseurs · agents]
    RT[Forge Runtime<br/>exécution isolée]
    SYNC[Forge Sync]
    BP[Forge Blueprint<br/>format · validation]
  end

  subgraph Core["Forge Core (sans interface, sans IA)"]
    K[Noyau · configuration · événements]
    MOD[Registre de modules]
    CTR[Contrats]
    PRJ[Projets & espaces de travail]
  end

  subgraph Platform["Adaptateurs de plateforme"]
    FS[Fichiers]
    PROC[Processus]
    SEC[Secrets]
    DB[(Base : SQLite / IndexedDB)]
    NET[Réseau]
  end

  Apps --> Studio --> Services --> Core
  Apps --> Services
  Services --> Platform
  Core --> Platform
  AI -. toute action passe par .-> CTRL
  RT -. toute action passe par .-> CTRL
  EVO -. toute intégration passe par .-> CTRL
```

**Règle de dépendance** : une flèche va toujours vers le bas. `core` ne dépend de rien ; un système ne dépend jamais d'une application ; deux marques ne dépendent jamais l'une de l'autre.

## 3. Structure des dossiers proposée

```
forge/                         (racine du monorepo)
├─ apps/                       Coquilles : assemblent les systèmes, aucune logique métier
│  ├─ forge-web/               ← apps/forge actuel (renommé)
│  ├─ forge-desktop/           Tauri 2 : réutilise forge-web + src-tauri/ (Rust) ✅
│  ├─ ludotheque/              ✅ @eco/ludotheque : ajouter un jeu, y jouer, garder les parties ; le même code dans l'onglet de Forge et dans l'application BoréalFX
│  └─ (mobile)                 ✅ Android : même projet que forge-desktop (src-tauri/gen/android) ; iOS préparé, à construire sur un Mac
├─ core/                       @eco/core : noyau, événements, registre de modules, configuration
├─ packages/                   Briques partagées
│  ├─ contracts/               Types + schémas Zod de tous les contrats (manifestes, Blueprint, permissions…)
│  ├─ blueprint/               Format Blueprint : validation, migrations, cohérence avec le code
│  ├─ control/                 Permissions, approbations, journal d'audit
│  ├─ evolution/               Versions, staging, tests de compatibilité, retours arrière (Git)
│  ├─ storage/                 Adaptateurs : mémoire, IndexedDB, SQLite
│  ├─ ui/                      Système de design neutre, thèmes par marque
│  ├─ engine/                  ✅ @eco/engine : façade TypeScript du moteur (chargement, boucle, erreurs)
│  ├─ web-app/                 ✅ @eco/web-app : projets web (.zip construit) dans une boîte fermée, pour Forge et Boreal (15-1), et publiés en applications (15-2) ; jeux Flash, LÖVE (B2) et Scratch (B3) dans Boreal, avec des touches à l'écran au téléphone (B4)
│  ├─ site/                    ✅ @eco/site : un site sans coder (pages, menu, blocs, galerie, thèmes, lien partagé), sans dépendance (15-3)
│  └─ forge-domain/            ← packages/forge actuel : questionnaire, catalogues, planificateurs
├─ intelligence/               Intelligence Hub
│  ├─ hub/                     Routeur, politique, classification de confidentialité
│  ├─ providers/               ollama/, llamacpp/, openai-compatible/, anthropic/, gemini/
│  └─ agents/                  Architect, Developer, Analyst, Tester, Optimizer, Maintainer
├─ studio/
│  ├─ code/                    ✅ Code Studio (@eco/code-studio : brouillon, arborescence, recherche, propositions)
│  └─ visual/                  ✅ Visual Studio (@eco/visual-studio : graphe ↔ Blueprint, validateur)
├─ runtime/
│  ├─ host/                    ✅ Runtime (@eco/runtime : moteur isolé QuickJS/WebAssembly dans un worker, limites, journal)
│  └─ crates/forge-runtime/    Exécution isolée côté Rust (desktop) — reportée (voir §4.5)
├─ engine/                     ✅ Moteur graphique en Rust (engine-core, engine-render, engine-scene/ECS, engine-web → WebAssembly), voir ENGINE.md
├─ sync/                       ✅ Sync (@eco/sync : paquets, horloges de version, plan, conflits, fusion d'historiques, sauvegarde)
├─ brands/
│  ├─ hope/                    ✅ HOPE : apps/hope-home (données dans l'espace eco:hope, aucune ressource externe)
│  └─ boreal/                  ✅ BOREAL : apps/boreal-home (ludothèque des jeux créés avec Forge)
├─ projects/
│  └─ templates/               Modèles de projets (les projets des utilisateurs vivent HORS du dépôt)
├─ tests/
│  ├─ e2e/                     Playwright (Forge, Hope, Boreal)
│  ├─ brands/                  ✅ Tests d'isolation des marques (données, permissions, synchronisation)
│  └─ compat/                  Tests de compatibilité entre versions de modules
└─ docs/
```

**Migration depuis l'existant** : faite (décision P-02). Uniquement des déplacements (`git mv`), aucune ligne de code modifiée, historique conservé. Les noms de paquets `@eco/*` sont **conservés** pour préserver les imports. Les dossiers des systèmes à venir sont créés à leur phase.

## 4. Les systèmes et leurs contrats

Les contrats ci-dessous sont la **cible**. Ils seront écrits dans `packages/contracts` avec des schémas Zod pour valider les données qui entrent dans le système (fichiers, réseau, IA).

### 4.1 Forge Core

Rôle : initialisation, configuration, événements, projets, registre de modules, services partagés. **Existe déjà en partie** (`packages/core`).

```ts
interface Kernel {
  readonly context: ExecutionContext;            // marque, espace de travail, plateforme, capacités
  readonly bus: EventBus<CoreEvents>;
  readonly modules: ModuleRegistry;
  readonly config: ConfigStore;                  // configuration par niveau (voir §5)
  service<T>(id: ServiceId): T;                  // services fournis par les adaptateurs de plateforme
  start(): Promise<void>;
  stop(): Promise<void>;
}

interface ExecutionContext {
  brand: BrandId;                                // 'forge' | 'hope' | 'boreal'
  workspaceId: string;
  platform: 'web' | 'windows' | 'macos' | 'linux' | 'android' | 'ios';
  capabilities: ReadonlySet<Capability>;         // ce que la plateforme sait faire
}

type Capability =
  | 'fs.project' | 'fs.any' | 'process.spawn' | 'git' | 'secrets.secure'
  | 'db.sqlite' | 'ai.local' | 'net' | 'gpu.webgpu';
```

### 4.2 Forge Modules

Rôle : modules indépendants, installables, désinstallables, mis à jour séparément. **Existe en partie** (`core/src/registry.ts`). Il manque les champs marqués ★.

```ts
interface ModuleManifest {
  manifestVersion: 2;            // ★ version du format (la v1 actuelle migre automatiquement)
  id: string;                    // « forge.studio.code », unique et stable
  name: string;
  version: string;               // semver
  description: string;
  dependencies: Record<string, string>;    // id → plage semver ; cycles refusés
  permissions: PermissionRequest[];        // ★ ce que le module demande (voir SECURITY)
  config: { schema: JsonSchema; defaults: unknown };   // ★ configuration validée
  contract: { provides: string[]; consumes: string[] };// ★ services fournis et utilisés
  docs: string;                            // ★ chemin de la documentation
  tests: string[];                         // ★ suites à exécuter avant installation/mise à jour
  compatibility: {                         // ★
    core: string;                          // plage du noyau supportée
    platforms: Platform[];
    brands?: BrandId[];                    // absent = toutes
  };
  signature?: string;                      // ★ obligatoire pour un module téléchargé
}

interface ModuleLifecycle {
  install(pkg: ModulePackage): Promise<ApprovalRequest>;  // préparé, puis soumis à approbation
  uninstall(id: string): Promise<ApprovalRequest>;        // vérifie qu'aucun module n'en dépend
  activate(id: string): Promise<void>;
  deactivate(id: string): Promise<void>;
}
```

### 4.3 Forge Evolution

Rôle : versions, comparaisons, migrations, tests de compatibilité, sauvegardes, retours arrière, historique. **Existe** (phase 4) : `packages/evolution` (`@eco/evolution`). Les mises à jour de modules (`core/src/updates.ts`) passent, elles, par la porte de Control depuis la phase 2.

Cycle cible d'un changement (module, outil ou projet) :

```mermaid
sequenceDiagram
  participant U as Utilisateur
  participant E as Evolution
  participant S as Espace de travail isolé
  participant T as Tests
  participant C as Control
  U->>E: proposer la mise à jour X → 2.0
  E->>S: créer un espace séparé (branche Git / copie)
  E->>S: appliquer + migrations
  E->>T: tests du module + tests de compatibilité
  T-->>E: rapport
  E->>C: demande d'approbation (diff, rapport, risques)
  C->>U: présenter
  U-->>C: approuve
  C->>E: autorisé (jeton à usage unique)
  E->>E: sauvegarde → intégration → historique
  Note over E: retour arrière possible à tout moment
```

```ts
// packages/evolution/src/evolution.ts (simplifié)
class Evolution {
  constructor(o: { repo: Repository; gate: Gate; target: string; checks?: Check[] });
  prepare(i: { title; author; changes: Record<path, string | null> }): Promise<StagedChange>; // branche staging/…, jamais main
  verify(c: StagedChange): Promise<VerificationReport>; // diff + contrôles + permissions nécessaires
  integrate(c: StagedChange): Promise<CommitInfo>;      // re-vérifie, refuse si main a bougé, autorise (Control), sauvegarde, intègre
  discard(c: StagedChange): Promise<void>;
  rollback(author: string, to?: string): Promise<CommitInfo>; // nouvelle version ; « data.migrate » ; sauvegarde
  history(limit?: number): Promise<CommitInfo[]>;
}
interface Repository { resolve; readTree; commit; setRef(name, commit, expected); refs; log; info } // MemoryRepository | GitRepository
```

- **Permissions** : toute intégration demande `project.edit` ; s'y ajoutent `fs.delete` (fichier supprimé), `deps.install` (`package.json`, `Cargo.toml`, verrous), `data.migrate` (migrations). Une seule réponse négative annule tout.
- **Contrôles fournis** : Blueprint valide (niveaux 1 et 2), compatibilité (identité et marque inchangées, version en hausse, retrait de fonctionnalité ⇒ version incompatible), modules installés suffisants. D'autres contrôles (tests du projet, phase 6) s'ajoutent sans changer le cycle.
- **Aucun écrasement silencieux** : chaque déplacement de référence est conditionnel (`expected`). Si la version stable a changé depuis la préparation, l'intégration est refusée (`ConflictError`).
- **Intégrité** : en base, chaque commit est adressé par son empreinte SHA-256, vérifiée à la lecture ; avec Git, c'est Git lui-même.
- **Sauvegardes** : `backup/<date>-<commit>-<aléa>` avant chaque intégration et chaque retour arrière.

Git est la fondation sur desktop (un dépôt par projet, une branche par changement préparé) : `GitRepository` (`@eco/evolution/git`). Sur le web, un historique équivalent est stocké en base : `MemoryRepository`. Voir [DECISIONS](DECISIONS.md), P-08.

### 4.4 Forge Control

Rôle : permissions, approbations, journal d'audit. **Existe** (phase 2) : `packages/control` (`@eco/control`), contrats dans `packages/contracts/src/control.ts`. Le cœur reçoit une porte (`Gate`, `core/src/gate.ts`) sans dépendre de Control. Sur desktop, la décision est prise par le backend Rust (`apps/forge-desktop/src-tauri/src/control.rs`, phase 5) et chaque demande s'affiche dans une fenêtre du système.

```ts
type PermissionKind =
  | 'project.edit'       // modification ordinaire
  | 'deps.install'       // installation de dépendances
  | 'fs.delete'          // suppression de fichiers
  | 'data.migrate'       // migrations
  | 'system.exec'        // opérations système (processus, réseau sortant)
  | 'deploy'             // déploiement / publication
  | 'ai.cloud.sensitive';// envoi de données confidentielles à une IA distante

interface PermissionRequest { kind: PermissionKind; scope: Scope; reason: string; }
interface Scope { brand: BrandId; workspaceId?: string; projectId?: string; paths?: string[]; }

interface Control {
  check(actor: Actor, req: PermissionRequest): Decision;            // 'allow' | 'ask' | 'deny'
  request(actor: Actor, req: PermissionRequest, evidence: Evidence): Promise<ApprovalRequest>;
  decide(id: string, by: HumanUser, verdict: 'approve' | 'reject', note?: string): Promise<ApprovalGrant | null>;
  audit(event: AuditEvent): void;                                   // ajout seul, jamais modifié
}

type Actor = { kind: 'human'; userId: string } | { kind: 'agent'; role: AgentRole; sessionId: string }
           | { kind: 'module'; moduleId: string };
```

Une `ApprovalGrant` est **à usage unique**, limitée à une action et à une portée, et expire. Le backend la vérifie, quel que soit l'appelant.

### 4.5 Forge Runtime

Rôle : exécuter le code d'un projet de façon contrôlée. **Existe** (phase 9) : `runtime/host` (`@eco/runtime`).

```ts
class Runtime {
  prepare(request: RunRequest): Job;              // vérifie sans rien lancer : le travail exact qui serait exécuté
  run(request: RunRequest): Promise<RunHandle>;   // autorisation (Control, system.exec) puis lancement
  journal(): Promise<JournalEntry[]>;             // ce qui s'est passé, jamais le code ni la sortie
}
interface RunRequest {
  projectId: string;
  kind: 'script' | 'tests';                       // 'process', 'wasm', 'preview' : refusés pour l'instant
  entries: string[];
  files: Record<string, string>;                  // le brouillon ; une copie, jamais modifiée
  limits?: { wallMs?: number; memoryMb?: number; outputKb?: number };
  network?: 'none';                               // 'allowlist' : refusé
  fs?: 'none' | 'project-readonly';               // 'project-rw' : refusé
}
interface RunHandle { id: string; logs: LogLine[]; tests: TestResult[]; stop(): void; result: Promise<RunResult>; subscribe(l): () => void; }
```

**Ce qui est en place.**
- **Isolation** : le code tourne dans **QuickJS compilé en WebAssembly**, à l'intérieur d'un **worker dédié** créé pour une seule exécution puis détruit. Le moteur ne contient que le langage, `console` et le module de tests : ni `fetch`, ni `XMLHttpRequest`, ni `WebSocket`, ni stockage, ni DOM, ni minuteries, ni processus, ni accès à Tauri. Même chemin sur le web et sur ordinateur.
- **Imports** : seulement les fichiers fournis, résolus à l'intérieur du projet. Refusés : adresses (`https:`, `data:`…), modules du système (`node:fs`…), paquets externes, chemins absolus ou qui sortent du projet.
- **Limites** : temps (5 s par défaut, 60 s au plus), mémoire (64 Mo, 256 Mo au plus), sortie (256 Ko, 2 Mo au plus), pile (512 Ko). Le moteur s'interrompt lui-même ; si ce n'est pas assez, l'hôte **détruit le worker** 1,5 s plus tard. « Arrêter » détruit le worker immédiatement.
- **Autorisation** : chaque exécution demande `system.exec` à Forge Control, avec les fichiers, l'isolation et les limites dans la demande (fenêtre native sur ordinateur). Un refus n'exécute rien.
- **Tests** : `describe`, `it`/`test`, `expect` (avec `not`, `resolves`, `rejects`), `beforeEach`/`afterEach`, `skip`, importables depuis `vitest`. Les fichiers exécutés sont ceux des suites « unit » du Blueprint, sinon les `*.test.*`/`*.spec.*`.
- **TypeScript** : les types sont retirés par `sucrase` avant exécution (transformation seulement, rien n'est exécuté à ce moment).
- **Journal** : les 100 dernières exécutions (projet, fichiers, statut, durée, nombre de tests réussis/échoués), sans code ni sortie.
- **Interface** : onglet « ▶ Exécuter » du Code Studio (lancer les tests, exécuter le fichier ouvert, journal en direct, résultats, arrêt, historique).

**Niveaux d'isolation (cible) et ce qui est reporté.** Worker + WebAssembly (✅ toutes plateformes) → processus enfant restreint piloté par Rust (desktop, `kind: 'process'`) → conteneur (option avancée). Le processus natif est **reporté** : sans confinement du système (seccomp/landlock sous Linux, App Sandbox sous macOS, AppContainer sous Windows), il serait moins sûr que le moteur WebAssembly actuel (ADR-049). Le code exécuté n'a **jamais** lieu dans la page ni dans le processus principal.

### 4.6 Forge Sync

Rôle : travailler sur plusieurs appareils sans jamais perdre une modification. **Existe** (phase 10) : `sync/` (`@eco/sync`), contrats dans `packages/contracts/src/sync.ts`.

```ts
class SyncEngine {
  preview(): Promise<ExportPreview>;                         // ce qui partirait, ce qui est exclu et pourquoi
  exportPackage(o: { includeConfidential?; password?; save? }): Promise<{ text; filename; count; saved }>;
  readPackage(text: string, password?: string): Promise<SyncPackage>;   // déchiffre, valide, vérifie ; ne modifie rien
  plan(pkg: SyncPackage): Promise<SyncPlan>;                 // ce qui changerait, sans rien faire
  apply(plan: SyncPlan, choices: Record<string, 'local' | 'remote'>): Promise<SyncReport>;
  undoLast(): Promise<SyncReport>;                           // remet ce que la dernière synchronisation a remplacé
}
interface SyncItem { id: `${'project' | 'history' | 'draft'}:${string}`; kind; label; hash; clock: VersionClock; sensitivity: 'public' | 'internal' | 'confidential'; content; }
interface SyncSource { kind; list(); validate(id, content); write(id, content); merge?(id, local, remote, stamp); }
```

**Ce qui est en place.**
- **Pas de serveur** : un appareil crée un **paquet** (fichier JSON), l'utilisateur le transporte (clé USB, dossier partagé, e-mail) et l'ouvre sur l'autre appareil. Un serveur pourra plus tard transporter les mêmes paquets sans changer le moteur (ADR-054).
- **Ce qui voyage** (Forge) : les projets, leurs historiques d'Evolution et les brouillons du Code Studio, déclarés comme « sources » par l'application (`apps/forge-web/src/sync.ts`). Chaque source valide ce qu'elle reçoit avant toute écriture.
- **Ce qui ne voyage jamais** : réglages et journal de Forge Control, politique de l'IA, journaux d'exécution, clés et secrets. Un élément dont le contenu ressemble à un secret est exclu (et refusé à la réception) ; un élément de sensibilité `secret` ne quitte jamais l'appareil ; un élément `confidential` n'est mis dans le paquet qu'avec l'accord de Forge Control.
- **Horloges de version** : chaque appareil a un compteur par élément. Comparer deux horloges dit si l'une contient l'autre (rien à décider) ou si elles sont **concurrentes** (modifié des deux côtés : conflit).
- **Plan** : pour chaque élément, `receive`, `merge`, `conflict`, `same`, `local-newer`, `local-only`, `deleted-here` ou `refused`, avec la raison. Rien n'est modifié avant « Appliquer ».
- **Application** : refusée s'il reste un conflit sans choix, ou si quelque chose a changé sur l'appareil depuis le plan ; une approbation `data.migrate` ; puis **sauvegarde** de tout ce qui sera remplacé (3 dernières), écriture, mise à jour des horloges. « Garder la version de cet appareil » fait avancer son horloge : le choix repartira vers l'autre appareil.
- **Historiques d'Evolution** : fusionnés sans perte (union des versions, chaque version vérifiée par son empreinte). Si la version stable a avancé des deux côtés, l'humain choisit laquelle reste stable ; l'autre est conservée sous une référence `backup/sync-…`.
- **Annulation** : « Annuler la dernière synchronisation » remet ce qui a été remplacé (ce qui a été reçu en plus reste).
- **Chiffrement** : AES-256-GCM, clé dérivée du mot de passe (PBKDF2-SHA-256, 600 000 itérations), 8 caractères au moins ; le mot de passe n'est enregistré nulle part.
- **Contrôles à la réception** : format, marque, empreinte de chaque élément, paquet venant du même appareil refusé, taille bornée (5 000 éléments).
- **Suppressions** : elles ne se propagent pas. Un élément supprimé ici n'est pas recréé (« supprimé ici ») ; s'il a été modifié entre-temps sur l'autre appareil, c'est un conflit que l'humain tranche.
- **Interface** : page « Synchronisation » (cet appareil, envoyer, recevoir avec plan et choix, historique et annulation).

### 4.7 Forge Blueprint

Rôle : description universelle d'un projet, lisible par l'humain et par l'IA, validée et versionnée. Spécification complète : [BLUEPRINT_SPEC](BLUEPRINT_SPEC.md). **Existe** (phase 3) : schéma dans `packages/contracts`, validation en trois niveaux dans `packages/blueprint`. Le dépôt a son propre `forge.blueprint.json`, vérifié contre le code à chaque exécution des tests. Depuis la phase 4, chaque modification du Blueprint d'un projet passe par Evolution (§4.3).

### 4.8 Intelligence Hub

Rôle : IA hybride locale/cloud, routage, agents. Spécification : [AI_ARCHITECTURE](AI_ARCHITECTURE.md). **Existe** (phase 6) :

- `intelligence/hub` (`@eco/ai-hub`) : classe la sensibilité de chaque demande (secret → jamais envoyé ; données personnelles → confidentiel), applique la politique (marque + projet), choisit le modèle (local d'abord), demande `ai.cloud.sensitive` à Forge Control avant tout envoi vers l'extérieur qui n'est pas public (IA distante éteinte au départ, ADR-169), se replie seulement sur des modèles permis, journalise sans contenu. Branché comme dernier niveau de la chaîne « IA en dernier recours » du cœur.
- `intelligence/chat` (`@eco/ai-chat`) : la conversation de Forge AI, gardée sur l'appareil ; réponse au fil de l'eau, arrêt, mémoire bornée, réponse sans IA quand Forge est sûr du sujet.
- `intelligence/conductor` (`@eco/ai-conductor`) : le chef d'orchestre de l'IA ; une demande devient un plan, exécuté seulement après accord, noté et annulable.
- `intelligence/providers` (`@eco/ai-providers`) : Ollama, llama.cpp, tout serveur compatible OpenAI. Un moteur « local » doit être sur cette machine ; une IA distante n'est utilisable que par un transport backend.
- `intelligence/agents` (`@eco/ai-agents`) : rôles (instructions, outils, permissions maximales). L'Analyste lit ; l'Architecte **prépare** des propositions dans Evolution, n'intègre jamais.
- Desktop : le backend Rust (`src-tauri/src/ai.rs`) est le seul chemin vers les moteurs : adresses locales et chemins imposés, clé ajoutée par le backend, contenu reclassé côté Rust (la page ne peut pas déclarer « public » un texte qui contient un e-mail).

### 4.9 Studios

| Studio | Rôle | Technologie évaluée | Contrat partagé |
|---|---|---|---|
| Code Studio | édition, fichiers, recherche, débogage, analyse, dépendances | ✅ CodeMirror 6, partout le même | lit la version stable d'Evolution, écrit un **brouillon**, propose via Evolution ; l'intégration passe par Control |
| Visual Studio | composants, connexions de modules, graphe nodal, architecture, interfaces | ✅ React Flow (`@xyflow/react`) | lit et écrit le **Blueprint** du même brouillon que le Code Studio |

Les deux studios manipulent le **même projet** : le Visual Studio modifie le Blueprint, qui reste synchronisé avec les fichiers grâce aux règles de cohérence de `BLUEPRINT_SPEC`.

**Code Studio en place (phase 7).**
- `studio/code` (`@eco/code-studio`) ne dépend d'aucune interface : `CodeWorkspace` garde un brouillon (fichiers modifiés, ajoutés, supprimés) dans un stockage versionné, au-dessus de la version stable d'Evolution. Fermer Forge ne perd rien.
- Le brouillon ne touche **jamais** la version stable : « Proposer » prépare une proposition dans Evolution (mêmes contrôles qu'une proposition d'agent), puis l'intégration se fait dans l'onglet Blueprint, avec Control (supprimer un fichier demande une approbation).
- Si la version stable a changé entre-temps, les fichiers concernés sont signalés en **conflit** : rien n'est écrasé, l'humain choisit « garder ma version » ou « prendre la version stable ».
- Chemins sûrs uniquement (relatifs, sans `..`, ni `.git`, `node_modules`, `.forge`), 1 Mo par fichier, 2 000 fichiers.
- L'éditeur (`apps/forge-web/src/editor`) est CodeMirror 6, le même sur ordinateur, dans le navigateur et sur téléphone (ADR-178), chargé seulement à l'ouverture de l'onglet Code. Les fautes de syntaxe viennent d'un vrai analyseur (`syntax.ts`) ; rien n'est exécuté.
- **Dans un navigateur**, Forge s'ouvre sans connexion (`src/offline`, ADR-179) : un « service worker » garde ses fichiers. L'accueil vient toujours du réseau quand il répond, donc une nouvelle version s'ouvre tout de suite. L'application installée n'en a pas : ses fichiers sont déjà sur l'appareil.
- « Tester » : contrôles d'Evolution + erreurs de syntaxe de l'éditeur, et depuis la phase 9 l'onglet « ▶ Exécuter » lance les tests dans le Runtime isolé (§4.5), avec approbation.

**Visual Studio en place (phase 8).**
- `studio/visual` (`@eco/visual-studio`) ne dépend d'aucune interface. `blueprintToGraph` : le graphe est une **vue** du Blueprint (composants rangés par couche, modules, éléments cités par une relation), rien d'autre ; aucune position n'est enregistrée, la disposition (`layoutGraph`) est calculée et toujours la même pour un même Blueprint.
- `applyEdit` : chaque geste (ajouter, renommer, déplacer de couche, relier, changer ou retirer une relation, gérer les couches) produit un **nouveau** Blueprint, ou une explication (cycle de dépendances, élément inconnu, chemin hors du projet…). Les extensions `x-…` sont conservées.
- `applyToDraft` écrit dans le brouillon du Code Studio : les deux studios montrent toujours le même projet, et un changement fait dans l'un apparaît dans l'autre. Un nouveau chemin de composant peut recevoir un **fichier de départ**, pour que le code suive le plan. « Annuler » refuse d'écraser un changement fait entre-temps.
- `analyseDraft` lance le validateur (structure, cohérence, code) sur tout le brouillon et rattache chaque problème à son composant ou à sa relation, mis en évidence dans le graphe.
- Les projets issus du questionnaire comptent une vingtaine de modules : par défaut, seuls ceux reliés à un composant sont dessinés (`focusGraph`), les autres restent dans le Blueprint.

## 5. Isolation des marques

```mermaid
flowchart LR
  subgraph Forge["Fondation Forge (code partagé)"]
    M1[Module A] --- M2[Module B]
  end
  subgraph H["Espace HOPE"]
    HC[config hope] --- HP[permissions hope] --- HD[(données hope)] --- HT[thème hope]
  end
  subgraph B["Espace BOREAL"]
    BC[config boreal] --- BP[permissions boreal] --- BD[(données boreal)] --- BT[thème boreal]
  end
  Forge --> H
  Forge --> B
  H x--x B
```

| Élément | Règle |
|---|---|
| Code | Partagé : un module est installé une fois, utilisé par les deux marques. |
| Données | Une base (ou un espace de noms) **par marque**, puis par espace de travail. Le noyau refuse toute lecture hors de `ExecutionContext.brand`. |
| Permissions | Accordées **par marque** : une autorisation donnée dans HOPE ne vaut rien dans BOREAL. |
| Configuration | Niveaux : défauts du module → marque → espace de travail → projet. Jamais de configuration partagée implicitement. |
| Identité visuelle | `packages/ui` fournit des composants neutres ; chaque marque fournit ses jetons de design (`brands/*/theme`). |
| Projets | Un projet appartient à une marque ; il peut **réutiliser un module**, jamais dépendre d'un autre projet. |

**En place (phase 11).**
- **Données** : chaque application crée son noyau avec sa marque (`createKernel({ app: 'hope' })`) ; tout ce qu'elle enregistre est préfixé `eco:<marque>:`, et le noyau ne peut ni lister ni toucher une clé hors de ce préfixe (une clé « déguisée » reste dans l'espace de la marque). Forge, HOPE et BOREAL peuvent donc partager le même stockage (même navigateur, même application) sans se voir.
- **Permissions** : Forge Control est instancié par marque et refuse toute portée d'une autre marque ; les secrets (`secret://marque/…`) sont refusés par le backend d'une autre marque.
- **Synchronisation** : un paquet porte sa marque ; une autre marque le refuse.
- **Passage entre marques** : seulement par un fichier donné par l'utilisateur (un jeu de Forge entre dans Boreal par son archive, un jeu web par son `.zip` ou sa page `.html` ; donné aux deux, il a deux copies et deux progressions) ; aucune marque ne lit les données d'une autre.
- **Identité visuelle** : chaque application a la sienne (Hope : vert et blanc, Plus Jakarta Sans ; Boreal : nuit polaire et aurores) ; `packages/ui` (système de design commun) n'existe pas encore.
- **Vérifié par** `tests/brands/isolation.test.ts` (même stockage pour les trois marques) et `tests/e2e/brands.spec.ts` (navigateur réel).

## 6. Adaptateurs de plateforme

Chaque capacité est un contrat avec une implémentation par plateforme, enregistrée au démarrage :

| Contrat | Web | Desktop | Mobile |
|---|---|---|---|
| `ProjectFS` | OPFS / File System Access | Rust (`std::fs`), limité au dossier du projet | bac à sable de l'application |
| `ProcessHost` | indisponible | Rust, restreint par Control | indisponible |
| `SecretStore` | indisponible (secrets côté serveur) | trousseau du système | Keystore / Keychain |
| `Database` | SQLite WASM ou IndexedDB | SQLite natif | SQLite natif |
| `GitHost` | historique en base | Git | historique en base |
| `LocalAI` | `localhost` si installé et autorisé | Ollama / llama.cpp | petits modèles, plus tard |

L'interface masque ou désactive ce qui n'est pas disponible, avec une explication. Elle ne fait jamais semblant.

État (phase 11) : l'application Android est **le même programme** que celle de l'ordinateur (même interface, même backend Rust, même base SQLite, même Forge Control avec fenêtres d'approbation du système). Différences : pas encore de `SecretStore` (Keystore Android non relié : enregistrer une clé est refusé avec une explication, jamais de repli en clair), donc pas d'IA distante ; pas de moteur d'IA local ; l'éditeur de code est CodeMirror (écran tactile) ; « Enregistrer » passe par le sélecteur de documents d'Android (adresse `content://`, écrite par le greffon `fs` de Tauri). iOS : projet préparable par `tauri ios init`, qui exige un Mac avec Xcode.

État (phase 5) : sur desktop, `Database` (SQLite, `rusqlite`), `SecretStore` (trousseau du système, `keyring`) et l'export de fichiers (« Enregistrer sous » du système) existent dans `apps/forge-desktop`. `GitHost` existe en TypeScript (`@eco/evolution/git`). Côté interface, `apps/forge-web/src/platform.ts` choisit l'implémentation.

## 7. Stratégie de tests

| Niveau | Outil | Quoi | Quand |
|---|---|---|---|
| Unitaires | Vitest | chaque paquet, chaque contrat | à chaque modification |
| Contrats | Vitest + schémas Zod | toute implémentation d'un contrat passe la même suite (ex. tous les adaptateurs `Database`) | à chaque modification |
| Rust | `cargo test` | runtime, secrets, permissions côté backend | à chaque modification Rust |
| Intégration | Vitest (`tests/integration`, `tests/brands`) | les modules des différentes phases branchés ensemble comme dans l'application (questionnaire → Blueprint → studios → Evolution → Runtime ; deux appareils synchronisés ; agents et IA ; mises à jour), et l'isolation des marques | à chaque modification |
| Compatibilité | Vitest (`tests/compat`) | module en version N+1 face aux dépendants et aux données en version N (migrations) | avant toute intégration (Evolution) |
| De bout en bout | Playwright (`tests/e2e`) | parcours principaux de Forge Web ; Desktop vérifié via WebDriver Tauri (`tauri-driver`, à la main pour l'instant) | avant chaque fusion |
| Sécurité | tests dédiés | refus de permission, contournement par un agent, fuite de secret dans les journaux | à chaque modification de Control, Hub ou Runtime |
| Performance | mesures scriptées | temps de démarrage, poids des bundles, mémoire | à chaque jalon ; budgets dans [CONVENTIONS](CONVENTIONS.md) |

Une fonctionnalité n'est **terminée** que si ses tests passent, sa documentation est à jour et elle a été vérifiée sur au moins une plateforme réelle.

## 8. État actuel → cible

| Existant | Devient |
|---|---|
| — | ✅ `packages/contracts` (`@eco/contracts`) : schémas Zod, manifeste v2 |
| — | ✅ `tests/e2e` : parcours Playwright de Forge |
| `packages/core` (`@eco/core`) | ✅ `core/` (`@eco/core`). `ai.ts` et `resolver.ts` restent dans le cœur (contrat minimal, aucune dépendance) ; le Hub s'y branche comme fournisseur (`hubProvider`, phase 6) ; `hash.ts` partagé avec `packages/evolution` (phase 4) |
| `packages/forge` (`@eco/forge`) | ✅ `packages/forge-domain` (questionnaire, catalogues, planificateurs) |
| `apps/forge` | ✅ `apps/forge-web` |
| `apps/hope` | ✅ `brands/hope/apps/hope-home` (faille S1 corrigée avant le déplacement ; phase 11 : données dans l'espace HOPE du cerveau commun, ressources embarquées) |
| `apps/boreal` | ✅ `brands/boreal/` ; phase 11 : `apps/boreal-home` (ludothèque) |
| — | ✅ Android : `apps/forge-desktop/src-tauri/gen/android` (phase 11) |
| `docs/ARCHITECTURE.md` (ancienne version : description de l'implémentation actuelle) | remplacée par ce document ; l'ancienne version reste dans l'historique Git (commit `2771e86`) |
