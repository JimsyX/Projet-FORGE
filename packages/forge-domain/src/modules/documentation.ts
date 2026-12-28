import { Catalog, type CatalogEntry, type ModuleDefinition, type ModuleRegistry } from '@eco/core';
import { MANIFESTS } from '../manifests.ts';

export interface DocPage extends CatalogEntry {
  section: 'Concepts' | 'Modules' | 'Forge AI' | 'Outils';
  body: string;
  moduleId?: string;
}

export interface ForgeDocumentationAPI {
  all(): DocPage[];
  get(id: string): DocPage | undefined;
  search(text: string): DocPage[];
  forModule(moduleId: string): DocPage | undefined;
}

const CONCEPTS: DocPage[] = [
  {
    id: 'concept.ecosysteme',
    name: 'L’écosystème',
    section: 'Concepts',
    tags: ['ecosysteme', 'hope', 'boreal', 'cerveau'],
    body: `Forge (création), Hope (bien-être) et BoréalFX (divertissement : le moteur graphique et sa ludothèque) partagent un même **cerveau** : le paquet \`@eco/core\`.
Il fournit les modules versionnés, les mises à jour, les événements, le stockage, les questionnaires, les règles et l’IA de dernier recours.
Ce qui est construit pour l’un profite aux autres.`,
  },
  {
    id: 'concept.sans-code',
    name: 'Créer sans code',
    section: 'Concepts',
    tags: ['no-code', 'questionnaire'],
    body: `Tu décris ton projet en une phrase ou en répondant à quelques questions ; Forge choisit les outils et technologies, puis te guide outil par outil.
Les technologies (three.js, WebGPU, Web Audio…) sont pilotées par Forge : tu ne les manipules jamais directement.`,
  },
  {
    id: 'concept.mises-a-jour',
    name: 'Mises à jour et versions',
    section: 'Concepts',
    tags: ['update', 'version', 'rollback'],
    body: `Tout ce qui a une version peut être mis à jour **séparément** : chaque module, chaque outil, chaque projet.
- Versionnement sémantique : MAJEUR.MINEUR.CORRECTIF.
- Canaux : stable, bêta, dev. Une cible peut être épinglée.
- Chaque changement garde un instantané : le **retour arrière** est toujours possible.
- Les données d’un module survivent à ses mises à jour (migrations automatiques).`,
  },
  {
    id: 'concept.ia-dernier-recours',
    name: 'L’IA en dernier recours',
    section: 'Concepts',
    tags: ['ia', 'ai', 'regles'],
    body: `Forge répond d’abord avec des **règles** explicites, puis avec sa **base de connaissances**.
L’IA générative n’est sollicitée que si rien d’autre ne suffit, **et** si tu l’as autorisée, **et** si un fournisseur est branché.
Ses réponses sont mises en cache : la même question ne coûte jamais deux fois.`,
  },
  {
    id: 'concept.performance',
    name: 'Efficacité',
    section: 'Concepts',
    tags: ['performance', 'optimisation'],
    body: `Les modules ne sont chargés qu’au moment où on les utilise (seuls leurs manifestes sont en mémoire).
Le cerveau n’a aucune dépendance externe. Les écritures sont regroupées, les recherches passent par des index.`,
  },
];

const MODULE_DETAILS: Record<string, string> = {
  [MANIFESTS.core.id]: 'Gère les projets (création, modification, versions, retour arrière), les catalogues de technologies et d’outils, le questionnaire de démarrage et la génération du plan technique.',
  [MANIFESTS.ai.id]: 'Assemble le dossier complet d’un projet à partir de ses sous-modules et répond aux questions selon la chaîne règles → connaissances → IA.',
  [MANIFESTS.vision.id]: 'Produit pitch, public, objectifs, piliers et critères de réussite.',
  [MANIFESTS.analyse.id]: 'Calcule complexité (1–10), effort en semaines selon expérience et équipe, faisabilité du délai, risques avec parades, manques et points forts.',
  [MANIFESTS.architecture.id]: 'Choisit un style d’architecture adapté (ECS pour un jeu, pages pour un site, étapes de création pour la 3D) et dessine le schéma.',
  [MANIFESTS.aiDocs.id]: 'Rédige le README du projet : vision, outils, architecture, analyse, prototype, feuille de route, tests et références.',
  [MANIFESTS.versions.id]: 'Feuille de route 0.1 → 1.0, choix du numéro de version selon les changements, journal des versions.',
  [MANIFESTS.tests.id]: 'Plan de tests : fonctionnel, audio, performance, compatibilité, accessibilité, sécurité, publication.',
  [MANIFESTS.prototypes.id]: 'Définit l’objectif du prototype, ce qu’on garde, ce qu’on reporte, et les étapes chiffrées en jours.',
  [MANIFESTS.references.id]: 'Documentation officielle de chaque technologie et guides reconnus (accessibilité, RGPD, volume sonore…).',
  [MANIFESTS.builder.id]: 'Plan de construction par étapes et squelette portable du projet (forge.json, schémas de données, dossiers, README).',
  [MANIFESTS.data.id]: 'Collections et champs, validation des fiches, export en JSON Schema. En coulisses pour l’instant : aucun écran ne s’en sert encore.',
  [MANIFESTS.update.id]: 'Vérifie, applique et annule les mises à jour des modules, outils et projets ; canaux et épinglage.',
  [MANIFESTS.network.id]: 'Plan de publication par plateforme, connecteurs de publication, archive portable.',
  [MANIFESTS.render.id]: 'Accueille BoréalFX, la Conception 3D, l’éditeur de scène, la physique et le studio audio ; file de tâches à priorités, avec progression et annulation.',
  [MANIFESTS.security.id]: 'Audit : secrets glissés dans le projet, données personnelles, licences, services tiers.',
  [MANIFESTS.documentation.id]: 'Cette documentation, recherchable, générée à partir des modules installés.',
};

const definition: ModuleDefinition<ForgeDocumentationAPI> = {
  manifest: MANIFESTS.documentation,
  setup(ctx) {
    const registry = ctx.service<ModuleRegistry>('registry');
    const build = () => {
      const modules: DocPage[] = registry
        .list((m) => m.apps?.includes('forge') ?? false)
        .map(({ manifest: m }) => ({
          id: `module.${m.id}`,
          name: `${m.icon ?? ''} ${m.name}`.trim(),
          section: m.parent === MANIFESTS.ai.id ? 'Forge AI' : 'Modules',
          moduleId: m.id,
          tags: [m.id, ...(m.tags ?? [])],
          description: m.description,
          body: `**Version ${m.version}** · \`${m.id}\`\n\n${m.description ?? ''}\n\n${MODULE_DETAILS[m.id] ?? ''}${
            m.dependencies ? `\n\nDépend de : ${Object.entries(m.dependencies).map(([d, r]) => `\`${d}@${r}\``).join(', ')}` : ''
          }`,
        }));
      return new Catalog<DocPage>([...CONCEPTS, ...modules]);
    };
    // Reconstruit l'index quand un module change de version.
    let catalog = build();
    ctx.onDispose(ctx.bus.on('module:updated', () => (catalog = build())));
    return {
      all: () => catalog.all(),
      get: (id) => catalog.get(id),
      search: (text) => catalog.search(text),
      forModule: (moduleId) => catalog.get(`module.${moduleId}`),
    };
  },
};

export default definition;
