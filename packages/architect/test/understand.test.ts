import { describe, expect, it } from 'vitest';
import { checkLibrary, COLORS, defaultLibrary, design, familyPlan, makePlan, normalize, shade, stemPhrase, understand, type Plan } from '../src/index.ts';

const color = (id: string) => COLORS.find((c) => c.id === id)!.color;

interface Case {
  family: string | null;
  variant?: string | null;
  params?: Record<string, number>;
  /** Partie → matière (`bois`) ou couleur (`#rrggbb`), ou les deux (`cuir #1f1f22`). */
  materials?: Record<string, string>;
  notes?: RegExp;
  suggestions?: string[];
}

const CASES: [string, Case][] = [
  // La phrase du critère de sortie.
  ['une chaise en bois', { family: 'chaise', variant: null, params: { hauteur: 85, hauteurAssise: 45, largeur: 44 }, materials: { assise: 'bois', dossier: 'bois', structure: 'bois' } }],
  ['Une CHAISE en Bois.', { family: 'chaise', params: { hauteurAssise: 45 } }],
  ['chaise', { family: 'chaise' }],
  ['des chaises en pin', { family: 'chaise', materials: { assise: 'pin' } }],
  ['deux chaises', { family: 'chaise', notes: /un objet à la fois/ }],
  ['Je voudrais une chaise de 90 cm de haut', { family: 'chaise', params: { hauteur: 90, hauteurAssise: 47.6 } }],
  ['une chaise haute de 1 m', { family: 'chaise', params: { hauteur: 100 } }],
  ['une chaise de 50 cm de large', { family: 'chaise', params: { largeur: 50, hauteur: 85 } }],
  ['une chaise avec un dossier rouge', { family: 'chaise', materials: { dossier: `bois ${color('rouge')}`, assise: 'bois #a87444' } }],
  ['une chaise rouge à pieds noirs', { family: 'chaise', materials: { assise: color('rouge'), structure: color('noir') } }],
  ['une chaise en bois avec des pieds en métal', { family: 'chaise', materials: { assise: 'bois', structure: 'metal' } }],
  ['une chaise avec des pieds en métal et une assise en cuir noir', { family: 'chaise', materials: { structure: 'metal', assise: `cuir ${color('noir')}`, dossier: 'bois' } }],
  ['une chaise en bois et métal', { family: 'chaise', materials: { assise: 'bois', dossier: 'metal', structure: 'metal' } }],
  ['une chaise avec accoudoirs', { family: 'chaise', params: { accoudoirs: 1 } }],
  ['une chaise sans accoudoirs', { family: 'chaise', params: { accoudoirs: 0 } }],
  ['une chaise de 300 cm de haut', { family: 'chaise', params: { hauteur: 140 }, notes: /dépasse le maximum \(140 cm\)/ }],
  ['une chaise de 10 cm de haut', { family: 'chaise', params: { hauteur: 45 }, notes: /sous le minimum/ }],
  ['une petite chaise', { family: 'chaise', params: { hauteur: 63.8 } }],
  ['une très petite chaise', { family: 'chaise', params: { hauteur: 47.8 } }],
  ['une chiase en bois', { family: 'chaise', notes: /« chaise » pour « chiase »/ }],
  ['une chaise en marbe', { family: 'chaise', materials: { assise: 'marbre' } }],
  ['une chaise bleu clair', { family: 'chaise', materials: { assise: shade(color('bleu'), 0.35) } }],
  ['une chaise en bois foncé', { family: 'chaise', materials: { assise: `bois ${shade('#a87444', -0.35)}` } }],
  ['une chaise d’enfant', { family: 'chaise', variant: 'Chaise d’enfant', params: { hauteurAssise: 30 } }],
  ['une chaise de bar', { family: 'chaise', variant: 'Chaise haute' }],
  ['un fauteuil en cuir noir', { family: 'chaise', variant: 'Fauteuil', params: { accoudoirs: 1 }, materials: { assise: `cuir ${color('noir')}` } }],
  ['un fauteuil', { family: 'chaise', variant: 'Fauteuil', materials: { assise: 'tissu', structure: 'bois' } }],
  ['une chaise avec des accoudoirs en métal', { family: 'chaise', params: { accoudoirs: 1 }, materials: { structure: 'metal', assise: 'bois' } }],
  ['une chaise de bureau', { family: 'chaise', notes: /pas compris : « bureau »/ }],

  ['un tabouret', { family: 'tabouret', params: { pieds: 4, hauteur: 65 } }],
  ['un tabouret à 3 pieds', { family: 'tabouret', params: { pieds: 3 } }],
  ['un tabouret à trois pieds en métal', { family: 'tabouret', params: { pieds: 3 }, materials: { structure: 'metal' } }],
  ['un tabouret de bar en métal', { family: 'tabouret', variant: 'Tabouret de bar', params: { hauteur: 76 }, materials: { assise: 'metal', structure: 'metal' } }],
  ['un tabouret de 45 cm', { family: 'tabouret', params: { hauteur: 45 } }],
  ['un tabouret à 9 pieds', { family: 'tabouret', params: { pieds: 6 }, notes: /de 3 à 6/ }],

  ['une table', { family: 'table', params: { longueur: 140, profondeur: 80, hauteur: 75, ronde: 0 } }],
  ['une table ronde en marbre de 120 cm', { family: 'table', params: { ronde: 1, longueur: 120 }, materials: { plateau: 'marbre', pieds: 'marbre' } }],
  ['une table basse en verre et métal', { family: 'table', variant: 'Table basse', params: { hauteur: 42 }, materials: { plateau: 'verre', pieds: 'metal' } }],
  ['une table de 2 m sur 1 m', { family: 'table', params: { longueur: 200, profondeur: 100, hauteur: 75 } }],
  ['une grande table de 2 m sur 1 m', { family: 'table', params: { longueur: 200, profondeur: 100, hauteur: 75 } }],
  ['une grande table', { family: 'table', params: { longueur: 182, profondeur: 104, hauteur: 75 } }],
  ['une table 180x90x75', { family: 'table', params: { longueur: 180, profondeur: 90, hauteur: 75 } }],
  ['une table de 180 x 90 x 72 cm', { family: 'table', params: { longueur: 180, profondeur: 90, hauteur: 72 } }],
  ['une table de 1,8 m de long', { family: 'table', params: { longueur: 180 } }],
  ['une table de 1m80', { family: 'table', params: { longueur: 180 } }],
  ['une table longue de 250 cm et large de 90 cm', { family: 'table', params: { longueur: 250, profondeur: 90 } }],
  ['une table de 900 mm', { family: 'table', params: { longueur: 90 } }],
  ['une table de chevet', { family: 'table', variant: 'Table de chevet', params: { hauteur: 55 } }],
  ['un chevet en chêne', { family: 'table', variant: 'Table de chevet', materials: { plateau: 'chene' } }],
  ['un guéridon', { family: 'table', variant: 'Guéridon', params: { ronde: 1 } }],
  ['une table de jardin', { family: 'table', variant: 'Table de jardin', materials: { plateau: 'pin', pieds: 'metal' } }],
  ['une table avec un plateau en verre', { family: 'table', materials: { plateau: 'verre', pieds: 'bois' } }],
  ['une table blanche', { family: 'table', materials: { plateau: `bois ${color('blanc')}` } }],
  ['une tabel', { family: 'table', notes: /« table » pour « tabel »/ }],
  ['une table basse et ronde', { family: 'table', variant: 'Table basse', params: { ronde: 1 } }],

  ['un bureau', { family: 'bureau', params: { tiroirs: 3 } }],
  ['un bureau avec 2 tiroirs blancs', { family: 'bureau', params: { tiroirs: 2 }, materials: { facades: color('blanc'), plateau: 'bois #a87444' } }],
  ['un bureau sans tiroir', { family: 'bureau', params: { tiroirs: 0 } }],
  ['un bureau de 160 cm en chêne', { family: 'bureau', params: { longueur: 160 }, materials: { plateau: 'chene', poignees: 'metal' } }],
  ['un bureau avec des poignées dorées', { family: 'bureau', materials: { poignees: `metal ${color('dore')}` } }],
  ['une console', { family: 'bureau', variant: 'Console', params: { tiroirs: 1 } }],
  ['des bureaux', { family: 'bureau' }],

  ['un banc', { family: 'banc', params: { dossier: 0 } }],
  ['un banc avec dossier', { family: 'banc', params: { dossier: 1 } }],
  ['un banc de jardin', { family: 'banc', variant: 'Banc de jardin', params: { dossier: 1 }, materials: { structure: 'metal' } }],
  ['un banc de 2 m', { family: 'banc', params: { longueur: 200 } }],
  ['une banquette', { family: 'banc' }],

  ['une étagère', { family: 'etagere', params: { tablettes: 5, hauteur: 180 } }],
  ['une étagère de 2 m à 6 tablettes en chêne clair', { family: 'etagere', params: { hauteur: 200, tablettes: 6 }, materials: { tablettes: `chene ${shade('#b48a57', 0.35)}`, structure: 'bois' } }],
  ['une étagère haute de 1m20', { family: 'etagere', params: { hauteur: 120 } }],
  ['une étagère à 20 tablettes', { family: 'etagere', params: { tablettes: 12 }, notes: /de 2 à 12/ }],
  ['une étagère sans fond', { family: 'etagere', params: { fond: 0 } }],
  ['une étagère en bois et métal', { family: 'etagere', materials: { tablettes: 'bois', structure: 'metal', fond: 'metal' } }],
  ['une bibliothèque', { family: 'etagere', variant: 'Bibliothèque', params: { tablettes: 6 } }],
  ['un meuble tv noir', { family: 'etagere', variant: 'Meuble TV', materials: { tablettes: color('noir') } }],
  ['une étagère de 80 cm de large et 40 cm de profondeur', { family: 'etagere', params: { largeur: 80, profondeur: 40 } }],

  ['un lit', { family: 'lit', params: { largeur: 140, longueur: 200 } }],
  ['un lit double en noyer', { family: 'lit', variant: 'Lit double', materials: { structure: 'noyer', tete: 'noyer', literie: 'tissu' } }],
  ['un lit simple', { family: 'lit', variant: 'Lit simple', params: { largeur: 90 } }],
  ['un petit lit', { family: 'lit', variant: 'Lit simple' }],
  ['un grand lit', { family: 'lit', variant: 'Grand lit', params: { largeur: 160 } }],
  ['un lit d’enfant', { family: 'lit', variant: 'Lit d’enfant' }],
  ['un lit avec une couette rouge', { family: 'lit', materials: { couette: `tissu ${color('rouge')}`, structure: 'bois' } }],
  ['un lit avec une tête de lit en tissu gris', { family: 'lit', materials: { tete: `tissu ${color('gris')}`, structure: 'bois' } }],
  ['un lit de 160 cm de large', { family: 'lit', params: { largeur: 160 } }],

  ['une armoire', { family: 'armoire', params: { portes: 2 } }],
  ['une armoire à 3 portes en pin', { family: 'armoire', params: { portes: 3 }, materials: { portes: 'pin' } }],
  ['une armoire en chêne à 3 portes', { family: 'armoire', params: { portes: 3 }, materials: { structure: 'chene', portes: 'chene' } }],
  ['une armoire de 2,2 m de haut', { family: 'armoire', params: { hauteur: 220 } }],
  ['un buffet', { family: 'armoire', variant: 'Buffet', params: { portes: 3 } }],
  ['une commode blanche', { family: 'armoire', variant: 'Commode', materials: { structure: color('blanc') } }],
  ['un placard', { family: 'armoire' }],

  ['une lampe', { family: 'lampe', params: { hauteur: 50 } }],
  ['une lampe de 50 cm', { family: 'lampe', params: { hauteur: 50 } }],
  ['une lampe de 60', { family: 'lampe', params: { hauteur: 60 } }],
  ['une lampe de bureau', { family: 'lampe', variant: 'Lampe de bureau' }],
  ['un lampadaire doré', { family: 'lampe', variant: 'Lampadaire', materials: { pied: `metal ${color('dore')}`, ampoule: 'lumiere' } }],
  ['une lampe avec un abat-jour rouge', { family: 'lampe', materials: { abatjour: `tissu ${color('rouge')}` } }],
  ['une lampe de chevet en laiton', { family: 'lampe', variant: 'Lampe de chevet', materials: { pied: 'laiton' } }],

  ['une maison', { family: 'maison', params: { etages: 1, cheminee: 1 } }],
  ['une maison à 2 étages avec un toit en ardoise', { family: 'maison', params: { etages: 2 }, materials: { toit: 'ardoise', murs: 'enduit' } }],
  ['une maison à un étage', { family: 'maison', params: { etages: 1 } }],
  ['une maison en pierre sans cheminée', { family: 'maison', params: { cheminee: 0 }, materials: { murs: 'pierre' } }],
  ['une maison de 10 m de large', { family: 'maison', params: { largeur: 1000 } }],
  ['une maison de 6 m de haut', { family: 'maison', notes: /la hauteur ne se règle pas directement/ }],
  ['une maison avec des murs en brique et une porte rouge', { family: 'maison', materials: { murs: 'brique', porte: `bois ${color('rouge')}` } }],
  ['une petite cabane', { family: 'maison', variant: 'Cabane', materials: { murs: 'bois' } }],
  ['un chalet', { family: 'maison', variant: 'Chalet', materials: { murs: 'bois', toit: 'ardoise' } }],
  ['un immeuble', { family: 'maison', variant: 'Immeuble', params: { etages: 5 } }],

  ['un arbre', { family: 'arbre', params: { hauteur: 600 } }],
  ['un grand arbre', { family: 'arbre', params: { hauteur: 780 } }],
  ['un arbre de 10 m', { family: 'arbre', params: { hauteur: 1000, feuillage: 633.3 } }],
  ['un arbre au feuillage rouge', { family: 'arbre', materials: { feuillage: `feuillage ${color('rouge')}` } }],
  ['un buisson', { family: 'arbre', variant: 'Buisson' }],
  ['un sapin', { family: 'sapin', params: { boules: 0 } }],
  ['un sapin de noël', { family: 'sapin', variant: 'Sapin de Noël', params: { boules: 1 } }],
  ['un sapin avec des boules dorées', { family: 'sapin', params: { boules: 1 }, materials: { boules: `verre ${color('dore')}` } }],
  ['un sapin de 3 m', { family: 'sapin', params: { hauteur: 300 } }],

  // Rien de connu.
  ['un truc bizarre', { family: null, notes: /pas encore « truc »/ }],
  ['', { family: null, notes: /Dis-moi quel objet/ }],
  ['un meuble', { family: null, suggestions: ['etagere', 'maison'] }],
  ['une chaisse longue', { family: 'chaise' }],
  // Les formes des jeux prêts à modifier (14p).
  ['une pomme', { family: 'jeu-fruit', variant: null, params: { poire: 0, feuille: 1 } }],
  ['une pomme verte sans feuille', { family: 'jeu-fruit', params: { feuille: 0 }, materials: { peau: color('vert') } }],
  ['une grande poire', { family: 'jeu-fruit', variant: 'Poire', params: { poire: 1 } }],
  ['un panier sans anse', { family: 'jeu-panier', params: { anse: 0 } }],
  ['une bombe rouge', { family: 'jeu-bombe', params: { allumee: 1 }, materials: { corps: color('rouge') } }],
  ['un drapeau vert de 3 m', { family: 'jeu-drapeau', params: { hauteur: 300, leve: 1 }, materials: { toile: color('vert') } }],
  ['un drapeau baissé', { family: 'jeu-drapeau', variant: 'Drapeau baissé', params: { leve: 0 } }],
  ['un petit monstre rouge avec des piquants', { family: 'jeu-monstre', params: { piquants: 1 }, materials: { corps: color('rouge') } }],
  ['un ennemi', { family: 'jeu-monstre', params: { piquants: 0 } }],
  ['un nuage de 5 m de large', { family: 'jeu-nuage', params: { largeur: 500 } }],
];

const check = (phrase: string, expected: Case) => {
  const r = design(phrase);
  expect(r.plan?.family ?? null, phrase).toBe(expected.family);
  if (expected.variant !== undefined) expect(r.plan?.variant ?? null, phrase).toBe(expected.variant);
  for (const [id, value] of Object.entries(expected.params ?? {})) expect(r.plan!.params[id], `${phrase} → ${id}`).toBeCloseTo(value, 1);
  for (const [role, said] of Object.entries(expected.materials ?? {})) {
    const got = r.plan!.materials[role]!;
    for (const part of said.split(' ')) {
      if (part.startsWith('#')) expect(got.color, `${phrase} → ${role}`).toBe(part);
      else expect(got.material, `${phrase} → ${role}`).toBe(part);
    }
  }
  if (expected.notes) expect(r.notes.join(' '), phrase).toMatch(expected.notes);
  if (expected.suggestions) expect(r.understanding.suggestions, phrase).toEqual(expected.suggestions);
  return r;
};

describe('comprendre une phrase', () => {
  it(`comprend ${CASES.length} phrases de tous les jours`, () => {
    expect(CASES.length).toBeGreaterThanOrEqual(100);
    for (const [phrase, expected] of CASES) check(phrase, expected);
  });

  it('dit les mots qu’elle ne comprend pas, sans compter les petits mots', () => {
    const r = design('je voudrais une chaise en bois mais avec un truc qui brille');
    expect(r.understanding.unknown).toEqual(['truc', 'brille']);
    expect(r.notes.at(-1)).toBe('Je n’ai pas compris : « truc », « brille ».');
    expect(design('une chaise en bois').notes).toEqual([]);
  });

  it('le premier objet nommé l’emporte, les expressions longues d’abord', () => {
    expect(design('une table et une chaise').plan?.family).toBe('table');
    expect(design('une lampe de bureau').plan?.family).toBe('lampe');
    expect(design('un bureau avec une lampe').plan?.family).toBe('bureau');
    // « marbre » n'est pas pris pour une faute de « arbre ».
    expect(design('en marbre, une table').plan?.family).toBe('table');
  });

  it('apprend des mots nouveaux', () => {
    const library = defaultLibrary();
    expect(understand('un pouf', library).family).toBeNull();
    const learned = { pouf: 'tabouret', 'chaise longue': 'banc', ignore: 'famille-inconnue' };
    expect(understand('un pouf en tissu', library, learned).family).toBe('tabouret');
    expect(understand('des poufs', library, learned).family).toBe('tabouret');
    expect(understand('une chaise longue', library, learned).family).toBe('banc');
    expect(understand('ignore', library, learned).family).toBeNull();
  });

  it('propose le mot à retenir quand l’objet est inconnu', () => {
    const library = defaultLibrary();
    expect(understand('un pouf en cuir', library).newWord).toBe('pouf');
    expect(understand('En cuir rouge, des Poufs', library).newWord).toBe('pouf');
    expect(understand('un très grand pouf', library).newWord).toBe('pouf');
    expect(understand('en bois de 80 cm', library).newWord).toBeNull();
    expect(understand('une chaise', library).newWord).toBeNull();
    expect(design('en cuir, un pouf').notes[0]).toMatch(/pas encore « pouf »/);
    // Le mot retenu ramène la famille choisie, avec la suite de la phrase.
    const u = understand('un pouf en cuir', library, { pouf: 'tabouret' });
    expect(u.family).toBe('tabouret');
    expect(u.materials).toEqual([{ role: null, material: 'cuir', said: 'cuir' }]);
  });

  it('reconnaît une famille dont le nom tient en plusieurs mots', () => {
    const base = defaultLibrary().file;
    const chaise = base.families.find((f) => f.id === 'chaise')!;
    const library = checkLibrary({ ...base, families: [...base.families, { ...chaise, id: 'chaise-bar', name: 'Chaise de comptoir', words: ['chaise de comptoir', 'comptoir'], variants: [] }] });
    expect(understand('une chaise de comptoir en métal', library).family).toBe('chaise-bar');
    expect(understand('des chaises de comptoir', library).family).toBe('chaise-bar');
    expect(understand('une chaise en métal', library).family).toBe('chaise');
  });

  it('applique les réglages appris de la famille, puis la phrase', () => {
    const library = defaultLibrary();
    const prefs = { chaise: { params: { hauteur: 95, largeur: 999 }, materials: { assise: { material: 'tissu', color: '#336699' }, inconnue: { material: 'bois' } } } };
    const plan = makePlan(understand('une chaise', library), library, prefs).plan!;
    expect(plan.params.hauteur).toBe(95);
    expect(plan.params.largeur).toBe(90);
    expect(plan.materials.assise).toEqual({ material: 'tissu', color: '#336699' });
    const said = makePlan(understand('une chaise de 80 cm en métal', library), library, prefs).plan!;
    expect(said.params.hauteur).toBe(80);
    expect(said.materials.assise!.material).toBe('metal');
  });

  it('donne le plan par défaut d’une famille et de ses variantes', () => {
    const library = defaultLibrary();
    expect(familyPlan(library, 'chaise')).toEqual(design('une chaise').plan && { ...design('une chaise').plan!, phrase: '' });
    expect(familyPlan(library, 'chaise', { variant: 'Fauteuil' })!.params.accoudoirs).toBe(1);
    expect(familyPlan(library, 'chaise', { variant: 'Inconnue' })!.variant).toBeNull();
    expect(familyPlan(library, 'chaise', { prefs: { chaise: { params: { hauteur: 95 } } } })!.params.hauteur).toBe(95);
    expect(familyPlan(library, 'licorne')).toBeNull();
  });

  it('lit les phrases sans planter, même abîmées ou très longues', () => {
    const odd = ['🪑🪑', '1m', 'x x x', '80x', 'de de de 80', '-5 cm', 'une chaise de -5 cm de haut', '1.2.3 m', 'une chaise de 0 cm', 'une chaise ' + 'en bois '.repeat(200), '\u0000\u0007', 'une table de 99999999999999999999 m'];
    for (const phrase of odd) {
      const r = design(phrase);
      expect(r.notes.every((n) => typeof n === 'string')).toBe(true);
      if (r.model) expect(r.model.parts.length).toBeGreaterThan(0);
    }
    expect(design('une table de 99999999999999999999 m').plan!.params.longueur).toBe(400);
  });

  it('normalise le français', () => {
    expect(normalize('Une Étagère  à 1,5 m × 2')).toBe('une etagere a 1.5 m x 2');
    expect(normalize('d’enfant, l’abat-jour')).toBe('d enfant , l abat jour');
    expect(stemPhrase('Tables Basses')).toBe('table basse');
  });

  it('garde la phrase dans le plan', () => {
    const plan: Plan = design('  une chaise en bois  ').plan!;
    expect(plan).toMatchObject({ format: 'forge-plan', version: 1, family: 'chaise', name: 'Chaise', phrase: 'une chaise en bois' });
  });
});
