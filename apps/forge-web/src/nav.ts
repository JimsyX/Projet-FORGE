import type { IconName } from './components/Icon.tsx';
import type { Route } from './router.ts';

/**
 * Toutes les pages de Forge. Chacune est dans le menu caché (ADR-187) et dans la palette d'actions (Ctrl K).
 */
export interface Destination {
  route: Route;
  label: string;
  icon: IconName;
  /** Une phrase simple, montrée dans la palette. */
  hint: string;
  /** Mots qu'un débutant pourrait taper pour la trouver. */
  keywords?: string[];
}

export const ALL: readonly Destination[] = [
  { route: { name: 'creer' }, label: 'Créer', icon: 'create', hint: 'Lancer un nouveau projet', keywords: ['nouveau', 'projet', 'commencer', 'idée', 'modèle'] },
  {
    route: { name: 'conception' },
    label: 'Conception 3D',
    icon: 'design',
    hint: 'Décrire un objet : Forge le dessine en 3D, à ses vraies dimensions',
    keywords: ['3d', 'objet', 'meuble', 'modèle', 'architecte', 'chaise', 'table', 'maison', 'glb', 'ia'],
  },
  { route: { name: 'projets' }, label: 'Projets', icon: 'projects', hint: 'Retrouver et ouvrir tes projets', keywords: ['mes projets', 'ouvrir', 'liste'] },
  { route: { name: 'accueil' }, label: 'Forge AI', icon: 'ai', hint: 'Demander une action ou poser une question', keywords: ['ia', 'aide', 'question', 'assistant', 'accueil', 'conversation'] },
  { route: { name: 'ia' }, label: 'Réglages de l’IA', icon: 'backstage', hint: 'Modèles, confidentialité, règles et journal de l’IA', keywords: ['modèle', 'ollama', 'confidentialité', 'règles', 'journal', 'intelligence'] },
  { route: { name: 'coulisses' }, label: 'Coulisses', icon: 'backstage', hint: 'Modules, outils et état de Forge', keywords: ['atelier', 'modules', 'outils', 'état'] },
  { route: { name: 'personnages' }, label: 'Mes personnages', icon: 'person', hint: 'Créer un personnage réaliste et le mettre dans tes jeux', keywords: ['personnage', 'héros', 'humain', 'avatar', 'visage', 'corps', 'cheveux', 'habits', 'squelette'] },
  { route: { name: 'ludotheque' }, label: 'Ludothèque', icon: 'play', hint: 'Jouer à tes jeux et garder tes parties', keywords: ['jouer', 'jeux', 'bibliothèque', 'partie', 'record', 'flash', 'scratch', 'love', 'boréalfx'] },
  { route: { name: 'mises-a-jour' }, label: 'Mises à jour', icon: 'updates', hint: 'Installer ou annuler des mises à jour', keywords: ['update', 'version', 'retour arrière'] },
  { route: { name: 'prochaines-sorties' }, label: 'Prochaines sorties', icon: 'upcoming', hint: 'Ce qui se prépare dans Forge', keywords: ['nouveautés', 'bientôt', 'à venir', 'feuille de route', 'appli', 'application', 'musique', 'vidéo', 'podcast'] },
  { route: { name: 'synchronisation' }, label: 'Synchronisation', icon: 'sync', hint: 'Passer tes projets d’un appareil à l’autre', keywords: ['téléphone', 'ordinateur', 'sauvegarde', 'appareil'] },
  { route: { name: 'moteur' }, label: 'BoréalFX', icon: 'engine', hint: 'Le moteur graphique de Forge : une scène 3D d’essai', keywords: ['moteur', 'laboratoire', '3d', 'jeu', 'graphique', 'webgpu', 'webgl', 'gpu', 'rendu'] },
  { route: { name: 'forge' }, label: 'Améliorer Forge', icon: 'lab', hint: 'Proposer une amélioration de Forge lui-même', keywords: ['lab', 'dogfooding', 'patch'] },
  { route: { name: 'controle' }, label: 'Contrôle', icon: 'control', hint: 'Autorisations et journal de sécurité', keywords: ['sécurité', 'permissions', 'journal', 'approbation'] },
  { route: { name: 'documentation' }, label: 'Documentation', icon: 'docs', hint: 'Comprendre chaque module et chaque outil', keywords: ['aide', 'guide', 'manuel'] },
];

/**
 * Le menu caché (ADR-187) : ce qu'on fait soi-même, puis l'IA et la sécurité, puis le reste. Chaque destination
 * apparaît dans un seul groupe ; l'accueil (Forge AI) s'ouvre par « Nouvelle conversation ».
 */
export interface NavGroup {
  id: string;
  label: string;
  routes: readonly Route['name'][];
}

export const GROUPS: readonly NavGroup[] = [
  { id: 'own', label: 'Faire moi-même', routes: ['creer', 'projets', 'conception', 'personnages', 'moteur', 'ludotheque'] },
  { id: 'foot', label: 'IA et sécurité', routes: ['ia', 'controle'] },
  { id: 'rest', label: 'Tout le reste de Forge', routes: ['mises-a-jour', 'synchronisation', 'forge', 'coulisses', 'documentation', 'prochaines-sorties'] },
];

export interface ResolvedGroup extends Omit<NavGroup, 'routes'> {
  items: Destination[];
}

/** Les groupes avec leurs destinations. */
export const groupedDestinations = (): ResolvedGroup[] =>
  GROUPS.map(({ routes, ...g }) => ({ ...g, items: routes.map((r) => ALL.find((d) => d.route.name === r)!) }));

/** La destination dont la page est affichée (un projet ouvert, ou son site, compte comme « Projets », le questionnaire complet comme « Créer »). */
export function isCurrent(d: Destination, current: Route): boolean {
  return d.route.name === current.name || (d.route.name === 'accueil' && current.name === 'assistant') || (d.route.name === 'projets' && (current.name === 'projet' || current.name === 'site')) || (d.route.name === 'creer' && current.name === 'questions') || (d.route.name === 'conception' && current.name === 'formes');
}

/** Minuscules, sans accents ni espaces superflus : « Éditeur » et « editeur » se retrouvent. */
export function normalize(text: string): string {
  return text.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

export interface Command {
  id: string;
  label: string;
  hint: string;
  icon: IconName;
  route: Route;
  keywords?: readonly string[];
}

/**
 * Classe les commandes pour une recherche : début du nom, puis début d'un mot, puis mot-clé, puis
 * lettres dans l'ordre (« mjr » trouve « Mises à jour »). Sans recherche, l'ordre d'origine est gardé.
 */
export function searchCommands(commands: readonly Command[], query: string, limit = 16): Command[] {
  const q = normalize(query);
  if (!q) return commands.slice(0, limit);
  const scored: { c: Command; score: number; index: number }[] = [];
  commands.forEach((c, index) => {
    const label = normalize(c.label);
    const words = [label, ...(c.keywords ?? []).map(normalize), normalize(c.hint)];
    let score = 0;
    if (label.startsWith(q)) score = 100;
    else if (label.split(' ').some((w) => w.startsWith(q))) score = 80;
    else if (words.slice(1, -1).some((k) => k.startsWith(q) || k.includes(` ${q}`))) score = 60;
    else if (words.some((w) => w.includes(q))) score = 40;
    else if (subsequence(q.replace(/ /g, ''), label)) score = 20;
    if (score) scored.push({ c, score, index });
  });
  return scored
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, limit)
    .map((s) => s.c);
}

function subsequence(needle: string, haystack: string): boolean {
  let i = 0;
  for (const ch of haystack) if (ch === needle[i]) i++;
  return i === needle.length;
}

/** Les destinations sous forme de commandes de la palette. */
export const destinationCommands = (): Command[] =>
  ALL.map((d) => ({ id: `aller:${d.route.name}`, label: d.label, hint: d.hint, icon: d.icon, route: d.route, keywords: d.keywords }));
