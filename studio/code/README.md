# @eco/code-studio — Code Studio

Le Code Studio modifie le code d'un projet **sans jamais toucher sa version stable**.
Ce paquet ne contient aucune interface : il gère le brouillon, les chemins, la recherche et les
propositions. L'éditeur (CodeMirror 6) vit dans `apps/forge-web/src/editor`.

## Le parcours

```
version stable (Evolution) ──► brouillon (CodeWorkspace) ──► proposition (Evolution.prepare)
                                   ▲  modifier, créer,              │  contrôles
                                   │  renommer, supprimer           ▼
                                   └──── conflit signalé ◄── intégration (onglet Blueprint + Control)
```

1. **Ouvrir** : `CodeWorkspace.open({ evolution, storage })` lit la version stable et reprend le
   brouillon enregistré (il survit à la fermeture de Forge).
2. **Modifier** : `write`, `create`, `rename`, `remove`, `revert`, `discardAll`. Le Blueprint
   (`forge.blueprint.json`) peut être modifié, mais pas renommé ni supprimé.
3. **Comparer** : `changes()` (diff avec la version stable), `status(path)`.
4. **Vérifier** : `check(author)` lance les contrôles d'Evolution sans rien enregistrer :
   Blueprint valide, version plus récente, **aucun secret**, JSON lisible (bloquants) et
   cohérence Blueprint ↔ fichiers (avertissement).
5. **Proposer** : `propose(title, author)` prépare une proposition dans Evolution, puis vide le
   brouillon. L'intégration se fait dans l'onglet Blueprint ; Control demande l'approbation des
   actions sensibles (supprimer un fichier, par exemple).

Si la version du Blueprint n'a pas été augmentée, la proposition reçoit automatiquement la version
corrective suivante (`withVersionBump`, ADR-041).

## Sécurité

- **Aucun écrasement silencieux** : si la version stable a changé depuis l'ouverture du brouillon
  (`refresh()`), les fichiers touchés des deux côtés sont en **conflit** (`conflicts()`). Rien n'est
  proposé tant que l'humain n'a pas choisi : `keepMine(path)` ou `revert(path)`.
- **Chemins sûrs** (`pathProblem`) : relatifs, sans `..`, sans `.git`, `node_modules` ni `.forge` ;
  1 Mo par fichier, 2 000 fichiers au plus.
- **Aucune exécution** : le code n'est jamais lancé ici. L'exécution des tests arrivera avec le
  Runtime isolé (phase 9, ADR-043).

## Lien avec le Blueprint

`fileContext(blueprintText, path)` indique à quels composants appartient un fichier, quelles suites
de tests le couvrent et quelles fonctionnalités ces tests vérifient : l'éditeur l'affiche au-dessus
du fichier ouvert.

## Tests

`pnpm vitest run studio/code` : chemins, persistance, renommer/supprimer/annuler, recherche,
contexte Blueprint, version automatique, secrets et JSON bloquants, avertissements de cohérence,
intégration avec Control, conflits.
