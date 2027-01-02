# @eco/ludotheque · la ludothèque

Ajouter un jeu, y jouer, garder les parties. Le même code dans deux endroits (ADR-195) :

- l'onglet **Ludothèque** de Forge (`apps/forge-web/src/views/library`) ;
- l'application **BoréalFX · Ludothèque** (`brands/boreal/apps/boreal-home`).

Chacun garde ses jeux et ses parties dans ses propres rangements, qu'il donne à `GameLibrary`. Aucun ne lit ceux de l'autre.

| Fichier | Rôle |
|---|---|
| `src/Library.tsx` | La liste : ajouter, chercher, favoris, retirer (et annuler), records |
| `src/GamePlayer.tsx`, `src/SingleGame.tsx` | Jouer un jeu de Forge, dans la page ou seul dans son application |
| `src/WebGamePlayer.tsx`, `src/KeysSheet.tsx` | Jouer un jeu web, Flash, LÖVE ou Scratch ; ses touches à l'écran |
| `src/library.ts`, `src/saves.ts` | Les fiches, les fichiers, les parties |
| `src/engine.ts`, `src/android.ts` | Le moteur, chargé seulement quand on joue ; la couronne Android |

Dans Forge installé, un jeu venu d'ailleurs s'ouvre dans sa propre fenêtre : `openWeb` la demande.
