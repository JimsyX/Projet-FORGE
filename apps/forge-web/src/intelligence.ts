import { describeModel, Hub, PHONE_MODELS, PolicyStore, type HubLogEntry, type ProviderAdapter } from '@eco/ai-hub';
import { llamaCpp, ollama, openAICompatible } from '@eco/ai-providers';
import type { ModelInfo } from '@eco/contracts';
import { namespaced } from '@eco/core';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { localUserGate } from './control.ts';
import { whileStill } from './motion.ts';
import { SPACES } from './project-spaces.ts';
import { appStorage, fromInternet, isAndroidApp, isDesktop, loadDesktop } from './platform.ts';

/**
 * L'Intelligence Hub côté interface (chargé à la demande, avec la conversation ou les agents).
 *
 * - Navigateur : Ollama et llama.cpp, joints directement, si la page vient aussi de cette machine (localhost).
 * - Ordinateur : tout passe par le backend Rust (adresses locales imposées, clés des IA
 *   distantes dans le trousseau, revérification de la confidentialité). L'interrupteur de l'IA
 *   distante est tenu par ce backend : la page ne peut pas l'allumer toute seule.
 * - Android : le modèle tourne dans Forge, sur le téléphone. Aucune IA distante.
 */
export interface Intelligence {
  hub: Hub;
  policy: PolicyStore;
  /** Journal de l'IA : métadonnées seulement (modèle, durée, sensibilité), jamais le contenu. */
  log: readonly HubLogEntry[];
}

let current: Intelligence | null = null;
let loading: Promise<Intelligence> | null = null;
let version = 0;
const listeners = new Set<() => void>();
const notify = () => {
  version++;
  listeners.forEach((l) => l());
};

/** Un moteur de l'appareil : pendant qu'il répond, l'ambiance de la page lui laisse le processeur. */
const onDevice = (p: ProviderAdapter): ProviderAdapter => ({ ...p, complete: (...args) => whileStill(() => p.complete(...args)) });

async function providers(): Promise<ProviderAdapter[]> {
  // Le chercher quand même ferait demander par le navigateur l'accès au réseau local, pour rien.
  if (fromInternet) return [];
  if (!isDesktop) return [ollama({ baseUrl: 'http://127.0.0.1:11434' }), llamaCpp({ baseUrl: 'http://127.0.0.1:8080' })].map(onDevice);
  const d = await loadDesktop();
  if (isAndroidApp) return [onDevice(ollama({ id: 'telephone', label: 'LiteRT-LM', transport: d.desktopLocalTransport('telephone') }))];
  const list: ProviderAdapter[] = [ollama({ transport: d.desktopLocalTransport('ollama') }), llamaCpp({ transport: d.desktopLocalTransport('llamacpp') })].map(onDevice);
  for (const c of await d.listCloudProviders().catch(() => [])) {
    if (!c.hasKey) continue;
    const models: ModelInfo[] = c.models.map((m) => ({
      ...describeModel(c.id, m.name, 'cloud', { contextTokens: m.contextTokens }),
      quality: m.quality,
      ...(m.costPerMTokens && { costPerMTokens: m.costPerMTokens }),
    }));
    list.push(openAICompatible({ id: c.id, label: c.label, location: 'cloud', transport: d.desktopCloudTransport(c.id), models }));
  }
  return list;
}

async function build(): Promise<Intelligence> {
  const desktop = isDesktop ? await loadDesktop() : null;
  // Une page rechargée n'attend plus les réponses d'avant : le moteur cesse de les calculer.
  await desktop?.stopLocalAnswers().catch(() => undefined);
  const policy = await PolicyStore.open(namespaced(appStorage(), SPACES.ai), localUserGate, desktop?.desktopRemoteSwitch());
  const log: HubLogEntry[] = [];
  const state: Intelligence = { hub: undefined as unknown as Hub, policy, log };
  state.hub = new Hub({
    brand: 'forge',
    providers: await providers(),
    policy,
    gate: localUserGate,
    ...(isAndroidApp && { proposed: PHONE_MODELS }),
    log: (entry) => {
      log.unshift(entry);
      log.length = Math.min(log.length, 50);
      notify();
    },
  });
  policy.subscribe(notify);
  return state;
}

/** Le Hub, construit une seule fois. */
export function loadIntelligence(): Promise<Intelligence> {
  return (loading ??= build().then((s) => ((current = s), notify(), s)));
}

/** À appeler après un changement de fournisseurs (IA distante ajoutée ou retirée). */
export function reloadIntelligence(): Promise<Intelligence> {
  loading = null;
  current = null;
  return loadIntelligence();
}

/** Hub (undefined pendant le chargement) ; se redessine à chaque changement (politique, journal). */
export function useIntelligence(): Intelligence | undefined {
  const [, setLoaded] = useState(false);
  useEffect(() => {
    void loadIntelligence().then(() => setLoaded(true));
  }, []);
  useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => version,
  );
  return current ?? undefined;
}

export const MODE_LABELS = {
  'local-only': 'Sur cet appareil seulement (rien ne sort)',
  auto: 'Sur cet appareil d’abord, à distance si besoin',
  'cloud-only': 'À distance seulement',
} as const;

export const SENSITIVITY_TEXT = {
  public: 'Publiques',
  internal: 'Internes (ton accord à chaque envoi)',
  confidential: 'Confidentielles (ton accord à chaque envoi)',
  secret: 'Secrètes (jamais envoyées)',
} as const;
