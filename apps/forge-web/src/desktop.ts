import type { FileIndex } from './finder.ts';
import { Channel, invoke } from '@tauri-apps/api/core';
import { GateRefusedError, type Gate, type GateRequest, type StorageAdapter } from '@eco/core';
import type { Actor, AuditEntry, Decision, PermissionKind } from '@eco/contracts';
import type { RemoteSwitch } from '@eco/ai-hub';
import type { HttpResponse, HttpTransport } from '@eco/ai-providers';
import type { LabGitHubStatus, PushRequest, PushResult } from '@eco/lab';
import type { UpdateSource, WebScreen } from '@eco/web-app';
import { isMobileApp } from './platform.ts';

/** Entrée du journal tenu par le backend (il ajoute quelques événements : secrets, exports). */
export type DesktopAuditEntry = Omit<AuditEntry, 'type'> & { type: string };

/**
 * Pont vers le backend Rust de Forge pour ordinateur (fichier chargé seulement sur desktop).
 * Chaque appel passe par une commande Tauri explicitement autorisée (capabilities/main.json).
 */

interface BackendError {
  code: 'denied' | 'rejected' | 'expired' | 'invalid' | 'internal';
  message: string;
}
const isBackendError = (e: unknown): e is BackendError =>
  typeof e === 'object' && e !== null && 'code' in e && 'message' in e;
const errorText = (e: unknown) => (isBackendError(e) ? e.message : e instanceof Error ? e.message : String(e));

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (e) {
    throw new Error(errorText(e));
  }
}

/** L'index des projets, tenu par le backend dans un petit fichier à part (ADR-188). */
export const fileIndex: FileIndex = {
  versions: () => invoke('finder_versions'),
  put: (source, version, files) => invoke('finder_put', { source, version, files }),
  drop: (source) => invoke('finder_drop', { source }),
  search: (query, limit) => invoke('finder_search', { query, limit }),
};

export const tauriStorage: StorageAdapter = {
  get: (key) => call<string | null>('storage_get', { key }),
  set: (key, value) => call<void>('storage_set', { key, value }),
  delete: (key) => call<void>('storage_delete', { key }),
  keys: (prefix = '') => call<string[]>('storage_keys', { prefix }),
};

const IMPORTED = '__desktop:navigateur-importe';
let importing: Promise<void> | null = null;
/**
 * Une seule fois : reprend les données que l'interface avait rangées dans le navigateur
 * intégré (versions précédentes). Rien n'est écrasé : une clé déjà en base est conservée.
 */
export function importBrowserData(): Promise<void> {
  return (importing ??= (async () => {
    if (await tauriStorage.get(IMPORTED)) return;
    const ls = globalThis.localStorage;
    let copied = 0;
    for (let i = 0; ls && i < ls.length; i++) {
      const key = ls.key(i);
      if (!key?.startsWith('eco:')) continue;
      const value = ls.getItem(key);
      if (value === null || (await tauriStorage.get(key)) !== null) continue;
      await tauriStorage.set(key, value);
      copied++;
    }
    await tauriStorage.set(IMPORTED, JSON.stringify({ at: new Date().toISOString(), copied }));
  })());
}

const LOCAL_USER: Actor = { kind: 'human', userId: 'local' };

/** Porte d'autorisation : c'est le backend qui décide, et qui demande dans une fenêtre du système. */
export function desktopGate(actor: Actor = LOCAL_USER): Gate {
  return {
    async authorize({ consumeLater, ...request }: GateRequest) {
      try {
        // Autorisation différée : le backend la consommera lui-même au moment d'agir.
        if (consumeLater) return (await invoke<{ token: string }>('control_grant', { actor, request })).token;
        await invoke('control_authorize', { actor, request });
      } catch (e) {
        if (isBackendError(e) && (e.code === 'denied' || e.code === 'rejected' || e.code === 'expired')) {
          throw new GateRefusedError(e.message, request, e.code);
        }
        throw new Error(errorText(e));
      }
    },
  };
}

export interface PolicyLine {
  kind: PermissionKind;
  decision: Decision;
  locked: boolean;
}
export const controlPolicy = () => call<PolicyLine[]>('control_policy');
export const setControlRule = (kind: PermissionKind, decision: Decision) => call<void>('control_set_rule', { kind, decision });
export const controlAudit = (limit = 200) =>
  call<{ entries: DesktopAuditEntry[]; integrity: { ok: boolean; count: number; brokenAt?: number; problem?: string } }>('control_audit', { limit });

/** Le secret part dans le trousseau du système ; il ne revient jamais dans l'interface. */
export const saveSecret = (reference: string, value: string, actor: Actor = LOCAL_USER) => call<void>('secret_set', { actor, reference, value });
export const hasSecret = (reference: string) => call<boolean>('secret_exists', { reference });
export const deleteSecret = (reference: string, actor: Actor = LOCAL_USER) => call<void>('secret_delete', { actor, reference });

// ---------------------------------------------------------------- Intelligence Hub

/**
 * Moteur local (Ollama, llama.cpp, ou celui du téléphone) joint par le backend : adresse de cette machine et chemins
 * fixés côté Rust. La page ne choisit ni l'adresse, ni d'autres chemins.
 */
export function desktopLocalTransport(engine: 'ollama' | 'llamacpp' | 'telephone', actor: Actor = LOCAL_USER): HttpTransport {
  return async ({ method, path, body, signal, onLine, grant }) => {
    if (!onLine) return call<HttpResponse>('ai_local', { engine, method, path, body: body ?? null });
    return stream(signal, onLine, (id, lines) =>
      path === '/api/pull'
        ? invoke<StreamReply>('ai_model_install', { actor, request: { id, model: (body as { model: string }).model, grant: grant ?? null }, onLine: lines })
        : invoke<StreamReply>('ai_local_stream', { request: { id, engine, path, body }, onLine: lines }),
    );
  };
}

type StreamReply = HttpResponse & { lines: number };

/**
 * Une réponse au fil de l'eau. Les lignes et la fin arrivent par deux chemins différents : on attend d'avoir
 * reçu toutes les lignes annoncées. Interrompre `signal` fait couper la connexion par le backend.
 */
async function stream(signal: AbortSignal | undefined, onLine: (line: string) => void, start: (id: string, lines: Channel<string>) => Promise<StreamReply>): Promise<HttpResponse> {
  signal?.throwIfAborted();
  const stopper = stopOf(crypto.randomUUID());
  let received = 0;
  let problem: { error: unknown } | undefined;
  let changed = () => {};
  const stop = () => {
    stopper.ask();
    changed();
  };
  const lines = new Channel<string>((line) => {
    received++;
    if (!problem && !signal?.aborted) {
      try {
        onLine(line);
      } catch (error) {
        problem = { error };
        stop();
      }
    }
    changed();
  });
  signal?.addEventListener('abort', stop, { once: true });
  try {
    const reply = await start(stopper.id, lines);
    while (received < reply.lines && !problem && !signal?.aborted) await new Promise<void>((next) => (changed = next));
    if (problem) throw problem.error;
    signal?.throwIfAborted();
    return { status: reply.status, text: reply.text };
  } catch (e) {
    if (problem) throw problem.error;
    signal?.throwIfAborted();
    throw e instanceof Error ? e : new Error(errorText(e));
  } finally {
    stopper.done();
    signal?.removeEventListener('abort', stop);
  }
}

/** De quoi arrêter un travail du backend. Répété : la demande peut y arriver un instant avant le travail. */
function stopOf(id: string) {
  const ask = () => void call('ai_local_stop', { id }).catch(() => undefined);
  let again: ReturnType<typeof setInterval> | undefined;
  return {
    id,
    ask() {
      again ??= setInterval(ask, 300);
      ask();
    },
    done: () => clearInterval(again),
  };
}

// ---------------------------------------------------------------- L'IA du téléphone (ADR-171)

/** Ce qu'une mesure a donné sur ce téléphone. */
export interface PhoneSpeed {
  loadMs: number;
  firstMs: number;
  /** En jetons (environ trois quarts de mot). */
  readPerSecond: number;
  writePerSecond: number;
  memoryMb: number;
  /** De 0 (normal) à 6 ; -1 si le téléphone ne le dit pas. */
  heat: number;
  /** Secondes pour une question courte et sa réponse. */
  shortAnswer: number;
}

export interface PhoneTuning {
  gpu: boolean;
  cpuSpeed?: PhoneSpeed;
  gpuSpeed?: PhoneSpeed;
  gpuProblem?: string;
}

export interface PhoneState {
  device: string;
  freeGb: number;
  models: { name: string; ready: boolean; received: number; problem?: string; tuning: PhoneTuning }[];
}

export const phoneState = () => call<PhoneState>('ai_phone_state');
export const removePhoneModel = (model: string, actor: Actor = LOCAL_USER) => call<void>('ai_phone_remove', { actor, model });

/** Mesure la vitesse du modèle, avec les vraies consignes de Forge. `gpu` : essayer la puce graphique. */
export async function measurePhone(model: string, gpu: boolean, system: string, signal: AbortSignal): Promise<PhoneTuning> {
  const stopper = stopOf(crypto.randomUUID());
  signal.addEventListener('abort', stopper.ask, { once: true });
  try {
    return await call<PhoneTuning>('ai_phone_measure', { request: { id: stopper.id, model, gpu, system } });
  } finally {
    stopper.done();
    signal.removeEventListener('abort', stopper.ask);
  }
}

/** Au démarrage de la page : arrête les réponses que l'ancienne page attendait encore. */
export const stopLocalAnswers = () => call<void>('ai_local_stop', { id: null });

/** L'interrupteur de l'IA distante, tenu par le backend : l'allumer ouvre une fenêtre du système. */
export function desktopRemoteSwitch(actor: Actor = LOCAL_USER): RemoteSwitch {
  return {
    enabled: () => call<boolean>('ai_cloud_enabled'),
    async set(on) {
      try {
        await invoke<void>('ai_cloud_enable', { actor, on });
      } catch (e) {
        if (isBackendError(e) && (e.code === 'denied' || e.code === 'rejected' || e.code === 'expired')) {
          throw new GateRefusedError(e.message, { kind: 'ai.cloud.sensitive', target: 'ia:distante', reason: e.message }, e.code);
        }
        throw new Error(errorText(e));
      }
    },
  };
}

/**
 * IA distante jointe par le backend : la clé reste dans le trousseau du système, et le backend
 * revérifie la sensibilité du contenu (il demande ton accord si nécessaire).
 */
export function desktopCloudTransport(provider: string, actor: Actor = LOCAL_USER): HttpTransport {
  return async ({ method, path, body, grant, sensitivity }) => {
    if (method !== 'POST' || !path.endsWith('/chat/completions')) {
      // Rien d'autre que la conversation ne part vers une IA distante (la liste des modèles est déclarée).
      return { status: 404, text: JSON.stringify({ error: { message: 'non disponible pour une IA distante' } }) };
    }
    try {
      return await invoke<HttpResponse>('ai_cloud_chat', { actor, request: { provider, body, grant: grant ?? null, sensitivity: sensitivity ?? null } });
    } catch (e) {
      if (isBackendError(e) && (e.code === 'denied' || e.code === 'rejected' || e.code === 'expired')) {
        throw new GateRefusedError(e.message, { kind: 'ai.cloud.sensitive', target: provider, reason: e.message }, e.code);
      }
      throw new Error(errorText(e));
    }
  };
}

export interface CloudProviderConfig {
  id: string;
  label: string;
  baseUrl: string;
  chatPath?: string;
  secretRef: string;
  models: { name: string; quality: number; contextTokens: number; costPerMTokens?: { input: number; output: number } }[];
}
export const listCloudProviders = () => call<(CloudProviderConfig & { hasKey: boolean })[]>('ai_cloud_list');
export const saveCloudProvider = (provider: CloudProviderConfig, actor: Actor = LOCAL_USER) => call<void>('ai_cloud_save', { actor, provider });
export const removeCloudProvider = (id: string, actor: Actor = LOCAL_USER) => call<void>('ai_cloud_remove', { actor, id });

/** « Enregistrer sous » du système. Renvoie le nom du fichier écrit, ou null si annulé. */
export const exportFile = (name: string, contents: string) => call<string | null>('export_file', { name, contents });

/**
 * « Enregistrer sous » pour un contenu binaire (jeu `.forgejeu`, modèle `.glb`) : les octets partent
 * tels quels (corps brut), le nom dans un en-tête. Sur Android, la page ne peut pas télécharger.
 */
export async function exportBinaryFile(name: string, bytes: Uint8Array): Promise<string | null> {
  return callWithBytes<string | null>('export_binary_file', bytes, { 'x-forge-file-name': encodeURIComponent(name) });
}

/** La taille d'un morceau : un multiple de 3, pour que le base64 des morceaux se suive. */
const PART = 768 * 1024;
const base64 = (bytes: Uint8Array) => {
  let text = '';
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(text);
};

/**
 * Un appel accompagné d'un fichier. Sur ordinateur, ses octets partent tels quels (corps brut). La WebView d'Android ne
 * sait pas les transmettre : le fichier y est donné d'avance, en morceaux (`parcel_add`), et l'appel suit.
 */
async function callWithBytes<T>(command: string, bytes: Uint8Array, headers: Record<string, string>): Promise<T> {
  if (!isMobileApp) {
    try {
      return await invoke<T>(command, bytes, { headers });
    } catch (e) {
      throw new Error(errorText(e));
    }
  }
  for (let at = 0; at === 0 || at < bytes.length; at += PART) await call('parcel_add', { first: at === 0, part: base64(bytes.subarray(at, at + PART)) });
  try {
    return await invoke<T>(command, {}, { headers });
  } catch (e) {
    throw new Error(errorText(e));
  }
}

// ---------------------------------------------------------------- Publier un jeu : APK (14h), Google Play (14l-3)

/** Ce que l'interface sait des clés de l'auteur : son nom et leurs empreintes, jamais les clés. */
export interface PublishKeyStatus {
  exists: boolean;
  owner: string | null;
  /** Création (secondes depuis 1970). */
  created: number | null;
  /** Empreinte SHA-256 du certificat (publique). */
  fingerprint: string | null;
  /** La clé d'envoi pour Google Play, si elle est créée. */
  google: { created: number; fingerprint: string } | null;
}

/** Où va le jeu : un APK à installer, ou un fichier (AAB) à envoyer soi-même à Google Play. */
export type AndroidPlace = 'apk' | 'google';

export interface PublishedGame {
  appId: string;
  versionCode: number;
  bytes: number;
  sha256: string;
  /** Le fichier enregistré ; null si tu as annulé l'enregistrement. */
  saved: string | null;
}

/**
 * La clé reste dans le coffre-fort de l'appareil : la page ne fait que demander au backend, qui
 * ouvre une fenêtre du système à chaque étape (permission « app.publish », toi seulement).
 */
export const publishKeyStatus = () => call<PublishKeyStatus>('publish_key_status');
export const publishKeyCreate = (owner: string, actor: Actor = LOCAL_USER) => call<PublishKeyStatus>('publish_key_create', { actor, owner });
export const publishGoogleKeyCreate = (actor: Actor = LOCAL_USER) => call<PublishKeyStatus>('publish_google_key_create', { actor });
/** La copie de secours chiffrée par ton mot de passe ; renvoie le nom du fichier, ou null si annulé. */
export const publishKeyBackup = (password: string, actor: Actor = LOCAL_USER) => call<string | null>('publish_key_backup', { actor, password });
export const publishKeyRestore = (file: Uint8Array, password: string, actor: Actor = LOCAL_USER) =>
  call<PublishKeyStatus>('publish_key_restore', { actor, file: Array.from(file), password });

/** Le jeu à publier : un `.forgejeu`, ou un jeu web rangé (15-2) avec la façon dont il se tient à l'écran. */
export interface GameToPublish {
  game: Uint8Array;
  icon?: Uint8Array | undefined;
  screen?: WebScreen | undefined;
}
const SCREENS: Record<WebScreen, string> = { landscape: 'couche', portrait: 'debout', any: 'libre' };

/** Publie le jeu, signé par ta clé : l'icône puis le jeu partent tels quels (corps brut). */
export async function publishGame(place: AndroidPlace, { game, icon, screen }: GameToPublish, info: { projectId: string; name: string; version: string }, actor: Actor = LOCAL_USER): Promise<PublishedGame> {
  const iconBytes = icon?.length ?? 0;
  const body = new Uint8Array(iconBytes + game.length);
  if (icon) body.set(icon);
  body.set(game, iconBytes);
  return callWithBytes<PublishedGame>(`publish_${place}`, body, {
    'x-forge-actor': encodeURIComponent(JSON.stringify(actor)),
    'x-forge-project': encodeURIComponent(info.projectId),
    'x-forge-name': encodeURIComponent(info.name),
    'x-forge-version': encodeURIComponent(info.version),
    'x-forge-icon-bytes': String(iconBytes),
    ...(screen ? { 'x-forge-screen': SCREENS[screen] } : {}),
  });
}

// ---------------------------------------------------------------- Jeux web (15-1e)

/** Ouvre le jeu web du projet dans sa fenêtre à lui, qui n'a droit à aucune commande de Forge. */
export const openWebGame = (project: string, name: string) => call<void>('web_game_open', { project, name });

/** La clé de lecture GitHub des jeux rangés dans un dépôt privé : la page la donne, et ne la relit jamais. */
export const GAMES_TOKEN_REF = 'secret://forge/jeux/github';
/** La dernière version d'un jeu ; `closed` : GitHub ne montre pas son dépôt (`key` : une clé était pourtant là). */
export type LatestGame = { state: 'found'; digest: string; bytes: number } | { state: 'closed'; key: boolean };
/** « Mettre à jour le jeu » (16-2) : le backend regarde, avec ton accord (`token`), puis télécharge et vérifie. */
export const gameUpdateLook = (token: string, source: UpdateSource, actor: Actor = LOCAL_USER) => call<LatestGame>('game_update_look', { actor, token, source });
export const gameUpdateGet = async (): Promise<Blob> => new Blob([await call<ArrayBuffer>('game_update_get')], { type: 'application/zip' });
/** Remet le jeu à son application installée, qui demande si tu acceptes (Android). */
export const gameUpdateSend = (app: string, zip: Uint8Array) => callWithBytes<'done' | 'refused' | 'absent'>('game_update_send', zip, { 'x-forge-app': app });

// ---------------------------------------------------------------- Code de Forge (dogfooding)

/**
 * Téléchargement du code de Forge par le backend : la page n'a pas accès à Internet. Le backend
 * n'accepte que le dépôt public de Forge, en lecture, pendant 10 minutes après ton accord.
 */
export const forgeSourceOpen = (token: string, actor: Actor = LOCAL_USER) => call<void>('forge_source_open', { actor, token });
export const forgeSourceGet = (url: string) => call<{ status: number; text: string; binary: boolean }>('forge_source_get', { url });
export const forgeSourceClose = () => call<void>('forge_source_close');

/**
 * Forge Lab, niveau 2 : le backend envoie l'amélioration sur GitHub avec le jeton rangé dans le trousseau
 * (référence `GITHUB_TOKEN_REF`) ; la page ne le lit jamais. `grant` : l'autorisation « github.push ».
 */
export const GITHUB_TOKEN_REF = 'secret://forge/forge-lab/github';
export const githubPush = (grant: string, request: PushRequest, actor: Actor = LOCAL_USER) => call<PushResult>('github_push', { actor, token: grant, request });
export const githubStatus = (branch: string, installed?: string) => call<LabGitHubStatus>('github_status', { branch, installed: installed || null });
export const githubTokenStatus = () => call<{ configured: boolean; canPush: boolean; problem?: string }>('github_token_status');

/**
 * Signale au backend que l'interface a démarré. Pendant le test de fumée seulement, le backend demande
 * aussi l'état du moteur graphique (`engine` le charge, sous la vraie politique de sécurité de l'application),
 * l'essai de l'éditeur de site (`site`, 15-3a) et celui d'un jeu web dans sa fenêtre (`webGame`, 15-1e).
 */
export async function reportReady(report: Record<string, unknown>, tries: { engine: () => Promise<string>; site: () => Promise<string>; webGame: (zip: Uint8Array) => Promise<string> }): Promise<void> {
  const full = { ...report, storage: 'desktop', frozen: Object.isFrozen(Object.prototype) };
  const smoke = await call<{ game: number[] | null } | null>('app_ready', { report: full });
  if (!smoke) return;
  const done = { ...full, engine: await tries.engine(), site: await tries.site(), ...(smoke.game && { webGame: await tries.webGame(new Uint8Array(smoke.game)) }) };
  await call<null>('app_ready', { report: done });
}
