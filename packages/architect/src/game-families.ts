/**
 * Les personnages et les objets de jeu (14p) : héros, fantôme, coffre au trésor, pièce d'or,
 * champignon, rocher, fruit, panier, bombe, drapeau, petit monstre, nuage, oiseau, voiture, chien. Ils servent aux jeux prêts à
 * modifier, et se demandent aussi dans la Conception 3D (« un héros au chapeau bleu », « un petit fantôme rouge », « une pomme verte »).
 *
 * 14p-4 : `move` dit ce qui bouge dans une forme. Les personnages d'avant (héros, fantôme, monstre) n'en ont pas
 * besoin : le moteur connaît le nom de leurs pièces, et les modèles déjà faits bougent aussi. Depuis 14q, le
 * héros a des genoux et des coudes ; ceux déjà faits gardent leur démarche.
 *
 * Mêmes règles que les autres familles : cotes en centimètres, milieu du sol en (0, 0, 0), l'avant vers
 * +Z. Leurs identifiants commencent par « jeu- » : une famille que quelqu'un aurait déjà faite sous
 * l'un de ces noms garde sa place.
 */
import type { FamilyDef } from './library.ts';

const heros: FamilyDef = {
  id: 'jeu-heros',
  name: 'Héros',
  icon: '🧭',
  words: ['heros', 'personnage', 'aventurier', 'bonhomme'],
  axes: { hauteur: 'hauteur' },
  main: 'hauteur',
  params: [
    { id: 'hauteur', label: 'Hauteur', kind: 'length', default: 120, min: 20, max: 400 },
    { id: 'chapeau', label: 'Chapeau', kind: 'toggle', default: 1, min: 0, max: 1, words: ['chapeau'] },
    { id: 'sac', label: 'Sac à dos', kind: 'toggle', default: 1, min: 0, max: 1, words: ['sac'] },
  ],
  lets: [{ id: 'u', expr: 'hauteur / 120' }],
  roles: [
    { id: 'habit', label: 'Habit', words: ['habit', 'pull', 'veste'], material: 'tissu', color: '#2f6fd0', main: true },
    { id: 'pantalon', label: 'Pantalon', words: ['pantalon', 'jambe'], material: 'tissu', color: '#4a3b2c' },
    { id: 'chapeau', label: 'Chapeau', words: ['chapeau'], material: 'cuir', color: '#8a5a33' },
    { id: 'foulard', label: 'Foulard', words: ['foulard'], material: 'tissu', color: '#e8453c' },
    { id: 'peau', label: 'Peau', words: ['peau', 'visage'], material: 'plastique', color: '#f2c39a' },
    { id: 'cheveux', label: 'Cheveux', words: ['cheveu', 'cheveux'], material: 'tissu', color: '#5a3a22' },
    { id: 'yeux', label: 'Yeux', words: ['oeil', 'yeux'], material: 'plastique', color: '#1b1d28' },
    { id: 'chaussures', label: 'Chaussures', words: ['chaussure', 'botte'], material: 'cuir', color: '#6b3e26' },
    { id: 'sac', label: 'Sac à dos', words: ['sac'], material: 'cuir', color: '#c98a3a' },
  ],
  parts: [
    // 14q : il a des genoux et des coudes. Ce qui est sous le genou et après le coude le dit (`shin`, `forearm`).
    // Les noms restent ceux d'avant : une application pas encore mise à jour ne connaît pas ces deux mots, et
    // fait alors marcher toute la jambe d'un bloc.
    { name: 'Chaussure', shape: 'sphere', role: 'chaussures', at: ['12 * u', '6 * u', '3 * u'], size: ['18 * u', '12 * u', '27 * u'], mirror: 'x', move: 'shin' },
    { name: 'Jambe', shape: 'cylinder', role: 'pantalon', at: ['11 * u', '12.5 * u', 0], size: ['12 * u', '11 * u', '12 * u'], mirror: 'x', move: 'shin' },
    { name: 'Jambe', shape: 'sphere', role: 'pantalon', at: ['11 * u', '18 * u', 0], size: ['13 * u', '13 * u', '13 * u'], mirror: 'x', move: 'leg' },
    { name: 'Jambe', shape: 'cylinder', role: 'pantalon', at: ['11 * u', '24 * u', 0], size: ['13 * u', '12 * u', '13 * u'], mirror: 'x', move: 'leg' },
    { name: 'Corps', shape: 'sphere', role: 'habit', at: [0, '45 * u', 0], size: ['44 * u', '50 * u', '36 * u'] },
    { name: 'Ceinture', shape: 'cylinder', role: 'chaussures', at: [0, '35 * u', 0], size: ['42.5 * u', '5 * u', '35 * u'] },
    { name: 'Bras', shape: 'sphere', role: 'habit', at: ['22.5 * u', '52 * u', '1 * u'], size: ['13 * u', '21 * u', '14 * u'], rotate: [-10, 0, 20], mirror: 'x', move: 'arm' },
    { name: 'Bras', shape: 'sphere', role: 'habit', at: ['27.5 * u', '40.5 * u', '4.5 * u'], size: ['12 * u', '19 * u', '13 * u'], rotate: [-15, 0, 20], mirror: 'x', move: 'forearm' },
    { name: 'Main', shape: 'sphere', role: 'peau', at: ['30.5 * u', '32 * u', '7 * u'], size: ['11 * u', '11 * u', '11 * u'], mirror: 'x', move: 'forearm' },
    { name: 'Foulard', shape: 'cylinder', role: 'foulard', at: [0, '65 * u', 0], size: ['30 * u', '7 * u', '28 * u'] },
    { name: 'Tête', shape: 'sphere', role: 'peau', at: [0, '86 * u', 0], size: ['48 * u', '46 * u', '46 * u'] },
    { name: 'Œil', shape: 'sphere', role: 'yeux', at: ['9 * u', '86 * u', '21 * u'], size: ['6.5 * u', '10 * u', '5 * u'], mirror: 'x' },
    { name: 'Nez', shape: 'sphere', role: 'peau', at: [0, '80 * u', '24 * u'], size: ['6 * u', '6 * u', '6 * u'] },
    { name: 'Cheveux', shape: 'sphere', role: 'cheveux', at: [0, 'si(chapeau, 90, 93) * u', '-3 * u'], size: ['50 * u', 'si(chapeau, 40, 48) * u', '46 * u'] },
    { name: 'Bord du chapeau', shape: 'cylinder', role: 'chapeau', when: 'chapeau', at: [0, '99 * u', 0], size: ['64 * u', '4 * u', '64 * u'] },
    { name: 'Chapeau', shape: 'cylinder', role: 'chapeau', when: 'chapeau', at: [0, '109 * u', 0], size: ['40 * u', '20 * u', '40 * u'] },
    { name: 'Ruban du chapeau', shape: 'cylinder', role: 'foulard', when: 'chapeau', at: [0, '103.5 * u', 0], size: ['41.5 * u', '5 * u', '41.5 * u'] },
    { name: 'Sac à dos', shape: 'box', role: 'sac', when: 'sac', at: [0, '47 * u', '-21 * u'], size: ['28 * u', '30 * u', '14 * u'] },
  ],
};

const fantome: FamilyDef = {
  id: 'jeu-fantome',
  name: 'Fantôme',
  icon: '👻',
  words: ['fantome', 'spectre'],
  axes: { hauteur: 'hauteur' },
  main: 'hauteur',
  params: [
    { id: 'hauteur', label: 'Hauteur', kind: 'length', default: 110, min: 20, max: 500 },
    { id: 'colere', label: 'En colère', kind: 'toggle', default: 0, min: 0, max: 1, words: ['colere', 'fache', 'mechant'] },
  ],
  lets: [{ id: 'u', expr: 'hauteur / 110' }],
  roles: [
    { id: 'voile', label: 'Voile', words: ['voile', 'corps'], material: 'tissu', color: '#eef1ff', main: true },
    { id: 'yeux', label: 'Yeux et bouche', words: ['oeil', 'yeux', 'bouche'], material: 'plastique', color: '#1b1d28' },
    { id: 'ombre', label: 'Ombre', words: ['ombre'], material: 'tissu', color: '#26304a' },
  ],
  parts: [
    { name: 'Ombre', shape: 'cylinder', role: 'ombre', at: [0, '0.5 * u', 0], size: ['48 * u', 'u', '42 * u'] },
    { name: 'Tête', shape: 'sphere', role: 'voile', at: [0, '76 * u', 0], size: ['70 * u', '68 * u', '62 * u'] },
    { name: 'Voile', shape: 'cylinder', role: 'voile', at: [0, '53 * u', 0], size: ['70 * u', '46 * u', '62 * u'] },
    { name: 'Pan du voile', shape: 'sphere', role: 'voile', repeat: 7, at: ['cos(i * 360 / 7 + 13) * 24 * u', '30 * u', 'sin(i * 360 / 7 + 13) * 20.5 * u'], size: ['22 * u', '26 * u', '21 * u'] },
    { name: 'Bras', shape: 'sphere', role: 'voile', at: ['37 * u', '58 * u', '12 * u'], size: ['16 * u', '14 * u', '24 * u'], mirror: 'x' },
    { name: 'Œil', shape: 'sphere', role: 'yeux', at: ['13 * u', '82 * u', '27.5 * u'], size: ['12 * u', '18 * u', '9 * u'], mirror: 'x' },
    { name: 'Bouche', shape: 'sphere', role: 'yeux', at: [0, '63 * u', '29.5 * u'], size: ['si(colere, 22, 13) * u', 'si(colere, 8, 11) * u', '7 * u'] },
    { name: 'Sourcil', shape: 'box', role: 'yeux', when: 'colere', at: ['14 * u', '95 * u', '26 * u'], size: ['19 * u', '5 * u', '6 * u'], rotate: [0, 0, 24], mirror: 'x' },
  ],
};

const coffre: FamilyDef = {
  id: 'jeu-coffre',
  name: 'Coffre au trésor',
  icon: '🧰',
  words: ['coffre', 'tresor'],
  axes: { largeur: 'largeur', longueur: 'largeur', profondeur: 'profondeur', hauteur: 'hauteur' },
  main: 'largeur',
  params: [
    { id: 'largeur', label: 'Largeur', kind: 'length', default: 90, min: 15, max: 400 },
    { id: 'profondeur', label: 'Profondeur', kind: 'length', default: 60, min: 10, max: 300, follows: 'largeur' },
    { id: 'hauteur', label: 'Hauteur', kind: 'length', default: 70, min: 10, max: 300, follows: 'largeur' },
  ],
  lets: [
    { id: 'caisse', expr: 'hauteur * 0.55' },
    { id: 'fer', expr: 'largeur * 0.09' },
    { id: 'relief', expr: 'largeur * 0.03' },
  ],
  roles: [
    { id: 'bois', label: 'Bois', words: ['caisse', 'couvercle'], material: 'bois', color: '#96602f', main: true },
    { id: 'ferrures', label: 'Ferrures', words: ['ferrure', 'serrure'], material: 'or', color: '#e8b93c' },
    { id: 'trou', label: 'Trou de la serrure', words: ['trou'], material: 'plastique', color: '#2a1c10' },
  ],
  parts: [
    { name: 'Caisse', shape: 'box', role: 'bois', at: [0, 'caisse / 2', 0], size: ['largeur - 2 * relief', 'caisse', 'profondeur - 2 * relief'] },
    { name: 'Couvercle', shape: 'cylinder', role: 'bois', at: [0, 'caisse', 0], size: ['2 * (hauteur - caisse - relief)', 'largeur - 2 * relief', 'profondeur - 2 * relief'], rotate: [0, 0, 90] },
    { name: 'Cerclage', shape: 'box', role: 'ferrures', at: [0, 'caisse', 0], size: ['largeur', 'hauteur * 0.07', 'profondeur'] },
    { name: 'Bande de la caisse', shape: 'box', role: 'ferrures', at: ['largeur * 0.32', 'caisse / 2', 0], size: ['fer', 'caisse', 'profondeur'], mirror: 'x' },
    { name: 'Bande du couvercle', shape: 'cylinder', role: 'ferrures', at: ['largeur * 0.32', 'caisse', 0], size: ['2 * (hauteur - caisse)', 'fer', 'profondeur'], rotate: [0, 0, 90], mirror: 'x' },
    { name: 'Serrure', shape: 'box', role: 'ferrures', at: [0, 'caisse', 'profondeur / 2 - relief / 2'], size: ['largeur * 0.17', 'hauteur * 0.28', 'relief * 2'] },
    { name: 'Trou de la serrure', shape: 'sphere', role: 'trou', at: [0, 'caisse', 'profondeur / 2 + relief / 2'], size: ['largeur * 0.05', 'hauteur * 0.1', 'relief'] },
  ],
};

const piece: FamilyDef = {
  id: 'jeu-piece',
  name: 'Pièce d’or',
  icon: '🪙',
  words: ['piece d or', 'piece de monnaie'],
  axes: { diametre: 'diametre', hauteur: 'diametre', largeur: 'diametre' },
  main: 'diametre',
  params: [
    { id: 'diametre', label: 'Diamètre', kind: 'length', default: 50, min: 2, max: 300 },
    { id: 'epaisseur', label: 'Épaisseur', kind: 'length', default: 9, min: 0.3, max: 80, follows: 'diametre' },
  ],
  roles: [
    { id: 'or', label: 'Or', words: ['or', 'bord'], material: 'or', color: '#ffc933', main: true },
    { id: 'dessin', label: 'Dessin', words: ['dessin'], material: 'or', color: '#d98a17' },
  ],
  parts: [
    { name: 'Pièce', shape: 'cylinder', role: 'or', at: [0, 'diametre / 2', 0], size: ['diametre', 'epaisseur * 0.8', 'diametre'], rotate: [90, 0, 0] },
    { name: 'Creux', shape: 'cylinder', role: 'dessin', at: [0, 'diametre / 2', 0], size: ['diametre * 0.74', 'epaisseur * 0.88', 'diametre * 0.74'], rotate: [90, 0, 0] },
    { name: 'Losange', shape: 'box', role: 'or', at: [0, 'diametre / 2', 0], size: ['diametre * 0.32', 'diametre * 0.32', 'epaisseur'], rotate: [0, 0, 45] },
  ],
};

const champignon: FamilyDef = {
  id: 'jeu-champignon',
  name: 'Champignon',
  icon: '🍄',
  words: ['champignon', 'amanite'],
  axes: { hauteur: 'hauteur', largeur: 'chapeau', diametre: 'chapeau' },
  main: 'hauteur',
  params: [
    { id: 'hauteur', label: 'Hauteur', kind: 'length', default: 60, min: 4, max: 600 },
    { id: 'chapeau', label: 'Largeur du chapeau', kind: 'length', default: 64, min: 4, max: 700, follows: 'hauteur' },
  ],
  lets: [{ id: 'dome', expr: 'hauteur * 0.75' }],
  roles: [
    { id: 'chapeau', label: 'Chapeau', words: ['chapeau'], material: 'plastique', color: '#d9372c', main: true },
    { id: 'pied', label: 'Pied', words: ['pied'], material: 'plastique', color: '#f1e6d2' },
    { id: 'pois', label: 'Pois', words: ['pois', 'point'], material: 'plastique', color: '#fff8ec' },
  ],
  parts: [
    { name: 'Pied', shape: 'cylinder', role: 'pied', at: [0, 'hauteur * 0.28', 0], size: ['chapeau * 0.34', 'hauteur * 0.56', 'chapeau * 0.34'] },
    { name: 'Chapeau', shape: 'sphere', role: 'chapeau', at: [0, 'hauteur - dome / 2', 0], size: ['chapeau', 'dome', 'chapeau'] },
    { name: 'Pois', shape: 'sphere', role: 'pois', repeat: 5, at: ['cos(i * 72 + 20) * chapeau * 0.36', 'hauteur - dome * 0.24', 'sin(i * 72 + 20) * chapeau * 0.36'], size: ['chapeau * 0.17', 'dome * 0.17', 'chapeau * 0.17'] },
    { name: 'Pois du dessus', shape: 'sphere', role: 'pois', at: [0, 'hauteur - dome * 0.03', 0], size: ['chapeau * 0.24', 'dome * 0.06', 'chapeau * 0.24'] },
  ],
};

const rocher: FamilyDef = {
  id: 'jeu-rocher',
  name: 'Rocher',
  icon: '🪨',
  words: ['rocher', 'caillou'],
  axes: { largeur: 'largeur', longueur: 'largeur', profondeur: 'profondeur', hauteur: 'hauteur' },
  main: 'largeur',
  params: [
    { id: 'largeur', label: 'Largeur', kind: 'length', default: 120, min: 5, max: 1500 },
    { id: 'profondeur', label: 'Profondeur', kind: 'length', default: 100, min: 5, max: 1500, follows: 'largeur' },
    { id: 'hauteur', label: 'Hauteur', kind: 'length', default: 75, min: 3, max: 1500, follows: 'largeur' },
  ],
  roles: [
    { id: 'pierre', label: 'Pierre', words: ['pierre'], material: 'pierre', main: true },
    { id: 'mousse', label: 'Mousse', words: ['mousse'], material: 'feuillage', color: '#6f9a4a' },
  ],
  parts: [
    { name: 'Rocher', shape: 'box', role: 'pierre', at: ['-largeur * 0.06', 'hauteur * 0.36', 0], size: ['largeur * 0.7', 'hauteur * 0.72', 'profondeur * 0.74'], rotate: [0, 12, 0] },
    { name: 'Haut du rocher', shape: 'box', role: 'pierre', at: ['-largeur * 0.1', 'hauteur * 0.5', '-profondeur * 0.04'], size: ['largeur * 0.46', 'hauteur', 'profondeur * 0.5'], rotate: [0, 38, 0] },
    { name: 'Petit rocher', shape: 'box', role: 'pierre', at: ['largeur * 0.3', 'hauteur * 0.21', 'profondeur * 0.2'], size: ['largeur * 0.32', 'hauteur * 0.42', 'profondeur * 0.34'], rotate: [0, -25, 0] },
    { name: 'Mousse', shape: 'box', role: 'mousse', at: ['-largeur * 0.1', 'hauteur * 0.985', '-profondeur * 0.04'], size: ['largeur * 0.4', 'hauteur * 0.05', 'profondeur * 0.43'], rotate: [0, 38, 0] },
  ],
};

const fruit: FamilyDef = {
  id: 'jeu-fruit',
  name: 'Fruit',
  icon: '🍎',
  words: ['fruit', 'pomme'],
  axes: { hauteur: 'hauteur' },
  main: 'hauteur',
  params: [
    { id: 'hauteur', label: 'Hauteur', kind: 'length', default: 60, min: 3, max: 300 },
    { id: 'poire', label: 'En forme de poire', kind: 'toggle', default: 0, min: 0, max: 1, words: ['poire'] },
    { id: 'feuille', label: 'Feuille', kind: 'toggle', default: 1, min: 0, max: 1, words: ['feuille'] },
  ],
  lets: [
    { id: 'u', expr: 'hauteur / 60' },
    // Le haut du fruit, d'où part la queue.
    { id: 'haut', expr: 'si(poire, 52, 45) * u' },
  ],
  roles: [
    { id: 'peau', label: 'Peau', words: ['peau'], material: 'plastique', color: '#e8372f', main: true },
    { id: 'poire', label: 'Peau de la poire', words: ['peau de la poire'], material: 'plastique', color: '#b9cc3c', main: true },
    { id: 'queue', label: 'Queue', words: ['queue', 'tige'], material: 'bois', color: '#6b4426' },
    { id: 'feuille', label: 'Feuille', words: ['feuille'], material: 'feuillage', color: '#4fb04a' },
  ],
  parts: [
    // La pomme : plus large que haute, avec un petit creux d'où part la queue.
    { name: 'Pomme', shape: 'sphere', role: 'peau', when: '1 - poire', at: [0, '23 * u', 0], size: ['53 * u', '46 * u', '53 * u'] },
    { name: 'Creux', shape: 'cylinder', role: 'queue', when: '1 - poire', at: [0, '45.2 * u', 0], size: ['13 * u', '1.6 * u', '13 * u'] },
    { name: 'Bas de la poire', shape: 'sphere', role: 'poire', when: 'poire', at: [0, '20 * u', 0], size: ['42 * u', '40 * u', '42 * u'] },
    { name: 'Haut de la poire', shape: 'sphere', role: 'poire', when: 'poire', at: [0, '37 * u', 0], size: ['25 * u', '32 * u', '25 * u'] },
    { name: 'Queue', shape: 'cylinder', role: 'queue', at: ['1.5 * u', 'haut + 3 * u', 0], size: ['4 * u', '12 * u', '4 * u'], rotate: [0, 0, -14] },
    { name: 'Feuille', shape: 'sphere', role: 'feuille', when: 'feuille', at: ['11 * u', 'haut + 5 * u', 0], size: ['19 * u', '4 * u', '11 * u'], rotate: [0, 0, 24] },
  ],
  variants: [{ words: ['poire'], name: 'Poire', params: { poire: 1 } }],
};

const panier: FamilyDef = {
  id: 'jeu-panier',
  name: 'Panier',
  icon: '🧺',
  words: ['panier', 'corbeille'],
  axes: { largeur: 'largeur', hauteur: 'hauteur' },
  main: 'largeur',
  params: [
    { id: 'largeur', label: 'Largeur', kind: 'length', default: 80, min: 10, max: 400 },
    { id: 'hauteur', label: 'Hauteur (sans l’anse)', kind: 'length', default: 45, min: 5, max: 300, follows: 'largeur' },
    { id: 'anse', label: 'Anse', kind: 'toggle', default: 1, min: 0, max: 1, words: ['anse', 'poignee'] },
  ],
  lets: [
    { id: 'l', expr: 'largeur' },
    { id: 'h', expr: 'hauteur' },
    // L'anse est une arche faite de petits bâtons, assez haute pour se voir même d'en haut.
    { id: 'rayon', expr: 'l * 0.44' },
    { id: 'arche', expr: 'l * 0.62' },
    // Sur un panier très plat, elle part du sol sans passer dessous.
    { id: 'attache', expr: 'max(h, l * 0.1)' },
  ],
  roles: [
    { id: 'osier', label: 'Osier', words: ['osier', 'corps'], material: 'bois', color: '#c98f4a', main: true },
    { id: 'tresse', label: 'Tresse et anse', words: ['tresse', 'anse', 'bord'], material: 'bois', color: '#9a6530' },
    { id: 'fond', label: 'Intérieur', words: ['interieur', 'fond', 'tissu'], material: 'tissu', color: '#5a3a20' },
  ],
  parts: [
    { name: 'Bas du panier', shape: 'cylinder', role: 'osier', at: [0, 'h * 0.17', 0], size: ['l * 0.76', 'h * 0.34', 'l * 0.62'] },
    { name: 'Milieu du panier', shape: 'cylinder', role: 'osier', at: [0, 'h * 0.5', 0], size: ['l * 0.86', 'h * 0.34', 'l * 0.7'] },
    { name: 'Haut du panier', shape: 'cylinder', role: 'osier', at: [0, 'h * 0.8', 0], size: ['l * 0.94', 'h * 0.3', 'l * 0.77'] },
    { name: 'Tresse', shape: 'cylinder', role: 'tresse', repeat: 2, at: [0, 'h * (0.34 + i * 0.32)', 0], size: ['l * (0.84 + i * 0.09)', 'h * 0.08', 'l * (0.69 + i * 0.075)'] },
    { name: 'Bord', shape: 'cylinder', role: 'tresse', at: [0, 'h * 0.94', 0], size: ['l', 'h * 0.12', 'l * 0.82'] },
    { name: 'Intérieur', shape: 'cylinder', role: 'fond', at: [0, 'h * 0.98', 0], size: ['l * 0.84', 'h * 0.08', 'l * 0.67'] },
    { name: 'Anse', shape: 'cylinder', role: 'tresse', when: 'anse', repeat: 11, at: ['cos(i * 18) * rayon', 'attache + sin(i * 18) * arche', 0], size: ['l * 0.08', 'l * 0.2', 'l * 0.08'], rotate: [0, 0, 'i * 18'] },
  ],
};

const bombe: FamilyDef = {
  id: 'jeu-bombe',
  name: 'Bombe',
  icon: '💣',
  words: ['bombe', 'petard'],
  axes: { hauteur: 'hauteur' },
  main: 'hauteur',
  params: [
    { id: 'hauteur', label: 'Hauteur', kind: 'length', default: 75, min: 5, max: 400 },
    { id: 'allumee', label: 'Allumée', kind: 'toggle', default: 1, min: 0, max: 1, words: ['allume', 'etincelle', 'feu'] },
  ],
  lets: [{ id: 'u', expr: 'hauteur / 75' }],
  roles: [
    { id: 'corps', label: 'Corps', words: ['corps', 'boule'], material: 'metal', color: '#2b2d3a', main: true },
    { id: 'goulot', label: 'Goulot', words: ['goulot', 'col'], material: 'metal', color: '#4c5063' },
    { id: 'meche', label: 'Mèche', words: ['meche'], material: 'tissu', color: '#d9b27a' },
    { id: 'flamme', label: 'Étincelle', words: ['etincelle', 'flamme'], material: 'lumiere', color: '#ff9a2e' },
    { id: 'coeur', label: 'Cœur de l’étincelle', words: ['coeur'], material: 'lumiere', color: '#ffe66b' },
  ],
  parts: [
    { name: 'Corps', shape: 'sphere', role: 'corps', at: [0, '25 * u', 0], size: ['50 * u', '50 * u', '50 * u'] },
    { name: 'Goulot', shape: 'cylinder', role: 'goulot', at: ['5 * u', '49 * u', 0], size: ['17 * u', '8 * u', '17 * u'], rotate: [0, 0, -14] },
    { name: 'Bas de la mèche', shape: 'cylinder', role: 'meche', at: ['8 * u', '57 * u', 0], size: ['4 * u', '14 * u', '4 * u'], rotate: [0, 0, -14] },
    { name: 'Bout de la mèche', shape: 'cylinder', role: 'meche', at: ['13 * u', '65 * u', 0], size: ['4 * u', '10 * u', '4 * u'], rotate: [0, 0, -52] },
    { name: 'Étincelle', shape: 'box', role: 'flamme', when: 'allumee', repeat: 3, at: ['18.5 * u', '68.5 * u', 0], size: ['15 * u', '4 * u', '4 * u'], rotate: [0, 0, 'i * 60'] },
    { name: 'Cœur de l’étincelle', shape: 'sphere', role: 'coeur', when: 'allumee', at: ['18.5 * u', '68.5 * u', 0], size: ['9 * u', '9 * u', '9 * u'] },
  ],
};

const drapeau: FamilyDef = {
  id: 'jeu-drapeau',
  name: 'Drapeau',
  icon: '🚩',
  words: ['drapeau', 'fanion', 'banniere'],
  axes: { hauteur: 'hauteur', largeur: 'toile', longueur: 'toile' },
  main: 'hauteur',
  params: [
    { id: 'hauteur', label: 'Hauteur du mât', kind: 'length', default: 180, min: 15, max: 1200 },
    { id: 'toile', label: 'Longueur du drapeau', kind: 'length', default: 80, min: 6, max: 600, follows: 'hauteur' },
    { id: 'leve', label: 'Levé en haut du mât', kind: 'toggle', default: 1, min: 0, max: 1, words: ['leve', 'hisse'] },
  ],
  lets: [
    { id: 'mat', expr: 'hauteur * 0.036' },
    { id: 'l', expr: 'toile' },
    { id: 'h', expr: 'min(l * 0.62, hauteur * 0.45)' },
    // Baissé, il pend près du sol : on voit tout de suite qu'on n'y est pas encore passé.
    { id: 'y', expr: 'si(leve, hauteur * 0.93 - h / 2, hauteur * 0.1 + h / 2)' },
  ],
  roles: [
    { id: 'toile', label: 'Drapeau', words: ['toile', 'tissu'], material: 'tissu', color: '#ff7a2f', main: true },
    { id: 'bande', label: 'Bande du milieu', words: ['bande'], material: 'tissu', color: '#ffd45c' },
    { id: 'mat', label: 'Mât', words: ['mat', 'poteau'], material: 'plastique', color: '#f1f1ec' },
    { id: 'boule', label: 'Boule et socle', words: ['boule', 'socle', 'pied'], material: 'or', color: '#e2b33c' },
  ],
  parts: [
    { name: 'Socle', shape: 'cylinder', role: 'boule', at: [0, 'hauteur * 0.02', 0], size: ['hauteur * 0.16', 'hauteur * 0.04', 'hauteur * 0.16'] },
    { name: 'Mât', shape: 'cylinder', role: 'mat', at: [0, 'hauteur * 0.49', 0], size: ['mat', 'hauteur * 0.94', 'mat'] },
    { name: 'Boule', shape: 'sphere', role: 'boule', at: [0, 'hauteur * 0.965', 0], size: ['hauteur * 0.07', 'hauteur * 0.07', 'hauteur * 0.07'] },
    // La toile ondule : quatre pans, un coup vers l'avant, un coup vers l'arrière.
    { name: 'Pan du drapeau', shape: 'box', role: 'toile', repeat: 4, at: ['mat / 2 + l * (0.125 + i * 0.25)', 'y', 'cos(i * 180) * l * 0.02'], size: ['l * 0.262', 'h', 'l * 0.035'], rotate: [0, 'cos(i * 180) * -17', 0] },
    { name: 'Bande', shape: 'box', role: 'bande', repeat: 4, at: ['mat / 2 + l * (0.125 + i * 0.25)', 'y', 'cos(i * 180) * l * 0.02'], size: ['l * 0.264', 'h * 0.3', 'l * 0.05'], rotate: [0, 'cos(i * 180) * -17', 0] },
  ],
  variants: [{ words: ['baisse'], name: 'Drapeau baissé', params: { leve: 0 } }],
};

const monstre: FamilyDef = {
  id: 'jeu-monstre',
  name: 'Petit monstre',
  icon: '👾',
  words: ['monstre', 'ennemi'],
  axes: { hauteur: 'hauteur' },
  main: 'hauteur',
  params: [
    { id: 'hauteur', label: 'Hauteur (sans les piquants)', kind: 'length', default: 60, min: 10, max: 400 },
    { id: 'piquants', label: 'Piquants sur le dos', kind: 'toggle', default: 0, min: 0, max: 1, words: ['piquant', 'pique', 'epine'] },
  ],
  lets: [{ id: 'u', expr: 'hauteur / 60' }],
  roles: [
    { id: 'corps', label: 'Corps', words: ['corps', 'peau'], material: 'plastique', color: '#8e4fd6', main: true },
    { id: 'ventre', label: 'Ventre', words: ['ventre'], material: 'plastique', color: '#e4c8ff' },
    { id: 'pieds', label: 'Pieds et cornes', words: ['pied', 'corne'], material: 'plastique', color: '#ff9a3d' },
    { id: 'piquants', label: 'Piquants', words: ['piquant', 'pique', 'epine'], material: 'metal', color: '#e8ebf2' },
    { id: 'blanc', label: 'Blanc des yeux et dents', words: ['dent'], material: 'plastique', color: '#ffffff' },
    { id: 'yeux', label: 'Yeux et sourcils', words: ['oeil', 'yeux', 'sourcil'], material: 'plastique', color: '#1b1d28' },
  ],
  parts: [
    { name: 'Pied', shape: 'sphere', role: 'pieds', at: ['13 * u', '5.5 * u', '4 * u'], size: ['19 * u', '11 * u', '27 * u'], mirror: 'x' },
    { name: 'Corps', shape: 'sphere', role: 'corps', at: [0, '33 * u', 0], size: ['60 * u', '54 * u', '54 * u'] },
    { name: 'Ventre', shape: 'sphere', role: 'ventre', at: [0, '24 * u', '7 * u'], size: ['44 * u', '32 * u', '43 * u'] },
    // Les yeux débordent sur les côtés : on les voit aussi de profil.
    { name: 'Blanc de l’œil', shape: 'sphere', role: 'blanc', at: ['14 * u', '40 * u', '17.5 * u'], size: ['21 * u', '23 * u', '18 * u'], mirror: 'x' },
    { name: 'Œil', shape: 'sphere', role: 'yeux', at: ['16 * u', '39 * u', '23.5 * u'], size: ['11 * u', '13 * u', '9 * u'], mirror: 'x' },
    { name: 'Sourcil', shape: 'box', role: 'yeux', at: ['15 * u', '51.5 * u', '20 * u'], size: ['24 * u', '5 * u', '12 * u'], rotate: [0, 18, 20], mirror: 'x' },
    { name: 'Dent', shape: 'cone', role: 'blanc', at: ['6 * u', '22 * u', '28 * u'], size: ['6 * u', '7 * u', '5 * u'], rotate: [180, 0, 0], mirror: 'x' },
    { name: 'Corne', shape: 'cone', role: 'pieds', when: '1 - piquants', at: ['17 * u', '58 * u', '-3 * u'], size: ['11 * u', '17 * u', '11 * u'], rotate: [0, 0, -24], mirror: 'x' },
    // En éventail sur le dos, d'avant en arrière et sur les côtés : on n'a pas envie de sauter dessus.
    { name: 'Piquant du dos', shape: 'cone', role: 'piquants', when: 'piquants', repeat: 4, at: [0, '33 * u + cos(i * 38 - 38) * 33 * u', '-3 * u - sin(i * 38 - 38) * 31 * u'], size: ['13 * u', '22 * u', '13 * u'], rotate: ['38 - i * 38', 0, 0] },
    { name: 'Piquant du côté', shape: 'cone', role: 'piquants', when: 'piquants', repeat: 2, at: ['22 * u', '55 * u', '(3 - i * 19) * u'], size: ['12 * u', '19 * u', '12 * u'], rotate: [0, 0, -42], mirror: 'x' },
  ],
};

const nuage: FamilyDef = {
  id: 'jeu-nuage',
  name: 'Nuage',
  icon: '☁️',
  words: ['nuage'],
  axes: { largeur: 'largeur', longueur: 'largeur', hauteur: 'hauteur' },
  main: 'largeur',
  params: [
    { id: 'largeur', label: 'Largeur', kind: 'length', default: 200, min: 20, max: 3000 },
    { id: 'hauteur', label: 'Hauteur', kind: 'length', default: 95, min: 8, max: 1500, follows: 'largeur' },
  ],
  lets: [
    { id: 'l', expr: 'largeur' },
    { id: 'h', expr: 'hauteur' },
  ],
  roles: [
    { id: 'nuage', label: 'Nuage', words: ['nuage', 'coton'], material: 'enduit', color: '#ffffff', main: true },
    { id: 'dessous', label: 'Dessous', words: ['dessous'], material: 'enduit', color: '#dcebfa' },
  ],
  parts: [
    { name: 'Dessous', shape: 'sphere', role: 'dessous', at: [0, 'h * 0.2', 0], size: ['l * 0.94', 'h * 0.4', 'l * 0.36'] },
    { name: 'Boule de gauche', shape: 'sphere', role: 'nuage', at: ['-l * 0.32', 'h * 0.34', 0], size: ['l * 0.36', 'h * 0.52', 'l * 0.3'] },
    { name: 'Boule du milieu', shape: 'sphere', role: 'nuage', at: ['-l * 0.08', 'h * 0.6', 0], size: ['l * 0.44', 'h * 0.8', 'l * 0.36'] },
    { name: 'Boule haute', shape: 'sphere', role: 'nuage', at: ['l * 0.15', 'h * 0.49', 'l * 0.03'], size: ['l * 0.36', 'h * 0.64', 'l * 0.32'] },
    { name: 'Boule de droite', shape: 'sphere', role: 'nuage', at: ['l * 0.34', 'h * 0.31', 0], size: ['l * 0.32', 'h * 0.44', 'l * 0.27'] },
  ],
};

const oiseau: FamilyDef = {
  id: 'jeu-oiseau',
  name: 'Oiseau',
  icon: '🐦',
  words: ['oiseau', 'moineau', 'perroquet'],
  axes: { hauteur: 'hauteur' },
  main: 'hauteur',
  params: [
    { id: 'hauteur', label: 'Hauteur', kind: 'length', default: 50, min: 5, max: 400 },
    { id: 'huppe', label: 'Huppe', kind: 'toggle', default: 1, min: 0, max: 1, words: ['huppe', 'crete'] },
  ],
  lets: [{ id: 'u', expr: 'hauteur / 50' }],
  roles: [
    { id: 'plumes', label: 'Plumes', words: ['plume', 'corps'], material: 'plastique', color: '#2f8fe0', main: true },
    { id: 'ailes', label: 'Ailes et queue', words: ['aile', 'queue'], material: 'plastique', color: '#1b5fb0' },
    { id: 'ventre', label: 'Ventre', words: ['ventre'], material: 'plastique', color: '#fff3d6' },
    { id: 'bec', label: 'Bec et pattes', words: ['bec', 'patte'], material: 'plastique', color: '#ff9a2e' },
    { id: 'blanc', label: 'Blanc des yeux', words: ['blanc'], material: 'plastique', color: '#ffffff' },
    { id: 'yeux', label: 'Yeux', words: ['oeil', 'yeux'], material: 'plastique', color: '#1b1d28' },
  ],
  parts: [
    { name: 'Patte', shape: 'cylinder', role: 'bec', at: ['5 * u', '4.5 * u', 0], size: ['2.4 * u', '9 * u', '2.4 * u'], mirror: 'x', move: 'leg' },
    { name: 'Doigts', shape: 'sphere', role: 'bec', at: ['5 * u', '1.5 * u', '2.5 * u'], size: ['7 * u', '3 * u', '10 * u'], mirror: 'x', move: 'leg' },
    { name: 'Corps', shape: 'sphere', role: 'plumes', at: [0, '20 * u', '-1 * u'], size: ['27 * u', '27 * u', '36 * u'], rotate: [-14, 0, 0] },
    { name: 'Ventre', shape: 'sphere', role: 'ventre', at: [0, '17.5 * u', '4 * u'], size: ['22 * u', '22 * u', '28 * u'], rotate: [-14, 0, 0] },
    { name: 'Tête', shape: 'sphere', role: 'plumes', at: [0, '36 * u', '10 * u'], size: ['25 * u', '24 * u', '24 * u'] },
    { name: 'Blanc de l’œil', shape: 'sphere', role: 'blanc', at: ['7.5 * u', '38 * u', '18 * u'], size: ['8.5 * u', '9.5 * u', '7 * u'], mirror: 'x' },
    { name: 'Œil', shape: 'sphere', role: 'yeux', at: ['8.2 * u', '38 * u', '20.5 * u'], size: ['4.6 * u', '5.4 * u', '4 * u'], mirror: 'x' },
    { name: 'Bec', shape: 'cone', role: 'bec', at: [0, '33.5 * u', '26 * u'], size: ['8 * u', '12 * u', '7 * u'], rotate: [90, 0, 0] },
    { name: 'Huppe', shape: 'cone', role: 'ailes', when: 'huppe', repeat: 3, at: [0, '(48 - i * 1.2) * u', '(9 - i * 4) * u'], size: ['4.5 * u', '9 * u', '5 * u'], rotate: ['-18 - i * 24', 0, 0] },
    // Repliées le long du corps : elles s'ouvrent en vol, autour de l'épaule.
    { name: 'Aile', shape: 'sphere', role: 'ailes', at: ['14 * u', '20 * u', '-3 * u'], size: ['5 * u', '20 * u', '27 * u'], rotate: [-20, 0, 10], mirror: 'x', move: 'wing' },
    { name: 'Bout de l’aile', shape: 'sphere', role: 'ailes', at: ['15 * u', '15.5 * u', '-13 * u'], size: ['3.6 * u', '9 * u', '20 * u'], rotate: [-28, 0, 10], mirror: 'x', move: 'wing' },
    { name: 'Queue', shape: 'box', role: 'ailes', repeat: 3, at: ['(i - 1) * 4 * u', '15 * u', '-23 * u'], size: ['6 * u', '2 * u', '17 * u'], rotate: [-16, '(i - 1) * -14', 0], move: 'tail' },
  ],
};

const voiture: FamilyDef = {
  id: 'jeu-voiture',
  name: 'Voiture',
  icon: '🚗',
  words: ['voiture', 'auto', 'bolide'],
  axes: { longueur: 'longueur', largeur: 'largeur', hauteur: 'hauteur' },
  main: 'longueur',
  params: [
    { id: 'longueur', label: 'Longueur', kind: 'length', default: 180, min: 15, max: 1200 },
    { id: 'largeur', label: 'Largeur', kind: 'length', default: 96, min: 8, max: 600, follows: 'longueur' },
    { id: 'hauteur', label: 'Hauteur', kind: 'length', default: 84, min: 7, max: 500, follows: 'longueur' },
    { id: 'aileron', label: 'Aileron', kind: 'toggle', default: 0, min: 0, max: 1, words: ['aileron'] },
  ],
  lets: [
    { id: 'l', expr: 'longueur' },
    { id: 'w', expr: 'largeur' },
    { id: 'h', expr: 'hauteur' },
    { id: 'roue', expr: 'min(l * 0.21, h * 0.46)' },
    { id: 'pneu', expr: 'w * 0.17' },
    { id: 'bas', expr: 'roue * 0.4' },
  ],
  roles: [
    { id: 'carrosserie', label: 'Carrosserie', words: ['carrosserie', 'corps', 'capot'], material: 'plastique', color: '#e23b34', main: true },
    { id: 'vitres', label: 'Vitres', words: ['vitre', 'fenetre'], material: 'plastique', color: '#26364f' },
    { id: 'pneus', label: 'Pneus', words: ['pneu'], material: 'tissu', color: '#23242c' },
    { id: 'jantes', label: 'Jantes et pare-chocs', words: ['jante', 'pare choc'], material: 'metal', color: '#d6dbe4' },
    { id: 'phares', label: 'Phares', words: ['phare', 'lumiere'], material: 'lumiere', color: '#fff2b8' },
    { id: 'feux', label: 'Feux arrière', words: ['feu'], material: 'lumiere', color: '#ff4a3d' },
  ],
  parts: [
    { name: 'Bas de caisse', shape: 'box', role: 'carrosserie', at: [0, 'bas + h * 0.17', 0], size: ['w * 0.86', 'h * 0.34', 'l * 0.94'] },
    { name: 'Capot arrondi', shape: 'cylinder', role: 'carrosserie', at: [0, 'bas + h * 0.3', 0], size: ['h * 0.3', 'w * 0.86', 'l * 0.96'], rotate: [0, 0, 90] },
    { name: 'Vitres', shape: 'cylinder', role: 'vitres', at: [0, 'h * 0.66', '-l * 0.05'], size: ['h * 0.58', 'w * 0.74', 'l * 0.52'], rotate: [0, 0, 90] },
    { name: 'Toit', shape: 'box', role: 'carrosserie', at: [0, 'h * 0.965', '-l * 0.05'], size: ['w * 0.66', 'h * 0.07', 'l * 0.26'] },
    { name: 'Montant', shape: 'box', role: 'carrosserie', at: [0, 'h * 0.7', '-l * 0.05'], size: ['w * 0.76', 'h * 0.52', 'l * 0.05'] },
    { name: 'Pare-chocs', shape: 'box', role: 'jantes', at: [0, 'bas + h * 0.07', 'l * 0.47'], size: ['w * 0.9', 'h * 0.09', 'l * 0.06'], mirror: 'z' },
    { name: 'Phare', shape: 'sphere', role: 'phares', at: ['w * 0.29', 'bas + h * 0.24', 'l * 0.462'], size: ['min(w * 0.19, h * 0.22)', 'min(w * 0.17, h * 0.2)', 'l * 0.05'], mirror: 'x' },
    { name: 'Feu arrière', shape: 'box', role: 'feux', at: ['w * 0.31', 'bas + h * 0.24', '-l * 0.468'], size: ['w * 0.16', 'h * 0.1', 'l * 0.03'], mirror: 'x' },
    { name: 'Aileron', shape: 'box', role: 'carrosserie', when: 'aileron', at: [0, 'h * 0.79', '-l * 0.44'], size: ['w * 0.86', 'h * 0.05', 'l * 0.11'], rotate: [8, 0, 0] },
    { name: 'Pied de l’aileron', shape: 'box', role: 'jantes', when: 'aileron', at: ['w * 0.27', 'h * 0.66', '-l * 0.43'], size: ['w * 0.04', 'h * 0.24', 'l * 0.05'], mirror: 'x' },
    { name: 'Pneu', shape: 'cylinder', role: 'pneus', at: ['w / 2 - pneu / 2', 'roue / 2', 'l * 0.29'], size: ['roue', 'pneu', 'roue'], rotate: [0, 0, 90], mirror: 'xz', move: 'wheel' },
    // Trois branches claires sur chaque jante : on voit la roue tourner.
    { name: 'Moyeu', shape: 'cylinder', role: 'jantes', at: ['w / 2 - pneu * 0.44', 'roue / 2', 'l * 0.29'], size: ['roue * 0.34', 'pneu', 'roue * 0.34'], rotate: [0, 0, 90], mirror: 'xz', move: 'wheel' },
    { name: 'Branche de la jante', shape: 'box', role: 'jantes', repeat: 3, at: ['w / 2 - pneu * 0.46', 'roue / 2', 'l * 0.29'], size: ['pneu', 'roue * 0.74', 'roue * 0.13'], rotate: ['i * 60', 0, 0], mirror: 'xz', move: 'wheel' },
  ],
  variants: [{ words: ['voiture de course', 'voiture de sport'], name: 'Voiture de course', params: { aileron: 1, hauteur: 66 } }],
};

const chien: FamilyDef = {
  id: 'jeu-chien',
  name: 'Chien',
  icon: '🐶',
  words: ['chien', 'chiot'],
  axes: { hauteur: 'hauteur' },
  main: 'hauteur',
  params: [
    { id: 'hauteur', label: 'Hauteur', kind: 'length', default: 70, min: 8, max: 400 },
    { id: 'taches', label: 'Tache sur le dos', kind: 'toggle', default: 1, min: 0, max: 1, words: ['tache'] },
    { id: 'collier', label: 'Collier', kind: 'toggle', default: 1, min: 0, max: 1, words: ['collier'] },
  ],
  lets: [{ id: 'u', expr: 'hauteur / 70' }],
  roles: [
    { id: 'poil', label: 'Poil', words: ['poil', 'corps'], material: 'tissu', color: '#d79a55', main: true },
    { id: 'oreilles', label: 'Oreilles et tache', words: ['oreille', 'tache'], material: 'tissu', color: '#7a4a26' },
    { id: 'museau', label: 'Museau et pattes', words: ['museau', 'patte'], material: 'tissu', color: '#fbeedb' },
    { id: 'nez', label: 'Nez et yeux', words: ['nez', 'truffe', 'oeil', 'yeux'], material: 'plastique', color: '#1b1d28' },
    { id: 'collier', label: 'Collier', words: ['collier'], material: 'cuir', color: '#e23b34' },
    { id: 'medaille', label: 'Médaille', words: ['medaille'], material: 'or', color: '#ffc933' },
  ],
  parts: [
    // Quatre pattes, deux rangs : en marchant, elles vont en diagonale.
    { name: 'Patte', shape: 'cylinder', role: 'poil', at: ['8.5 * u', '14 * u', '17 * u'], size: ['9 * u', '20 * u', '9 * u'], mirror: 'xz', move: 'leg' },
    { name: 'Bout de la patte', shape: 'sphere', role: 'museau', at: ['8.5 * u', '4 * u', '18.5 * u'], size: ['11 * u', '8 * u', '14 * u'], mirror: 'x', move: 'leg' },
    { name: 'Bout de la patte arrière', shape: 'sphere', role: 'museau', at: ['8.5 * u', '4 * u', '-15.5 * u'], size: ['11 * u', '8 * u', '14 * u'], mirror: 'x', move: 'leg' },
    { name: 'Corps', shape: 'sphere', role: 'poil', at: [0, '29 * u', '-1 * u'], size: ['29 * u', '27 * u', '56 * u'] },
    { name: 'Tache', shape: 'sphere', role: 'oreilles', when: 'taches', at: ['4 * u', '35 * u', '-10 * u'], size: ['20 * u', '16 * u', '22 * u'] },
    { name: 'Cou', shape: 'cylinder', role: 'poil', at: [0, '37 * u', '20 * u'], size: ['17 * u', '18 * u', '17 * u'], rotate: [28, 0, 0] },
    { name: 'Collier', shape: 'cylinder', role: 'collier', when: 'collier', at: [0, '40 * u', '21.6 * u'], size: ['19.5 * u', '4 * u', '19.5 * u'], rotate: [28, 0, 0] },
    { name: 'Médaille', shape: 'sphere', role: 'medaille', when: 'collier', at: [0, '34 * u', '30.5 * u'], size: ['5 * u', '6 * u', '3 * u'] },
    { name: 'Tête', shape: 'sphere', role: 'poil', at: [0, '54 * u', '27 * u'], size: ['31 * u', '30 * u', '29 * u'] },
    { name: 'Museau', shape: 'sphere', role: 'museau', at: [0, '49 * u', '41 * u'], size: ['17 * u', '14 * u', '20 * u'] },
    { name: 'Truffe', shape: 'sphere', role: 'nez', at: [0, '53 * u', '50 * u'], size: ['8 * u', '6 * u', '5 * u'] },
    { name: 'Œil', shape: 'sphere', role: 'nez', at: ['8 * u', '58 * u', '39 * u'], size: ['5 * u', '7 * u', '4 * u'], mirror: 'x' },
    { name: 'Oreille', shape: 'sphere', role: 'oreilles', at: ['15.5 * u', '54 * u', '24 * u'], size: ['8 * u', '25 * u', '15 * u'], rotate: [0, 0, 14], mirror: 'x' },
    { name: 'Queue', shape: 'sphere', role: 'poil', at: [0, '42 * u', '-32 * u'], size: ['7 * u', '22 * u', '7 * u'], rotate: [-38, 0, 0], move: 'tail' },
    { name: 'Bout de la queue', shape: 'sphere', role: 'museau', at: [0, '50 * u', '-38 * u'], size: ['7 * u', '9 * u', '7 * u'], rotate: [-38, 0, 0], move: 'tail' },
  ],
};

export const GAME_FAMILIES: readonly FamilyDef[] = [heros, fantome, coffre, piece, champignon, rocher, fruit, panier, bombe, drapeau, monstre, nuage, oiseau, voiture, chien];
