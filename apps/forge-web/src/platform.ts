import { defaultStorage, type StorageAdapter } from '@eco/core';

/**
 * Adaptateur de plateforme : la même interface tourne dans un navigateur et dans
 * l'application pour ordinateur (Tauri). Sur ordinateur, les données vont dans la base
 * SQLite du backend Rust, et les actions sensibles sont décidées par le backend.
 * Le code propre au desktop est un fichier séparé, jamais chargé dans le navigateur.
 */
export const isDesktop: boolean = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/**
 * Application installée sur un téléphone ou une tablette (Tauri mobile : Android, iOS). Même backend
 * Rust que sur ordinateur (SQLite, Forge Control) ; sur Android, le coffre-fort est le Keystore du
 * téléphone (14h) ; sur iPhone, pas encore de coffre-fort.
 */
export const isMobileApp: boolean = isDesktop && typeof navigator !== 'undefined' && /Android|iPhone|iPad/i.test(navigator.userAgent);

/** Forge installé sur Android : l'IA y tourne dans le téléphone (ADR-171). */
export const isAndroidApp: boolean = isMobileApp && /Android/i.test(navigator.userAgent);

/** Une page ouverte depuis Internet ne peut pas joindre un moteur de cet appareil : Ollama le refuse. */
export const fromInternet = !isDesktop && typeof location !== 'undefined' && !['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);

type DesktopModule = typeof import('./desktop.ts');
let desktopModule: Promise<DesktopModule> | null = null;
export function loadDesktop(): Promise<DesktopModule> {
  return (desktopModule ??= import('./desktop.ts'));
}

/** Stockage qui attend le module desktop (et l'import des anciennes données) avant chaque accès. */
function desktopStorage(): StorageAdapter {
  const ready = loadDesktop().then(async (d) => {
    await d.importBrowserData();
    return d.tauriStorage;
  });
  return {
    get: async (k) => (await ready).get(k),
    set: async (k, v) => (await ready).set(k, v),
    delete: async (k) => (await ready).delete(k),
    keys: async (p) => (await ready).keys(p),
  };
}

let storage: StorageAdapter | null = null;
/** Stockage de l'application : navigateur (localStorage) ou base locale du desktop. */
export function appStorage(): StorageAdapter {
  return (storage ??= isDesktop ? desktopStorage() : defaultStorage());
}

/**
 * Enregistre un texte comme fichier : téléchargement (web) ou « Enregistrer sous » du système (desktop).
 * Renvoie `false` si l'humain a annulé la fenêtre « Enregistrer » (desktop).
 */
export async function saveFile(filename: string, content: string, type = 'application/json'): Promise<boolean> {
  return saveBytes(filename, content, type);
}

/**
 * Comme {@link saveFile}, pour un texte ou des octets (jeu `.forgejeu`, modèle `.glb`). Dans l'application
 * (ordinateur et Android), le fichier passe par la fenêtre « Enregistrer » du système : un lien de
 * téléchargement n'y fait rien.
 */
export async function saveBytes(filename: string, content: string | Uint8Array, type = 'application/octet-stream'): Promise<boolean> {
  if (isDesktop) {
    const desktop = await loadDesktop();
    return (typeof content === 'string' ? await desktop.exportFile(filename, content) : await desktop.exportBinaryFile(filename, content)) !== null;
  }
  const url = URL.createObjectURL(new Blob([content as BlobPart], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}
