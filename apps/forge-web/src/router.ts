import { useSyncExternalStore } from 'react';

/** Routeur minimal par ancre (#/…) : liens partageables, aucune dépendance. */
export type Route =
  /** Une conversation neuve : l'accueil de Forge (ADR-187). */
  | { name: 'accueil' }
  | { name: 'creer' }
  | { name: 'questions' }
  | { name: 'coulisses' }
  | { name: 'projets' }
  | { name: 'projet'; id: string; tab?: string }
  | { name: 'mises-a-jour' }
  | { name: 'prochaines-sorties' }
  | { name: 'documentation'; page?: string }
  /** Une conversation gardée ; sans numéro, la plus récente. */
  | { name: 'assistant'; id?: string }
  | { name: 'ia' }
  | { name: 'controle' }
  | { name: 'synchronisation' }
  | { name: 'forge' }
  | { name: 'moteur'; scene?: string; project?: string; level?: string }
  | { name: 'jouer'; project?: string; level?: string }
  | { name: 'site'; project: string }
  | { name: 'conception'; id?: string }
  | { name: 'formes'; family?: string }
  | { name: 'personnages'; id?: string }
  /** Jouer à ses jeux, garder ses parties : la ludothèque (échange BoréalFX ↔ ludothèque). */
  | { name: 'ludotheque' };

export function parse(hash: string): Route {
  const [, a, b, c, d] = hash.replace(/^#/, '').split('/');
  switch (a) {
    case 'creer':
      return { name: 'creer' };
    case 'ia':
      return { name: 'ia' };
    case 'questions':
    case 'nouveau': // ancienne adresse du questionnaire complet
      return { name: 'questions' };
    case 'coulisses':
    case 'atelier': // ancienne adresse des Coulisses
      return { name: 'coulisses' };
    case 'projets':
      return { name: 'projets' };
    case 'projet':
      return b ? { name: 'projet', id: decodeURIComponent(b), tab: c } : { name: 'projets' };
    case 'mises-a-jour':
      return { name: 'mises-a-jour' };
    case 'prochaines-sorties':
      return { name: 'prochaines-sorties' };
    case 'documentation':
      return { name: 'documentation', page: b ? decodeURIComponent(b) : undefined };
    case 'assistant':
      return b ? { name: 'assistant', id: decodeURIComponent(b) } : { name: 'assistant' };
    case 'controle':
      return { name: 'controle' };
    case 'synchronisation':
      return { name: 'synchronisation' };
    case 'forge':
      return { name: 'forge' };
    case 'moteur':
      // Une scène du Laboratoire ouverte directement, par exemple #/moteur/editeur ; la scène d'un
      // projet (14g) : #/moteur/editeur/<projet>, ou un de ses niveaux (14n-1) : …/<projet>/<niveau>.
      if (b === 'editeur' && c) return { name: 'moteur', scene: 'editeur', project: decodeURIComponent(c), ...(d ? { level: decodeURIComponent(d) } : {}) };
      return b ? { name: 'moteur', scene: decodeURIComponent(b) } : { name: 'moteur' };
    case 'jouer':
      // ▶ Jouer (14g) : la scène du Laboratoire (#/jouer) ou le jeu d'un projet (#/jouer/<projet>),
      // en commençant à un de ses niveaux (14n-1) : #/jouer/<projet>/<niveau>.
      return b ? { name: 'jouer', project: decodeURIComponent(b), ...(c ? { level: decodeURIComponent(c) } : {}) } : { name: 'jouer' };
    case 'site':
      // Le constructeur de site (15-3a) : #/site/<projet>.
      return b ? { name: 'site', project: decodeURIComponent(b) } : { name: 'projets' };
    case 'conception':
      // La bibliothèque de formes de la Conception 3D (14f-3) : #/conception/formes[/<famille>].
      if (b === 'formes') return c ? { name: 'formes', family: decodeURIComponent(c) } : { name: 'formes' };
      return b ? { name: 'conception', id: decodeURIComponent(b) } : { name: 'conception' };
    case 'personnages':
      // « Mes personnages » (14q-3b) : #/personnages, ou l'un d'eux.
      return b ? { name: 'personnages', id: decodeURIComponent(b) } : { name: 'personnages' };
    case 'ludotheque':
      return { name: 'ludotheque' };
    default:
      return { name: 'accueil' };
  }
}

export function href(r: Route): string {
  switch (r.name) {
    case 'accueil':
      return '#/';
    case 'assistant':
      return `#/assistant${r.id ? `/${encodeURIComponent(r.id)}` : ''}`;
    case 'projet':
      return `#/projet/${encodeURIComponent(r.id)}${r.tab ? `/${r.tab}` : ''}`;
    case 'documentation':
      return `#/documentation${r.page ? `/${encodeURIComponent(r.page)}` : ''}`;
    case 'conception':
      return `#/conception${r.id ? `/${encodeURIComponent(r.id)}` : ''}`;
    case 'personnages':
      return `#/personnages${r.id ? `/${encodeURIComponent(r.id)}` : ''}`;
    case 'formes':
      return `#/conception/formes${r.family ? `/${encodeURIComponent(r.family)}` : ''}`;
    case 'moteur':
      if (r.project) return `#/moteur/editeur/${encodeURIComponent(r.project)}${r.level ? `/${encodeURIComponent(r.level)}` : ''}`;
      return `#/moteur${r.scene ? `/${encodeURIComponent(r.scene)}` : ''}`;
    case 'site':
      return `#/site/${encodeURIComponent(r.project)}`;
    case 'jouer':
      return `#/jouer${r.project ? `/${encodeURIComponent(r.project)}${r.level ? `/${encodeURIComponent(r.level)}` : ''}` : ''}`;
    default:
      return `#/${r.name}`;
  }
}

export const navigate = (r: Route) => {
  window.location.hash = href(r);
};

export function useRoute(): Route {
  const hash = useSyncExternalStore(
    (cb) => {
      window.addEventListener('hashchange', cb);
      return () => window.removeEventListener('hashchange', cb);
    },
    () => window.location.hash,
  );
  return parse(hash);
}
