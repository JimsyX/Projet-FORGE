/**
 * Le calculateur de formules de la bibliothèque de formes.
 *
 * En clair : une pièce d'un objet est placée par de petites formules, comme
 * `hauteurAssise - epaisseur / 2`. Ce n'est **jamais du code** : seuls des nombres, des noms de
 * cotes, les quatre opérations, les parenthèses et quelques fonctions permises (`min`, `max`,
 * `abs`, `round`, `floor`, `sin`, `cos` en degrés, `si`) sont compris, par notre propre lecteur.
 * Une formule trop longue, trop imbriquée ou inconnue est refusée avec une phrase en français.
 */

/** Longueur maximale d'une formule (caractères). */
export const MAX_FORMULA_CHARS = 200;
/** Nombre maximal de morceaux (nombres, noms, signes) dans une formule. */
export const MAX_FORMULA_TOKENS = 120;
/** Profondeur maximale des parenthèses et des fonctions. */
export const MAX_FORMULA_DEPTH = 24;

export class FormulaError extends Error {
  constructor(
    message: string,
    readonly source: string,
  ) {
    super(message);
    this.name = 'FormulaError';
  }
}

type Node =
  | { kind: 'num'; value: number }
  | { kind: 'ref'; name: string }
  | { kind: 'neg'; arg: Node }
  | { kind: 'bin'; op: '+' | '-' | '*' | '/'; left: Node; right: Node }
  | { kind: 'call'; fn: FunctionName; args: Node[] };

const FUNCTIONS = {
  min: { args: [1, 8] },
  max: { args: [1, 8] },
  abs: { args: [1, 1] },
  round: { args: [1, 1] },
  floor: { args: [1, 1] },
  sin: { args: [1, 1] },
  cos: { args: [1, 1] },
  /** `si(condition, alors, sinon)` : `alors` si la condition est plus grande que 0. */
  si: { args: [3, 3] },
} as const;
type FunctionName = keyof typeof FUNCTIONS;
const isFunction = (name: string): name is FunctionName => Object.hasOwn(FUNCTIONS, name);

/** Une formule lue et vérifiée, prête à être calculée. */
export interface Formula {
  readonly source: string;
  /** Les noms de cotes qu'elle utilise. */
  readonly refs: ReadonlySet<string>;
  readonly node: Node;
}

type Token = { kind: 'num'; value: number } | { kind: 'name'; name: string } | { kind: 'sym'; sym: string };

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  const re = /\s*(?:(\d+(?:\.\d+)?)|([A-Za-z_][A-Za-z0-9_]*)|([-+*/(),]))/y;
  let at = 0;
  while (at < source.length) {
    if (/^\s*$/.test(source.slice(at))) break;
    re.lastIndex = at;
    const m = re.exec(source);
    if (!m) throw new FormulaError(`caractère non permis « ${source.slice(at).trim().charAt(0)} »`, source);
    if (m[1] !== undefined) tokens.push({ kind: 'num', value: Number(m[1]) });
    else if (m[2] !== undefined) tokens.push({ kind: 'name', name: m[2] });
    else tokens.push({ kind: 'sym', sym: m[3]! });
    if (tokens.length > MAX_FORMULA_TOKENS) throw new FormulaError('formule trop longue', source);
    at = re.lastIndex;
  }
  return tokens;
}

/** Lit une formule. Refuse tout ce qui n'est pas permis. */
export function compileFormula(input: string | number): Formula {
  const source = typeof input === 'number' ? String(input) : input;
  if (typeof input === 'number' && !Number.isFinite(input)) throw new FormulaError('nombre invalide', source);
  if (typeof source !== 'string' || !source.trim()) throw new FormulaError('formule vide', String(source));
  if (source.length > MAX_FORMULA_CHARS) throw new FormulaError(`formule de plus de ${MAX_FORMULA_CHARS} caractères`, source);
  const tokens = tokenize(source);
  const refs = new Set<string>();
  let pos = 0;
  const peek = () => tokens[pos];
  const isSym = (sym: string) => {
    const t = peek();
    return t?.kind === 'sym' && t.sym === sym;
  };
  const expect = (sym: string) => {
    if (!isSym(sym)) throw new FormulaError(`« ${sym} » attendu`, source);
    pos++;
  };

  const sum = (depth: number): Node => {
    let left = product(depth);
    while (isSym('+') || isSym('-')) {
      const op = (tokens[pos++] as { sym: '+' | '-' }).sym;
      left = { kind: 'bin', op, left, right: product(depth) };
    }
    return left;
  };
  const product = (depth: number): Node => {
    let left = unary(depth);
    while (isSym('*') || isSym('/')) {
      const op = (tokens[pos++] as { sym: '*' | '/' }).sym;
      left = { kind: 'bin', op, left, right: unary(depth) };
    }
    return left;
  };
  const unary = (depth: number): Node => {
    if (depth > MAX_FORMULA_DEPTH) throw new FormulaError('formule trop imbriquée', source);
    if (isSym('-')) {
      pos++;
      return { kind: 'neg', arg: unary(depth + 1) };
    }
    if (isSym('+')) {
      pos++;
      return unary(depth + 1);
    }
    return primary(depth);
  };
  const primary = (depth: number): Node => {
    const t = peek();
    if (!t) throw new FormulaError('formule incomplète', source);
    pos++;
    if (t.kind === 'num') return { kind: 'num', value: t.value };
    if (t.kind === 'name') {
      if (isSym('(')) {
        if (!isFunction(t.name)) throw new FormulaError(`fonction inconnue « ${t.name} »`, source);
        pos++;
        const args: Node[] = [];
        if (!isSym(')')) {
          args.push(sum(depth + 1));
          while (isSym(',')) {
            pos++;
            args.push(sum(depth + 1));
          }
        }
        expect(')');
        const [lo, hi] = FUNCTIONS[t.name].args;
        if (args.length < lo || args.length > hi) throw new FormulaError(`« ${t.name} » attend ${lo === hi ? lo : `de ${lo} à ${hi}`} valeur(s)`, source);
        return { kind: 'call', fn: t.name, args };
      }
      if (isFunction(t.name)) throw new FormulaError(`« ${t.name} » s'utilise avec des parenthèses`, source);
      refs.add(t.name);
      return { kind: 'ref', name: t.name };
    }
    if (t.sym === '(') {
      const inner = sum(depth + 1);
      expect(')');
      return inner;
    }
    throw new FormulaError(`« ${t.sym} » inattendu`, source);
  };

  const node = sum(0);
  if (pos < tokens.length) throw new FormulaError('fin de formule attendue', source);
  return { source, refs, node };
}

const RAD = Math.PI / 180;

/** Calcule une formule avec les cotes données. Un résultat infini ou invalide est refusé. */
export function evaluate(formula: Formula, env: Readonly<Record<string, number>>): number {
  const run = (n: Node): number => {
    switch (n.kind) {
      case 'num':
        return n.value;
      case 'ref': {
        const v = Object.hasOwn(env, n.name) ? env[n.name] : undefined;
        if (v === undefined) throw new FormulaError(`cote inconnue « ${n.name} »`, formula.source);
        return v;
      }
      case 'neg':
        return -run(n.arg);
      case 'bin': {
        const a = run(n.left);
        const b = run(n.right);
        if (n.op === '+') return a + b;
        if (n.op === '-') return a - b;
        if (n.op === '*') return a * b;
        if (b === 0) throw new FormulaError('division par zéro', formula.source);
        return a / b;
      }
      case 'call': {
        if (n.fn === 'si') return run(n.args[0]!) > 0 ? run(n.args[1]!) : run(n.args[2]!);
        const args = n.args.map(run);
        switch (n.fn) {
          case 'min':
            return Math.min(...args);
          case 'max':
            return Math.max(...args);
          case 'abs':
            return Math.abs(args[0]!);
          case 'round':
            return Math.round(args[0]!);
          case 'floor':
            return Math.floor(args[0]!);
          case 'sin':
            return Math.sin(args[0]! * RAD);
          case 'cos':
            return Math.cos(args[0]! * RAD);
        }
      }
    }
  };
  const value = run(formula.node);
  if (!Number.isFinite(value)) throw new FormulaError('résultat invalide', formula.source);
  // -0 et les petites erreurs d'arrondi : le même plan donne toujours le même objet.
  return Math.abs(value) < 1e-9 ? 0 : value;
}
