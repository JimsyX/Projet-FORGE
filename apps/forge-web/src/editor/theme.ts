import { HighlightStyle } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { tags as t } from '@lezer/highlight';

/** Les couleurs du code, lisibles sur fond sombre (contraste d'au moins 4,5 pour chacune). */
export const colors = HighlightStyle.define([
  { tag: [t.keyword, t.modifier, t.operatorKeyword, t.self, t.null, t.bool], color: '#569cd6' },
  { tag: [t.controlKeyword, t.moduleKeyword], color: '#c586c0' },
  { tag: [t.string, t.special(t.string)], color: '#ce9178' },
  { tag: [t.number, t.unit, t.color], color: '#b5cea8' },
  { tag: [t.comment, t.meta], color: '#7fb36a' },
  { tag: [t.typeName, t.className, t.namespace], color: '#4ec9b0' },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.macroName], color: '#dcdcaa' },
  { tag: [t.variableName, t.propertyName, t.attributeName], color: '#9cdcfe' },
  { tag: t.tagName, color: '#569cd6' },
  { tag: [t.regexp, t.escape], color: '#d7ba7d' },
  { tag: t.heading, color: '#569cd6', fontWeight: 'bold' },
  { tag: t.link, color: '#9cdcfe', textDecoration: 'underline' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strong, fontWeight: 'bold' },
  { tag: t.invalid, color: '#f48771' },
]);

export const theme = EditorView.theme(
  {
    '&': { height: '100%', fontSize: '15px', backgroundColor: '#1e1e1e', color: '#d4d4d4' },
    '.cm-content': { caretColor: '#fff' },
    '.cm-gutters': { backgroundColor: '#1e1e1e', color: '#858585', border: 'none' },
    '.cm-activeLine': { backgroundColor: '#2a2d2e' },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground': { backgroundColor: '#264f78' },
    '.cm-selectionMatch': { backgroundColor: '#3a3d41' },
    '.cm-panels': { backgroundColor: '#252526', color: '#d4d4d4' },
    '.cm-tooltip': { backgroundColor: '#252526', color: '#d4d4d4', border: '1px solid #454545' },
    '.cm-tooltip-autocomplete ul li[aria-selected]': { backgroundColor: '#264f78', color: '#fff' },
    '.cm-textfield': { backgroundColor: '#3c3c3c', color: '#fff', border: '1px solid #5a5a5a' },
    '.cm-button': { backgroundImage: 'none', backgroundColor: '#3a3d41', color: '#fff', border: '1px solid #5a5a5a' },
  },
  { dark: true },
);

/** La recherche dans le fichier (Ctrl+F) et les avis de l'éditeur, en français. */
export const FRENCH = EditorState.phrases.of({
  Find: 'Chercher',
  Replace: 'Remplacer par',
  next: 'suivant',
  previous: 'précédent',
  all: 'tous',
  'match case': 'respecter la casse',
  regexp: 'expression régulière',
  'by word': 'mot entier',
  replace: 'remplacer',
  'replace all': 'tout remplacer',
  close: 'fermer',
  'Go to line': 'Aller à la ligne',
  go: 'aller',
  'current match': 'résultat affiché',
  'replaced $ matches': '$ remplacements',
  'replaced match on line $': 'remplacé à la ligne $',
  'on line': 'à la ligne',
  Diagnostics: 'Fautes de syntaxe',
  'No diagnostics': 'Aucune faute de syntaxe',
  Completions: 'Propositions',
  'Selection deleted': 'Sélection supprimée',
});
