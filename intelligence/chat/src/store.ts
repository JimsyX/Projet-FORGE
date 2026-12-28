import type { StorageAdapter } from '@eco/core';
import { ConversationSchema, type Conversation } from './conversation.ts';

/**
 * Bornes, en caractères. `total` : environ cinq cents pages. Dans un navigateur, les conversations
 * partagent leur place avec les projets : elles ne doivent jamais empêcher d'enregistrer un projet.
 */
export const LIMITS = { message: 8_000, total: 1_000_000 } as const;

const PREFIX = 'c.';

/** Plus de place : rien n'est effacé tout seul, c'est à toi de choisir quoi effacer. */
export class ChatFull extends Error {
  override name = 'ChatFull';
}

/**
 * Les conversations, sur cet appareil seulement : une clé par conversation. Elles ne sont ni
 * synchronisées, ni exportées avec un projet.
 */
export class ConversationStore {
  private loading: Promise<Map<string, string>> | null = null;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly storage: StorageAdapter) {}

  /** Texte brut de chaque entrée : une entrée illisible n'est ni montrée, ni effacée, mais elle compte. */
  private raw(): Promise<Map<string, string>> {
    return (this.loading ??= (async () => {
      const keys = await this.storage.keys(PREFIX);
      const values = await Promise.all(keys.map((k) => this.storage.get(k)));
      return new Map(keys.flatMap((k, i) => (values[i] === null ? [] : [[k, values[i]!] as const])));
    })());
  }

  /** Les conversations lisibles, la plus récente d'abord. */
  async list(): Promise<Conversation[]> {
    const all = [...(await this.raw()).values()].map(read).filter((c) => c !== null);
    return all.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async get(id: string): Promise<Conversation | null> {
    const text = (await this.raw()).get(PREFIX + id);
    return text === undefined ? null : read(text);
  }

  /** Caractères gardés, toutes conversations comprises. */
  async size(): Promise<number> {
    let n = 0;
    for (const text of (await this.raw()).values()) n += text.length;
    return n;
  }

  /** `reserve` : place à garder libre après cet enregistrement (pour la réponse qui vient). */
  async save(conversation: Conversation, reserve = 0): Promise<void> {
    const map = await this.raw();
    const key = PREFIX + conversation.id;
    const text = JSON.stringify(ConversationSchema.parse(conversation));
    const others = (await this.size()) - (map.get(key)?.length ?? 0);
    if (others + text.length + reserve > LIMITS.total) {
      throw new ChatFull('Tes conversations prennent toute la place prévue. Efface une ancienne conversation pour continuer.');
    }
    try {
      await this.storage.set(key, text);
    } catch (e) {
      throw new ChatFull(`Cet appareil n’a pas pu enregistrer la conversation (${e instanceof Error ? e.message : String(e)}).`);
    }
    map.set(key, text);
    this.changed();
  }

  async delete(id: string): Promise<void> {
    await this.drop([PREFIX + id]);
  }

  /** Tout effacer, y compris ce qui serait devenu illisible. */
  async clear(): Promise<void> {
    await this.drop([...(await this.raw()).keys()]);
  }

  /** Un projet supprimé emporte les conversations qui parlent de lui. */
  async forgetProject(projectId: string): Promise<void> {
    await this.drop((await this.list()).filter((c) => c.projectId === projectId).map((c) => PREFIX + c.id));
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private async drop(keys: string[]): Promise<void> {
    const map = await this.raw();
    for (const key of keys) {
      await this.storage.delete(key);
      map.delete(key);
    }
    if (keys.length) this.changed();
  }

  private changed(): void {
    this.listeners.forEach((l) => l());
  }
}

function read(text: string): Conversation | null {
  try {
    const parsed = ConversationSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
