import { HubRefusal, type Hub } from '@eco/ai-hub';
import { containsSecret } from '@eco/core';
import { lastQuestion, titleOf, type Conversation, type Message } from './conversation.ts';
import { historyOf } from './memory.ts';
import { LIMITS, type ConversationStore } from './store.ts';

/** Une réponse de Forge sans IA (règles, base de connaissances). */
export interface Known {
  tier: 'rules' | 'knowledge';
  text: string;
  sources?: string[];
  /** La question ne parle que de ça : répondre sans IA est sûr. Sinon, l'IA répond si elle est là. */
  sure: boolean;
}

export interface ChatDeps {
  store: ConversationStore;
  hub(): Promise<Pick<Hub, 'run'>>;
  /** Répond sans IA, ou `null` si Forge ne sait pas. */
  known(question: string, projectId?: string): Promise<Known | null>;
  /** La fiche du projet, en quelques lignes ; `null` s'il n'existe plus. */
  project(projectId: string): Promise<string | null>;
  system: string;
  /**
   * Un fait que l'application connaît sur cette question (« Forge ne sait pas encore faire de musique »),
   * ajouté au message : un petit modèle oublie vite ses consignes, et promettrait n'importe quoi.
   */
  remind?(question: string): string | null;
  /** Ce que l'IA relit à chaque message, en caractères (défaut : `MEMORY_CHARS`). Moins sur un téléphone, qui lit plus lentement. */
  memory?: number;
  now?: () => Date;
  id?: () => string;
}

/** Le message n'est ni gardé, ni envoyé : il reste dans la zone d'écriture. */
export class ChatRefusal extends Error {
  override name = 'ChatRefusal';
}

export interface AnswerOptions {
  /**
   * Qui répond : `auto` (Forge sans IA pour une question courte qui commence une conversation, sinon
   * l'IA) ; `forge` (sans IA d'abord, pour les questions proposées) ; `ai` (l'IA directement).
   */
  by?: 'auto' | 'forge' | 'ai';
  signal?: AbortSignal;
  onText?: (delta: string) => void;
}

export interface SendOptions extends AnswerOptions {
  conversationId?: string;
  projectId?: string;
  /** Le message est gardé : la zone d'écriture peut se vider, la réponse se prépare. */
  onKept?: (conversation: Conversation) => void;
}

/** Longueur permise pour une réponse, en jetons (environ 700 mots). */
export const ANSWER_TOKENS = 1024;

/** Ce qui ne change pas d'une demande à l'autre : l'indicateur de la page annonce ainsi le modèle qui répondra vraiment. */
export const CONVERSATION = { agent: 'assistant', bestLocal: true, maxTokens: ANSWER_TOKENS } as const;
/** Place gardée libre pour cette réponse avant de commencer, en caractères. */
const ANSWER_ROOM = 10_000;

export class Chat {
  constructor(private readonly deps: ChatDeps) {}

  /** Garde le message, puis y répond. Lève `ChatRefusal` ou `ChatFull` sans rien garder. */
  async send(text: string, options: SendOptions = {}): Promise<Conversation> {
    const message = text.trim();
    if (!message) throw new ChatRefusal('Écris d’abord un message.');
    if (message.length > LIMITS.message) {
      throw new ChatRefusal(`Ton message est trop long (${message.length.toLocaleString('fr-FR')} caractères, ${LIMITS.message.toLocaleString('fr-FR')} au plus).`);
    }
    if (containsSecret(message)) {
      throw new ChatRefusal('Ton message semble contenir une clé ou un mot de passe : Forge ne l’envoie pas et ne le garde pas. Retire-le, puis renvoie.');
    }
    const at = this.now();
    const found = options.conversationId ? await this.deps.store.get(options.conversationId) : null;
    const base: Conversation = found ?? {
      id: this.id(),
      title: titleOf(message),
      ...(options.projectId && { projectId: options.projectId }),
      createdAt: at,
      updatedAt: at,
      messages: [],
    };
    const kept: Conversation = { ...base, updatedAt: at, messages: [...base.messages, { id: this.id(), role: 'user', text: message, at }] };
    await this.deps.store.save(kept, ANSWER_ROOM);
    options.onKept?.(kept);
    return this.answer(kept.id, options);
  }

  /**
   * Répond au dernier message écrit ; une réponse déjà donnée est remplacée (« Demander plutôt à l'IA »,
   * « Réessayer »).
   */
  async answer(conversationId: string, options: AnswerOptions = {}): Promise<Conversation> {
    const conversation = await this.deps.store.get(conversationId);
    const last = lastQuestion(conversation?.messages ?? []);
    if (!conversation || last < 0) throw new ChatRefusal('Cette conversation n’existe plus.');
    const messages = conversation.messages.slice(0, last + 1);
    const reply = await this.reply({ ...conversation, messages }, options);
    // Effacée pendant la réponse : elle ne revient pas.
    if (!(await this.deps.store.get(conversationId))) return conversation;
    const at = this.now();
    const done = { ...conversation, updatedAt: at, messages: [...messages, { id: this.id(), role: 'assistant' as const, at, ...reply }] };
    await this.deps.store.save(done);
    return done;
  }

  private async reply(conversation: Conversation, { by = 'auto', signal, onText }: AnswerOptions): Promise<Pick<Message, 'text' | 'via' | 'state' | 'note'>> {
    const { messages, projectId } = conversation;
    const question = messages.at(-1)!.text;
    const talking = messages.some((m) => m.via?.kind === 'ai');
    const askForge = async (sureOnly = false) => {
      const known = await this.deps.known(question, projectId);
      if (!known || (sureOnly && !known.sure)) return null;
      return { text: known.text, via: { kind: 'forge' as const, tier: known.tier, ...(known.sources?.length && { sources: known.sources }) } };
    };
    // Sans IA d'abord : immédiat et sans calcul. Au milieu d'un échange avec l'IA, on ne change pas de voix.
    const forgeFirst = by === 'forge' || (by === 'auto' && !talking);
    if (forgeFirst) {
      const known = await askForge(by === 'auto');
      if (known) return known;
    }

    let partial = '';
    try {
      const hub = await this.deps.hub();
      const result = await hub.run(await this.request(conversation), signal, (delta) => {
        partial += delta;
        onText?.(delta);
      });
      return {
        text: result.text.trim(),
        via: { kind: 'ai', model: result.model.name, location: result.model.location, ms: Math.round(result.durationMs) },
        ...(result.truncated && { state: 'long' as const }),
      };
    } catch (e) {
      const text = partial.trim();
      if (signal?.aborted) return { text, state: 'stopped' };
      const code = e instanceof HubRefusal ? e.code : undefined;
      // Pas d'IA ici : ce que Forge sait vaut mieux que rien.
      if (code === 'no-model' && by !== 'ai') {
        const known = await askForge();
        if (known) return known;
      }
      const note = code === 'rejected' ? 'Tu as refusé l’envoi : rien n’est parti.' : e instanceof Error ? e.message : String(e);
      return { text, state: text ? 'cut' : 'failed', note };
    }
  }

  private async request({ messages, projectId }: Conversation): Promise<Parameters<Hub['run']>[0]> {
    const sheet = projectId ? await this.deps.project(projectId) : null;
    /*
     * Sans projet, ce que tu écris ici est « public » : il peut partir vers une IA distante, mais seulement
     * si tu l'as allumée, et une donnée personnelle reste détectée. Avec un projet, tout prend la
     * confidentialité du projet : rien ne sort sans ton accord pour cet envoi.
     */
    const level = projectId ? undefined : ('public' as const);
    const question = messages.at(-1)!.text;
    const fact = this.deps.remind?.(question);
    // La fiche vient en premier et ne bouge plus : le moteur garde ce qu'il a déjà lu.
    const about = sheet
      ? [
          { role: 'user' as const, text: `Voici la fiche de mon projet, pour la suite :\n${sheet}` },
          { role: 'assistant' as const, text: 'C’est noté.' },
        ]
      : [];
    return {
      ...CONVERSATION,
      ...(projectId && { projectId }),
      system: this.deps.system,
      history: [...about, ...historyOf(messages, level, this.deps.memory)],
      parts: [{ text: question, ...(level && { sensitivity: level }) }, ...(fact ? [{ text: `(Rappel de l’application : ${fact})`, sensitivity: 'public' as const }] : [])],
    };
  }

  private now(): string {
    return (this.deps.now?.() ?? new Date()).toISOString();
  }

  private id(): string {
    return this.deps.id?.() ?? crypto.randomUUID();
  }
}
