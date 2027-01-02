import type { Phrase } from './phrase.ts';

/**
 * Ce qu'une capacité peut faire. Il n'existe exprès ni « supprimer », ni « envoyer », ni « autoriser » : l'IA
 * ouvre la page, et c'est toi qui fais ces gestes, avec les accords habituels.
 */
export const EFFECTS = ['show', 'create', 'change'] as const;
export type Effect = (typeof EFFECTS)[number];

/** Un projet : sans numéro, c'est celui que l'étape d'avant va créer. */
export interface Target {
  id?: string;
  name: string;
}

export interface Scope {
  projects: readonly { id: string; name: string }[];
  /** Le projet dont parle la conversation. */
  current?: Target;
  /** Le projet de l'étape d'avant : « crée un jeu, puis joue ». */
  previous?: Target;
}

export interface Understood<A> {
  args: A;
  /** L'étape, en une phrase, montrée avant d'agir. */
  says: string;
  /** Le projet touché, pour l'étape suivante. */
  project?: Target;
}

/** Compris, mais impossible ou pas assez précis : rien n'est fait, et voici pourquoi. */
export interface Unclear {
  unclear: string;
}

export type Undo = () => Promise<void>;

export interface Outcome {
  says: string;
  projectId?: string;
  /** La page à ouvrir à la fin (#/…). */
  open?: string;
  undo?: Undo;
}

export interface Step {
  /** Le numéro du projet de l'étape d'avant, une fois connu. */
  previousId?: string;
}

/** Une capacité d'un module : ce que l'IA sait lui demander. */
export interface Ability<A = unknown> {
  id: string;
  label: string;
  effect: Effect;
  understand(phrase: Phrase, scope: Scope): Understood<A> | Unclear | null | Promise<Understood<A> | Unclear | null>;
  /** Obligatoire pour « change » : prépare le retour en arrière AVANT d'agir. */
  before?(args: A, step: Step): Promise<Undo>;
  run(args: A, step: Step): Promise<Outcome>;
}

/** Garde le type des arguments d'une capacité, puis l'oublie : le chef d'orchestre les traite toutes pareil. */
export const ability = <A>(a: Ability<A>): Ability => a as unknown as Ability;
