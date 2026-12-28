import { HubRefusal, type HubRequest, type HubResult, type OnText } from '@eco/ai-hub';
import { containsSecret, MemoryStorage } from '@eco/core';
import { describe, expect, it } from 'vitest';
import { Chat, ChatFull, ChatRefusal, ConversationStore, historyOf, LIMITS, MEMORY_CHARS, rememberedFrom, systemPrompt, titleOf, type Known, type Message } from '../src/index.ts';

type Run = (request: HubRequest, signal?: AbortSignal, onText?: OnText) => Promise<string>;

/** Une conversation d'essai : une IA scriptée, et Forge qui connaît quelques réponses. */
function setup(run: Run = async () => 'réponse de l’IA', known: Record<string, Known> = {}, storage = new MemoryStorage()) {
  const asked: HubRequest[] = [];
  const store = new ConversationStore(storage);
  let n = 0;
  const chat = new Chat({
    store,
    hub: async () => ({
      async run(request, signal, onText) {
        asked.push(request);
        const text = await run(request, signal, onText);
        return { text, model: { name: 'qwen3:1.7b', location: 'local' }, durationMs: 1234.5 } as HubResult;
      },
    }),
    known: async (q) => known[q] ?? null,
    project: async (id) => (id === 'prj_1' ? 'Nom : Luciole' : null),
    system: 'consignes',
    remind: (q) => (q.includes('chanson') ? 'pas de musique.' : null),
    now: () => new Date(Date.UTC(2026, 11, 28, 12, 0, n)),
    id: () => `id${++n}`,
  });
  return { chat, store, storage, asked };
}
const said = (c: { messages: Message[] }) => c.messages.map((m) => `${m.role === 'user' ? 'toi' : 'ia'}: ${m.text}`);

describe('Conversation', () => {
  it('écrire, répondre, reprendre plus tard : tout est gardé sur l’appareil, avec la mémoire de l’échange', async () => {
    const { chat, storage, asked } = setup(async (r) => `réponse ${r.history!.length / 2 + 1}`);
    const kept: string[] = [];
    const first = await chat.send('  Aide-moi à trouver une histoire pour mon jeu de luciole dans la forêt \n', { onKept: (c) => kept.push(c.id) });
    expect(kept).toEqual([first.id]);
    expect(first.title).toBe('Aide-moi à trouver une histoire pour mon jeu de luciole dan…');
    expect(first.messages.at(-1)).toMatchObject({ text: 'réponse 1', via: { kind: 'ai', model: 'qwen3:1.7b', location: 'local', ms: 1235 } });

    // L'application est fermée puis rouverte.
    const later = setup(async (r) => `suite ${r.history!.length}`, {}, storage);
    const second = await later.chat.send('Et la fin ?', { conversationId: first.id });
    expect(said(second)).toEqual([`toi: ${first.messages[0]!.text}`, 'ia: réponse 1', 'toi: Et la fin ?', 'ia: suite 2']);
    expect(later.asked[0]).toMatchObject({ system: 'consignes', parts: [{ text: 'Et la fin ?', sensitivity: 'public' }] });
    expect(later.asked[0]).not.toHaveProperty('projectId');
    expect(asked[0]!.history).toEqual([]);
    expect(await later.store.list()).toHaveLength(1);
  });

  it('un secret n’est ni gardé, ni envoyé ; un message vide ou trop long non plus', async () => {
    const { chat, storage, asked } = setup();
    for (const text of [`ma clé AIza${'x'.repeat(35)}`, '   ', 'a'.repeat(LIMITS.message + 1)]) {
      await expect(chat.send(text)).rejects.toBeInstanceOf(ChatRefusal);
    }
    expect(await storage.keys()).toEqual([]);
    expect(asked).toEqual([]);
  });

  it('Forge répond d’abord sans IA quand il est sûr du sujet, et tu peux préférer l’IA', async () => {
    const known: Record<string, Known> = {
      WebGPU: { tier: 'knowledge', text: 'WebGPU : le dessin rapide.', sources: ['https://exemple.org'], sure: true },
      'Quels outils utiliser ?': { tier: 'rules', text: 'BoréalFX.', sure: true },
      'Peux-tu me dire en détail quels sont les outils utiles pour ce jeu ?': { tier: 'rules', text: 'BoréalFX.', sure: false },
    };
    const { chat, asked } = setup(undefined, known);
    const c = await chat.send('WebGPU');
    expect(c.messages[1]).toMatchObject({ text: 'WebGPU : le dessin rapide.', via: { kind: 'forge', tier: 'knowledge', sources: ['https://exemple.org'] } });
    expect(asked).toEqual([]);

    // « Demander plutôt à l'IA » remplace la réponse.
    const again = await chat.answer(c.id, { by: 'ai' });
    expect(said(again)).toEqual(['toi: WebGPU', 'ia: réponse de l’IA']);
    expect(asked[0]!.history).toEqual([]);

    // Au milieu d'un échange avec l'IA, une question courte va à l'IA ; une question proposée reste à Forge.
    expect((await chat.send('Quels outils utiliser ?', { conversationId: c.id })).messages.at(-1)!.via).toMatchObject({ kind: 'ai' });
    expect((await chat.send('Quels outils utiliser ?', { conversationId: c.id, by: 'forge' })).messages.at(-1)!.via).toEqual({ kind: 'forge', tier: 'rules' });
    // Une vraie phrase va à l'IA, même si Forge reconnaît un mot.
    expect((await chat.send('Peux-tu me dire en détail quels sont les outils utiles pour ce jeu ?')).messages.at(-1)!.via).toMatchObject({ kind: 'ai' });
  });

  it('sans IA installée : Forge répond ce qu’il sait, sinon il le dit, et on peut réessayer', async () => {
    let installed = false;
    const long = 'Peux-tu me dire en détail quels sont les outils utiles pour ce jeu ?';
    const { chat } = setup(async () => {
      if (!installed) throw new HubRefusal('Aucun moteur ne convient.', 'no-model');
      return 'Voilà !';
    }, { [long]: { tier: 'rules', text: 'BoréalFX.', sure: false } });
    expect((await chat.send(long)).messages.at(-1)).toMatchObject({ text: 'BoréalFX.', via: { kind: 'forge' } });
    const c = await chat.send('Trouve un nom accrocheur pour mon jeu de cuisine spatiale');
    expect(c.messages.at(-1)).toMatchObject({ text: '', state: 'failed', note: 'Aucun moteur ne convient.' });
    installed = true;
    expect(said(await chat.answer(c.id))).toEqual([`toi: ${c.messages[0]!.text}`, 'ia: Voilà !']);
  });

  it('arrêter garde ce qui est déjà écrit ; une panne aussi, avec la raison', async () => {
    const stop = new AbortController();
    const { chat, asked } = setup(async (_r, signal, onText) => {
      onText!('Il était une fois ');
      stop.abort();
      signal!.throwIfAborted();
      return 'jamais';
    });
    const seen: string[] = [];
    const c = await chat.send('Raconte une histoire de dragon qui a peur du feu', { signal: stop.signal, onText: (d) => seen.push(d) });
    expect(c.messages.at(-1)).toMatchObject({ text: 'Il était une fois', state: 'stopped' });
    expect(c.messages.at(-1)).not.toHaveProperty('via');
    expect(seen).toEqual(['Il était une fois ']);

    const broken = setup(async (_r, _s, onText) => (onText!('Il était '), Promise.reject(new HubRefusal('La réponse s’est interrompue (ollama).', 'failed'))));
    const d = await broken.chat.send('Raconte une histoire de dragon qui a peur du feu');
    expect(d.messages.at(-1)).toMatchObject({ text: 'Il était', state: 'cut', note: 'La réponse s’est interrompue (ollama).' });
    expect(asked).toHaveLength(1);
  });

  it('avec un projet : sa fiche est donnée d’abord, et tout prend sa confidentialité', async () => {
    const { chat, asked } = setup();
    const c = await chat.send('Trouve trois idées de niveaux pour ce projet, avec un piège', { projectId: 'prj_1' });
    await chat.send('Développe la deuxième', { conversationId: c.id });
    for (const r of asked) {
      expect(r.projectId).toBe('prj_1');
      expect(r.history![0]!.text).toContain('Nom : Luciole');
      // Aucun morceau n'est déclaré « public » : le Hub retient le niveau du projet.
      expect([...r.history!, ...r.parts].some((p) => p.sensitivity === 'public')).toBe(false);
    }
    // Le début envoyé ne change pas d'un message à l'autre.
    expect(asked[1]!.history!.slice(0, 2)).toEqual(asked[0]!.history);
    expect(asked[1]!.history).toHaveLength(4);
  });

  it('ce que l’application sait d’une question est rappelé à l’IA, sans être gardé dans la conversation', async () => {
    const { chat, asked } = setup();
    const c = await chat.send('Est-ce que je peux faire une très belle chanson avec Forge ?');
    expect(asked[0]!.parts.map((p) => p.text)).toEqual(['Est-ce que je peux faire une très belle chanson avec Forge ?', '(Rappel de l’application : pas de musique.)']);
    expect(c.messages[0]!.text).not.toContain('Rappel');
    await chat.send('Et une très belle affiche pour présenter mon petit jeu ?', { conversationId: c.id });
    expect(asked[1]!.parts).toHaveLength(1);
  });

  it('refuser un envoi le dit simplement', async () => {
    const { chat } = setup(async () => Promise.reject(new HubRefusal('non', 'rejected')));
    expect((await chat.send('Trouve trois idées de niveaux pour ce projet, avec un piège')).messages.at(-1)).toMatchObject({ state: 'failed', note: 'Tu as refusé l’envoi : rien n’est parti.' });
  });
});

describe('Mémoire de la conversation', () => {
  const turn = (i: number, size: number): Message[] => [
    { id: `q${i}`, role: 'user', text: 'q'.repeat(50), at: '' },
    { id: `r${i}`, role: 'assistant', text: 'r'.repeat(size), at: '' },
  ];

  it('une longue conversation garde sa fin, sans changer de début à chaque message', () => {
    const messages: Message[] = [];
    const starts: number[] = [];
    for (let i = 0; i < 60; i++) {
      messages.push(...turn(i, 950));
      const asked = [...messages, { id: 'x', role: 'user' as const, text: 'et ?', at: '' }];
      const sent = historyOf(asked).reduce((n, t) => n + t.text.length, 0);
      expect(sent).toBeLessThanOrEqual(MEMORY_CHARS);
      const from = rememberedFrom(asked);
      expect(asked[from]!.role).toBe('user');
      starts.push(from);
    }
    expect(starts[5]).toBe(0);
    expect(starts.at(-1)).toBeGreaterThan(90);
    // 60 échanges, mais le début envoyé n'a changé que quelques fois : le moteur réutilise ce qu'il a lu.
    expect(new Set(starts).size).toBeLessThan(12);
  });

  it('le dernier message est toujours relu, même très long ; une réponse ratée ne l’est jamais', () => {
    const messages: Message[] = [...turn(0, 9_000), { id: 'f', role: 'assistant', text: '', state: 'failed', at: '' }, { id: 'l', role: 'user', text: 'l'.repeat(LIMITS.message), at: '' }];
    expect(rememberedFrom(messages)).toBe(3);
    expect(historyOf(messages)).toEqual([]);
    expect(historyOf([...turn(0, 10), { id: 'f', role: 'assistant', text: 'raté', state: 'failed', at: '' }, ...turn(1, 10)])).toHaveLength(2);
  });

  it('un téléphone relit moins : la limite se règle, et la fin de la conversation reste', () => {
    const messages: Message[] = [...turn(0, 1_900), ...turn(1, 1_900), ...turn(2, 1_900), { id: 'x', role: 'user', text: 'et ?', at: '' }];
    expect(rememberedFrom(messages)).toBe(0);
    expect(rememberedFrom(messages, 5_000)).toBe(4);
    expect(historyOf(messages, undefined, 5_000).map((t) => t.text[0])).toEqual(['q', 'r']);
  });

  it('un faux mot de passe écrit par l’IA ne bloque pas la suite', () => {
    const invented = 'Par exemple : mot de passe = Dragon-Bleu-2047-forge';
    expect(containsSecret(invented)).toBe(true);
    const history = historyOf([{ id: 'a', role: 'user', text: 'x', at: '' }, { id: 'b', role: 'assistant', text: invented, at: '' }, { id: 'c', role: 'user', text: 'y', at: '' }]);
    expect(history.some((t) => containsSecret(t.text))).toBe(false);
  });
});

describe('Conversations gardées', () => {
  it('effacer une conversation, celles d’un projet, ou tout ; un effacement pendant la réponse tient', async () => {
    const storage = new MemoryStorage();
    await storage.set('c.abimee', '{"pas":"une conversation"}');
    const { chat, store } = setup(undefined, {}, storage);
    let changes = 0;
    store.subscribe(() => changes++);
    const text = 'Trouve trois idées de niveaux pour ce projet, avec un piège';
    const a = await chat.send(text);
    await chat.send(text, { projectId: 'prj_1' });
    await chat.send(text, { projectId: 'prj_2' });
    expect(changes).toBe(6);
    // L'entrée illisible n'est pas montrée, mais pas effacée non plus.
    expect((await store.list()).map((c) => c.projectId)).toEqual(['prj_2', 'prj_1', undefined]);
    await store.forgetProject('prj_1');
    await store.delete(a.id);
    expect((await store.list()).map((c) => c.projectId)).toEqual(['prj_2']);
    expect(await storage.get('c.abimee')).not.toBeNull();
    await store.clear();
    expect(await storage.keys()).toEqual([]);

    const slow = setup(async () => (await slow.store.clear(), 'trop tard'), {}, storage);
    await slow.chat.send(text);
    expect(await storage.keys()).toEqual([]);
  });

  it('plus de place : le message n’est pas perdu, et rien n’est effacé tout seul', async () => {
    const storage = new MemoryStorage();
    await storage.set('c.vieille', JSON.stringify({ id: 'vieille', title: 'x', createdAt: '', updatedAt: '', messages: [{ id: 'm', role: 'user', text: 'a'.repeat(LIMITS.total - 5_000), at: '' }] }));
    const { chat, store, asked } = setup(undefined, {}, storage);
    await expect(chat.send('Bonjour')).rejects.toBeInstanceOf(ChatFull);
    expect(asked).toEqual([]);
    expect(await store.list()).toHaveLength(1);
    await store.delete('vieille');
    expect((await chat.send('Bonjour')).messages).toHaveLength(2);

    const full = setup(undefined, {}, Object.assign(new MemoryStorage(), { set: async () => Promise.reject(new Error('QuotaExceededError')) }));
    await expect(full.chat.send('Bonjour')).rejects.toThrow('n’a pas pu enregistrer');
    expect(await full.store.list()).toEqual([]);
  });

  it('titres et consignes', () => {
    expect(titleOf('  Une   idée\nsur deux lignes')).toBe('Une idée');
    const prompt = systemPrompt({ can: ['créer un jeu'], cannot: ['la musique', 'la vidéo'] });
    expect(prompt).toContain('- créer un jeu');
    expect(prompt).toContain('Forge ne sait pas encore faire : la musique, la vidéo.');
  });
});
