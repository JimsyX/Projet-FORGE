# Personnages prêts à essayer

| Fichier | Ce que c'est | Poids | Licence |
|---|---|---|---|
| `lea.glb` | Une jeune femme en jean et t-shirt : 19 587 triangles, 68 os, 25 mouvements du visage | 1,44 Mo | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/deed.fr) : libre de droits, même dans un jeu vendu, sans citer personne |
| `malik.glb` | Un homme en veste, chemise et jean : 15 321 triangles, 68 os, 25 mouvements du visage | 1,21 Mo | CC0 1.0, pareil |

**D'où ça vient** : le corps, le visage, les vêtements, les chaussures, les cheveux, les mouvements du visage et leurs images viennent des données de base de [MakeHuman](https://github.com/makehumancommunity/makehuman), rendues libres (CC0) en septembre 2020 par Data Collection AB, Joel Palmius et Jonas Hauquier. La licence a été relue dans le [texte officiel](https://github.com/makehumancommunity/makehuman/blob/master/LICENSE.md), partie C, le 27 décembre 2026. Aucun morceau de la communauté, aucune capture de mouvement ni aucun code de MakeHuman n'est utilisé.

**Ce qui a été changé** : chaque corps a été assemblé, allégé (squelette sans les os du visage ni des orteils ; la peau que les vêtements cachent est enlevée) et rangé en un seul fichier `.glb`. Les 25 mouvements du visage gardent leur nom d'origine (« mouth-corner-puller »…) et ne contiennent que les points qui bougent. Le dessin du t-shirt de Léa (l'emblème de MakeHuman) est effacé. L'intérieur de la bouche est assombri, et l'air de chacun au repos est un peu adouci.

Aucun mouvement du corps n'est dans ces fichiers : Forge les fait marcher, courir et saluer. Un projet garde le personnage qu'il a reçu : la première Léa (sans visage) reste dans les projets qui l'ont déjà.

Ce dossier fait partie du paquet de données BoréalFX (`BOREAL_PACK=0` à la construction l’en retire).

Le fichier n’est chargé que si l'on s'en sert, et un jeu ne le contient que s'il y est placé.
