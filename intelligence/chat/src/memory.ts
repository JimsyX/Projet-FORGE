import type { ChatTurn } from '@eco/ai-hub';
import { redact } from '@eco/core';
import { lastQuestion, type Message } from './conversation.ts';

/**
 * Ce que l'IA relit à chaque message, en caractères : environ 4 000 jetons sur les 8 192 d'un modèle
 * local, le reste servant aux consignes, à la fiche du projet et à la réponse.
 */
export const MEMORY_CHARS = 12_000;

const useful = (m: Message) => m.text.trim() !== '' && m.state !== 'failed';

/**
 * Position du premier message encore relu. Quand la conversation devient trop longue, on repart d'un coup à
 * la moitié : le début envoyé reste ensuite le même pendant plusieurs messages, et le moteur n'a pas à tout
 * recalculer à chaque fois. Le dernier message écrit est toujours relu.
 */
export function rememberedFrom(messages: readonly Message[], memory = MEMORY_CHARS): number {
  const last = lastQuestion(messages);
  let start = 0;
  let total = 0;
  messages.forEach((m, i) => {
    if (useful(m)) total += m.text.length;
    if (total <= memory) return;
    while (start < Math.min(i, last) && (total > memory / 2 || messages[start]!.role !== 'user')) {
      if (useful(messages[start]!)) total -= messages[start]!.text.length;
      start++;
    }
  });
  return start;
}

/**
 * Les échanges à redonner à l'IA avant le dernier message écrit. Un faux mot de passe inventé par l'IA dans une
 * réponse (« mot de passe = … ») est masqué : sinon il bloquerait toute la suite comme un vrai secret.
 */
export function historyOf(messages: readonly Message[], level?: ChatTurn['sensitivity'], memory?: number): ChatTurn[] {
  const last = lastQuestion(messages);
  return messages
    .slice(rememberedFrom(messages, memory), Math.max(last, 0))
    .filter(useful)
    .map((m) => ({ role: m.role, text: m.role === 'assistant' ? redact(m.text) : m.text, ...(level && { sensitivity: level }) }));
}
