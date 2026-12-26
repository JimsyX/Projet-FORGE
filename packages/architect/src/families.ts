/**
 * La première bibliothèque de formes (14f) : 12 familles d'objets, décrites comme des données, puis les
 * personnages et les objets de jeu (14p, voir game-families.ts).
 * Toutes les cotes sont en centimètres. Repère : le milieu du sol sous l'objet est en (0, 0, 0),
 * Y monte, l'avant de l'objet regarde vers +Z ; une position de pièce est celle de son centre.
 *
 * On peut la copier, la modifier et l'enrichir dans Forge (14f-3) : elle est relue et vérifiée
 * par checkLibrary comme n'importe quel fichier importé.
 */

import { GAME_FAMILIES } from './game-families.ts';
import { LIBRARY_FORMAT, LIBRARY_VERSION, type FamilyDef, type ShapeLibraryFile } from './library.ts';

const chaise: FamilyDef = {
  id: 'chaise',
  name: 'Chaise',
  icon: '🪑',
  words: ['chaise'],
  axes: { hauteur: 'hauteur', largeur: 'largeur', longueur: 'largeur', profondeur: 'profondeur' },
  main: 'hauteur',
  params: [
    { id: 'largeur', label: 'Largeur', kind: 'length', default: 44, min: 28, max: 90 },
    { id: 'profondeur', label: 'Profondeur', kind: 'length', default: 44, min: 28, max: 90 },
    { id: 'hauteur', label: 'Hauteur totale', kind: 'length', default: 85, min: 45, max: 140 },
    { id: 'hauteurAssise', label: 'Hauteur de l’assise', kind: 'length', default: 45, min: 20, max: 80, follows: 'hauteur' },
    { id: 'epaisseur', label: 'Épaisseur de l’assise', kind: 'length', default: 3, min: 1.5, max: 10 },
    { id: 'pied', label: 'Épaisseur des pieds', kind: 'length', default: 4, min: 2, max: 10 },
    { id: 'accoudoirs', label: 'Accoudoirs', kind: 'toggle', default: 0, min: 0, max: 1, words: ['accoudoir'] },
  ],
  lets: [
    { id: 'legH', expr: 'max(hauteurAssise - epaisseur, 5)' },
    { id: 'dosH', expr: 'max(hauteur - hauteurAssise, 8)' },
    { id: 'dx', expr: 'largeur / 2 - pied / 2' },
    { id: 'dz', expr: 'profondeur / 2 - pied / 2' },
  ],
  roles: [
    { id: 'assise', label: 'Assise', words: ['assise', 'siege', 'coussin'], material: 'bois', main: true },
    { id: 'dossier', label: 'Dossier', words: ['dossier'], material: 'bois', main: true },
    { id: 'structure', label: 'Structure', words: ['pied', 'structure', 'cadre', 'montant', 'accoudoir'], material: 'bois', main: true },
  ],
  parts: [
    { name: 'Pied', shape: 'box', role: 'structure', at: ['dx', 'legH / 2', 'dz'], size: ['pied', 'legH', 'pied'], mirror: 'xz' },
    { name: 'Assise', shape: 'box', role: 'assise', at: [0, 'hauteurAssise - epaisseur / 2', 0], size: ['largeur', 'epaisseur', 'profondeur'] },
    { name: 'Montant du dossier', shape: 'box', role: 'structure', at: ['dx', 'hauteurAssise + dosH / 2', '-dz'], size: ['pied', 'dosH', 'pied'], mirror: 'x' },
    { name: 'Dossier', shape: 'box', role: 'dossier', at: [0, 'hauteurAssise + dosH * 0.68', '-dz'], size: ['max(largeur - 2 * pied, 4)', 'dosH * 0.5', 'epaisseur'] },
    { name: 'Accoudoir', shape: 'box', role: 'structure', when: 'accoudoirs', at: ['dx', 'hauteurAssise + 22', 0], size: ['pied * 1.3', 'epaisseur', 'profondeur'], mirror: 'x' },
    { name: 'Support d’accoudoir', shape: 'box', role: 'structure', when: 'accoudoirs', at: ['dx', 'hauteurAssise + 11', 'dz'], size: ['pied', 22, 'pied'], mirror: 'x' },
  ],
  variants: [
    { words: ['fauteuil'], name: 'Fauteuil', params: { accoudoirs: 1, largeur: 66, profondeur: 66, hauteur: 92, hauteurAssise: 42, pied: 6, epaisseur: 10 }, materials: { assise: 'tissu', dossier: 'tissu' } },
    { words: ['chaise haute', 'chaise de bar'], name: 'Chaise haute', params: { hauteur: 105, hauteurAssise: 68 } },
    { words: ['chaise d enfant', 'chaise enfant', 'chaise pour enfant'], name: 'Chaise d’enfant', params: { hauteur: 58, hauteurAssise: 30, largeur: 32, profondeur: 32 } },
  ],
};

const tabouret: FamilyDef = {
  id: 'tabouret',
  name: 'Tabouret',
  icon: '🪑',
  words: ['tabouret'],
  axes: { hauteur: 'hauteur', diametre: 'diametre', largeur: 'diametre', longueur: 'diametre', profondeur: 'diametre' },
  main: 'hauteur',
  params: [
    { id: 'diametre', label: 'Diamètre de l’assise', kind: 'length', default: 35, min: 20, max: 70 },
    { id: 'hauteur', label: 'Hauteur', kind: 'length', default: 65, min: 25, max: 110 },
    { id: 'epaisseur', label: 'Épaisseur de l’assise', kind: 'length', default: 4, min: 2, max: 10 },
    { id: 'pied', label: 'Épaisseur des pieds', kind: 'length', default: 3.5, min: 2, max: 8 },
    { id: 'pieds', label: 'Nombre de pieds', kind: 'count', default: 4, min: 3, max: 6, words: ['pied'] },
  ],
  lets: [
    { id: 'legH', expr: 'max(hauteur - epaisseur, 5)' },
    { id: 'r', expr: 'max(diametre / 2 - pied, 1)' },
    { id: 'step', expr: '360 / pieds' },
  ],
  roles: [
    { id: 'assise', label: 'Assise', words: ['assise', 'siege', 'dessus'], material: 'bois', main: true },
    { id: 'structure', label: 'Pieds', words: ['pied', 'structure'], material: 'bois', main: true },
  ],
  parts: [
    { name: 'Assise', shape: 'cylinder', role: 'assise', at: [0, 'hauteur - epaisseur / 2', 0], size: ['diametre', 'epaisseur', 'diametre'] },
    { name: 'Pied', shape: 'box', role: 'structure', repeat: 'pieds', at: ['cos(i * step + 45) * r', 'legH / 2', 'sin(i * step + 45) * r'], size: ['pied', 'legH', 'pied'], rotate: [0, '-(i * step + 45)', 0] },
    { name: 'Repose-pieds', shape: 'box', role: 'structure', repeat: 'pieds', at: ['cos(i * step + 45 + step / 2) * r * cos(step / 2)', 'legH * 0.3', 'sin(i * step + 45 + step / 2) * r * cos(step / 2)'], size: ['2 * r * sin(step / 2)', 'pied * 0.6', 'pied * 0.6'], rotate: [0, '-(i * step + 45 + step / 2) + 90', 0] },
  ],
  variants: [{ words: ['tabouret de bar', 'tabouret haut'], name: 'Tabouret de bar', params: { hauteur: 76 } }],
};

const table: FamilyDef = {
  id: 'table',
  name: 'Table',
  icon: '🍽️',
  words: ['table'],
  axes: { longueur: 'longueur', largeur: 'profondeur', profondeur: 'profondeur', hauteur: 'hauteur', diametre: 'longueur' },
  main: 'longueur',
  params: [
    { id: 'longueur', label: 'Longueur', kind: 'length', default: 140, min: 35, max: 400 },
    { id: 'profondeur', label: 'Largeur', kind: 'length', default: 80, min: 30, max: 200 },
    { id: 'hauteur', label: 'Hauteur', kind: 'length', default: 75, min: 25, max: 115, steady: true },
    { id: 'epaisseur', label: 'Épaisseur du plateau', kind: 'length', default: 3, min: 1.5, max: 10 },
    { id: 'pied', label: 'Épaisseur des pieds', kind: 'length', default: 6, min: 2, max: 12 },
    { id: 'ronde', label: 'Ronde', kind: 'toggle', default: 0, min: 0, max: 1, words: ['ronde', 'rond', 'circulaire'] },
  ],
  lets: [
    { id: 'legH', expr: 'max(hauteur - epaisseur, 5)' },
    { id: 'dx', expr: 'si(ronde, longueur * 0.3, longueur / 2 - pied / 2 - 3)' },
    { id: 'dz', expr: 'si(ronde, longueur * 0.3, profondeur / 2 - pied / 2 - 3)' },
    { id: 'ceinture', expr: 'min(8, legH * 0.25)' },
  ],
  roles: [
    { id: 'plateau', label: 'Plateau', words: ['plateau', 'dessus'], material: 'bois', main: true },
    { id: 'pieds', label: 'Pieds', words: ['pied', 'structure'], material: 'bois', main: true },
  ],
  parts: [
    { name: 'Plateau', shape: 'box', role: 'plateau', when: '1 - ronde', at: [0, 'hauteur - epaisseur / 2', 0], size: ['longueur', 'epaisseur', 'profondeur'] },
    { name: 'Plateau rond', shape: 'cylinder', role: 'plateau', when: 'ronde', at: [0, 'hauteur - epaisseur / 2', 0], size: ['longueur', 'epaisseur', 'longueur'] },
    { name: 'Pied', shape: 'box', role: 'pieds', at: ['dx', 'legH / 2', 'dz'], size: ['pied', 'legH', 'pied'], mirror: 'xz' },
    { name: 'Ceinture (avant et arrière)', shape: 'box', role: 'pieds', when: '1 - ronde', at: [0, 'legH - ceinture / 2', 'dz'], size: ['2 * dx', 'ceinture', 2], mirror: 'z' },
    { name: 'Ceinture (côtés)', shape: 'box', role: 'pieds', when: '1 - ronde', at: ['dx', 'legH - ceinture / 2', 0], size: [2, 'ceinture', '2 * dz'], mirror: 'x' },
  ],
  variants: [
    { words: ['table basse', 'table de salon'], name: 'Table basse', params: { hauteur: 42, longueur: 110, profondeur: 60 } },
    { words: ['table de chevet', 'table de nuit', 'chevet'], name: 'Table de chevet', params: { hauteur: 55, longueur: 45, profondeur: 40 } },
    { words: ['gueridon'], name: 'Guéridon', params: { ronde: 1, longueur: 60, hauteur: 70 } },
    { words: ['table de jardin'], name: 'Table de jardin', materials: { plateau: 'pin', pieds: 'metal' } },
  ],
};

const bureau: FamilyDef = {
  id: 'bureau',
  name: 'Bureau',
  icon: '🖥️',
  words: ['bureau', 'secretaire'],
  axes: { longueur: 'longueur', largeur: 'profondeur', profondeur: 'profondeur', hauteur: 'hauteur' },
  main: 'longueur',
  params: [
    { id: 'longueur', label: 'Longueur', kind: 'length', default: 120, min: 60, max: 240 },
    { id: 'profondeur', label: 'Profondeur', kind: 'length', default: 60, min: 35, max: 100 },
    { id: 'hauteur', label: 'Hauteur', kind: 'length', default: 75, min: 50, max: 115, steady: true },
    { id: 'epaisseur', label: 'Épaisseur du plateau', kind: 'length', default: 3, min: 1.5, max: 6 },
    { id: 'tiroirs', label: 'Tiroirs', kind: 'count', default: 3, min: 0, max: 5, words: ['tiroir'] },
  ],
  lets: [
    { id: 'legH', expr: 'max(hauteur - epaisseur, 5)' },
    { id: 'cw', expr: 'min(42, longueur * 0.4)' },
    { id: 'cx', expr: 'longueur / 2 - cw / 2 - 1' },
    { id: 'face', expr: '(profondeur - 4) / 2' },
  ],
  roles: [
    { id: 'plateau', label: 'Plateau', words: ['plateau', 'dessus'], material: 'bois', main: true },
    { id: 'structure', label: 'Structure', words: ['structure', 'pied', 'cote', 'caisson'], material: 'bois', main: true },
    { id: 'facades', label: 'Tiroirs', words: ['facade', 'tiroir'], material: 'bois', main: true },
    { id: 'poignees', label: 'Poignées', words: ['poignee'], material: 'metal' },
  ],
  parts: [
    { name: 'Plateau', shape: 'box', role: 'plateau', at: [0, 'hauteur - epaisseur / 2', 0], size: ['longueur', 'epaisseur', 'profondeur'] },
    { name: 'Côté gauche', shape: 'box', role: 'structure', at: ['-(longueur / 2 - 2.5)', 'legH / 2', 0], size: [3, 'legH', 'profondeur - 4'] },
    { name: 'Côté droit', shape: 'box', role: 'structure', when: 'si(tiroirs, 0, 1)', at: ['longueur / 2 - 2.5', 'legH / 2', 0], size: [3, 'legH', 'profondeur - 4'] },
    { name: 'Caisson', shape: 'box', role: 'structure', when: 'tiroirs', at: ['cx', 'legH / 2', 0], size: ['cw', 'legH', 'profondeur - 4'] },
    { name: 'Façade de tiroir', shape: 'box', role: 'facades', repeat: 'tiroirs', at: ['cx', 'legH * (i + 0.5) / tiroirs', 'face + 0.75'], size: ['cw - 3', 'legH / tiroirs - 2', 1.5] },
    { name: 'Poignée', shape: 'box', role: 'poignees', repeat: 'tiroirs', at: ['cx', 'legH * (i + 0.5) / tiroirs', 'face + 2.25'], size: ['min(12, cw * 0.35)', 1.5, 1.5] },
    { name: 'Panneau de fond', shape: 'box', role: 'structure', at: [0, 'legH * 0.65', '-(profondeur / 2 - 6)'], size: ['longueur - 6', 'legH * 0.5', 1.5] },
  ],
  variants: [{ words: ['console'], name: 'Console', params: { profondeur: 40, tiroirs: 1, hauteur: 80 } }],
};

const banc: FamilyDef = {
  id: 'banc',
  name: 'Banc',
  icon: '🪵',
  words: ['banc', 'banquette'],
  axes: { longueur: 'longueur', largeur: 'profondeur', profondeur: 'profondeur', hauteur: 'hauteur' },
  main: 'longueur',
  params: [
    { id: 'longueur', label: 'Longueur', kind: 'length', default: 120, min: 40, max: 300 },
    { id: 'profondeur', label: 'Profondeur', kind: 'length', default: 35, min: 25, max: 70 },
    { id: 'hauteur', label: 'Hauteur de l’assise', kind: 'length', default: 45, min: 25, max: 65, steady: true },
    { id: 'epaisseur', label: 'Épaisseur de l’assise', kind: 'length', default: 4, min: 2, max: 10 },
    { id: 'dossier', label: 'Dossier', kind: 'toggle', default: 0, min: 0, max: 1, words: ['dossier'] },
    { id: 'hauteurDossier', label: 'Hauteur du dossier', kind: 'length', default: 40, min: 15, max: 70 },
  ],
  lets: [
    { id: 'legH', expr: 'max(hauteur - epaisseur, 5)' },
    { id: 'lx', expr: 'longueur / 2 - min(12, longueur * 0.1)' },
    { id: 'bz', expr: '-(profondeur / 2 - 2)' },
  ],
  roles: [
    { id: 'assise', label: 'Assise', words: ['assise', 'siege', 'planche'], material: 'bois', main: true },
    { id: 'structure', label: 'Pieds', words: ['pied', 'structure'], material: 'bois', main: true },
  ],
  parts: [
    { name: 'Assise', shape: 'box', role: 'assise', at: [0, 'hauteur - epaisseur / 2', 0], size: ['longueur', 'epaisseur', 'profondeur'] },
    { name: 'Pied', shape: 'box', role: 'structure', at: ['lx', 'legH / 2', 0], size: [5, 'legH', 'profondeur - 4'], mirror: 'x' },
    { name: 'Traverse', shape: 'box', role: 'structure', at: [0, 'legH * 0.3', 0], size: ['2 * lx', 5, 4] },
    { name: 'Montant du dossier', shape: 'box', role: 'structure', when: 'dossier', at: ['lx', 'hauteur + hauteurDossier / 2', 'bz'], size: [5, 'hauteurDossier', 4], mirror: 'x' },
    { name: 'Dossier', shape: 'box', role: 'assise', when: 'dossier', at: [0, 'hauteur + hauteurDossier * 0.65', 'bz'], size: ['longueur - 4', 'hauteurDossier * 0.5', 'epaisseur'] },
  ],
  variants: [{ words: ['banc de jardin', 'banc public'], name: 'Banc de jardin', params: { dossier: 1, longueur: 150 }, materials: { structure: 'metal' } }],
};

const etagere: FamilyDef = {
  id: 'etagere',
  name: 'Étagère',
  icon: '📚',
  words: ['etagere', 'rayonnage', 'rangement'],
  axes: { hauteur: 'hauteur', largeur: 'largeur', longueur: 'largeur', profondeur: 'profondeur' },
  main: 'hauteur',
  params: [
    { id: 'largeur', label: 'Largeur', kind: 'length', default: 80, min: 30, max: 240 },
    { id: 'profondeur', label: 'Profondeur', kind: 'length', default: 30, min: 15, max: 60 },
    { id: 'hauteur', label: 'Hauteur', kind: 'length', default: 180, min: 30, max: 300 },
    { id: 'epaisseur', label: 'Épaisseur des planches', kind: 'length', default: 2, min: 1, max: 5 },
    { id: 'tablettes', label: 'Tablettes', kind: 'count', default: 5, min: 2, max: 12, words: ['tablette', 'etage', 'niveau', 'rayon'] },
    { id: 'fond', label: 'Fond', kind: 'toggle', default: 1, min: 0, max: 1, words: ['fond'] },
  ],
  lets: [{ id: 'step', expr: '(hauteur - epaisseur) / (tablettes - 1)' }],
  roles: [
    { id: 'tablettes', label: 'Tablettes', words: ['tablette', 'planche'], material: 'bois', main: true },
    { id: 'structure', label: 'Côtés', words: ['cote', 'montant', 'structure'], material: 'bois', main: true },
    { id: 'fond', label: 'Fond', words: ['fond'], material: 'bois', main: true },
  ],
  parts: [
    { name: 'Côté', shape: 'box', role: 'structure', at: ['largeur / 2 - epaisseur / 2', 'hauteur / 2', 0], size: ['epaisseur', 'hauteur', 'profondeur'], mirror: 'x' },
    { name: 'Tablette', shape: 'box', role: 'tablettes', repeat: 'tablettes', at: [0, 'epaisseur / 2 + i * step', 0], size: ['largeur - 2 * epaisseur', 'epaisseur', 'profondeur'] },
    { name: 'Fond', shape: 'box', role: 'fond', when: 'fond', at: [0, 'hauteur / 2', '-(profondeur / 2 - 0.5)'], size: ['largeur - 2 * epaisseur', 'hauteur', 1] },
  ],
  variants: [
    { words: ['bibliotheque'], name: 'Bibliothèque', params: { hauteur: 200, largeur: 90, tablettes: 6 } },
    { words: ['meuble tv', 'meuble tele', 'meuble television'], name: 'Meuble TV', params: { hauteur: 50, largeur: 140, profondeur: 40, tablettes: 2 } },
  ],
};

const lit: FamilyDef = {
  id: 'lit',
  name: 'Lit',
  icon: '🛏️',
  words: ['lit', 'couchette'],
  axes: { largeur: 'largeur', longueur: 'longueur', profondeur: 'longueur', hauteur: 'hauteur' },
  main: 'longueur',
  params: [
    { id: 'largeur', label: 'Largeur', kind: 'length', default: 140, min: 70, max: 220 },
    { id: 'longueur', label: 'Longueur', kind: 'length', default: 200, min: 120, max: 230 },
    { id: 'hauteur', label: 'Hauteur du couchage', kind: 'length', default: 50, min: 25, max: 85, steady: true },
    { id: 'tete', label: 'Hauteur de la tête de lit', kind: 'length', default: 100, min: 50, max: 170 },
    { id: 'matelas', label: 'Épaisseur du matelas', kind: 'length', default: 20, min: 10, max: 35, steady: true },
  ],
  lets: [
    { id: 'frameH', expr: 'max(hauteur - matelas, 15)' },
    { id: 'lh', expr: 'min(15, frameH * 0.4)' },
    { id: 'cadreH', expr: 'max(frameH - lh, 3)' },
    { id: 'top', expr: 'lh + cadreH + matelas' },
    { id: 'th', expr: 'max(tete, top + 10)' },
    { id: 'oreillers', expr: 'si(largeur - 119, 2, 1)' },
  ],
  roles: [
    { id: 'structure', label: 'Cadre', words: ['cadre', 'sommier', 'structure', 'pied'], material: 'bois', main: true },
    { id: 'tete', label: 'Tête de lit', words: ['tete'], material: 'bois', main: true },
    { id: 'literie', label: 'Matelas et oreillers', words: ['matelas', 'oreiller', 'drap'], material: 'tissu', color: '#f4f4f2' },
    { id: 'couette', label: 'Couette', words: ['couette', 'couverture', 'plaid', 'dessus'], material: 'tissu', color: '#6f86b8' },
  ],
  parts: [
    { name: 'Pied', shape: 'box', role: 'structure', at: ['largeur / 2 - 2', 'lh / 2', 'longueur / 2 - 2'], size: [6, 'lh', 6], mirror: 'xz' },
    { name: 'Cadre', shape: 'box', role: 'structure', at: [0, 'lh + cadreH / 2', 0], size: ['largeur + 4', 'cadreH', 'longueur + 4'] },
    { name: 'Matelas', shape: 'box', role: 'literie', at: [0, 'lh + cadreH + matelas / 2', 0], size: ['largeur', 'matelas', 'longueur'] },
    { name: 'Tête de lit', shape: 'box', role: 'tete', at: [0, 'th / 2', '-(longueur / 2 + 4.5)'], size: ['largeur + 4', 'th', 5] },
    { name: 'Oreiller', shape: 'box', role: 'literie', repeat: 'oreillers', at: ['si(oreillers - 1, (i - 0.5) * largeur / 2, 0)', 'top + 5', '-(longueur / 2 - 22)'], size: ['min(largeur / oreillers - 10, 65)', 10, 35] },
    { name: 'Couette', shape: 'box', role: 'couette', at: [0, 'top + 2', 'longueur * 0.12'], size: ['largeur + 2', 4, 'longueur * 0.72'] },
  ],
  variants: [
    { words: ['lit simple', 'lit une place', 'lit 1 place', 'petit lit'], name: 'Lit simple', params: { largeur: 90, longueur: 190 } },
    { words: ['lit double', 'lit deux place', 'lit 2 place'], name: 'Lit double', params: { largeur: 140, longueur: 190 } },
    { words: ['grand lit', 'lit king size', 'lit queen size'], name: 'Grand lit', params: { largeur: 160, longueur: 200 } },
    { words: ['lit d enfant', 'lit enfant'], name: 'Lit d’enfant', params: { largeur: 70, longueur: 140, hauteur: 40, tete: 70 } },
  ],
};

const armoire: FamilyDef = {
  id: 'armoire',
  name: 'Armoire',
  icon: '🚪',
  words: ['armoire', 'placard', 'penderie'],
  axes: { hauteur: 'hauteur', largeur: 'largeur', longueur: 'largeur', profondeur: 'profondeur' },
  main: 'hauteur',
  params: [
    { id: 'largeur', label: 'Largeur', kind: 'length', default: 100, min: 40, max: 300 },
    { id: 'profondeur', label: 'Profondeur', kind: 'length', default: 55, min: 30, max: 80 },
    { id: 'hauteur', label: 'Hauteur', kind: 'length', default: 200, min: 60, max: 260 },
    { id: 'portes', label: 'Portes', kind: 'count', default: 2, min: 1, max: 6, words: ['porte', 'battant'] },
    { id: 'socle', label: 'Hauteur du socle', kind: 'length', default: 8, min: 1, max: 20 },
  ],
  lets: [
    { id: 'corpsH', expr: 'hauteur - socle - 3' },
    { id: 'dw', expr: 'largeur / portes' },
  ],
  roles: [
    { id: 'structure', label: 'Caisson', words: ['caisson', 'structure', 'corps', 'socle'], material: 'bois', main: true },
    { id: 'portes', label: 'Portes', words: ['porte', 'facade', 'battant'], material: 'bois', main: true },
    { id: 'poignees', label: 'Poignées', words: ['poignee'], material: 'metal' },
  ],
  parts: [
    { name: 'Socle', shape: 'box', role: 'structure', at: [0, 'socle / 2', 0], size: ['largeur - 4', 'socle', 'profondeur - 4'] },
    { name: 'Caisson', shape: 'box', role: 'structure', at: [0, 'socle + corpsH / 2', 0], size: ['largeur', 'corpsH', 'profondeur'] },
    { name: 'Corniche', shape: 'box', role: 'structure', at: [0, 'hauteur - 1.5', 0], size: ['largeur + 3', 3, 'profondeur + 2'] },
    { name: 'Porte', shape: 'box', role: 'portes', repeat: 'portes', at: ['-largeur / 2 + (i + 0.5) * dw', 'socle + corpsH / 2', 'profondeur / 2 + 1'], size: ['dw - 0.6', 'corpsH - 2', 2] },
    { name: 'Poignée', shape: 'box', role: 'poignees', repeat: 'portes', at: ['-largeur / 2 + (i + 0.5) * dw + si(largeur / 2 - (i + 0.5) * dw + 0.001, 1, -1) * (dw / 2 - 5)', 'socle + corpsH / 2', 'profondeur / 2 + 3'], size: [1.5, 'min(25, corpsH * 0.2)', 2] },
  ],
  variants: [
    { words: ['buffet', 'bahut'], name: 'Buffet', params: { hauteur: 90, largeur: 160, profondeur: 45, portes: 3 } },
    { words: ['commode'], name: 'Commode', params: { hauteur: 85, largeur: 90, profondeur: 45, portes: 2 } },
  ],
};

const lampe: FamilyDef = {
  id: 'lampe',
  name: 'Lampe',
  icon: '💡',
  words: ['lampe', 'luminaire', 'veilleuse'],
  axes: { hauteur: 'hauteur', diametre: 'diametre', largeur: 'diametre', longueur: 'diametre', profondeur: 'diametre' },
  main: 'hauteur',
  params: [
    { id: 'hauteur', label: 'Hauteur', kind: 'length', default: 50, min: 15, max: 220 },
    { id: 'diametre', label: 'Diamètre de l’abat-jour', kind: 'length', default: 30, min: 10, max: 80 },
  ],
  lets: [
    { id: 'abatH', expr: 'min(diametre * 0.75, hauteur * 0.4)' },
    { id: 'base', expr: 'max(diametre * 0.55, 10)' },
    { id: 'tigeH', expr: 'max(hauteur - abatH - 3, 2)' },
  ],
  roles: [
    { id: 'pied', label: 'Pied', words: ['pied', 'socle', 'tige', 'base'], material: 'metal', main: true },
    { id: 'abatjour', label: 'Abat-jour', words: ['abat', 'abatjour', 'chapeau'], material: 'tissu', color: '#efe6cf' },
    { id: 'ampoule', label: 'Ampoule', words: ['ampoule'], material: 'lumiere' },
  ],
  parts: [
    { name: 'Socle', shape: 'cylinder', role: 'pied', at: [0, 1.5, 0], size: ['base', 3, 'base'] },
    { name: 'Tige', shape: 'cylinder', role: 'pied', at: [0, '3 + tigeH / 2', 0], size: [2, 'tigeH', 2] },
    { name: 'Ampoule', shape: 'sphere', role: 'ampoule', at: [0, 'hauteur - abatH', 0], size: ['min(8, abatH * 0.6)', 'min(10, abatH * 0.7)', 'min(8, abatH * 0.6)'] },
    { name: 'Abat-jour', shape: 'cylinder', role: 'abatjour', at: [0, 'hauteur - abatH / 2', 0], size: ['diametre', 'abatH', 'diametre'] },
  ],
  variants: [
    { words: ['lampadaire'], name: 'Lampadaire', params: { hauteur: 165, diametre: 45 } },
    { words: ['lampe de chevet'], name: 'Lampe de chevet', params: { hauteur: 40, diametre: 25 } },
    { words: ['lampe de bureau'], name: 'Lampe de bureau', params: { hauteur: 45, diametre: 20 } },
  ],
};

const maison: FamilyDef = {
  id: 'maison',
  name: 'Maison',
  icon: '🏠',
  words: ['maison', 'batiment', 'habitation', 'pavillon'],
  axes: { largeur: 'largeur', longueur: 'largeur', profondeur: 'profondeur' },
  main: 'largeur',
  params: [
    { id: 'largeur', label: 'Largeur de la façade', kind: 'length', default: 800, min: 300, max: 2500 },
    { id: 'profondeur', label: 'Profondeur', kind: 'length', default: 600, min: 200, max: 2000 },
    { id: 'etages', label: 'Niveaux', kind: 'count', default: 1, min: 1, max: 5, words: ['etage', 'niveau'] },
    { id: 'hauteurEtage', label: 'Hauteur d’un niveau', kind: 'length', default: 270, min: 220, max: 400, steady: true },
    { id: 'cheminee', label: 'Cheminée', kind: 'toggle', default: 1, min: 0, max: 1, words: ['cheminee'] },
  ],
  lets: [
    { id: 'murs', expr: 'etages * hauteurEtage' },
    { id: 'toitH', expr: 'min(profondeur * 0.42, 500)' },
    { id: 'fz', expr: 'profondeur / 2 + 1' },
    { id: 'fw', expr: 'min(130, largeur * 0.18)' },
  ],
  roles: [
    { id: 'murs', label: 'Murs', words: ['mur', 'facade'], material: 'enduit', main: true },
    { id: 'toit', label: 'Toit', words: ['toit', 'toiture'], material: 'tuile' },
    { id: 'porte', label: 'Porte', words: ['porte'], material: 'bois', color: '#7a4b2a' },
    { id: 'fenetres', label: 'Fenêtres', words: ['fenetre', 'vitre'], material: 'verre' },
    { id: 'cheminee', label: 'Cheminée', words: ['cheminee'], material: 'brique' },
  ],
  parts: [
    { name: 'Murs', shape: 'box', role: 'murs', at: [0, 'murs / 2', 0], size: ['largeur', 'murs', 'profondeur'] },
    { name: 'Toit', shape: 'prism', role: 'toit', at: [0, 'murs + toitH / 2', 0], size: ['largeur + 40', 'toitH', 'profondeur + 50'] },
    { name: 'Porte', shape: 'box', role: 'porte', at: [0, 105, 'fz'], size: [95, 210, 4] },
    { name: 'Fenêtre', shape: 'box', role: 'fenetres', at: ['largeur * 0.3', 145, 'fz'], size: ['fw', 120, 4], mirror: 'x' },
    { name: 'Fenêtre d’étage', shape: 'box', role: 'fenetres', repeat: 'etages - 1', at: ['largeur * 0.3', 'hauteurEtage * (i + 1) + 145', 'fz'], size: ['fw', 120, 4], mirror: 'x' },
    { name: 'Fenêtre d’étage (milieu)', shape: 'box', role: 'fenetres', repeat: 'etages - 1', at: [0, 'hauteurEtage * (i + 1) + 145', 'fz'], size: ['fw', 120, 4] },
    { name: 'Cheminée', shape: 'box', role: 'cheminee', when: 'cheminee', at: ['largeur * 0.25', 'murs + toitH * 0.75', '-profondeur * 0.12'], size: [60, 'toitH * 0.9', 60] },
  ],
  variants: [
    { words: ['cabane', 'abri'], name: 'Cabane', params: { largeur: 300, profondeur: 250, hauteurEtage: 230, cheminee: 0 }, materials: { murs: 'bois' } },
    { words: ['chalet'], name: 'Chalet', params: { largeur: 900, profondeur: 700 }, materials: { murs: 'bois', toit: 'ardoise' } },
    { words: ['immeuble'], name: 'Immeuble', params: { largeur: 1500, profondeur: 1200, etages: 5, cheminee: 0 }, materials: { murs: 'beton', toit: 'ardoise' } },
    { words: ['villa'], name: 'Villa', params: { largeur: 1400, profondeur: 900, etages: 2 } },
  ],
};

const arbre: FamilyDef = {
  id: 'arbre',
  name: 'Arbre',
  icon: '🌳',
  words: ['arbre', 'feuillu'],
  axes: { hauteur: 'hauteur', largeur: 'feuillage', diametre: 'feuillage', longueur: 'feuillage', profondeur: 'feuillage' },
  main: 'hauteur',
  params: [
    { id: 'hauteur', label: 'Hauteur', kind: 'length', default: 600, min: 80, max: 3000 },
    { id: 'feuillage', label: 'Largeur du feuillage', kind: 'length', default: 380, min: 40, max: 2000, follows: 'hauteur' },
    { id: 'tronc', label: 'Diamètre du tronc', kind: 'length', default: 30, min: 3, max: 200, follows: 'hauteur' },
  ],
  lets: [
    { id: 'troncH', expr: 'hauteur * 0.42' },
    { id: 'crownH', expr: 'hauteur - troncH * 0.85' },
  ],
  roles: [
    { id: 'tronc', label: 'Tronc', words: ['tronc', 'branche'], material: 'bois', color: '#6b4a32' },
    { id: 'feuillage', label: 'Feuillage', words: ['feuillage', 'feuille'], material: 'feuillage', main: true },
  ],
  parts: [
    { name: 'Tronc', shape: 'cylinder', role: 'tronc', at: [0, 'troncH / 2', 0], size: ['tronc', 'troncH', 'tronc'] },
    { name: 'Feuillage', shape: 'sphere', role: 'feuillage', at: [0, 'hauteur - crownH / 2', 0], size: ['feuillage', 'crownH', 'feuillage'] },
    { name: 'Touffe', shape: 'sphere', role: 'feuillage', at: ['feuillage * 0.28', 'hauteur - crownH * 0.62', 'feuillage * 0.12'], size: ['feuillage * 0.6', 'crownH * 0.55', 'feuillage * 0.6'] },
    { name: 'Touffe', shape: 'sphere', role: 'feuillage', at: ['-feuillage * 0.25', 'hauteur - crownH * 0.55', '-feuillage * 0.18'], size: ['feuillage * 0.55', 'crownH * 0.5', 'feuillage * 0.55'] },
  ],
  variants: [{ words: ['buisson', 'arbuste', 'haie'], name: 'Buisson', params: { hauteur: 120, feuillage: 140, tronc: 8 } }],
};

const sapin: FamilyDef = {
  id: 'sapin',
  name: 'Sapin',
  icon: '🌲',
  words: ['sapin', 'conifere', 'epicea'],
  axes: { hauteur: 'hauteur', largeur: 'largeur', diametre: 'largeur', longueur: 'largeur', profondeur: 'largeur' },
  main: 'hauteur',
  params: [
    { id: 'hauteur', label: 'Hauteur', kind: 'length', default: 400, min: 50, max: 3000 },
    { id: 'largeur', label: 'Largeur', kind: 'length', default: 220, min: 20, max: 1500, follows: 'hauteur' },
    { id: 'tronc', label: 'Diamètre du tronc', kind: 'length', default: 20, min: 2, max: 150, follows: 'hauteur' },
    { id: 'boules', label: 'Décorations', kind: 'toggle', default: 0, min: 0, max: 1, words: ['boule', 'decoration', 'guirlande'] },
  ],
  lets: [
    { id: 'troncH', expr: 'hauteur * 0.15' },
    { id: 'base', expr: 'troncH * 0.6' },
    { id: 'crown', expr: 'hauteur - base' },
  ],
  roles: [
    { id: 'tronc', label: 'Tronc', words: ['tronc'], material: 'bois', color: '#5a3d2b' },
    { id: 'feuillage', label: 'Branches', words: ['branche', 'aiguille', 'feuillage'], material: 'feuillage', color: '#2f6b3a', main: true },
    { id: 'boules', label: 'Décorations', words: ['boule', 'decoration'], material: 'verre', color: '#c0392b' },
  ],
  parts: [
    { name: 'Tronc', shape: 'cylinder', role: 'tronc', at: [0, 'troncH / 2', 0], size: ['tronc', 'troncH', 'tronc'] },
    { name: 'Étage de branches', shape: 'cone', role: 'feuillage', repeat: 3, at: [0, 'base + crown * (0.2 + i * 0.3)', 0], size: ['largeur * (1 - i * 0.25)', 'crown * (0.44 - i * 0.02)', 'largeur * (1 - i * 0.25)'] },
    {
      name: 'Boule',
      shape: 'sphere',
      role: 'boules',
      when: 'boules',
      repeat: 9,
      at: ['cos(i * 137.5) * largeur * (1 - floor(i / 3) * 0.25) * 0.33', 'base + crown * (0.112 + floor(i / 3) * 0.304)', 'sin(i * 137.5) * largeur * (1 - floor(i / 3) * 0.25) * 0.33'],
      size: ['largeur * 0.07', 'largeur * 0.07', 'largeur * 0.07'],
    },
  ],
  variants: [{ words: ['sapin de noel'], name: 'Sapin de Noël', params: { boules: 1, hauteur: 180, largeur: 110, tronc: 8 } }],
};

/** La bibliothèque de départ, telle qu'on peut l'exporter en JSON. */
export const DEFAULT_LIBRARY_FILE: ShapeLibraryFile = {
  format: LIBRARY_FORMAT,
  version: LIBRARY_VERSION,
  families: [chaise, tabouret, table, bureau, banc, etagere, lit, armoire, lampe, maison, arbre, sapin, ...GAME_FAMILIES],
};
