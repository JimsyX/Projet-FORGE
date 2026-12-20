import { useSyncExternalStore } from 'react';

/** Routeur minimal par ancre (#/…) : liens partageables, aucune dépendance. */
export type Route =
  | { name: 'creer' }
  | { name: 'questions' }
  | { name: 'coulisses' }
  | { name: 'projets' }
  | { name: 'projet'; id: string; tab?: string }
  | { name: 'mises-a-jour' }
  | { name: 'documentation'; page?: string }
  | { name: 'assistant' }
  | { name: 'controle' }
  | { name: 'synchronisation' }
  | { name: 'forge' }
  | { name: 'moteur'; scene?: string; project?: string }
  | { name: 'jouer'; project?: string }
  | { name: 'conception'; id?: string }
  | { name: 'formes'; family?: string };

export function parse(hash: string): Route {
  const [, a, b, c] = hash.replace(/^#/, '').split('/');
  switch (a) {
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
    case 'documentation':
      return { name: 'documentation', page: b ? decodeURIComponent(b) : undefined };
    case 'assistant':
      return { name: 'assistant' };
    case 'controle':
      return { name: 'controle' };
    case 'synchronisation':
      return { name: 'synchronisation' };
    case 'forge':
      return { name: 'forge' };
    case 'moteur':
      // Une scène du Laboratoire ouverte directement, par exemple #/moteur/editeur ; la scène d'un
      // projet (14g) : #/moteur/editeur/<projet>.
      if (b === 'editeur' && c) return { name: 'moteur', scene: 'editeur', project: decodeURIComponent(c) };
      return b ? { name: 'moteur', scene: decodeURIComponent(b) } : { name: 'moteur' };
    case 'jouer':
      // ▶ Jouer (14g) : la scène du Laboratoire (#/jouer) ou celle d'un projet (#/jouer/<projet>).
      return b ? { name: 'jouer', project: decodeURIComponent(b) } : { name: 'jouer' };
    case 'conception':
      // La bibliothèque de formes de la Conception 3D (14f-3) : #/conception/formes[/<famille>].
      if (b === 'formes') return c ? { name: 'formes', family: decodeURIComponent(c) } : { name: 'formes' };
      return b ? { name: 'conception', id: decodeURIComponent(b) } : { name: 'conception' };
    default:
      return { name: 'creer' };
  }
}

export function href(r: Route): string {
  switch (r.name) {
    case 'creer':
      return '#/';
    case 'projet':
      return `#/projet/${encodeURIComponent(r.id)}${r.tab ? `/${r.tab}` : ''}`;
    case 'documentation':
      return `#/documentation${r.page ? `/${encodeURIComponent(r.page)}` : ''}`;
    case 'conception':
      return `#/conception${r.id ? `/${encodeURIComponent(r.id)}` : ''}`;
    case 'formes':
      return `#/conception/formes${r.family ? `/${encodeURIComponent(r.family)}` : ''}`;
    case 'moteur':
      if (r.project) return `#/moteur/editeur/${encodeURIComponent(r.project)}`;
      return `#/moteur${r.scene ? `/${encodeURIComponent(r.scene)}` : ''}`;
    case 'jouer':
      return `#/jouer${r.project ? `/${encodeURIComponent(r.project)}` : ''}`;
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
