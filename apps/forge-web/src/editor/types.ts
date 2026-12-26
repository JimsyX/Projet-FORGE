import { mobileDevice } from '../engine.ts';

/**
 * Interface commune des éditeurs de code (décision P-05) : Monaco sur ordinateur et navigateur,
 * CodeMirror 6 sur écran tactile. Le Code Studio ne connaît que cette interface.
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
  /** Problèmes détectés par l'éditeur pour un fichier (Monaco : erreurs de syntaxe). */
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

export interface EditorEngine {
  id: 'monaco' | 'codemirror';
  label: string;
  create(element: HTMLElement, callbacks: EditorCallbacks): EditorInstance;
}

export type EngineId = EditorEngine['id'];

/** Les éditeurs de cette construction : l'application de téléphone n'emporte que le léger (ADR-154). */
export const EDITORS: readonly EngineId[] = typeof __FORGE_PHONE__ === 'boolean' && __FORGE_PHONE__ ? ['codemirror'] : ['monaco', 'codemirror'];

/**
 * Téléphone, tablette ou écran tactile sans souris : CodeMirror ; sinon Monaco. L'appareil est regardé avant
 * l'écran : un téléphone à stylet peut annoncer un pointeur précis, comme une souris.
 */
export function preferredEngine(): EngineId {
  if (!EDITORS.includes('monaco') || mobileDevice) return 'codemirror';
  return typeof matchMedia === 'function' && matchMedia('(hover: none) and (pointer: coarse)').matches ? 'codemirror' : 'monaco';
}

/** Chargé à la demande : rien n'est ajouté au démarrage de Forge. */
export function loadEngine(id: EngineId = preferredEngine()): Promise<EditorEngine> {
  return id === 'monaco' && EDITORS.includes('monaco') ? import('./monaco.ts').then((m) => m.monacoEngine) : import('./codemirror.ts').then((m) => m.codemirrorEngine);
}
