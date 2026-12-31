/**
 * Les moteurs d'IA locale que Forge connaît : où les télécharger, et comment Forge les joint.
 * Ce sont des liens vers des sites tiers ; rien n'est téléchargé ni installé sans que tu le fasses toi-même.
 */
export interface LocalEngine {
  id: string;
  name: string;
  /** Page où le télécharger. */
  url: string;
  licence: string;
  /** Port habituel de son serveur local, pour les moteurs que Forge joint à travers l'API compatible OpenAI. */
  port?: number;
  /**
   * `native` : Forge le détecte tout seul. `openai` : il parle l'API compatible OpenAI, que Forge joint
   * via le réglage du moteur llama.cpp (FORGE_LLAMACPP_URL) ; `app` : application à part, à lancer à la main.
   */
  link: 'native' | 'openai' | 'app';
  hint: string;
}

export const LOCAL_ENGINES: readonly LocalEngine[] = [
  { id: 'ollama', name: 'Ollama', url: 'https://ollama.com/download', licence: 'MIT', port: 11434, link: 'native', hint: 'Le plus simple : Forge le détecte et télécharge ses modèles pour toi.' },
  { id: 'llamacpp', name: 'llama.cpp', url: 'https://github.com/ggml-org/llama.cpp', licence: 'MIT', port: 8080, link: 'native', hint: 'Le moteur de référence, léger, qui tourne aussi sans carte graphique (llama-server).' },
  { id: 'lmstudio', name: 'LM Studio', url: 'https://lmstudio.ai', licence: 'Gratuit, code fermé', port: 1234, link: 'openai', hint: 'Interface graphique pour choisir et essayer des modèles ; démarre son serveur local.' },
  { id: 'jan', name: 'Jan', url: 'https://jan.ai', licence: 'Apache 2.0', port: 1337, link: 'openai', hint: 'Application libre de discussion locale, avec serveur local intégré.' },
  { id: 'koboldcpp', name: 'KoboldCpp', url: 'https://github.com/LostRuins/koboldcpp', licence: 'AGPL-3.0', port: 5001, link: 'openai', hint: 'Un seul fichier à lancer, adapté aux machines modestes et à l’écriture de fiction.' },
  { id: 'localai', name: 'LocalAI', url: 'https://localai.io', licence: 'MIT', port: 8080, link: 'openai', hint: 'Serveur auto-hébergé, compatible OpenAI, pour texte, images et voix.' },
  { id: 'gpt4all', name: 'GPT4All', url: 'https://www.gpt4all.io', licence: 'MIT', port: 4891, link: 'app', hint: 'Application de bureau simple, pour discuter avec tes documents ; hors de Forge.' },
];

/** L'adresse locale à donner à Forge pour joindre un moteur compatible OpenAI. */
export const engineAddress = (engine: LocalEngine): string | null => (engine.link === 'openai' && engine.port ? `http://127.0.0.1:${engine.port}` : null);
