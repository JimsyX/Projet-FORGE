/**
 * Ce que l'on fait d'une étape du plan : un titre court et un geste qui mène quelque part.
 * Avant, la « Prochaine étape » ne proposait que « C'est fait ✓ » : rien pour lire le plan à valider,
 * rien pour ouvrir l'outil, et des étapes qui demandent un outil pas encore construit bloquaient tout.
 */
import type { Project } from '@eco/forge';
import { href, type Route } from '../../router.ts';
import { stepId, type Item } from './progress.ts';

/** L'étape « Valider le plan et la vision » : Forge a déjà tout préparé, sans IA externe. */
export const REVIEW_STEP = stepId('prepare', 'Valider le plan et la vision');

export type StepAction =
  /** Lire le plan et la vision ici même, puis valider. */
  | { kind: 'review' }
  /** Un outil ou une section de Forge qui existe déjà. */
  | { kind: 'open'; href: string; label: string }
  /** Rien à ouvrir : à faire soi-même, puis « C'est fait ». */
  | { kind: 'check' }
  /** L'outil n'existe pas encore dans Forge : l'étape attend, sans bloquer les autres. */
  | { kind: 'later'; tool: string; phase?: string };

export interface StepView {
  /** Titre court (le nom de l'outil quand l'étape n'est que sa description). */
  title: string;
  /** La description longue, montrée en petit. */
  detail?: string;
  action: StepAction;
}

/** Les outils du catalogue qui ont déjà leur page dans Forge. */
const TOOL_PAGES: Record<string, { route: (p: Project) => Route; label: string }> = {
  'tool.engine-lab': { route: () => ({ name: 'moteur' }), label: 'Ouvrir le Laboratoire moteur' },
  // L'éditeur de scène est dans le Laboratoire moteur depuis 14e ; chaque projet y a sa scène (14g).
  'tool.scene-editor': { route: (p) => ({ name: 'moteur', scene: 'editeur', project: p.id }), label: 'Ouvrir la scène du projet' },
  'tool.architect': { route: () => ({ name: 'conception' }), label: 'Ouvrir la Conception 3D' },
  // 15-3a : une page faite sans coder, écrite directement dedans.
  'tool.site-builder': { route: (p) => ({ name: 'site', project: p.id }), label: 'Ouvrir ton site' },
  'tool.data-studio': { route: (p) => ({ name: 'projet', id: p.id, tab: 'donnees' }), label: 'Ouvrir les données' },
  'tool.blueprint': { route: (p) => ({ name: 'projet', id: p.id, tab: 'plan' }), label: 'Ouvrir le plan détaillé' },
  'tool.publisher': { route: (p) => ({ name: 'projet', id: p.id, tab: 'diffuser' }), label: 'Ouvrir Publier' },
  // 14h, 14l : « 🚀 Publier » (page web, Windows et Linux, Android) est dans la scène du projet.
  'tool.packager-mobile': { route: (p) => ({ name: 'moteur', scene: 'editeur', project: p.id }), label: 'Ouvrir la scène (🚀 Publier)' },
  'tool.packager-desktop': { route: (p) => ({ name: 'moteur', scene: 'editeur', project: p.id }), label: 'Ouvrir la scène (🚀 Publier)' },
  // 14i : « 🎮 Règles du jeu » est sous la scène du projet.
  'tool.game-logic': { route: (p) => ({ name: 'moteur', scene: 'editeur', project: p.id }), label: 'Ouvrir la scène (🎮 Règles du jeu)' },
  // 14j : la gravité est dans les règles, le corps et le rebond dans les propriétés d'un objet ;
  // les sons du jeu, sous les règles.
  'tool.physics': { route: (p) => ({ name: 'moteur', scene: 'editeur', project: p.id }), label: 'Ouvrir la scène (gravité et physique)' },
  'tool.audio-studio': { route: (p) => ({ name: 'moteur', scene: 'editeur', project: p.id }), label: 'Ouvrir la scène (Sons du jeu)' },
  // 14k-3b : « 🧪 Créer une matière… » est dans les propriétés d'un objet, en mode Expert.
  'tool.shader-graph': { route: (p) => ({ name: 'moteur', scene: 'editeur', project: p.id }), label: 'Ouvrir la scène (🧪 matière d’un objet)' },
};

/** Les étapes générales du plan et la section du projet où elles se font. */
const SECTION_OF: Record<string, { tab: string; label: string }> = {
  'Forge Builder': { tab: 'visuel', label: 'Ouvrir le studio visuel' },
  'Forge AI · Tests': { tab: 'tests', label: 'Ouvrir les vérifications' },
  'Forge Security': { tab: 'securite', label: 'Ouvrir la sécurité' },
  'Forge Render': { tab: 'rendu', label: 'Ouvrir le rendu' },
  'Forge Network': { tab: 'diffuser', label: 'Ouvrir Publier' },
};

/** Les outils prévus et la phase de la feuille de route qui les apporte (docs/ROADMAP.md). */
export const PLANNED_PHASE: Readonly<Record<string, string>> = {
  'tool.ui-builder': '15',
};

/** Titre court, détail et geste d'une étape du plan d'un projet. */
export function stepView(step: Item, project: Project): StepView {
  const tool = step.tool ? project.blueprint.tools.find((t) => t.item.name === step.tool)?.item : undefined;
  const short = tool && step.title === tool.description;
  const title = short ? tool.name : step.title;
  const detail = short ? tool.description : undefined;

  if (step.id === REVIEW_STEP) return { title, action: { kind: 'review' } };
  const page = tool && TOOL_PAGES[tool.id];
  if (page) return { title, detail, action: { kind: 'open', href: href(page.route(project)), label: page.label } };
  if (tool?.maturity === 'prévu') return { title, detail, action: { kind: 'later', tool: tool.name, phase: PLANNED_PHASE[tool.id] } };
  const section = step.tool ? SECTION_OF[step.tool] : undefined;
  if (section) return { title, detail, action: { kind: 'open', href: href({ name: 'projet', id: project.id, tab: section.tab }), label: section.label } };
  return { title, detail, action: { kind: 'check' } };
}

/** Une étape que l'on peut faire aujourd'hui (son outil existe, ou elle se fait à la main). */
export const canDoStep = (project: Project) => (step: Item) => stepView(step, project).action.kind !== 'later';
