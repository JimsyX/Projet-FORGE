import { QuestionnaireSession, type AnswerValue } from '@eco/core';
import { isReadyType } from './live.ts';
import { FORGE_QUESTIONNAIRE } from './questionnaire.ts';
import type { ProjectTypeId } from './types.ts';

/**
 * Création rapide (phase 13b) : partir d'une phrase ou d'un modèle, et arriver à un projet
 * complet en trois questions au plus.
 *
 * Tout est local et déterministe : aucune donnée ne quitte l'appareil, et Forge montre
 * toujours ce qu'il a compris pour que l'on puisse le corriger (ADR-095).
 * Les modèles, les mots-clés et les valeurs par défaut sont de simples données.
 */

export type Answers = Record<string, AnswerValue>;

/** Nombre maximal de questions posées par la création rapide (décision B-2). */
export const MAX_QUICK_QUESTIONS = 3;

// ————————————————————————————————————————————————————————————————
// Modèles prêts à l'emploi (décision B-3)
// ————————————————————————————————————————————————————————————————

export interface Starter {
  id: string;
  /** Famille affichée sur la carte (« Site », « Jeu »…). */
  kind: string;
  name: string;
  description: string;
  /** Teinte de l'écosystème utilisée par la carte. */
  tint: 'forge' | 'hope' | 'boreal';
  /** Nom proposé pour le projet. */
  projectName: string;
  /** Idée de départ, reprise dans la vision du projet. */
  pitch: string;
  /** Réponses déjà choisies ; le reste reçoit les valeurs par défaut. */
  answers: Answers;
  /** Un jeu déjà jouable s'ouvre directement (14p-3) : son numéro parmi les jeux prêts de Forge. */
  ready?: string;
}

export const STARTERS: readonly Starter[] = [
  {
    id: 'site-vitrine',
    kind: 'Site',
    name: 'Vitrine élégante',
    description: 'Présenter une activité, un portfolio ou un événement.',
    tint: 'forge',
    projectName: 'Ma vitrine',
    pitch: 'Un site vitrine élégant pour présenter mon activité',
    answers: { type: 'website', site_kind: 'showcase', audience: 'public', publish: true },
  },
  {
    id: 'jeu-plateforme',
    kind: 'Jeu',
    name: 'Plateforme 2D',
    description: 'Un héros, des niveaux, des pièces à ramasser : déjà jouable, à toi de le changer.',
    tint: 'boreal',
    projectName: 'Mon jeu de plateforme',
    pitch: 'Un jeu de plateforme en 2D avec un héros, des niveaux et des pièces à ramasser',
    answers: { type: 'game', game_dimension: '2d', game_genre: 'platformer', platforms: ['web'] },
    ready: 'cap-sur-le-drapeau',
  },
  {
    id: 'objet-3d',
    kind: '3D',
    name: 'Objet à exposer',
    description: 'Un modèle 3D à faire tourner et à montrer.',
    tint: 'hope',
    projectName: 'Mon objet 3D',
    pitch: 'Un objet en 3D à exposer et à faire tourner',
    answers: { type: 'model3d', model_usage: ['viz'], audience: 'friends', publish: true, timeline: 'weekend' },
  },
];

// ————————————————————————————————————————————————————————————————
// Valeurs par défaut pour un débutant
// ————————————————————————————————————————————————————————————————

const COMMON_DEFAULTS: Answers = {
  goal: 'personal',
  experience: 'beginner',
  model_usage: ['viz'],
  game_dimension: '2d',
  game_genre: 'platformer',
  site_kind: 'showcase',
  platforms: ['web'],
  audience: 'friends',
  publish: true,
  team: 'solo',
  budget: 'free',
  timeline: 'month',
};

/** Valeur conseillée à un débutant pour une question. */
export const beginnerDefault = (questionId: string): AnswerValue | undefined => COMMON_DEFAULTS[questionId];

/**
 * Complète les réponses avec les valeurs par défaut, jusqu'à ce que le questionnaire soit complet.
 * Renvoie aussi la liste des questions remplies par Forge, pour les montrer et les rendre modifiables.
 */
export function completeWithDefaults(answers: Answers): { answers: Answers; defaulted: string[] } {
  const session = new QuestionnaireSession(FORGE_QUESTIONNAIRE, answers);
  if (session.getAnswer('type') === undefined) throw new Error('Le type de projet est requis.');
  const defaulted: string[] = [];
  for (let q = session.current(); q; q = session.current()) {
    const value = beginnerDefault(q.id);
    if (value === undefined || !session.answer(q.id, value).ok) throw new Error(`Aucune valeur par défaut pour « ${q.id} ».`);
    defaulted.push(q.id);
  }
  return { answers: { ...session.getAnswers() }, defaulted };
}

// ————————————————————————————————————————————————————————————————
// Les trois questions essentielles
// ————————————————————————————————————————————————————————————————

/** Par type, les questions qui changent le plus le projet, de la plus utile à la moins utile. */
const ESSENTIALS: Partial<Record<ProjectTypeId, string[]>> = {
  game: ['game_genre', 'game_dimension', 'platforms'],
  website: ['site_kind', 'audience'],
  model3d: ['model_usage', 'audience', 'timeline'],
};

/**
 * Prochaine question à poser, ou null quand Forge en sait assez.
 * Ne pose jamais plus de {@link MAX_QUICK_QUESTIONS} questions, ni une question déjà réglée.
 */
export function nextQuickQuestion(answers: Answers, asked: readonly string[]): string | null {
  if (asked.length >= MAX_QUICK_QUESTIONS) return null;
  const session = new QuestionnaireSession(FORGE_QUESTIONNAIRE, answers);
  const type = session.getAnswer('type');
  if (typeof type !== 'string') return 'type';
  const visible = new Set(session.visibleQuestions().map((q) => q.id));
  return ESSENTIALS[type as ProjectTypeId]?.find((id) => visible.has(id) && !asked.includes(id) && session.getAnswer(id) === undefined) ?? null;
}

// ————————————————————————————————————————————————————————————————
// Comprendre une idée écrite en français (décision B-1)
// ————————————————————————————————————————————————————————————————

/** Minuscules, sans accents ni ponctuation, mots séparés par une espace. */
export function normalizeIdea(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

interface Clue {
  /** Mots ou expressions (expressions régulières sur le texte normalisé). */
  words: string;
  weight: number;
}

/**
 * Indices de type de projet. Les expressions précises pèsent plus lourd que les mots vagues.
 * Forge reconnaît aussi ce qu'il ne sait pas encore faire : il le dit, au lieu de proposer autre chose sans prévenir.
 */
const TYPE_CLUES: Record<ProjectTypeId, Clue[]> = {
  game: [
    { words: 'jeux? video|jeux?|game|gaming|jouable', weight: 4 },
    { words: 'plate ?formes?|platformer|rpg|roguelike|metroidvania|fps|shooter|beat them all|tower defense|visual novel|escape game|mmo', weight: 3 },
    { words: 'joueurs?|niveaux|boss|ennemis?|manette|score|multijoueurs?', weight: 2 },
  ],
  engine: [
    { words: 'moteur (graphique|de rendu|de jeux?|3d|2d)|game engine|moteur', weight: 7 },
    { words: 'lancer de rayons|ray ?tracing|path ?tracing|rendu (temps reel|photorealiste)|shaders?', weight: 3 },
  ],
  'app-mobile': [
    { words: '(appli|application|app) (mobile|android|iphone|ios|smartphone|telephone)', weight: 6 },
    { words: 'appli|applis|app|apps|application', weight: 2 },
    { words: 'android|iphone|ios|smartphone|telephone|mobile|portable', weight: 2 },
  ],
  'app-web': [
    { words: '(appli|application|app) (web|en ligne|navigateur)|web ?app|saas|extranet|intranet', weight: 6 },
    { words: 'tableau de bord|dashboard|plateforme en ligne|outil en ligne|espace membres?', weight: 3 },
  ],
  'app-desktop': [
    { words: '(appli|application|app) (de bureau|bureau|pc|windows|mac|linux|ordinateur)|logiciels?', weight: 6 },
    { words: 'windows|ordinateur|pc|macos|linux', weight: 1 },
  ],
  website: [
    { words: 'sites?( web| internet)?|page web|landing ?page|page d accueil', weight: 5 },
    { words: 'vitrine|portfolio|blog|boutique en ligne|e ?commerce|e ?shop', weight: 3 },
  ],
  music: [
    { words: 'musique|morceaux?|chansons?|album|ep|beats?|instru(mental)?s?|compo(sition|ser)?|bande originale|ost', weight: 4 },
    { words: 'rap|electro|techno|house|lofi|lo fi|jazz|rock|mixer|mixage|mastering|single', weight: 2 },
  ],
  video: [
    { words: 'videos?|clips?|films?|court metrage|long metrage|documentaire|vlog|bande annonce|trailer|youtube|tiktok|reels?', weight: 5 },
    { words: 'montage|monter|tournage|filmer|sous titres?', weight: 3 },
  ],
  model3d: [
    { words: 'modeles? 3d|objets? 3d|modelisation|modeliser|sculpt(er|ure)( 3d)?|impression 3d|imprimante 3d|imprimer en 3d|blender', weight: 6 },
    { words: '3d', weight: 1 },
  ],
  animation: [
    { words: 'animations?|dessins? animes?|anime|cartoon|motion design|sprites?|logo anime', weight: 5 },
    { words: 'animer', weight: 3 },
  ],
  podcast: [
    { words: 'podcasts?|emissions?|radio|balado', weight: 6 },
    { words: 'interviews?|micro', weight: 2 },
  ],
};

interface FeatureRule {
  question: string;
  value: string;
  words: string;
}

/** Indices de réponses, testés seulement si la question concerne le type de projet trouvé. */
const FEATURE_RULES: FeatureRule[] = [
  // Jeu
  { question: 'game_dimension', value: '3d', words: '3d|trois dimensions' },
  { question: 'game_dimension', value: '2d', words: '2d|deux dimensions|pixel( art)?|retro|8 bits?|16 bits?' },
  { question: 'game_genre', value: 'platformer', words: 'plate ?formes?|platformer|metroidvania|sauter|saute' },
  { question: 'game_genre', value: 'adventure', words: 'aventure|rpg|quetes?|donjons?|exploration|explorer|heros' },
  { question: 'game_genre', value: 'puzzle', words: 'puzzles?|reflexion|enigmes?|casse tete|logique' },
  { question: 'game_genre', value: 'racing', words: 'courses?|voitures?|karts?|racing|circuit' },
  { question: 'game_genre', value: 'shooter', words: 'tir|shooter|fps|combats?|action|beat them all' },
  { question: 'game_genre', value: 'simulation', words: 'simulation|gestion|ferme|tycoon|ville|city builder|tower defense' },
  { question: 'game_genre', value: 'narrative', words: 'narratif|visual novel|histoire interactive|recit' },
  // Site
  { question: 'site_kind', value: 'shop', words: 'boutique|e ?commerce|e ?shop|vendre|vente|produits' },
  { question: 'site_kind', value: 'blog', words: 'blog|articles?|actualites' },
  { question: 'site_kind', value: 'portfolio', words: 'portfolio|mes (photos|dessins|creations|projets|oeuvres|realisations)|cv' },
  { question: 'site_kind', value: 'docs', words: 'documentation|wiki|guide|manuel|tutoriels?' },
  { question: 'site_kind', value: 'showcase', words: 'vitrine|restaurant|entreprise|association|artisan|salon|cabinet|mariage|evenement|presenter|presentation' },
  // Plateformes
  { question: 'platforms', value: 'web', words: 'navigateur|web|en ligne' },
  { question: 'platforms', value: 'android', words: 'android' },
  { question: 'platforms', value: 'windows', words: 'windows|pc' },
  { question: 'platforms', value: 'linux', words: 'linux' },
  // 3D
  { question: 'model_usage', value: 'game', words: 'jeux?' },
  { question: 'model_usage', value: 'viz', words: 'produits?|maison|architecture|meubles?|visualis(er|ation)|exposer|presenter' },
  // Diffusion et but
  { question: 'audience', value: 'me', words: 'pour moi|perso|personnel(le)?' },
  { question: 'audience', value: 'friends', words: 'amis|famille|proches|enfants|copains' },
  { question: 'audience', value: 'community', words: 'communaute|club|association|classe|ecole|equipe|fans?' },
  { question: 'audience', value: 'public', words: 'grand public|tout le monde|clients?|monde entier' },
  { question: 'goal', value: 'commercial', words: 'vendre|vente|clients?|business|entreprise|gagner de l argent|monetiser|commercial' },
  { question: 'goal', value: 'learning', words: 'apprendre|m entrainer|decouvrir|debuter' },
  { question: 'goal', value: 'portfolio', words: 'portfolio' },
];

/** Ce qu'une idée demande et que Forge ne sait pas encore faire : annoncé avant de créer, jamais oublié en silence. */
const MISSING_RULES: readonly { type: ProjectTypeId; what: string; words: string }[] = [
  { type: 'game', what: 'le multijoueur en ligne', words: 'multijoueurs?|multi joueurs?|en ligne (avec|entre|contre)|online|cooperation|coop|entre amis|a plusieurs|en reseau|mmo' },
  { type: 'game', what: 'la version iPhone', words: 'iphone|ipad|ios' },
  { type: 'game', what: 'la version macOS', words: 'mac|macos|macbook' },
  { type: 'game', what: 'la réalité virtuelle', words: 'vr|realite virtuelle|casque (vr|de realite)' },
  { type: 'website', what: 'le paiement en ligne', words: 'boutique|e ?commerce|e ?shop|vendre|vente|paiements?|payer|abonnements?' },
  { type: 'website', what: 'les comptes et espaces membres', words: 'comptes?|connexion|se connecter|inscription|membres?' },
  { type: 'website', what: 'la carte géographique dans la page', words: 'cartes? (interactives?|du monde|geographiques?)|avec une carte|gps|geolocalisation' },
  { type: 'model3d', what: 'l’impression 3D', words: 'impression|imprimer|imprimante' },
];

/** Mots qui annulent l'indice qui suit (« sans compte », « pas multijoueur »). */
const NEGATIONS = new Set(['sans', 'pas', 'aucun', 'aucune', 'ni', 'jamais']);

const compiled = new Map<string, RegExp>();
function wordRegex(words: string): RegExp {
  let re = compiled.get(words);
  if (!re) compiled.set(words, (re = new RegExp(`(?:^| )(?:${words})(?= |$)`, 'g')));
  re.lastIndex = 0;
  return re;
}

/** Trouve les correspondances et indique si chacune est niée. */
function matches(text: string, words: string): { word: string; negated: boolean; at: number }[] {
  const out: { word: string; negated: boolean; at: number }[] = [];
  const re = wordRegex(words);
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const before = text.slice(0, m.index).split(' ').slice(-2);
    out.push({ word: m[0].trim(), negated: before.some((w) => NEGATIONS.has(w)), at: m.index });
  }
  return out;
}

export interface IdeaFinding {
  question: string;
  value: AnswerValue;
  /** Le mot de la phrase qui a mis Forge sur la piste. */
  because: string;
}

export interface Understanding {
  /** Réponses déduites (dont « pitch », la phrase elle-même). */
  answers: Answers;
  /** Ce que Forge a compris, dans l'ordre du questionnaire, pour l'afficher et le corriger. */
  findings: IdeaFinding[];
  /** Le type de projet a-t-il été reconnu, et Forge sait-il le faire ? Sinon, la première question sera « Que veux-tu créer ? ». */
  typeFound: boolean;
  /** Le type reconnu que Forge ne sait pas encore mener jusqu'au bout : aucune réponse n'en est tirée. */
  notYet?: IdeaFinding;
  /** Ce que l'idée demande et que Forge ne fait pas encore, à dire avant de créer. */
  missing: string[];
  /** Nom proposé pour le projet. */
  name: string;
}

/** Bonus du type nommé en premier : dans « un site pour mon podcast », c'est un site. */
const FIRST_MENTION_BONUS = 2;

/** Devine le type de projet : le plus d'indices pondérés l'emporte ; à égalité, le premier nommé. */
export function guessType(text: string): { type: ProjectTypeId; because: string } | null {
  const norm = normalizeIdea(text);
  const scored: { type: ProjectTypeId; score: number; because: string; at: number }[] = [];
  for (const [type, clues] of Object.entries(TYPE_CLUES) as [ProjectTypeId, Clue[]][]) {
    let score = 0;
    let because = '';
    let at = Infinity;
    for (const clue of clues) {
      const found = matches(norm, clue.words).filter((m) => !m.negated);
      if (!found.length) continue;
      score += clue.weight;
      for (const m of found) {
        if (m.at < at) [at, because] = [m.at, m.word];
      }
    }
    if (score > 0) scored.push({ type, score, because, at });
  }
  if (!scored.length) return null;
  const first = scored.reduce((a, b) => (b.at < a.at ? b : a));
  first.score += FIRST_MENTION_BONUS;
  const best = scored.reduce((a, b) => (b.score > a.score || (b.score === a.score && b.at < a.at) ? b : a));
  return { type: best.type, because: best.because };
}

/**
 * Analyse une phrase et en déduit des réponses au questionnaire.
 * Tout se passe sur l'appareil ; rien n'est envoyé à une IA.
 */
export function understandIdea(text: string): Understanding {
  const idea = text.trim().slice(0, 500);
  const norm = normalizeIdea(idea);
  const answers: Answers = {};
  const findings: IdeaFinding[] = [];
  const guessed = guessType(idea);
  if (guessed && !isReadyType(guessed.type)) {
    // L'idée parle d'autre chose que ce qui sera créé : elle ne devient pas la phrase du projet.
    return { answers, findings, typeFound: false, notYet: { question: 'type', value: guessed.type, because: guessed.because }, missing: [], name: suggestName(idea) };
  }
  if (idea) answers.pitch = idea;
  if (guessed) {
    answers.type = guessed.type;
    findings.push({ question: 'type', value: guessed.type, because: guessed.because });
  }

  // On ne garde que les réponses aux questions qui concernent ce type de projet.
  const visibleFor = (a: Answers) => new Set(new QuestionnaireSession(FORGE_QUESTIONNAIRE, a).visibleQuestions().map((q) => q.id));
  for (const rule of FEATURE_RULES) {
    const question = FORGE_QUESTIONNAIRE.questions.find((q) => q.id === rule.question);
    if (!question || !guessed || !visibleFor(answers).has(rule.question)) continue;
    const found = matches(norm, rule.words);
    if (!found.length) continue;
    const negated = found.every((m) => m.negated);
    const because = found[0]!.word;
    if (question.kind === 'multi') {
      if (negated) continue;
      const list = (answers[rule.question] as string[] | undefined) ?? [];
      if (list.includes(rule.value)) continue;
      answers[rule.question] = [...list, rule.value];
      findings.push({ question: rule.question, value: rule.value, because });
    } else if (!negated && answers[rule.question] === undefined) {
      answers[rule.question] = rule.value;
      findings.push({ question: rule.question, value: rule.value, because });
    }
  }

  // Le questionnaire retire de lui-même les réponses devenues hors sujet.
  const kept = new QuestionnaireSession(FORGE_QUESTIONNAIRE, answers).getAnswers();
  return {
    answers: { ...kept },
    findings: findings.filter((f) => kept[f.question] !== undefined),
    typeFound: Boolean(guessed),
    missing: MISSING_RULES.filter((r) => r.type === guessed?.type && matches(norm, r.words).some((m) => !m.negated)).map((r) => r.what),
    name: suggestName(idea, guessed?.type),
  };
}

// ————————————————————————————————————————————————————————————————
// Nom proposé (décision B-5)
// ————————————————————————————————————————————————————————————————

const DEFAULT_NAMES: Partial<Record<ProjectTypeId, string>> = { game: 'Mon jeu', website: 'Mon site', model3d: 'Mon objet 3D' };

const ARTICLES = new Set(['le', 'la', 'les', 'l', 'un', 'une', 'des', 'du', 'de', 'd']);
const POSSESSIVES = /^(mon|ma|mes|notre|nos|ton|ta|tes)$/i;
const STOP = /^(et|qui|que|qu|avec|pour|ou|où|dans|afin|car|mais|en|sur|grâce|[,.;:!?()])$/i;
const ACTIONS =
  'suivre|gérer|organiser|noter|partager|présenter|montrer|vendre|apprendre|réviser|trouver|réserver|compter|ranger|planifier|raconter|découvrir|écouter|retrouver|classer|garder|collectionner|cuisiner|promouvoir|faire connaître|exposer|enseigner|expliquer';

const capitalize = (s: string) => s.charAt(0).toLocaleUpperCase('fr') + s.slice(1);

/** Garde les premiers mots utiles d'une expression, jusqu'au premier mot de liaison. */
function headPhrase(words: string[], keepPossessive: boolean): string {
  const out: string[] = [];
  for (const w of words) {
    if (STOP.test(w) && out.length) break;
    if (!out.length && ARTICLES.has(w.toLowerCase())) continue;
    if (!out.length && POSSESSIVES.test(w) && !keepPossessive) continue;
    out.push(w);
    if (out.length >= 4) break;
  }
  return out.join(' ').replace(/[’']$/, '');
}

/**
 * Propose un nom à partir de l'idée : « une appli pour suivre mes plantes » devient « Mes plantes ».
 * Sans indice, un nom simple selon le type (« Mon jeu »).
 */
export function suggestName(idea: string, type?: ProjectTypeId): string {
  const fallback = (type && DEFAULT_NAMES[type]) || 'Mon projet';
  const text = idea.replace(/[«»"“”]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return fallback;
  // « l'… », « d'… » : on sépare l'élision pour reconnaître l'article ; la ponctuation devient un mot.
  const words = text
    .replace(/(^|\s)([ldLD])[’']/g, '$1$2 ')
    .replace(/([,.;:!?()])/g, ' $1 ')
    .split(' ')
    .filter(Boolean);
  const lower = words.map((w) => w.toLowerCase());
  const find = (re: RegExp) => lower.findIndex((w, i) => i > 0 && re.test(w));

  const tryFrom = (index: number, keepPossessive: boolean): string | null => {
    if (index <= 0) return null;
    const phrase = headPhrase(words.slice(index), keepPossessive);
    return phrase.length >= 2 ? capitalize(phrase).slice(0, 40).trim() : null;
  };

  // 1. « pour suivre mes plantes » → « Mes plantes ».
  const action = lower.findIndex((w, i) => lower[i - 1] === 'pour' && new RegExp(`^(${ACTIONS})$`).test(w));
  // 2. « pour mon restaurant » → « Mon restaurant ».
  const forMine = lower.findIndex((w, i) => lower[i - 1] === 'pour' && POSSESSIVES.test(w));
  // 3. « sur le cinéma », « avec un renard », « de cuisine » → « Cinéma », « Renard », « Cuisine ».
  const about = find(/^(sur|autour|consacré|consacrée)$/);
  const withA = find(/^avec$/);
  // 4. « où l'on joue une luciole » → « Luciole ».
  const hero = find(/^(joue|incarne|contrôle|dirige)$/);
  const after = (i: number) => (i < 0 ? -1 : i + 1);
  return (
    tryFrom(after(action), true) ??
    tryFrom(forMine, true) ??
    tryFrom(after(hero), false) ??
    tryFrom(after(about), false) ??
    tryFrom(after(withA), false) ??
    fallback
  );
}

/** Le modèle qui porte cet identifiant. */
export function starter(id: string): Starter | undefined {
  return STARTERS.find((s) => s.id === id);
}
