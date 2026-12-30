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

Variables d'environnement : `MODEL_TIER_1_FAST` (défaut), `MODEL_TIER_2_CODE`, `MODEL_TIER_3_ARCHITECT`.
Niveau 1 par défaut ; niveau 3 après **2 échecs consécutifs** ou si la tâche modifie Forge Core
(`selfModifiesCore`). Un niveau non configuré se replie sur le plus proche configuré.

## Écrire un skill

Un skill est **un fichier `skills/<nom>.mjs`** (module ES, sans dépendance externe) :

```js
export const run = (input) => input + 1;          // obligatoire
export const selfTest = () => {                   // conseillé : lancé avant l'inscription
  if (run(1) !== 2) throw new Error('KO');
};
```

- `<nom>` : `a-z`, `0-9`, `-`, `_`, commence par une lettre, 48 caractères au plus.
- Création/mise à jour : `createOrUpdateSkill(name, code, description, { repoRoot, skillsDir })`.
  1. Sauvegarde Git : branche `auto-upgrade/<tâche>-<date>` (les changements non validés y sont inclus).
  2. Écriture à part, puis validation **dans un sous-processus** : `node --check`, puis `selfTest()`
     avec les permissions de Node (lecture seule du dossier `skills/`, aucune écriture, aucun processus
     enfant) et un environnement vide (aucun secret).
  3. Seulement si tout passe : mise en place et inscription dans `skills/skills_registry.json`
     (nom, description, fichier, empreinte SHA-256). Sinon, rien n'a changé.
- Chargement : `new SkillLoader(skillsDir).run(nom, entrée)` ; rechargé à chaud quand l'empreinte change,
  refusé si le fichier a été modifié hors de Forge.

## Protection du noyau

`PROTECT_CORE` est **actif par défaut** : seul `skills/` est modifiable par Forge. Il ne se coupe que
par `PROTECT_CORE=false` (environnement local ou branche `evolution/self-improve`) ; ne jamais le
retirer du code. Les protections de `forge.zones.json` et de Forge Control restent en vigueur.

> Limite connue : le test en sous-processus réduit les risques mais n'est pas un bac à sable complet ;
> un skill activé s'exécute ensuite dans le processus de Forge. Relire le diff avant fusion.
