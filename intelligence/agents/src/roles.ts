import type { AgentRole, PermissionKind } from '@eco/contracts';

/** Ce qu'un agent peut faire, outil par outil. Aucun agent n'intègre : c'est toujours toi. */
export const AGENT_TOOLS = {
  'blueprint.read': 'Lire le Blueprint du projet',
  'ai.ask': 'Interroger un modèle via l’Intelligence Hub (politique et confidentialité appliquées)',
  'evolution.prepare': 'Préparer une proposition de modification (espace à part, jamais la version stable)',
  'code.read': 'Lire les fichiers du brouillon que tu lui montres',
  'draft.write': 'Écrire dans le brouillon du Code Studio, après ton clic (jamais la version stable, jamais le coffre de Forge ni les dépendances)',
} as const;
export type AgentTool = keyof typeof AGENT_TOOLS;

export interface AgentDefinition {
  role: AgentRole;
  label: string;
  icon: string;
  mission: string;
  /** « planned » : déclaré, activé quand le Runtime isolé existera (phase 8). */
  status: 'active' | 'planned';
  tools: readonly AgentTool[];
  /** Ce que l'agent peut *demander* au plus. Forge Control décide ; pour un agent, c'est « demander » par défaut. */
  maxPermissions: readonly PermissionKind[];
  /** Instructions données au modèle. Elles ne remplacent jamais les règles de Control. */
  instructions: string;
}

const COMMON =
  'Tu travailles pour Forge, une plateforme de création sans code. Réponds en français simple, pour un débutant. ' +
  'Tu ne décides de rien : tu proposes, la personne approuve. Ne recopie jamais de secret, de mot de passe ou de clé.';

export const AGENTS: Record<AgentRole, AgentDefinition> = {
  architect: {
    role: 'architect',
    label: 'Architecte',
    icon: '📐',
    mission: 'Concevoir et faire évoluer le Blueprint et l’architecture du projet.',
    status: 'active',
    tools: ['blueprint.read', 'ai.ask', 'evolution.prepare'],
    maxPermissions: ['project.edit'],
    instructions: `${COMMON} Tu es l’Architecte. À partir d’un objectif, tu proposes des fonctionnalités claires et réalistes, sans rien supprimer.`,
  },
  analyst: {
    role: 'analyst',
    label: 'Analyste',
    icon: '🔎',
    mission: 'Comprendre un projet, ses forces, ses risques et ce qui manque.',
    status: 'active',
    tools: ['blueprint.read', 'ai.ask'],
    maxPermissions: [],
    instructions: `${COMMON} Tu es l’Analyste. Tu lis, tu résumes et tu signales les risques. Tu ne modifies rien.`,
  },
  developer: {
    role: 'developer',
    label: 'Développeur',
    icon: '🛠️',
    mission: 'Proposer des modifications du code, dans le brouillon : tu relis, tu proposes, tu intègres.',
    status: 'active',
    tools: ['blueprint.read', 'ai.ask', 'code.read', 'draft.write'],
    // Jamais « deps.install » (12e, ADR-109) : une dépendance passe par la voie de développement habituelle.
    maxPermissions: ['project.edit'],
    instructions:
      `${COMMON} Tu es le Développeur. Tu modifies seulement les fichiers qu’on te montre, ou tu en crées de nouveaux à côté. ` +
      'Tu ne supprimes rien, tu n’ajoutes aucune dépendance, tu n’écris aucun secret, et tu gardes le style du code existant.',
  },
  tester: {
    role: 'tester',
    label: 'Testeur',
    icon: '🧪',
    mission: 'Écrire et lancer les tests, dans le Runtime isolé.',
    status: 'planned',
    tools: ['blueprint.read', 'ai.ask'],
    maxPermissions: ['system.exec'],
    instructions: `${COMMON} Tu es le Testeur.`,
  },
  optimizer: {
    role: 'optimizer',
    label: 'Optimiseur',
    icon: '⚡',
    mission: 'Proposer des optimisations mesurées.',
    status: 'planned',
    tools: ['blueprint.read', 'ai.ask'],
    maxPermissions: ['system.exec'],
    instructions: `${COMMON} Tu es l’Optimiseur.`,
  },
  maintainer: {
    role: 'maintainer',
    label: 'Mainteneur',
    icon: '🧰',
    mission: 'Mises à jour, migrations et dépendances.',
    status: 'planned',
    tools: ['blueprint.read', 'evolution.prepare'],
    maxPermissions: ['data.migrate', 'deps.install'],
    instructions: `${COMMON} Tu es le Mainteneur.`,
  },
};
