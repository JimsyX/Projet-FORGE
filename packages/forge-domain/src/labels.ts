import { PROJECT_TYPES } from './catalog/index.ts';
import { FORGE_QUESTIONNAIRE } from './questionnaire.ts';
import type { Blueprint } from './types.ts';

const optionLabels = new Map<string, Map<string, string>>(
  FORGE_QUESTIONNAIRE.questions.map((q) => [q.id, new Map((q.options ?? []).map((o) => [o.value, o.label]))]),
);

/** Les choix que le questionnaire ne propose plus (ADR-168) : les projets d'avant se lisent toujours en clair. */
const RETIRED_LABELS: Record<string, Record<string, string>> = {
  type: Object.fromEntries(PROJECT_TYPES.map((t) => [t.id, t.name])),
  platforms: { ios: 'iPhone / iPad', macos: 'macOS', vr: 'Casque VR' },
  app_features: {
    accounts: 'Comptes utilisateurs', payments: 'Paiements', offline: 'Fonctionne hors ligne', notifications: 'Notifications', realtime: 'Temps réel (chat, collaboration)',
    data: 'Listes, fiches, tableaux', media: 'Envoi de photos / vidéos', map: 'Carte / géolocalisation',
  },
};

/** Libellés lisibles des réponses à une question (« Android », « Paiements »…). */
export function answerLabels(bp: Blueprint, questionId: string): string[] {
  const a = bp.answers[questionId];
  if (a === undefined || a === '') return [];
  const values = Array.isArray(a) ? a : [String(a)];
  const map = optionLabels.get(questionId);
  return values.map((v) => map?.get(v) ?? RETIRED_LABELS[questionId]?.[v] ?? v);
}

export function answerLabel(bp: Blueprint, questionId: string): string | undefined {
  return answerLabels(bp, questionId)[0];
}

/** Liste lisible : « a, b et c ». */
export function humanList(items: string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} et ${items[items.length - 1]}`;
}
