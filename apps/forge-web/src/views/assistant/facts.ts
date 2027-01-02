import type { AppFacts } from '@eco/ai-chat';
import { answerLabels, FORGE_QUESTIONNAIRE, guessType, normalizeIdea, type Project, type ProjectTypeId } from '@eco/forge';
import { NOT_YET } from '../upcoming/list.ts';

/**
 * Ce que Forge sait vraiment faire, donné à l'IA pour qu'elle ne promette rien d'autre. Une ligne n'entre
 * ici que si elle marche (ADR-168) ; un test vérifie qu'aucun type prêt n'est oublié.
 */
const CAN: Partial<Record<ProjectTypeId, readonly string[]>> = {
  game: [
    'des jeux en 2D ou en 3D, à jouer seul : partir d’un jeu prêt à modifier (« La chasse au trésor », « La pluie de fruits », « Cap sur le drapeau ») ou d’une scène vide',
    'placer les objets au doigt ou à la souris, écrire les règles en phrases « Quand… alors… », ajouter des sons et plusieurs niveaux, puis essayer avec ▶ Jouer',
    'publier le jeu avec le bouton « 🚀 Publier » du projet : page web, application Android (un fichier APK à ouvrir sur le téléphone), Windows ou Linux',
  ],
  website: ['un site vitrine fait de blocs (bannière, texte, photos, services, horaires, contact), sur une ou plusieurs pages, à mettre en ligne'],
  model3d: ['des objets 3D à partir d’une phrase (« une chaise en bois »), et des personnages dont on règle le corps, le visage, la peau, les cheveux et la tenue'],
};

export const APP_FACTS: AppFacts = {
  can: Object.values(CAN).flat(),
  cannot: [...new Set(Object.values(NOT_YET)), 'des jeux à plusieurs en ligne', 'publier sur iPhone'],
};

export const COVERED = Object.keys(CAN);

/** Rappelé à l'IA quand la question porte sur ce que Forge ne sait pas encore faire. */
export function reminder(question: string): string | null {
  const type = guessType(question)?.type;
  // « Publier mon jeu en application Windows » : ça, Forge sait le faire.
  if (type?.startsWith('app-') && /\b(jeux?|sites?)\b/i.test(question)) return null;
  const missing = type && NOT_YET[type];
  return missing ? `Forge ne sait pas encore créer ${missing}. Dis-le simplement, sans rien promettre.` : null;
}

const FILLER = new Set('a ai au aux avec bon bonjour c ce cet cette comment d dans de des dis du elle en es est et explique faire faut forge il j je l la le les leur ma me mes moi mon n ne nous on ou par parle pas pour qu que quel quelle quelles quels quest qui quoi s sa se ses son sont sur t ta te tes ton tu un une y'.split(' '));
const ABOUT_PROJECT = new Set('outil outils logiciel logiciels technologie technologies utiliser utilise combien temps duree delai effort publier publication store mettre ligne risque risques danger dangers commencer premiere etape prototype projet jeu site'.split(' '));
const words = (text: string) => normalizeIdea(text).split(/[^a-z0-9]+/).filter(Boolean);

/**
 * La question ne parle-t-elle que de ce que Forge vient de trouver ? Il cherche par mots, sans comprendre la
 * phrase : « Une question » lui rappelle son questionnaire, « J'ai un problème avec mon saut » ses risques.
 * Dans le doute, l'IA répond mieux.
 */
export function sureOf(question: string, tier: 'rules' | 'knowledge', text: string): boolean {
  const asked = words(question).filter((w) => !FILLER.has(w));
  // Les réponses de la base de connaissances commencent par le nom de la chose : « 🪑 Conception 3D : … ».
  const names = tier === 'rules' ? ABOUT_PROJECT : new Set(text.split('\n').flatMap((line) => words(line.split(' : ')[0]!)));
  return asked.length > 0 && asked.every((w) => names.has(w));
}

/** Questions auxquelles Forge répond tout de suite, sans IA. */
export const QUICK = {
  project: ['Quels outils utiliser ?', 'Combien de temps ?', 'Quels sont les risques ?', 'Par où commencer ?', 'Comment publier ?'],
  general: ['Éditeur de scène', 'Conception 3D', 'WebGPU'],
} as const;

/** Des demandes que l'IA sait faire, avec ton accord (un test vérifie que chacune donne un plan). */
export const ACTIONS = ['Crée un jeu de plateforme, puis renomme-le en Le grand saut et joue', 'Crée un site pour mon restaurant', 'Crée une chaise en bois'] as const;

/** Des idées de messages pour l'IA. */
export const IDEAS = ['Trouve trois idées de petits jeux faciles à faire', 'Aide-moi à trouver un nom pour mon jeu', 'Explique-moi ce qu’est un moteur graphique'] as const;

const SHEET_CHARS = 1_500;
const SKIPPED = new Set(['type', 'pitch']);

/** Un projet en quelques lignes : son nom, son idée et tes réponses au questionnaire. Jamais ses fichiers. */
export function projectSheet({ name, blueprint }: Project): string {
  const pitch = blueprint.answers.pitch;
  const lines = [`Nom : ${name}`, `Type : ${answerLabels(blueprint, 'type')[0] ?? blueprint.projectType}`];
  if (typeof pitch === 'string' && pitch.trim()) lines.push(`Idée : ${pitch.trim()}`);
  for (const q of FORGE_QUESTIONNAIRE.questions) {
    const labels = SKIPPED.has(q.id) ? [] : answerLabels(blueprint, q.id);
    if (labels.length) lines.push(`${q.text.replace(/\s*\?$/, '')} : ${labels.join(', ')}`);
  }
  return lines.join('\n').slice(0, SHEET_CHARS);
}
