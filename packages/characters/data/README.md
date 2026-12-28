# Les données du créateur de personnages

Tout ce qu'il faut pour « Mes personnages », rangé dans l'application : rien n'est téléchargé pendant qu'on crée.

| Fichier | Ce que c'est | Poids |
|---|---|---|
| `corps.bin` | Un corps adulte, ses 165 déformations (43 réglages fins, silhouette, âge adulte, muscles, corpulence, taille, origine des traits), 69 os, 25 mouvements du visage, 13 tenues, une tenue de sport, un short, un bikini, un slip de bain, 7 paires de chaussures, 11 coiffures, 2 barbes, un chapeau, un casque, 4 formes de sourcils, 2 de cils, 20 ongles | 4,8 Mo (9,8 Mo une fois ouvert) |
| `images/` | Leurs images : peaux, tissus, cheveux, yeux ; le relief de la peau et ses détails (`relief-*`, `detail-*`, `ongles.jpg`) | 4,6 Mo |
| `presets/` | La photo des sept départs, prise par le moteur de Forge (« Mes personnages » fait la même de chaque personnage) | 63 Ko |

**Licence** : tout vient des données de base de [MakeHuman](https://github.com/makehumancommunity/makehuman), libres de droits ([CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/deed.fr)) depuis septembre 2020, même dans un jeu vendu, sans citer personne. La licence a été relue dans le [texte officiel](https://github.com/makehumancommunity/makehuman/blob/master/LICENSE.md), partie C, le 27 décembre 2026. Aucun morceau de la communauté (chacun a sa propre licence), aucune capture de mouvement ni aucun code de MakeHuman n'est utilisé.

**Ce que Forge a changé** : les vêtements et les cheveux sont allégés ; la peau qu'une tenue cache est enlevée ; chaque point suit quatre os au plus, choisis pour bien plier (`tools/bones.py`) ; la tenue de sport, le « short seul », le bikini et le slip de bain (`tools/fitted.py`) sont faits par Forge à partir de la peau elle-même ; les images sont réduites et les tissus rendus neutres, pour prendre la couleur choisie.

**Les détails de la peau** (`tools/details.py`, `tools/nails.py`) sont **dessinés par Forge**, par calcul, sur le corps de MakeHuman : aucune photo n'est utilisée. Chaque image `detail-*` range trois détails, un par couleur (rides, veines, taches, rougeurs, poils, barbes…) ; `relief-*` donne les pores, les plis et les tendons pour quatre corps. Forge les mélange sur l'appareil, d'après les curseurs. Sous le maillot de bain, et un centimètre autour, tout est uni.

**Les barbes, les cheveux crépus et bouclés** (`tools/strands.py`) sont **faits par Forge**, eux aussi par calcul : des centaines de petites touffes posées sur la peau, et leurs mèches dessinées (`barbe.png`, `cheveux-crepus.png`, `cheveux-boucles.png`). Les données de MakeHuman n'ont pas de barbe.

**La tenue du soldat de 1944** (`tools/soldier.py`) part de la veste, du pantalon et des chaussures de MakeHuman, refaits par calcul : veste fermée, allongée et serrée à la taille, pantalon rentré dans les guêtres. Le casque, le ceinturon, les bretelles, les poches et la gourde sont **construits et dessinés par Forge** (`equipement-soldat1944.jpg`, `chapeau-casque1944.jpg`). Aucune photo, aucun insigne d'une vraie unité.

**Adultes seulement, toujours habillés** : les formes d'enfant de MakeHuman n'ont pas été reprises, et la peau sous la tenue portée n'est pas dessinée, quelle que soit la recette ; la plus petite tenue est le maillot de bain, et celle que son tissu couvre toujours est effacée des images (`test/characters.test.ts` le vérifie sur tous les choix et sur des recettes écrites à la main).

**Refaire ces fichiers** (méthodes classiques, aucune IA) :

```bash
python3 -I packages/characters/tools/library.py <dossier « assets » du paquet npm ara3d-data 1.4.0> packages/characters/data
```
