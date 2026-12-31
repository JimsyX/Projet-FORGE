import type { AgentRole, Capability, EngineLocation, ModelInfo, Sensitivity } from '@eco/contracts';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/** Requête envoyée à un fournisseur, une fois le modèle choisi. */
export interface ProviderRequest {
  model: string;
  messages: ChatMessage[];
  json?: boolean;
  maxTokens?: number;
  temperature?: number;
  /**
   * Autorisation à usage unique délivrée par Forge Control (desktop) : le backend la consomme
   * avant tout envoi confidentiel vers une IA distante.
   */
  grant?: string;
  /** Sensibilité déclarée, revérifiée par le backend quand il existe. */
  sensitivity?: Sensitivity;
}

export interface ProviderResponse {
  text: string;
  inputTokens?: number;
  outputTokens?: number;
  /** « length » : la réponse a atteint la longueur permise, elle est coupée. */
  finish?: 'stop' | 'length';
}

/**
 * Reçoit la réponse au fil de l'eau. Une chaîne vide veut dire « le modèle travaille encore » (il réfléchit) :
 * sa réflexion n'est ni montrée, ni gardée.
 */
export type OnText = (delta: string) => void;

/** Avancement d'un téléchargement de modèle (octets). */
export interface InstallProgress {
  done: number;
  total: number;
}

/** Un moteur d'IA (Ollama, llama.cpp, fournisseur distant…) derrière un contrat unique. */
export interface ProviderAdapter {
  id: string;
  label: string;
  location: EngineLocation;
  /** Serveur local lancé ? Réseau ? Fournisseur configuré ? Ne lève jamais d'erreur. */
  available(signal?: AbortSignal): Promise<boolean>;
  listModels(signal?: AbortSignal): Promise<ModelInfo[]>;
  /** Avec `onText`, la réponse arrive aussi au fil de l'eau ; interrompre `signal` arrête le calcul. */
  complete(request: ProviderRequest, signal?: AbortSignal, onText?: OnText): Promise<ProviderResponse>;
  /** Télécharge un modèle conseillé. Jamais appelé sans ton accord (« net.download »). */
  install?(model: string, options: { onProgress?: (p: InstallProgress) => void; signal?: AbortSignal; grant?: string }): Promise<void>;
}

export type AgentOrAssistant = AgentRole | 'assistant';

/** Un morceau de contenu, avec sa sensibilité si on la connaît (fichier confidentiel, Blueprint…). */
export interface AIPart {
  text: string;
  sensitivity?: Sensitivity;
  /** Origine lisible : « question », « Blueprint du projet »… */
  label?: string;
}

/** Un message précédent de la conversation : il repart avec la demande, donc il compte dans sa sensibilité. */
export interface ChatTurn extends AIPart {
  role: 'user' | 'assistant';
}

export interface HubRequest {
  agent: AgentOrAssistant;
  system?: string;
  /** Messages précédents, du plus ancien au plus récent. Une conversation n'est jamais mise en cache. */
  history?: ChatTurn[];
  parts: AIPart[];
  needs?: Capability[];
  json?: boolean;
  maxTokens?: number;
  complexity?: 'simple' | 'moyenne' | 'complexe';
  /**
   * Le meilleur modèle de l'appareil, pas le plus petit qui suffit ; une IA distante seulement s'il n'y en a
   * aucun. Pour une conversation : un petit modèle promet des choses fausses (mesuré, ADR-169).
   */
  bestLocal?: boolean;
  latency?: 'interactive' | 'background';
  /** Projet concerné : sa politique et sa sensibilité s'appliquent. */
  projectId?: string;
  /** Cascade de modèles : la tâche modifie Forge Core, donc niveau « architecte ». */
  selfModifiesCore?: boolean;
  /** Cascade de modèles : tâche de code (niveau 2 tant que rien n'a échoué). */
  code?: boolean;
}

export interface TaskProfile {
  agent: AgentOrAssistant;
  complexity: 'simple' | 'moyenne' | 'complexe';
  bestLocal?: boolean;
  needs: Capability[];
  contextTokens: number;
  sensitivity: Sensitivity;
  latency: 'interactive' | 'background';
}
