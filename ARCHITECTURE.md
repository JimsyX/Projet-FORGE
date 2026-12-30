# Architecture de Forge (vue courte)

Détails : [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/AI_ARCHITECTURE.md](docs/AI_ARCHITECTURE.md), [docs/SECURITY.md](docs/SECURITY.md).

## Structure

| Dossier | Rôle |
|---|---|
| `core/` | **Forge Core** : cerveau partagé (`@eco/core`), portes d'autorisation |
| `packages/control` | Forge Control : toute action sensible y est autorisée |
| `packages/evolution` | Modifier sans rien casser : préparer, vérifier, intégrer, revenir en arrière |
| `intelligence/hub` | Aiguilleur de modèles d'IA (confidentialité d'abord) + cascade à 3 niveaux (`src/tiers.ts`) |
| `modules/` | Modules créés avec Forge Builder (activés après accord) |
| `skills/`, `packages/skills` | **Skills dynamiques** chargés à chaud, avec leur registre |
| `apps/`, `brands/` | Applications (web, bureau, Android) |
| `forge.zones.json` | Qui est Core (intouchable par Forge) et qui est Builder |

## Points d'entrée du noyau

- `core/src/index.ts` (`@eco/core`) : résolveur, stockage, portes (`Gate`).
- `packages/control/src/index.ts` : `Control`, journal d'audit.
- `intelligence/hub/src/index.ts` : `Hub`, `ModelCascade`, `tierModelsFromEnv`.
- `packages/skills/src/index.ts` : `SkillLoader`, `createOrUpdateSkill`, `checkpoint`.

## Cascade de modèles

Variables d'environnement : `MODEL_TIER_1_FAST` (défaut), `MODEL_TIER_2_CODE`, `MODEL_TIER_3_ARCHITECT`
(`tierModelsFromEnv(process.env)`), à passer au `Hub` : `new Hub({ …, tiers })`.
Niveau 1 par défaut ; niveau 3 après **2 échecs consécutifs** ou si la demande porte
`selfModifiesCore: true` ; `code: true` vise le niveau 2. Un niveau non configuré se replie sur le plus proche.
La cascade ne fait que l'**ordre d'essai parmi les moteurs déjà permis** par la confidentialité et la politique
du Hub : elle n'en ajoute jamais (un niveau distant interdit n'est pas contacté). `HubResult.tier` et le journal
disent le niveau utilisé. `ModelCascade` (tiers.ts) sert aux appels hors Hub.

## Écrire un skill

Un skill est **un fichier `skills/<nom>.mjs`** (module ES, sans dépendance externe) :

```js
export const run = (input) => input + 1;          // obligatoire ; entrée et sortie en JSON
export const selfTest = () => {                   // conseillé : lancé avant l'inscription
  if (run(1) !== 2) throw new Error('KO');
};
```

- `<nom>` : `a-z`, `0-9`, `-`, `_`, commence par une lettre, 48 caractères au plus.
- Création/mise à jour : `createOrUpdateSkill(name, code, description, { repoRoot, skillsDir, gate })`.
  1. Sauvegarde Git : branche `auto-upgrade/<tâche>-<date>` (les changements non validés y sont inclus).
  2. Écriture à part, puis validation dans le **bac à sable** : `node --check`, puis `selfTest()`.
  3. **Accord de Forge Control** : permission `module.enable` (toujours demandée, humaine seulement, liée à
     l'empreinte SHA-256 du code). Un agent IA ne peut pas l'accorder. Refusé : rien n'est écrit.
  4. Mise en place et inscription dans `skills/skills_registry.json` (nom, description, fichier, empreinte).
- Exécution : `new SkillLoader(skillsDir).run(nom, entrée)`, sans redémarrer ; refusée si le fichier ne
  correspond plus à l'empreinte approuvée.

## Bac à sable

Un skill ne s'exécute **jamais dans le processus de Forge** (`packages/skills/src/sandbox.ts`) : processus Node
séparé avec le modèle de permissions (lecture seule du dossier du skill, aucune écriture, aucun processus enfant),
environnement vide (aucun secret), mémoire et durée bornées, JSON en entrée/sortie. Le **réseau** n'est coupé
qu'à partir de Node 25 : avant, l'exécution est refusée (`SandboxUnavailableError`) sauf
`allowUnrestrictedNetwork: true`, que l'appelant doit demander explicitement. La CI exécute les tests des skills sur Node 26 (job « Skills · bac à sable »), où la coupure du réseau est vérifiée ; `@eco/skills` déclare `engines.node >=25`.

## Zones et protection du noyau

- `forge.zones.json` : `skills/` (les skills et leur registre) est **Builder** ; `packages/skills`
  (écriture, bac à sable, sauvegarde) reste **Core**, donc non modifiable par Forge.
- `PROTECT_CORE` est **actif par défaut** : seul `skills/` est modifiable par `createOrUpdateSkill`. Il ne se coupe
  que par `PROTECT_CORE=false` (environnement local ou branche `evolution/self-improve`) ; ne jamais le retirer du code.
