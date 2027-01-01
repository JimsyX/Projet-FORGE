// Branchement du projet « Forge » dans l'application (au coffre) : stockage, Forge Control et
// accès réseau de la plateforme. Sur ordinateur et Android, c'est le backend Rust qui télécharge
// (la page n'a pas accès à Internet) ; sur le web, la page lit seulement le dépôt de Forge.
// Sur ordinateur, le backend envoie aussi les améliorations sur GitHub (Forge Lab, niveau 2).
import { API_BASE, RAW_BASE, type SnapshotTransport } from '@eco/evolution';
import { BUILD_COMMIT } from './build-info.ts';
import { localUserGate } from './control.ts';
import { appStorage, isDesktop, isMobileApp, loadDesktop } from './platform.ts';
import { createSelfProject, SELF_REPO, type SelfProject } from './self-project.ts';

const webTransport: SnapshotTransport = {
  async get(url) {
    if (!url.startsWith(`${API_BASE}/repos/${SELF_REPO}/`) && !url.startsWith(`${RAW_BASE}/${SELF_REPO}/`)) {
      throw new Error('Adresse hors du dépôt de Forge : refusée.');
    }
    const r = await fetch(url, { credentials: 'omit', redirect: 'error', cache: 'no-store' });
    const bytes = new Uint8Array(await r.arrayBuffer());
    try {
      // Contenu exact (marque d'ordre des octets comprise) : l'empreinte Git est vérifiée dessus.
      return { status: r.status, text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes), bytes };
    } catch {
      return { status: r.status, text: '', binary: true };
    }
  },
};

let instance: SelfProject | null = null;

/** Le projet « Forge » de cet appareil. */
export function selfProject(): SelfProject {
  return (instance ??= createSelfProject({
    storage: appStorage(),
    gate: localUserGate,
    backendConsumes: isDesktop,
    openCore: isDesktop,
    async connect(token) {
      if (!isDesktop) return { transport: webTransport, close: async () => undefined };
      const d = await loadDesktop();
      await d.forgeSourceOpen(token ?? '');
      return { transport: { get: (url) => d.forgeSourceGet(url) }, close: () => d.forgeSourceClose() };
    },
    // Forge Lab niveau 2 : sur ordinateur seulement (le jeton GitHub vit dans le trousseau du système).
    ...(isDesktop &&
      !isMobileApp && {
        github: {
          push: async (grant, request) => (await loadDesktop()).githubPush(grant, request),
          status: async (branch) => (await loadDesktop()).githubStatus(branch, BUILD_COMMIT),
        },
      }),
  }));
}
