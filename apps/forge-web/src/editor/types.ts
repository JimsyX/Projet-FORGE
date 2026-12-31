/**
 * L'éditeur de code de Forge : CodeMirror 6, le même sur ordinateur, dans le navigateur et sur téléphone (ADR-178).
 * Le Code Studio ne connaît que cette interface.
 */
export interface EditorDiagnostic {
  line: number;
  column: number;
  message: string;
  severity: 'error' | 'warning';
}

export interface EditorCallbacks {
  /** Le texte d'un fichier a changé (frappe de l'utilisateur). */
  onChange(path: string, value: string): void;
  /** Erreurs de syntaxe trouvées dans le fichier affiché (vide : aucune). */
  onDiagnostics?(path: string, diagnostics: EditorDiagnostic[]): void;
  /** Fichier en lecture seule (par exemple Forge Core dans le projet « Forge ») : affiché, jamais modifiable. */
  readOnly?(path: string): boolean;
}

export interface EditorInstance {
  /** Affiche un fichier (chaque fichier garde son historique d'annulation). */
  open(path: string, value: string, language: string): void;
  /** Remplace le contenu d'un fichier déjà ouvert si le brouillon a changé ailleurs. */
  sync(path: string, value: string): void;
  /** Oublie un fichier (supprimé, renommé). */
  close(path: string): void;
  reveal(line: number, column?: number): void;
  focus(): void;
  dispose(): void;
}

export type CreateEditor = (element: HTMLElement, callbacks: EditorCallbacks) => EditorInstance;

/** Chargé à la demande : rien n'est ajouté au démarrage de Forge. */
export const loadEditor = (): Promise<CreateEditor> => import('./codemirror.ts').then((m) => m.createEditor);
