# Forge Intelligence Hub — architecture de l'IA

_Statut : **en place** (phase 6 : Hub, moteurs Ollama / llama.cpp / compatibles OpenAI, agents Analyste et Architecte) · Voir aussi : [ARCHITECTURE](ARCHITECTURE.md), [SECURITY](SECURITY.md)_

> **En clair** : le Hub est un aiguilleur. Pour chaque demande, il regarde ce qu'elle contient (est-ce confidentiel ?), ce qu'elle exige (est-ce difficile ?) et ce qui est disponible (y a-t-il un modèle local ? du réseau ?). Il applique d'abord **vos règles**, puis choisit le moteur le plus adapté. L'IA ne touche jamais directement à vos fichiers : elle **propose**, Forge Control **autorise**.

## 1. Principes

1. **Indépendant des fournisseurs** : chaque moteur est un adaptateur derrière le même contrat.
2. **La confidentialité est une contrainte absolue, pas un critère.** Elle filtre les moteurs avant tout calcul de coût ou de qualité.
3. **Déterministe d'abord** : si des règles ou la base de connaissances répondent, aucun modèle n'est appelé (c'est la chaîne qui existe déjà dans `core/src/resolver.ts`).
4. **Peu de modèles, plusieurs rôles** : les six agents partagent les mêmes modèles, avec des instructions et des outils différents.
5. **L'IA n'a aucun pouvoir propre** : elle appelle des outils, et chaque outil passe par Forge Control.
6. **Les clés ne quittent jamais le backend** et n'apparaissent jamais dans les journaux.

## 2. Vue d'ensemble

```mermaid
flowchart LR
  REQ[Demande<br/>agent + tâche + données] --> DET{Règles /<br/>connaissances ?}
  DET -- réponse sûre --> OUT[Réponse]
  DET -- non --> CLS[Classification<br/>confidentialité + complexité]
  CLS --> POL[Politique utilisateur<br/>local / cloud / auto]
  POL --> FIL[Filtre dur<br/>confidentialité · disponibilité · capacités]
  FIL -- aucun moteur autorisé --> ASK[Refus expliqué<br/>ou demande d'autorisation à Control]
  FIL --> SCORE[Score<br/>qualité · latence · coût · ressources]
  SCORE --> PRV[Adaptateur choisi]
  PRV --> OUT
  PRV -. échec .-> SCORE
  OUT --> AUD[Journal : métadonnées seulement]
```

## 3. Composants

| Composant | Rôle | Dossier cible |
|---|---|---|
| `ProviderAdapter` | Parler à un moteur (Ollama, llama.cpp, fournisseurs cloud) | `intelligence/providers/*` |
| `ModelRegistry` | Décrire chaque modèle : capacités, contexte, local/cloud, coût, latence mesurée | `intelligence/hub` (s'appuie sur `Catalog`) |
| `ResourceProbe` | Mesurer la mémoire, le GPU, la batterie et le réseau disponibles | adaptateur de plateforme (Rust sur desktop) |
| `TaskProfiler` | Estimer la complexité d'une tâche et la taille du contexte | `intelligence/hub` |
| `PrivacyClassifier` | Étiqueter les données : `public`, `internal`, `confidential`, `secret` | `intelligence/hub` (réutilise la détection de secrets de Forge Security) |
| `Policy` | Règles de l'utilisateur, par marque et par projet | `intelligence/hub` |
| `Router` | Filtrer puis classer les moteurs | `intelligence/hub` |
| `Agents` | Rôles spécialisés : instructions, outils permis, permissions | `intelligence/agents` |
| `SecretStore` | Clés API : trousseau du système (desktop), serveur (web) | adaptateur de plateforme |

## 4. Contrats

```ts
type Sensitivity = 'public' | 'internal' | 'confidential' | 'secret';
type EngineLocation = 'local' | 'cloud';

interface ModelInfo {
  id: string;                        // « ollama:qwen2.5-coder:7b », « cloud:fournisseur/modèle »
  provider: string;
  location: EngineLocation;
  capabilities: Array<'chat' | 'code' | 'tools' | 'vision' | 'embeddings' | 'json'>;
  contextTokens: number;
  quality: 1 | 2 | 3 | 4 | 5;        // niveau estimé, ajustable par l'utilisateur
  costPerMTokens?: { input: number; output: number };   // cloud uniquement
  requirements?: { memoryGb: number; gpu?: boolean };   // local uniquement
}

interface ProviderAdapter {
  id: string;
  location: EngineLocation;
  available(): Promise<boolean>;                         // serveur local lancé ? réseau ? clé présente ?
  listModels(): Promise<ModelInfo[]>;
  // Avec `onText`, la réponse arrive aussi au fil de l'eau ; interrompre `signal` arrête le calcul.
  complete(req: AIRequest, signal?: AbortSignal, onText?: (delta: string) => void): Promise<AIResponse>;
  install?(model: string, options): Promise<void>;       // Ollama ; jamais sans ton accord (`net.download`)
}

interface TaskProfile {
  agent: AgentRole;
  complexity: 'simple' | 'moyenne' | 'complexe';
  bestLocal?: boolean;               // conversation : le meilleur modèle de l'appareil, le distant seulement s'il n'y en a aucun
  needs: ModelInfo['capabilities'];
  contextTokens: number;
  sensitivity: Sensitivity;          // le maximum des données incluses
  latency: 'interactive' | 'background';
}

interface AIPolicy {
  mode: 'local-only' | 'cloud-only' | 'auto';   // défaut : 'local-only' (ADR-169)
  allowCloudFor: Sensitivity[];      // défaut : ['public'] ; tout autre niveau demande un accord à chaque envoi
  maxCostPerTaskUsd?: number;
  preferredModels?: Partial<Record<AgentRole, string>>;
  scope: { brand: BrandId; projectId?: string };   // politique par marque, surchargeable par projet
}

interface RoutingDecision {
  model: ModelInfo | null;
  reason: string;                    // explication lisible, affichée à l'utilisateur
  rejected: Array<{ model: string; because: string }>;
  requiresApproval?: PermissionRequest;            // ex. 'ai.cloud.sensitive'
}
```

## 5. Algorithme de routage

1. **Niveau déterministe** : règles → base de connaissances → calcul. Si l'un d'eux répond avec assez de confiance, aucun modèle n'est appelé.
2. **Classification** : la sensibilité de la demande est le **maximum** des sensibilités de tout ce qu'elle contient (fichiers, Blueprint, texte saisi). Un secret détecté donne `secret`. La sensibilité du projet (politique de l'IA) est un **minimum** pour toute donnée du projet : un morceau marqué « interne » d'un projet confidentiel est confidentiel ; seules les consignes génériques, marquées « public », gardent leur niveau (ADR-073).
3. **Filtres durs** (élimination, jamais compensée par un score) :
   - `secret` → **aucun moteur** : le contenu est retiré ou la tâche refusée.
   - tout ce qui n'est pas dans `allowCloudFor` (au départ, tout sauf `public` : les données d'un **projet** comprises) → moteurs **locaux** uniquement, sauf `ApprovalGrant` explicite pour `ai.cloud.sensitive`, valable pour cet envoi.
   - mode `local-only` → locaux uniquement ; mode `cloud-only` → cloud uniquement, **mais les filtres de confidentialité s'appliquent quand même** (une tâche confidentielle en `cloud-only` est refusée avec une explication, jamais envoyée).
   - moteur indisponible, capacité manquante, contexte trop petit, mémoire insuffisante → éliminé.
4. **Score** des moteurs restants (poids réglables) : adéquation qualité/complexité, latence (prioritaire en mode interactif), coût (plafond de la politique), charge des ressources locales (batterie, mémoire libre).
5. **Repli** : en cas d'échec, moteur suivant **parmi ceux déjà autorisés** ; jamais de repli vers un moteur que les filtres avaient éliminé.
6. **Journal** : modèle choisi, raison, durée, tokens, coût estimé. Le contenu des demandes n'est **pas** journalisé par défaut.

> Le routage automatique ne peut **jamais** contourner l'étape 3. Ce point est couvert par des tests de sécurité dédiés.

## 6. Agents spécialisés

Un agent = **instructions** + **outils permis** + **permissions maximales**. Les agents partagent les mêmes modèles.

| Agent | Mission | Outils permis (exemples) | Permissions maximales |
|---|---|---|---|
| **Architect** | Concevoir et faire évoluer le Blueprint, l'architecture | lire projet, lire/proposer Blueprint | `project.edit` (Blueprint, espace temporaire) |
| **Developer** | Écrire et modifier le code | lire/écrire fichiers en espace temporaire, rechercher | `project.edit` (espace temporaire) ; `deps.install` sur demande |
| **Analyst** | Comprendre un projet, ses risques, ses performances | lire, mesurer, rechercher | lecture seule |
| **Tester** | Écrire et lancer les tests | écrire tests en espace temporaire, Runtime | `system.exec` limité au Runtime isolé |
| **Optimizer** | Proposer des optimisations mesurées | lire, mesurer, Runtime | lecture + Runtime isolé |
| **Maintainer** | Mises à jour, migrations, dépendances | Evolution (préparer, vérifier) | `data.migrate`, `deps.install` (sur approbation) |

Ce qui existe déjà et sera réutilisé : les sous-modules déterministes de Forge AI (Vision, Analyse, Architecture, Tests, Versions, Prototypes). Ils deviennent les **outils et le niveau déterministe** de ces agents.

## 7. Moteurs prévus

| Moteur | Type | Accès | Remarques |
|---|---|---|---|
| **Ollama** | local | API HTTP sur `localhost` (par défaut port 11434) | installation simple, gère le téléchargement des modèles |
| **llama.cpp** (`llama-server`) | local | API HTTP compatible OpenAI | plus léger, plus de réglages ; adapté aux machines modestes |
| Compatible OpenAI (générique) | local ou cloud | `/v1/chat/completions` | couvre de nombreux serveurs avec **un seul** adaptateur |
| Anthropic, Google Gemini, autres | cloud | SDK ou HTTP via le backend | un adaptateur chacun, ajoutés selon les besoins |

Hope utilise aujourd'hui Gemini directement depuis le navigateur (faille S1 dans [AUDIT](AUDIT.md)). Il passera par le Hub.

## 8. Clés et secrets

- **Desktop** : clés dans le trousseau du système, lues uniquement par le backend Rust, qui fait lui-même l'appel réseau. L'interface ne voit jamais la clé.
- **Web** : aucune clé cloud dans le navigateur. Soit un relais serveur détient la clé, soit seule l'IA locale est disponible.
- **Mobile** : Keystore / Keychain via le backend, même principe que le desktop.
- **Journaux** : passage systématique par un filtre de masquage (réutilise `scanSecrets`).
- **Synchronisation** : les clés ne sont jamais synchronisées.

## 9. Performance et ressources

- Les modèles locaux ne sont **pas** gardés en mémoire en permanence : chargés à la demande, libérés après inactivité (le moteur local sait le faire).
- Les réponses identiques sont mises en cache (cache LRU existant). Le cache est cloisonné par marque.
- Le `ResourceProbe` évite de lancer un modèle de 7–8 milliards de paramètres sur une machine qui n'a pas la mémoire nécessaire.
- Les tâches de fond passent par la file de tâches existante, avec une concurrence limitée.

## 10. Phases de construction

1. Contrats + `ModelRegistry` + `Policy` + `Router` avec **adaptateurs simulés** et tests de sécurité du routage.
2. Adaptateur Ollama, puis llama.cpp (desktop).
3. Un adaptateur cloud derrière le backend + `SecretStore`.
4. Agents Analyst et Architect (lecture seule) → puis Developer, Tester, Maintainer, **seulement après** Forge Control et le Runtime.

**Réalisé (phase 6)** : étapes 1 à 4. Notes de mise en œuvre :

- Code : `intelligence/hub` (classification, politique, routeur, Hub), `intelligence/providers`, `intelligence/agents`, et `apps/forge-desktop/src-tauri/src/ai.rs` pour le desktop.
- Modèles locaux conseillés : 3 milliards de paramètres ou plus pour l'Architecte (`qwen3.5:4b`, `qwen2.5:7b`… ; `qwen2.5:3b` marche, mais sa licence interdit l'usage commercial). Avec un très petit modèle (0,5 à 1,5 milliard), ses propositions sont souvent hors format : elles sont alors **écartées proprement** (rien n'est préparé). Mesuré ici : 0,5 B ≈ 1 proposition valable sur 5, 1,5 B ≈ 4 sur 5.
- Web : les moteurs locaux sont joints directement sur `localhost` (Ollama accepte les pages servies depuis `localhost` par défaut ; pour une autre adresse, régler `OLLAMA_ORIGINS`). Aucune IA distante dans le navigateur.
- Desktop : IA distantes configurables (page Forge AI) ; l'adresse doit être en HTTPS, la clé va dans le trousseau.
- Limites connues : la détection de données personnelles repose sur des motifs (e-mail, téléphone, IBAN, sécurité sociale, carte) et ne reconnaît pas un nom ou une adresse postale : déclarez le projet « confidentiel » dans l'onglet Agents si besoin.

## 11. La conversation (étape 1 de Forge AI, ADR-169)

`intelligence/chat` (`@eco/ai-chat`) tient la conversation ; la page est `apps/forge-web/src/views/Assistant.tsx`.

- **Dans l'ordre** : Forge répond d'abord sans IA, mais seulement s'il est **sûr du sujet** (la question ne parle que de ce qu'il a trouvé) ; sinon l'IA de l'appareil ; l'IA distante seulement si tu l'as allumée et qu'aucun modèle local n'existe. « Demander plutôt à l'IA » reste toujours possible.
- **Au fil de l'eau** : NDJSON pour Ollama, « data: » pour llama.cpp, un canal Tauri dans l'application. Une IA distante répond d'un bloc, parce que le backend relit la réponse entière. « Arrêter » coupe la connexion : le moteur cesse vraiment de calculer (vérifié avec un vrai Ollama, dans le navigateur et par le backend). Sans un mot pendant 5 minutes, la demande est abandonnée.
- **Ce que l'IA reçoit** : ce que Forge sait et ne sait pas faire (`views/assistant/facts.ts`, un test refuse un type prêt oublié), la fiche du projet choisi (nom, idée, réponses ; **jamais ses fichiers**), les derniers messages (12 000 caractères). Quand la question porte sur ce que Forge ne sait pas faire, l'application l'ajoute au message : avec ses seules consignes, le petit modèle promettait « tu peux faire une chanson avec Forge ».
- **Gardé sur l'appareil** (`eco:forge:chat`, 1 million de caractères au plus, 8 000 par message), jamais synchronisé, effacé un par un, d'un coup, ou avec le projet. Un message qui contient une clé ou un mot de passe n'est ni gardé, ni envoyé.
- **Modèles proposés** (`intelligence/hub/src/models.json`, la même liste pour la page et pour le backend, qui refuse les autres) :

| Modèle | À télécharger | Mémoire pendant la conversation | Licence | Sur la machine d'essai (4 cœurs, sans carte graphique) |
|---|---|---|---|---|
| `qwen3.5:4b` | 3,3 Go | 3,95 Go | Apache 2.0 | 6 à 40 s par réponse selon sa longueur, premier mot en 1 à 7 s |
| `qwen3:1.7b` | 1,4 Go | 2,45 Go | Apache 2.0 | 1 à 13 s par réponse selon sa longueur, premier mot en 0,3 à 3,5 s ; plus d'erreurs |
| `qwen2.5-coder:14b` | 9,0 Go | 11 Go (estimée) | Apache 2.0 | pas encore essayé |
| `qwen3-coder:30b` | 18,6 Go (19 affichés) | 22 Go (estimée) | Apache 2.0 | pas encore essayé |

- **« Forge propose »** (page « Améliorer Forge », `apps/forge-web/src/suggest.ts`) : au plus cinq idées, tirées de ce que le navigateur et les moteurs locaux disent de l'appareil. Rien n'est envoyé, et un téléchargement passe par la même demande d'accord qu'ailleurs. Chaque modèle a un niveau (`tier` : `light`, `balanced`, `strong`). Forge ne sait pas encore si l'IA dispose d'une carte graphique : il ne le devine pas, et ne propose donc jamais le niveau `strong` dans cette carte ; ce modèle reste dans la liste de Forge AI.

- Un modèle « cloud » d'Ollama (`:cloud`, `remote_host`) passe par le moteur de l'appareil mais calcule sur Internet : il n'est jamais montré ni appelé.
- **L'ambiance animée s'arrête pendant que l'IA de l'appareil calcule** : sans carte graphique, elle prenait un cœur entier, et le modèle n'avait écrit que 38 jetons en une minute ; ambiance arrêtée, des réponses entières arrivent en 17 à 33 s.
- **Limites connues** : un petit modèle se trompe et le dit rarement ; la page web publiée sur Internet ne peut pas joindre l'IA de l'ordinateur, l'application installée si.

## 12. L'IA du téléphone (ADR-171)

Dans Forge pour Android, l'IA de l'appareil est **LiteRT-LM**, rangé dans l'application. Rien d'autre ne change : même page, même Hub, mêmes règles.

```
page → Hub → ollama.ts → backend Rust (phone.rs, mots d'Ollama) → greffon BrainPlugin.kt → Brain.kt → LiteRT-LM
```

- **Le modèle** : `intelligence/hub/src/phone-models.json`, une seule liste pour la page et pour le backend. Gemma 4 E2B, 2 481 831 936 octets, Apache 2.0, version du dépôt et SHA-256 fixés. Avant de télécharger, Forge vérifie Android 64 bits, mémoire (8 Go annoncés) et place (modèle, fichiers préparés, marge). Coupé, il reprend où il en était, même après avoir fermé Forge. Il est rangé dans un dossier qu'Android n'envoie pas dans sa sauvegarde en ligne.
- **Processeur ou puce graphique** : le processeur d'abord. « Essayer la puce graphique » pose un calcul simple, puis une vraie question ; elle n'est gardée que si elle répond juste en moins de 80 % du temps. Un témoin est posé avant l'essai : si Forge se ferme pendant, la puce n'est plus jamais proposée. Si elle lâche plus tard, le processeur prend la suite.
- **Mémoire et batterie** : le modèle reste prêt 3 minutes après une réponse. Quitter Forge arrête la réponse et ferme le modèle tout de suite. Un téléphone relit 5 000 caractères de conversation, au lieu de 12 000.
- **Suite d'une conversation** : le moteur garde ce qu'il a lu ; seul le nouveau message est relu.
- **Émojis** : LiteRT-LM 0.21 ferme toute l'application quand le texte reçu en contient un. `Brain.readable` les retire de ce qui part vers le moteur ; les réponses gardent les leurs.
- **Trop long** : le moteur refuse, Forge le dit et continue.

**Mesuré ici** (ordinateur, 4 cœurs, sans carte graphique, le même `Brain.kt` et le vrai modèle, consignes de Forge comprises) : chargement 2,4 s, premier mot 0,8 à 1 s, 32 jetons écrits par seconde ; la suite d'une conversation commence en 0,3 s. Mémoire au plus haut : 1,7 Go, dont 1,3 Go du fichier du modèle, que le système peut reprendre. Fichiers préparés : 0,8 Go.

**Pas mesuré** : la vitesse, la chaleur et la puce graphique d'un Pixel 6 ou d'un S25 Ultra. « Mesurer la vitesse » le fait sur le téléphone, et « Copier » donne des chiffres à partager, sans aucun texte personnel.

## 13. Le chef d'orchestre (ADR-186)

`intelligence/conductor` (`@eco/ai-conductor`) fait le pont entre les modules, sans modèle et sans réseau.

```
demande → étapes → capacités des modules → plan → ton accord → noter → agir → annuler si tu veux
```

- **Comprendre** (`phrase.ts`) : une demande courte qui commence par un verbe connu. Une question, une histoire ou une étape incomprise vont à la conversation : rien n'est fait à moitié.
- **Une capacité** (`ability.ts`) a un effet parmi trois : montrer, créer, modifier. Modifier oblige à préparer le retour en arrière **avant** d'agir. Elles sont dans `apps/forge-web/src/abilities.ts`, copiées et figées au démarrage.
- **Les six règles** (`rules.ts`) : chacune a son test dans `intelligence/conductor/test`.
- **Le journal** (`eco:forge:conductor`, 200 actions) reste sur l'appareil et n'est jamais synchronisé. Les autorisations habituelles de Forge Control s'appliquent en plus.

## 14. Connaître Prisme (ADR-188)

Trois étages, du plus léger au plus lourd. Forge s'arrête au premier qui répond.

1. **La carte** : `PRISME_ECOSYSTEM.md`, lue par `ecosystem.ts`. Quelques lignes par application.
2. **L'index** : `finder.rs` dans l'application (SQLite FTS5, sans copie du texte), `apps/forge-web/src/finder.ts` pour relire les seuls fichiers trouvés. Sans l'application, un projet à la fois est lu puis oublié.
3. **La conversation** : seulement si tu la demandes, avec l'IA de ton choix.

Une demande courte passe par `apps/forge-web/src/choices.ts` : deux ou trois choix, le recommandé d'abord. Un choix qui agit devient un plan, qui attend ton accord comme les autres (§13).
