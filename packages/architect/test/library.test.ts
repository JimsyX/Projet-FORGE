import { describe, expect, it } from 'vitest';
import { checkLibrary, DEFAULT_LIBRARY_FILE, defaultLibrary, LIBRARY_LIMITS, LibraryError, MATERIAL_IDS, type FamilyDef, type ShapeLibraryFile } from '../src/index.ts';

const clone = <T>(v: T): T => structuredClone(v);

/** Une petite famille valide, à abîmer dans les tests. */
const cube = (): FamilyDef => ({
  id: 'cube',
  name: 'Cube',
  words: ['cube'],
  axes: { hauteur: 'cote' },
  main: 'hauteur',
  params: [{ id: 'cote', label: 'Côté', kind: 'length', default: 50, min: 10, max: 100 }],
  roles: [{ id: 'corps', label: 'Corps', words: ['corps'], material: 'bois', main: true }],
  parts: [{ name: 'Cube', shape: 'box', role: 'corps', at: [0, 'cote / 2', 0], size: ['cote', 'cote', 'cote'] }],
});
const file = (...families: unknown[]) => ({ format: 'forge-shape-library', version: 1, families }) as unknown as ShapeLibraryFile;

const issues = (raw: unknown): string[] => {
  try {
    checkLibrary(raw);
  } catch (e) {
    expect(e).toBeInstanceOf(LibraryError);
    return (e as LibraryError).issues;
  }
  throw new Error('la bibliothèque aurait dû être refusée');
};

describe('bibliothèque de formes', () => {
  it('la bibliothèque de départ est valide : 12 familles d’objets, puis 15 de jeu', () => {
    const library = defaultLibrary();
    expect(library.families.map((f) => f.def.id)).toEqual(['chaise', 'tabouret', 'table', 'bureau', 'banc', 'etagere', 'lit', 'armoire', 'lampe', 'maison', 'arbre', 'sapin', 'jeu-heros', 'jeu-fantome', 'jeu-coffre', 'jeu-piece', 'jeu-champignon', 'jeu-rocher', 'jeu-fruit', 'jeu-panier', 'jeu-bombe', 'jeu-drapeau', 'jeu-monstre', 'jeu-nuage', 'jeu-oiseau', 'jeu-voiture', 'jeu-chien']);
    expect(defaultLibrary()).toBe(library);
    // Elle passe aussi par JSON, comme un fichier importé.
    expect(checkLibrary(JSON.parse(JSON.stringify(DEFAULT_LIBRARY_FILE))).families).toHaveLength(27);
    for (const f of library.families) {
      expect(f.def.roles.some((r) => r.main), f.def.id).toBe(true);
      for (const r of f.def.roles) expect(MATERIAL_IDS.has(r.material)).toBe(true);
    }
  });

  it('range les variantes de la plus longue à la plus courte', () => {
    const lit = defaultLibrary().family('lit')!;
    const lengths = lit.variants.map((v) => Math.max(...v.words.map((w) => w.length)));
    expect(lengths).toEqual([...lengths].sort((a, b) => b - a));
  });

  it('accepte une petite famille faite à la main', () => {
    const library = checkLibrary(file(cube()));
    expect(library.family('cube')?.parts).toHaveLength(1);
    expect(library.family('chaise')).toBeUndefined();
  });

  it('refuse ce qui n’est pas une bibliothèque', () => {
    for (const raw of [null, 42, 'texte', [], {}, { format: 'autre', version: 1, families: [cube()] }]) {
      expect(issues(raw)[0]).toMatch(/pas une bibliothèque/);
    }
    expect(issues({ format: 'forge-shape-library', version: 2, families: [cube()] })[0]).toMatch(/version 2/);
    expect(issues(file())[0]).toMatch(/aucune famille/);
    expect(issues(file(...Array.from({ length: LIBRARY_LIMITS.families + 1 }, cube)))[0]).toMatch(/plus de/);
  });

  it('refuse chaque erreur de famille avec une phrase qui dit où', () => {
    const broken: [string, (f: FamilyDef) => void, RegExp][] = [
      ['identifiant', (f) => (f.id = 'Cube !'), /identifiant invalide/],
      ['nom', (f) => (f.name = ''), /nom invalide/],
      ['mots', (f) => (f.words = []), /mots de la famille/],
      ['cote réservée', (f) => (f.params[0]!.id = 'min'), /cote invalide/],
      ['cote hors limites', (f) => (f.params[0]!.default = 500), /entre le minimum et le maximum/],
      ['longueur négative', (f) => (f.params[0]!.min = -1), /une longueur va/],
      ['longueur trop grande', (f) => (f.params[0]!.max = LIBRARY_LIMITS.maxLength + 1), /une longueur va/],
      ['sorte inconnue', (f) => ((f.params[0] as { kind: string }).kind = 'texte'), /sorte inconnue/],
      ['option', (f) => f.params.push({ id: 'avec', label: 'Avec', kind: 'toggle', default: 2, min: 0, max: 2 }), /une option vaut 0 ou 1/],
      ['nombre', (f) => f.params.push({ id: 'n', label: 'N', kind: 'count', default: 1, min: 0, max: 99 }), /un nombre va de 0/],
      ['suit inconnue', (f) => (f.params[0]!.follows = 'rien'), /suit une cote inconnue/],
      ['matière', (f) => (f.roles[0]!.material = 'kryptonite'), /matière inconnue/],
      ['couleur', (f) => (f.roles[0]!.color = 'rouge'), /couleur invalide/],
      ['partie principale', (f) => delete f.roles[0]!.main, /partie principale/],
      ['axe inconnu', (f) => ((f.axes as Record<string, string>).epaisseur = 'cote'), /axe inconnu/],
      ['axe sans cote', (f) => (f.axes.largeur = 'rien'), /cote de longueur inconnue/],
      ['mesure principale', (f) => (f.main = 'largeur'), /mesure principale/],
      ['forme', (f) => ((f.parts[0] as { shape: string }).shape = 'tore'), /forme inconnue/],
      ['partie de pièce', (f) => (f.parts[0]!.role = 'tete'), /partie inconnue/],
      ['symétrie', (f) => ((f.parts[0] as { mirror?: string }).mirror = 'y'), /symétrie inconnue/],
      ['formule', (f) => (f.parts[0]!.at[1] = 'cote +'), /pièce n°1 « Cube », position/],
      ['cote inconnue', (f) => (f.parts[0]!.size[0] = 'largeur'), /« largeur » n’est pas une cote connue/],
      ['i sans copies', (f) => (f.parts[0]!.at[0] = 'i * 10'), /« i » n’est pas une cote connue/],
      ['trois formules', (f) => ((f.parts[0] as { size: unknown }).size = [1, 2]), /trois formules/],
      ['valeur avant sa définition', (f) => (f.lets = [{ id: 'a', expr: 'b' }, { id: 'b', expr: 1 }]), /« b » n’est pas une cote connue/],
      ['valeur en double', (f) => (f.lets = [{ id: 'cote', expr: 1 }]), /en double/],
      ['variante hors limites', (f) => (f.variants = [{ words: ['gros cube'], name: 'Gros', params: { cote: 1000 } }]), /hors limites/],
      ['variante matière', (f) => (f.variants = [{ words: ['cube or'], name: 'Or', materials: { corps: 'plutonium' } }]), /matière de « corps »/],
      ['trop de pièces', (f) => (f.parts = Array.from({ length: LIBRARY_LIMITS.parts + 1 }, () => clone(f.parts[0]!))), /pièces attendues/],
    ];
    for (const [what, breakIt, message] of broken) {
      const f = cube();
      breakIt(f);
      const found = issues(file(f));
      expect(found.join(' / '), what).toMatch(message);
      expect(found.every((i) => i.startsWith('famille')), what).toBe(true);
    }
  });

  it('une pièce dit comment elle bouge, parmi les mouvements connus (14p-4)', () => {
    const f = cube();
    f.parts[0]!.move = 'wheel';
    expect(checkLibrary(file(f)).families[0]!.def.parts[0]!.move).toBe('wheel');
    (f.parts[0] as { move: unknown }).move = 'fusée';
    expect(issues(file(f)).join()).toMatch(/mouvement inconnu/);
    // Le héros (depuis 14q), l'oiseau, la voiture et le chien le disent ; les personnages d'avant se reconnaissent au nom de leurs pièces.
    const moves = Object.fromEntries(defaultLibrary().families.map((x) => [x.def.id, [...new Set(x.def.parts.flatMap((p) => (p.move ? [p.move] : [])))]]).filter(([, m]) => m!.length));
    expect(moves).toEqual({ 'jeu-heros': ['shin', 'leg', 'arm', 'forearm'], 'jeu-oiseau': ['leg', 'wing', 'tail'], 'jeu-voiture': ['wheel'], 'jeu-chien': ['leg', 'tail'] });
  });

  it('refuse deux familles du même nom', () => {
    expect(issues(file(cube(), cube())).join()).toMatch(/nom en double/);
  });

  it('ne laisse passer ni code ni texte piégé', () => {
    const f = cube();
    f.parts[0]!.at[1] = 'constructor';
    expect(issues(file(f)).join()).toMatch(/n’est pas une cote connue/);
    const g = cube();
    g.name = 'Cube\u0000';
    expect(issues(file(g)).join()).toMatch(/nom invalide/);
    const h = cube();
    (h.parts[0] as { at: unknown }).at = [0, { toString: () => '1' }, 0];
    expect(issues(file(h)).join()).toMatch(/formule manquante/);
  });
});
