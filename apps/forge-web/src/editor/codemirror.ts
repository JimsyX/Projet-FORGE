import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { bracketMatching, indentOnInput, syntaxHighlighting } from '@codemirror/language';
import { linter, lintGutter } from '@codemirror/lint';
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search';
import { Annotation, EditorState, type Extension } from '@codemirror/state';
import { drawSelection, EditorView, highlightActiveLine, keymap, lineNumbers } from '@codemirror/view';
import { languageSupport, syntaxProblems } from './syntax.ts';
import { colors, FRENCH, theme } from './theme.ts';
import type { CreateEditor, EditorInstance } from './types.ts';

/** Marque les changements venus du brouillon (et non de la frappe). */
const external = Annotation.define<boolean>();

/** L'éditeur de Forge, partout le même : à la souris, au clavier et au doigt. */
export const createEditor: CreateEditor = (element, callbacks): EditorInstance => {
  const states = new Map<string, EditorState>();
  let current: string | null = null;
  const base = (path: string, language: string): Extension[] => [
    lineNumbers(),
    history(),
    drawSelection(),
    highlightActiveLine(),
    indentOnInput(),
    bracketMatching(),
    closeBrackets(),
    autocompletion({ icons: false }),
    syntaxHighlighting(colors),
    search({ top: true }),
    highlightSelectionMatches(),
    FRENCH,
    keymap.of([...closeBracketsKeymap, ...completionKeymap, ...searchKeymap, ...defaultKeymap, ...historyKeymap, indentWithTab]),
    EditorView.lineWrapping,
    EditorView.contentAttributes.of({ 'aria-label': 'Éditeur de code' }),
    theme,
    languageSupport(language, path) ?? [],
    // Les fautes de syntaxe, une demi-seconde après la dernière frappe. Rien n'est exécuté.
    lintGutter(),
    linter(
      (v) => {
        const problems = syntaxProblems(v.state, language, path);
        if (current === path) callbacks.onDiagnostics?.(path, problems.map(({ line, column, message, severity }) => ({ line, column, message, severity })));
        return problems.map(({ from, to, message, severity }) => ({ from, to, message, severity }));
      },
      { delay: 500 },
    ),
    ...(callbacks.readOnly?.(path) ? [EditorState.readOnly.of(true), EditorView.editable.of(false)] : []),
    EditorView.updateListener.of((u) => {
      if (u.docChanged && current === path && !u.transactions.some((t) => t.annotation(external))) callbacks.onChange(path, u.state.doc.toString());
    }),
  ];
  const view = new EditorView({ parent: element });
  const replace = (value: string) => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value }, annotations: external.of(true) });
  return {
    open(path, value, language) {
      if (current) states.set(current, view.state);
      current = path;
      const saved = states.get(path);
      view.setState(saved ?? EditorState.create({ doc: value, extensions: base(path, language) }));
      if (view.state.doc.toString() !== value) replace(value);
    },
    sync(path, value) {
      if (path === current) {
        if (view.state.doc.toString() !== value) replace(value);
      } else states.delete(path);
    },
    close(path) {
      states.delete(path);
      if (current === path) {
        current = null;
        view.setState(EditorState.create({ doc: '' }));
      }
    },
    reveal(line, column = 1) {
      const at = view.state.doc.line(Math.min(Math.max(line, 1), view.state.doc.lines));
      const pos = Math.min(at.from + Math.max(column, 1) - 1, at.to);
      view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: 'center' }) });
    },
    focus: () => view.focus(),
    dispose: () => view.destroy(),
  };
};
