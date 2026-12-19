import { describe, expect, it } from 'vitest';
import { build, BuildError, checkLibrary, checkPlan, defaultLibrary, design, describeSize, MAX_PARTS, PlanError, rotation, type BuiltPart, type FamilyDef, type Model, type Plan, type Vec3 } from '../src/index.ts';

const library = defaultLibrary();
const make = (phrase: string): Model => design(phrase).model!;
const named = (m: Model, name: string) => m.parts.filter((p) => p.name === name);
const top = (p: BuiltPart) => p.at[1] + p.size[1] / 2;
const bottom = (p: BuiltPart) => p.at[1] - p.size[1] / 2;

/** Un tirage pseudo-aléatoire reproductible. */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('construire un objet', () => {
  it('une chaise en bois : vraies dimensions, assise à 45 cm, pieds dessous', () => {
    const chair = make('une chaise en bois');
    expect(chair.size).toEqual([44, 85, 44]);
    expect(chair.bounds.min[1]).toBe(0);
    const [seat] = named(chair, 'Assise');
    expect(top(seat!)).toBe(45);
    const legs = named(chair, 'Pied');
    expect(legs).toHaveLength(4);
    for (const leg of legs) {
      expect(bottom(leg)).toBe(0);
      expect(top(leg)).toBe(bottom(seat!));
      expect(Math.abs(leg.at[0]) + leg.size[0] / 2).toBeLessThanOrEqual(22);
      expect(Math.abs(leg.at[2]) + leg.size[2] / 2).toBeLessThanOrEqual(22);
    }
    // Les quatre coins, chacun une fois.
    expect(new Set(legs.map((l) => `${Math.sign(l.at[0])}${Math.sign(l.at[2])}`)).size).toBe(4);
    // Le dossier est derrière (vers -Z) et monte jusqu'en haut.
    for (const post of named(chair, 'Montant du dossier')) {
      expect(post.at[2]).toBeLessThan(0);
      expect(top(post)).toBe(85);
    }
    expect(named(chair, 'Accoudoir')).toHaveLength(0);
    expect(chair.materials.map((m) => m.key)).toEqual(['bois:#a87444']);
    expect(describeSize(chair.size)).toBe('44 × 44 × 85 cm');
  });

  it('le toit d’une maison est posé sur ses murs, la porte au sol sur la façade', () => {
    const house = make('une maison à 2 étages');
    const [walls] = named(house, 'Murs');
    const [roof] = named(house, 'Toit');
    const [door] = named(house, 'Porte');
    expect(top(walls!)).toBe(540);
    expect(bottom(roof!)).toBe(top(walls!));
    expect(bottom(door!)).toBe(0);
    expect(door!.at[2] - door!.size[2] / 2).toBeLessThan(walls!.size[2] / 2);
    expect(door!.at[2] + door!.size[2] / 2).toBeGreaterThan(walls!.size[2] / 2);
    expect(named(house, 'Fenêtre d’étage')).toHaveLength(2);
    expect(roof!.shape).toBe('prism');
  });

  it('une table : plateau en haut, pieds dessous ; ronde : plateau cylindre', () => {
    const table = make('une table de 160 x 90 x 74 cm');
    const [plateau] = named(table, 'Plateau');
    expect(top(plateau!)).toBe(74);
    expect(table.size).toEqual([160, 74, 90]);
    for (const leg of named(table, 'Pied')) expect(top(leg)).toBe(bottom(plateau!));
    const round = make('une table ronde de 120 cm');
    expect(named(round, 'Plateau')).toHaveLength(0);
    expect(named(round, 'Plateau rond')[0]!.shape).toBe('cylinder');
    expect(round.size[0]).toBe(120);
  });

  it('une étagère : les tablettes vont du sol au sommet, également espacées', () => {
    const shelf = make('une étagère de 2 m à 6 tablettes');
    const boards = named(shelf, 'Tablette').map((b) => b.at[1]);
    expect(boards).toHaveLength(6);
    expect(boards[0]).toBe(1);
    expect(boards.at(-1)).toBe(199);
    const gaps = boards.slice(1).map((y, i) => Math.round((y - boards[i]!) * 1000) / 1000);
    expect(new Set(gaps).size).toBe(1);
  });

  it('un tabouret : les pieds sont répartis en cercle sous l’assise', () => {
    const stool = make('un tabouret à 3 pieds');
    const legs = named(stool, 'Pied');
    expect(legs).toHaveLength(3);
    const radii = legs.map((l) => Math.hypot(l.at[0], l.at[2]));
    for (const r of radii) expect(r).toBeCloseTo(radii[0]!, 3);
    expect(new Set(legs.map((l) => l.rotate[1])).size).toBe(3);
  });

  it('un sapin de Noël : trois étages de branches et des boules', () => {
    const tree = make('un sapin de noël');
    expect(named(tree, 'Étage de branches')).toHaveLength(3);
    expect(named(tree, 'Boule')).toHaveLength(9);
    expect(tree.size[1]).toBeCloseTo(180, 0);
    expect(tree.materials.find((m) => m.material === 'verre')!.alpha).toBeLessThan(1);
  });

  it('une lampe a une ampoule qui éclaire', () => {
    const lamp = make('une lampe');
    expect(lamp.materials.find((m) => m.glow)?.material).toBe('lumiere');
    expect(named(lamp, 'Ampoule')).toHaveLength(1);
  });

  it('une symétrie retourne la position et la rotation comme un miroir', () => {
    const family: FamilyDef = {
      id: 'essai',
      name: 'Essai',
      words: ['essai'],
      axes: { hauteur: 'h' },
      main: 'hauteur',
      params: [{ id: 'h', label: 'H', kind: 'length', default: 10, min: 1, max: 100 }],
      roles: [{ id: 'corps', label: 'Corps', words: [], material: 'bois', main: true }],
      parts: [{ name: 'Bloc', shape: 'box', role: 'corps', at: [10, 'h', 5], size: [4, 2, 1], rotate: [10, 20, 30], mirror: 'xz' }],
    };
    const lib = checkLibrary({ format: 'forge-shape-library', version: 1, families: [family] });
    const plan: Plan = { format: 'forge-plan', version: 1, family: 'essai', variant: null, name: 'Essai', params: { h: 10 }, materials: {}, phrase: '' };
    const parts = build(plan, lib).parts;
    expect(parts.map((p) => [p.at, p.rotate])).toEqual([
      [
        [10, 10, 5],
        [10, 20, 30],
      ],
      [
        [-10, 10, 5],
        [10, -20, -30],
      ],
      [
        [10, 10, -5],
        [-10, -20, 30],
      ],
      [
        [-10, 10, -5],
        [-10, 20, -30],
      ],
    ]);
    // Les coins de chaque copie sont exactement les reflets des coins de l'original.
    const corners = (p: BuiltPart) => {
      const m = rotation(p.rotate);
      const out: string[] = [];
      for (const sx of [-0.5, 0.5])
        for (const sy of [-0.5, 0.5])
          for (const sz of [-0.5, 0.5]) {
            const c = [sx * p.size[0], sy * p.size[1], sz * p.size[2]];
            out.push(m.map((row, k) => (row[0]! * c[0]! + row[1]! * c[1]! + row[2]! * c[2]! + p.at[k]!).toFixed(6)).join(','));
          }
      return out.sort();
    };
    const reflect = (list: string[], fx: number, fz: number) =>
      list
        .map((s) => s.split(',').map(Number))
        .map(([x, y, z]) => [(x! * fx).toFixed(6), y!.toFixed(6), (z! * fz).toFixed(6)].join(','))
        .map((s) => s.replace(/-0\.000000/g, '0.000000'))
        .sort();
    const original = corners(parts[0]!);
    expect(corners(parts[1]!)).toEqual(reflect(original, -1, 1));
    expect(corners(parts[2]!)).toEqual(reflect(original, 1, -1));
    expect(corners(parts[3]!)).toEqual(reflect(original, -1, -1));
  });

  it('chaque famille se construit avec n’importe quels réglages permis', () => {
    const next = random(14);
    for (const family of library.families) {
      for (let run = 0; run < 150; run++) {
        const params: Record<string, number> = {};
        for (const p of family.def.params) {
          const r = run === 0 ? 0 : run === 1 ? 1 : next();
          const v = p.min + (p.max - p.min) * r;
          params[p.id] = p.kind === 'length' ? v : Math.round(v);
        }
        const plan = checkPlan({ format: 'forge-plan', version: 1, family: family.def.id, params }, library);
        const model = build(plan, library);
        expect(model.parts.length, family.def.id).toBeGreaterThan(0);
        expect(model.parts.length).toBeLessThanOrEqual(MAX_PARTS);
        for (const part of model.parts) {
          expect(part.size.every((s) => s > 0 && Number.isFinite(s)), `${family.def.id} ${part.name}`).toBe(true);
          expect([...part.at, ...part.rotate].every(Number.isFinite)).toBe(true);
        }
        // Rien ne passe sous le sol.
        expect(model.bounds.min[1], `${family.def.id} ${JSON.stringify(params)}`).toBeGreaterThanOrEqual(-0.01);
      }
    }
  });

  it('le même plan donne toujours les mêmes pièces', () => {
    const plan = design('un lit double en noyer avec une couette rouge').plan!;
    expect(build(plan, library)).toEqual(build(structuredClone(plan), library));
  });

  it('refuse un objet sans fin ou impossible à calculer, en le disant', () => {
    const base = (parts: FamilyDef['parts']): FamilyDef => ({
      id: 'essai',
      name: 'Essai',
      words: ['essai'],
      axes: { hauteur: 'h' },
      main: 'hauteur',
      params: [{ id: 'h', label: 'H', kind: 'length', default: 50, min: 1, max: 100 }],
      roles: [{ id: 'corps', label: 'Corps', words: [], material: 'bois', main: true }],
      parts,
    });
    const plan: Plan = { format: 'forge-plan', version: 1, family: 'essai', variant: null, name: 'Essai', params: {}, materials: {}, phrase: '' };
    const block = { name: 'Bloc', shape: 'box' as const, role: 'corps', at: [0, 0, 0] as Vec3, size: [1, 1, 1] as Vec3 };
    const many = checkLibrary({ format: 'forge-shape-library', version: 1, families: [base([{ ...block, repeat: 50, mirror: 'xz' }, { ...block, repeat: 50, mirror: 'xz' }, { ...block, repeat: 50 }])] });
    expect(() => build(plan, many)).toThrow(BuildError);
    expect(() => build(plan, many)).toThrow(/plus de 400 pièces/);
    const zero = checkLibrary({ format: 'forge-shape-library', version: 1, families: [base([{ ...block, size: ['h / (h - 50)', 1, 1] }])] });
    expect(() => build(plan, zero)).toThrow(/« Bloc » : division par zéro/);
    const none = checkLibrary({ format: 'forge-shape-library', version: 1, families: [base([{ ...block, when: 'h - 60' }])] });
    expect(() => build(plan, none)).toThrow(/aucune pièce/);
  });
});

describe('relire un plan', () => {
  it('répare ce qui peut l’être', () => {
    const plan = checkPlan({ format: 'forge-plan', version: 1, family: 'chaise', params: { hauteur: 999, largeur: 'large', inconnue: 3 }, materials: { assise: { material: 'cuir', color: 'rouge' }, dossier: { material: 'kryptonite' }, autre: { material: 'bois' } }, name: '\u0000', variant: 'Pas une variante' }, library);
    expect(plan.params.hauteur).toBe(140);
    expect(plan.params.largeur).toBe(44);
    expect(plan.params).not.toHaveProperty('inconnue');
    expect(plan.materials.assise).toEqual({ material: 'cuir', color: '#6b3e26' });
    expect(plan.materials.dossier).toEqual({ material: 'bois', color: '#a87444' });
    expect(plan.materials).not.toHaveProperty('autre');
    expect(plan.name).toBe('Chaise');
    expect(plan.variant).toBeNull();
    expect(plan.phrase).toBe('');
  });

  it('refuse un plan qui n’en est pas un', () => {
    for (const raw of [null, {}, { format: 'forge-plan', version: 2, family: 'chaise' }, { format: 'forge-plan', version: 1, family: 'soucoupe' }, { format: 'forge-plan', version: 1 }]) {
      expect(() => checkPlan(raw, library)).toThrow(PlanError);
    }
  });
});
