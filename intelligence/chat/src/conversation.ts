import { z } from 'zod';

/** D'où vient une réponse : c'est toujours affiché à côté d'elle. */
export const ViaSchema = z.discriminatedUnion('kind', [
  /** Forge lui-même, sans IA : ses règles ou sa base de connaissances. */
  z.object({ kind: z.literal('forge'), tier: z.enum(['rules', 'knowledge']), sources: z.array(z.string()).optional() }),
  z.object({
    kind: z.literal('ai'),
    model: z.string(),
    /** « local » : calculée sur cet appareil. « cloud » : par un service sur Internet. */
    location: z.enum(['local', 'cloud']),
    ms: z.number(),
  }),
]);
export type Via = z.infer<typeof ViaSchema>;

/**
 * Ce qui est arrivé à une réponse qui n'est pas allée au bout :
 * - `stopped` : tu l'as arrêtée ; `long` : elle a atteint la longueur permise ;
 * - `cut` : elle s'est interrompue toute seule ; `failed` : il n'y a pas de réponse (`note` dit pourquoi).
 */
export const STATES = ['stopped', 'long', 'cut', 'failed'] as const;

export const MessageSchema = z.object({
  id: z.string(),
  role: z.enum(['user', 'assistant']),
  text: z.string(),
  at: z.string(),
  via: ViaSchema.optional(),
  state: z.enum(STATES).optional(),
  note: z.string().optional(),
});
export type Message = z.infer<typeof MessageSchema>;

export const ConversationSchema = z.object({
  id: z.string(),
  title: z.string(),
  /** Projet dont on parle : sa fiche est alors donnée à l'IA, avec sa confidentialité. */
  projectId: z.string().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
  messages: z.array(MessageSchema),
});
export type Conversation = z.infer<typeof ConversationSchema>;

/** Position du dernier message écrit par toi, -1 s'il n'y en a pas. */
export const lastQuestion = (messages: readonly Message[]): number => messages.map((m) => m.role).lastIndexOf('user');

/** Titre d'une conversation : le début de son premier message. */
export function titleOf(text: string): string {
  const line = text.trim().split('\n')[0]!.replace(/\s+/g, ' ');
  return line.length <= 60 ? line : `${line.slice(0, 59).trimEnd()}…`;
}
