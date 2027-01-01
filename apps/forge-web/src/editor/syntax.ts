import { parse, type ParserPlugin } from '@babel/parser';
import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import { rust } from '@codemirror/lang-rust';
import { ensureSyntaxTree, syntaxTree, type LanguageSupport } from '@codemirror/language';
import type { EditorState } from '@codemirror/state';
import type { EditorDiagnostic } from './types.ts';

/** Le langage d'un fichier. Les balises (JSX) seulement là où elles existent : ailleurs, « <T>x » serait mal lu. */
export function languageSupport(language: string, path: string): LanguageSupport | null {
  switch (language) {
    case 'typescript': return javascript({ typescript: true, jsx: /x$/i.test(path) });
    case 'javascript': return javascript({ jsx: true });
    case 'json': return json();
    case 'markdown': return markdown();
    case 'css': return css();
    case 'html': return html();
    case 'rust': return rust();
    default: return null;
  }
}

const MOST = 50;

export interface SyntaxProblem extends EditorDiagnostic {
  from: number;
  to: number;
}

/** Les fautes de syntaxe d'un fichier : une par ligne au plus, dans l'ordre. */
export function syntaxProblems(state: EditorState, language: string, path: string): SyntaxProblem[] {
  if (!state.doc.toString().trim()) return [];
  switch (language) {
    case 'typescript':
    case 'javascript': return scriptProblems(state, language, path);
    // Pour ces deux-là, la lecture qui sert aux couleurs suffit.
    case 'json':
    case 'css': return treeProblems(state);
    default: return [];
  }
}

function problemAt({ doc }: EditorState, from: number, to: number, unexpected: string): SyntaxProblem {
  // Une faute à la toute fin, sur une ligne vide (il manque une accolade), se montre sur le dernier mot écrit.
  const at = doc.sliceString(from).trim() ? from : Math.max(0, doc.toString().trimEnd().length - 1);
  const line = doc.lineAt(at);
  return {
    from: Math.max(line.from, Math.min(at, line.to - 1)),
    to: Math.min(line.to, Math.max(to, at + 1)),
    line: line.number,
    column: at - line.from + 1,
    message: unexpected ? `Syntaxe : « ${unexpected} » n’est pas attendu ici.` : 'Syntaxe : il manque quelque chose ici.',
    severity: 'error',
  };
}

const ordered = (found: SyntaxProblem[]): SyntaxProblem[] => [...new Map(found.map((p) => [p.line, p] as const).reverse()).values()].sort((a, b) => a.line - b.line).slice(0, MOST);

/**
 * JavaScript et TypeScript : lus par un vrai analyseur. Celui des couleurs, plus sommaire, trouve des fautes dans du
 * TypeScript juste (« x is string », « <T>(…) »). Rien n'est exécuté.
 */
function scriptProblems(state: EditorState, language: string, path: string): SyntaxProblem[] {
  const plugins: ParserPlugin[] = [...(language === 'typescript' ? (['typescript'] as const) : []), ...(language === 'javascript' || /x$/i.test(path) ? (['jsx'] as const) : []), 'decorators'];
  let errors: readonly unknown[];
  try {
    errors = parse(state.doc.toString(), { sourceType: 'unambiguous', errorRecovery: true, allowReturnOutsideFunction: true, allowAwaitOutsideFunction: true, plugins }).errors ?? [];
  } catch (e) {
    errors = [e];
  }
  return ordered(
    errors.flatMap((e) => {
      const { pos } = e as { pos?: unknown };
      if (typeof pos !== 'number' || pos < 0 || pos > state.doc.length) return [];
      const word = /^(?:[\p{L}\p{N}_$]+|\S)/u.exec(state.doc.sliceString(pos, Math.min(state.doc.length, pos + 24)))?.[0] ?? '';
      return [problemAt(state, pos, pos + Math.max(1, word.length), word)];
    }),
  );
}

function treeProblems(state: EditorState): SyntaxProblem[] {
  const { doc } = state;
  const tree = ensureSyntaxTree(state, doc.length, 300) ?? syntaxTree(state);
  const found: SyntaxProblem[] = [];
  tree.iterate({
    enter(node) {
      // Un très grand fichier peut n'être lu qu'en partie : la coupure n'est pas une faute.
      if (!node.type.isError || (tree.length < doc.length && node.to >= tree.length)) return undefined;
      found.push(problemAt(state, node.from, node.to, doc.sliceString(node.from, Math.min(node.to, node.from + 24)).split('\n')[0]!.trim()));
      return undefined;
    },
  });
  return ordered(found);
}
