import { defaultStorage, namespaced, type Gate } from '@eco/core';
import type { Control } from '@eco/control';
import type { ApprovalRequest } from '@eco/contracts';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { isDesktop, loadDesktop } from './platform.ts';

/**
 * Forge Control côté interface. Chargé à la demande (fichier séparé) :
 * il n'alourdit pas le démarrage. Toute action sensible attend son chargement.
 */
let instance: Promise<Control> | null = null;
export function loadControl(): Promise<Control> {
  return (instance ??= import('@eco/control').then(({ Control }) =>
    Control.create({ brand: 'forge', storage: namespaced(defaultStorage(), 'eco:forge:control') }),
  ));
}

/** Porte donnée au noyau : l'utilisateur local agit, Control décide. */
export const localUserGate: Gate = {
  async authorize(request) {
    // Sur ordinateur, c'est le backend Rust qui décide (fenêtres du système).
    if (isDesktop) return (await loadDesktop()).desktopGate().authorize(request);
    const [control, { LOCAL_USER }] = await Promise.all([loadControl(), import('@eco/control')]);
    return control.gate(LOCAL_USER).authorize(request);
  },
};

let version = 0;
const listeners = new Set<() => void>();
let subscribed = false;
function ensureSubscribed(): void {
  if (subscribed) return;
  subscribed = true;
  void loadControl().then((c) => {
    version++;
    listeners.forEach((l) => l());
    c.subscribe(() => {
      version++;
      listeners.forEach((l) => l());
    });
  });
}

/** Instance de Control (undefined pendant le chargement) ; se redessine à chaque changement. */
export function useControl(): { control?: Control; pending: ApprovalRequest[]; version: number } {
  const [control, setControl] = useState<Control>();
  useEffect(() => {
    let alive = true;
    ensureSubscribed();
    void loadControl().then((c) => alive && setControl(c));
    return () => {
      alive = false;
    };
  }, []);
  const v = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => version,
  );
  return { control, pending: control?.pending() ?? [], version: v };
}

export const KIND_LABELS: Record<string, { label: string; icon: string }> = {
  'project.edit': { label: 'Modifier un projet', icon: '✏️' },
  'deps.install': { label: 'Installer ou mettre à jour', icon: '📦' },
  'fs.delete': { label: 'Supprimer', icon: '🗑️' },
  'data.migrate': { label: 'Migrer ou restaurer des données', icon: '🔁' },
  'system.exec': { label: 'Exécuter un programme', icon: '⚙️' },
  deploy: { label: 'Publier ou déployer', icon: '🚀' },
  'ai.cloud.sensitive': { label: 'Envoyer des données confidentielles à une IA distante', icon: '☁️' },
  'net.download': { label: 'Télécharger depuis Internet', icon: '⬇️' },
  'lab.approve': { label: 'Approuver une amélioration de Forge', icon: '🧪' },
  'github.push': { label: 'Envoyer une amélioration sur GitHub', icon: '🚀' },
  'module.enable': { label: 'Activer un module créé avec Forge', icon: '🧩' },
  'app.publish': { label: 'Publier un jeu en application Android (APK)', icon: '📦' },
};

export const AUDIT_LABELS: Record<string, string> = {
  allowed: 'Autorisé d’office',
  denied: 'Interdit',
  requested: 'Demande d’approbation',
  approved: 'Approuvé',
  rejected: 'Refusé',
  expired: 'Expiré',
  'grant.used': 'Autorisation utilisée',
  'grant.refused': 'Autorisation rejetée',
  'decision.refused': 'Décision non permise',
  'rule.changed': 'Règle modifiée',
  'secret.saved': 'Secret enregistré dans le coffre-fort',
  'secret.deleted': 'Secret supprimé',
  export: 'Fichier enregistré',
  'webgame.opened': 'Jeu web ouvert dans sa fenêtre',
  'game.updated': 'Jeu installé mis à jour',
  'ai.cloud': 'Envoi à une IA distante',
  'ai.cloud.refused': 'Envoi à une IA distante bloqué',
  'ai.cloud.configured': 'IA distante configurée',
  'ai.cloud.removed': 'IA distante retirée',
};
