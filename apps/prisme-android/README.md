# Prisme, Shield et Hope pour Android

Un projet, trois petites applications (ADR-189). Java et composants d'Android seulement : aucune bibliothèque.

| Dossier (`app/src/`) | Contenu |
|---|---|
| `main` | Écrans simples, liste des applications, lecture du compte, liste des versions |
| `maj` | Télécharger, vérifier et proposer une mise à jour (Prisme et Shield) |
| `copie` | La copie de secours fermée par une phrase de passe (Shield et Hope), la même que sur Ubuntu |
| `prisme`, `shield`, `hope` | Ce que fait chaque application |
| `testShield`, `testHope` | Essais du code : code Shield, codes de secours, mois, listes, copie de secours |

```bash
./gradlew assembleRelease testShieldDebugUnitTest testHopeDebugUnitTest
```

Les APK sortent **sans signature** : GitHub les signe avec la clé de Forge, jamais rangée ici. C'est elle qui permet
aux trois de se reconnaître. `tests/android/prisme-apks.sh` fait des versions d'essai avec une clé jetable, et
`tests/android/prisme.ts` les essaie au doigt sur un téléphone simulé (tâche `prisme-essai` de `android.yml`).

Le numéro de version compte les changements de ce dossier : une fusion qui n'y touche pas ne propose pas de mise à jour.
