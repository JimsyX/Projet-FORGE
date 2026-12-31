import { EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { languageSupport, syntaxProblems } from '../src/editor/syntax.ts';

/** Les fautes trouvées dans un fichier : « ligne:colonne ». */
function problems(path: string, language: string, text: string) {
  const state = EditorState.create({ doc: text, extensions: [languageSupport(language, path) ?? []] });
  return syntaxProblems(state, language, path);
}
const places = (path: string, language: string, text: string) => problems(path, language, text).map((p) => `${p.line}:${p.column}`);

describe('Les fautes de syntaxe dans l’éditeur de code', () => {
  it('une valeur oubliée : la ligne, la colonne et une phrase claire', () => {
    expect(problems('src/jeu.ts', 'typescript', 'const a = 1;\nexport const vitesse = ;\n')).toMatchObject([{ line: 2, column: 24, message: 'Syntaxe : « ; » n’est pas attendu ici.', severity: 'error' }]);
  });

  it('une accolade jamais fermée se montre sur le dernier mot écrit, pas sur une ligne vide', () => {
    expect(places('a.js', 'javascript', 'function f() {\n  return 1;\n\n\n')).toEqual(['2:11']);
  });

  it('ne signale jamais du TypeScript juste : gardes de type, génériques, balises', () => {
    expect(places('a.ts', 'typescript', "const ok = (v: unknown): v is string => typeof v === 'string';\nconst same = <T>(x: T) => x;\nlet n = <number>(<unknown>1);\n[a[0], a[1]] = [a[1]!, a[0]!];\n")).toEqual([]);
    expect(places('a.tsx', 'typescript', 'export const A = () => <Boite<string> x={1}>{/* note */}</Boite>;\n')).toEqual([]);
  });

  it('JSON et CSS : une seule faute par ligne ; un fichier vide ou un texte n’en ont pas', () => {
    expect(places('a.json', 'json', '{\n  "a": 1,,\n  "b": 2\n}')).toHaveLength(1);
    expect(places('a.css', 'css', 'p { color: red; }\n')).toEqual([]);
    expect(places('a.json', 'json', '  \n')).toEqual([]);
    expect(places('a.md', 'markdown', '# { ] (')).toEqual([]);
    expect(places('a.py', 'plaintext', 'def f(:')).toEqual([]);
  });

  it('les positions restent dans le fichier, même au tout début et à la toute fin', () => {
    for (const text of [')', '(', 'a(', '`', '"', "'\n", '{\n']) {
      for (const p of problems('a.js', 'javascript', text)) {
        expect(p.from).toBeGreaterThanOrEqual(0);
        expect(p.to).toBeLessThanOrEqual(text.length);
        expect(p.from).toBeLessThan(p.to);
      }
      expect(problems('a.js', 'javascript', text), JSON.stringify(text)).toHaveLength(1);
    }
  });
});
