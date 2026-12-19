import { describe, expect, it } from 'vitest';
import { compileFormula, evaluate, FormulaError, MAX_FORMULA_CHARS, MAX_FORMULA_DEPTH } from '../src/index.ts';

const calc = (source: string | number, env: Record<string, number> = {}) => evaluate(compileFormula(source), env);

describe('calculateur de formules', () => {
  it('calcule les quatre opérations dans le bon ordre', () => {
    expect(calc('1 + 2 * 3')).toBe(7);
    expect(calc('(1 + 2) * 3')).toBe(9);
    expect(calc('10 - 4 - 3')).toBe(3);
    expect(calc('12 / 4 / 3')).toBe(1);
    expect(calc('-2 * -3')).toBe(6);
    expect(calc('- (2 + 3)')).toBe(-5);
    expect(calc('1.5 * 2')).toBe(3);
    expect(calc(42)).toBe(42);
  });

  it('lit les cotes et les fonctions permises', () => {
    const env = { hauteur: 85, hauteurAssise: 45, n: 3 };
    expect(calc('hauteur - hauteurAssise', env)).toBe(40);
    expect(calc('max(hauteur - hauteurAssise, 50)', env)).toBe(50);
    expect(calc('min(1, 2, 3, -4)', env)).toBe(-4);
    expect(calc('abs(-3) + round(2.6) + floor(2.6)', env)).toBe(8);
    expect(calc('cos(60) + sin(30)', env)).toBeCloseTo(1, 12);
    expect(calc('cos(90)', env)).toBe(0);
    expect(calc('si(n - 2, 10, 20)', env)).toBe(10);
    expect(calc('si(n - 3, 10, 20)', env)).toBe(20);
    expect([...compileFormula('a + b * a').refs].sort()).toEqual(['a', 'b']);
  });

  it('ne calcule que la branche choisie de si()', () => {
    expect(calc('si(n, 10 / n, 0)', { n: 0 })).toBe(0);
  });

  it('refuse tout ce qui n’est pas une formule permise, en français', () => {
    const refused = [
      '',
      '   ',
      '1 +',
      '(1 + 2',
      '1 + 2)',
      '2 ** 3',
      'a.b',
      'alert(1)',
      'Math.max(1)',
      'max()',
      'abs(1, 2)',
      'si(1, 2)',
      'min(1,2,3,4,5,6,7,8,9)',
      '1e5',
      '0x10',
      '"texte"',
      'a[0]',
      'a = 2',
      '1 2',
      'x'.repeat(MAX_FORMULA_CHARS + 1),
      `${'('.repeat(MAX_FORMULA_DEPTH + 1)}1${')'.repeat(MAX_FORMULA_DEPTH + 1)}`,
      Array.from({ length: 70 }, () => '1').join('+'),
    ];
    for (const source of refused) {
      expect(() => compileFormula(source), source.slice(0, 40)).toThrow(FormulaError);
    }
    expect(() => compileFormula(Number.NaN)).toThrow(FormulaError);
    expect(() => compileFormula(Number.POSITIVE_INFINITY)).toThrow(FormulaError);
  });

  it('refuse un calcul impossible au moment de calculer', () => {
    expect(() => calc('1 / 0')).toThrow(/division par zéro/);
    expect(() => calc('hauteur')).toThrow(/cote inconnue/);
    expect(() => calc('a * a * a * a * a', { a: 1e80 })).toThrow(/résultat invalide/);
    // Une cote héritée d'Object n'existe pas.
    expect(() => calc('toString')).toThrow(FormulaError);
    expect(() => calc('constructor')).toThrow(FormulaError);
    expect(() => calc('__proto__')).toThrow(FormulaError);
  });

  it('donne toujours le même nombre, sans -0', () => {
    expect(Object.is(calc('0 * -1'), 0)).toBe(true);
    expect(calc('0.1 + 0.2 - 0.3')).toBe(0);
  });
});
