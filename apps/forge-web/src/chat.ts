import { Chat, CONVERSATION, MEMORY_CHARS, type ConversationStore, systemPrompt, type AnswerOptions, type Conversation, type Known, type SendOptions } from '@eco/ai-chat';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { forge } from './forge.ts';
import type { PhoneState } from './desktop.ts';
import { loadIntelligence, type Intelligence } from './intelligence.ts';
import { whileStill } from './motion.ts';
import { appStorage, isAndroidApp, loadDesktop } from './platform.ts';
import { conversationsIn } from './project-spaces.ts';
import { APP_FACTS, projectSheet, reminder, sureOf } from './views/assistant/facts.ts';

/**
 * La conversation de Forge AI, branchée à l'application. La réponse en cours vit ici, pas dans la page :
 * changer de page ne l'arrête pas, et elle est gardée même si tu ne la regardes pas.
 */

/** La réponse qui s'écrit. Une seule à la fois : sur un ordinateur modeste, deux se ralentiraient. */
export interface LiveAnswer {
  /** Absent tant que le message n'est pas gardé. */
  conversationId?: string;
  text: string;
  since: number;
  stop(): void;
}

/** Un modèle qui se télécharge, après accord. */
export interface Download {
  model: string;
  done: number;
  total: number;
  stop(): void;
}

let live: LiveAnswer | null = null;
let download: Download | null = null;
/** Change quand un modèle arrive ou s'en va. */
let models = 0;
let version = 0;
const listeners = new Set<() => void>();
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => void listeners.delete(cb);
};
const notify = () => {
  version++;
  listeners.forEach((l) => l());
};

export const conversations = (): ConversationStore => conversationsIn(appStorage());

async function known(question: string, projectId?: string): Promise<Known | null> {
  const project = projectId ? await forge.core().projects.get(projectId) : null;
  const found = await forge.ai().ask(question, project ? { blueprint: project.blueprint } : {});
  if (!found || (found.tier !== 'rules' && found.tier !== 'knowledge')) return null;
  return { tier: found.tier, text: found.value.text, sure: sureOf(question, found.tier, found.value.text), ...(found.value.sources && { sources: found.value.sources }) };
}

/** Ce que l'IA relit, en caractères. Un téléphone lit plus lentement et tient une conversation plus courte. */
export const MEMORY = isAndroidApp ? 5_000 : MEMORY_CHARS;
const SYSTEM = systemPrompt(APP_FACTS);

let chat: Chat | null = null;
const engine = () =>
  (chat ??= new Chat({
    store: conversations(),
    hub: async () => (await loadIntelligence()).hub,
    known,
    project: async (id) => {
      const project = await forge.core().projects.get(id);
      return project ? projectSheet(project) : null;
    },
    system: SYSTEM,
    remind: reminder,
    memory: MEMORY,
  }));

async function track(conversationId: string | undefined, run: (options: Required<Pick<AnswerOptions, 'signal' | 'onText'>>) => Promise<Conversation>): Promise<Conversation> {
  if (live) throw new Error('Une réponse est déjà en cours.');
  const controller = new AbortController();
  live = { conversationId, text: '', since: Date.now(), stop: () => controller.abort() };
  notify();
  try {
    return await run({
      signal: controller.signal,
      onText: (delta) => {
        if (!live || !delta) return;
        live = { ...live, text: live.text + delta };
        notify();
      },
    });
  } finally {
    live = null;
    notify();
  }
}

/** Envoie un message. `onKept` : il est gardé, la zone d'écriture peut se vider. */
export const send = (text: string, options: Pick<SendOptions, 'conversationId' | 'projectId' | 'by' | 'onKept'>) =>
  track(options.conversationId, (progress) =>
    engine().send(text, {
      ...options,
      ...progress,
      onKept: (c) => {
        if (live) live = { ...live, conversationId: c.id };
        notify();
        options.onKept?.(c);
      },
    }),
  );

export const answerAgain = (conversationId: string, by: AnswerOptions['by'] = 'auto') => track(conversationId, (progress) => engine().answer(conversationId, { by, ...progress }));

/** Télécharge un modèle proposé : Forge Control demande d'abord ton accord, avec la taille. */
export async function installModel(model: string): Promise<void> {
  if (download) return;
  const controller = new AbortController();
  const { hub } = await loadIntelligence();
  const show = (done: number, total: number) => {
    download = { model, done, total, stop: () => controller.abort() };
    notify();
  };
  try {
    await hub.install(model, { signal: controller.signal, onProgress: (p) => show(p.done, p.total) });
  } catch (e) {
    if (!controller.signal.aborted) throw e;
  } finally {
    download = null;
    models++;
    notify();
  }
}

/** Ce que ce téléphone peut faire (`undefined` pendant la recherche). Android seulement. */
export function usePhone(): { phone: PhoneState | undefined; error: string | undefined; refresh: () => void } {
  const [phone, setPhone] = useState<PhoneState>();
  const [error, setError] = useState<string>();
  const [rev, setRev] = useState(0);
  const changed = useSyncExternalStore(subscribe, () => models);
  useEffect(() => {
    if (!isAndroidApp) return;
    let alive = true;
    void loadDesktop()
      .then((d) => d.phoneState())
      .then(
        (p) => alive && (setPhone(p), setError(undefined)),
        (e: unknown) => alive && setError(e instanceof Error ? e.message : String(e)),
      );
    return () => {
      alive = false;
    };
  }, [rev, changed]);
  return { phone, error, refresh: () => setRev((r) => r + 1) };
}

/** Mesure la vitesse de l'IA sur ce téléphone, avec les vraies consignes de Forge. */
export const measure = async (model: string, gpu: boolean, signal: AbortSignal) => {
  const d = await loadDesktop();
  return whileStill(() => d.measurePhone(model, gpu, SYSTEM, signal));
};

/** Supprime un modèle du téléphone, après ton accord. */
export async function removeModel(model: string): Promise<void> {
  await (await loadDesktop()).removePhoneModel(model);
  await (await loadIntelligence()).hub.status(true);
  models++;
  notify();
}

/** Conversations gardées (undefined pendant le chargement), réponse en cours, téléchargement en cours. */
export function useChat(): { list: Conversation[] | undefined; live: LiveAnswer | null; download: Download | null } {
  const [list, setList] = useState<Conversation[]>();
  useEffect(() => {
    let alive = true;
    const store = conversations();
    const refresh = () => void store.list().then((l) => alive && setList(l));
    refresh();
    const off = store.subscribe(refresh);
    return () => {
      alive = false;
      off();
    };
  }, []);
  useSyncExternalStore(subscribe, () => version);
  return { list, live, download };
}

/** Où partirait le prochain message : c'est ce que montre l'indicateur, avant d'écrire. */
export interface Where {
  kind: 'local' | 'cloud' | 'none';
  model?: string;
  /** IA distante pour un projet : chaque envoi te sera demandé. */
  asks?: boolean;
  /** Un moteur local (Ollama, llama.cpp) répond sur cet appareil, avec ou sans modèle. */
  engine: boolean;
}

async function whereTo({ hub }: Intelligence, projectId: string | undefined, fresh: boolean): Promise<Where> {
  const { providers } = await hub.status(fresh);
  const engine = providers.some((p) => p.location === 'local' && p.available);
  // Exactement la décision du Hub pour un message ordinaire, sans rien envoyer.
  const { decision } = await hub.plan({
    ...CONVERSATION,
    ...(projectId && { projectId }),
    parts: [{ text: 'Bonjour', ...(!projectId && { sensitivity: 'public' as const }) }],
  });
  if (decision.model) return { kind: decision.model.location, model: decision.model.name, engine };
  return decision.requiresApproval ? { kind: 'cloud', asks: true, engine } : { kind: 'none', engine };
}

/**
 * Suit les réglages, les modèles installés, et le retour sur la fenêtre (tu viens peut-être d'installer
 * Ollama). `check` regarde tout de suite.
 */
export function useWhere(intel: Intelligence | undefined, projectId: string | undefined): { where: Where | undefined; check: () => void } {
  const [where, setWhere] = useState<Where>();
  const [rev, setRev] = useState(0);
  const policy = intel?.policy.get(projectId);
  const changed = useSyncExternalStore(subscribe, () => models);
  useEffect(() => {
    const again = () => setRev((r) => r + 1);
    window.addEventListener('focus', again);
    return () => window.removeEventListener('focus', again);
  }, []);
  useEffect(() => {
    if (!intel) return;
    let alive = true;
    void whereTo(intel, projectId, rev > 0).then((w) => alive && setWhere(w));
    return () => {
      alive = false;
    };
  }, [intel, projectId, policy?.mode, policy?.preferredModels?.assistant, policy?.dataSensitivity, changed, rev]);
  return { where, check: () => setRev((r) => r + 1) };
}
