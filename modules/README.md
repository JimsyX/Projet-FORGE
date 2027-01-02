# Modules créés avec Forge Builder

Ce dossier fait partie de **Forge Builder** (voir [forge.zones.json](../forge.zones.json)). Chaque
module vit dans `modules/<nom>/` : `module.json` (la fiche), `index.ts` (le module), `README.md`
(la notice) et au moins un test `<nom>.test.ts`. Le mode d'emploi complet est dans
[docs/DOGFOODING.md](../docs/DOGFOODING.md) § 5 quinquies.

- Le plus simple : « Améliorer Forge » › **Nouveau module**, qui prépare ces fichiers.
- Un module démarre **désactivé** ; son activation est demandée (« Activer un module créé avec Forge »).
- Il ne demande aucune permission, n'importe que ses propres fichiers et les types de
  [`contract.ts`](contract.ts) (au coffre, non modifiable depuis Forge), et ne touche ni au réseau,
  ni au stockage du navigateur, ni au backend.
- Un module n'ajoute pas de dépendance : les fichiers `package.json` restent protégés (au coffre).

Exemple : [`exemple/`](exemple/), un compteur.
