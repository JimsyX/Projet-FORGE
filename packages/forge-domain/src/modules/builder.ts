import type { ModuleDefinition, ModuleRegistry } from '@eco/core';
import { hasTag } from '../blueprint.ts';
import { MANIFESTS } from '../manifests.ts';
import { FORGE_MODULES as M, type Blueprint, type Project } from '../types.ts';
import type { ForgeDataAPI } from './data.ts';

export interface BuildTask {
  title: string;
  tool?: string;
}

export interface BuildStage {
  id: string;
  title: string;
  tasks: BuildTask[];
}

export interface VirtualFile {
  path: string;
  content: string;
}

export interface ForgeBuilderAPI {
  /** Étapes de construction, de la préparation à la livraison. */
  plan(bp: Blueprint): BuildStage[];
  /** Squelette portable du projet : manifeste forge.json, dossiers, schémas de données, README. */
  scaffold(project: Project, readme?: string): VirtualFile[];
}

const FOLDERS: Record<Blueprint['projectType'], string[]> = {
  music: ['audio/pistes', 'audio/echantillons', 'exports'],
  podcast: ['audio/enregistrements', 'audio/habillage', 'episodes', 'exports'],
  video: ['medias/rushs', 'medias/sons', 'montage', 'exports'],
  animation: ['dessins', 'animations', 'exports'],
  model3d: ['modeles', 'textures', 'exports'],
  game: ['scenes', 'personnages', 'sons', 'logique', 'interface', 'exports'],
  engine: ['noyau', 'rendu/passes', 'rendu/shaders', 'scenes-de-demo', 'outils'],
  'app-web': ['ecrans', 'flux', 'donnees', 'ressources'],
  'app-mobile': ['ecrans', 'flux', 'donnees', 'ressources', 'plateformes'],
  'app-desktop': ['ecrans', 'flux', 'donnees', 'ressources', 'plateformes'],
  website: ['pages', 'sections', 'ressources', 'theme'],
};

const definition: ModuleDefinition<ForgeBuilderAPI> = {
  manifest: MANIFESTS.builder,
  setup(ctx) {
    const data = ctx.use<ForgeDataAPI>(M.data);
    const registry = ctx.service<ModuleRegistry>('registry');

    const toolOf = (bp: Blueprint, id: string) => bp.tools.find((t) => t.item.id === id)?.item.name;

    return {
      plan(bp) {
        const t = (tag: string) => hasTag(bp, tag);
        const creation = bp.tools
          .filter((x) => !['tool.questionnaire', 'tool.blueprint', 'tool.publisher', 'tool.packager-mobile', 'tool.packager-desktop'].includes(x.item.id))
          .map((x) => ({ title: x.item.description ?? x.item.name, tool: x.item.name }));
        const stages: BuildStage[] = [
          { id: 'prepare', title: 'Préparation', tasks: [{ title: 'Répondre au questionnaire', tool: toolOf(bp, 'tool.questionnaire') }, { title: 'Valider le plan et la vision', tool: 'Forge AI' }] },
          { id: 'data', title: 'Données', tasks: data.suggest(bp).collections.map((c) => ({ title: `Collection « ${c.name} »`, tool: toolOf(bp, 'tool.data-studio') })) },
          { id: 'create', title: 'Création', tasks: creation },
          {
            id: 'assemble',
            title: 'Assemblage',
            tasks: [
              { title: 'Relier les éléments du projet', tool: 'Forge Builder' },
              ...(t('auth') || t('payments') || t('realtime-net') ? [{ title: 'Brancher les services en ligne', tool: 'Forge Network' }] : []),
            ],
          },
          { id: 'verify', title: 'Vérification', tasks: [{ title: 'Dérouler le plan de tests', tool: 'Forge AI · Tests' }, { title: 'Audit de sécurité', tool: 'Forge Security' }] },
          {
            id: 'deliver',
            title: 'Livraison',
            tasks: [
              { title: 'Rendu et export final', tool: 'Forge Render' },
              ...(toolOf(bp, 'tool.packager-mobile') ? [{ title: 'Paquets Android / iOS', tool: toolOf(bp, 'tool.packager-mobile') }] : []),
              ...(toolOf(bp, 'tool.packager-desktop') ? [{ title: 'Applications Windows / Linux', tool: toolOf(bp, 'tool.packager-desktop') }] : []),
              ...(bp.publishTargets.length ? [{ title: `Publier : ${bp.publishTargets.map((p) => p.item.name).join(', ')}`, tool: 'Forge Network' }] : []),
            ],
          },
        ];
        return stages.filter((s) => s.tasks.length);
      },

      scaffold(project, readme) {
        const bp = project.blueprint;
        const model = data.suggest(bp);
        const manifest = {
          $forge: 1,
          name: project.name,
          version: project.version,
          type: bp.projectType,
          questionnaire: { version: bp.questionnaireVersion, answers: bp.answers },
          // Versions exactes des modules et outils utilisés : le projet sait ce qu'il faut pour le rouvrir.
          modules: Object.fromEntries(bp.modules.map((m) => [m.item, registry.manifest(m.item)?.version ?? null])),
          tools: Object.fromEntries(bp.tools.map((t) => [t.item.id, t.item.version])),
          technologies: bp.technologies.map((t) => t.item.id),
          publish: bp.publishTargets.map((t) => t.item.id),
          createdAt: project.createdAt,
          updatedAt: project.updatedAt,
        };
        const files: VirtualFile[] = [
          { path: 'forge.json', content: JSON.stringify(manifest, null, 2) },
          { path: 'README.md', content: readme ?? `# ${project.name}\n` },
          { path: 'CHANGELOG.md', content: `# Journal des versions — ${project.name}\n\n## ${project.version}\n\n- Création du projet\n` },
        ];
        for (const c of model.collections) files.push({ path: `donnees/${c.id}.schema.json`, content: JSON.stringify(data.toJSONSchema(c), null, 2) });
        // Le site fait sans coder (15-3a), tel qu'il est dans le projet : l'archive le contient aussi. Ses photos restent sur l'appareil.
        if (project.content.site) files.push({ path: 'pages/site.json', content: JSON.stringify(project.content.site, null, 2) });
        for (const dir of FOLDERS[bp.projectType]) files.push({ path: `${dir}/.gitkeep`, content: '' });
        return files;
      },
    };
  },
};

export default definition;
